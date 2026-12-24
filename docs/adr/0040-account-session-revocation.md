# ADR-0040 — Account session revocation and application authorization enforcement

Accepted 2026-12-22, merged in PR #132 (user interface in PR #134). Verification against a live Supabase project is still open ([checklist](../engineering/ACCOUNT_SESSION_RELEASE_CHECKLIST.md)). PR2 of Account Session & Device Management; revised 2026-12-23 after review findings F-01 to F-08, and again after F-09 (crash-consistent password change finalization). Builds on [ADR-0039](./0039-account-session-registry.md), which stays in force except where this ADR turns observation into a fail-closed authorization decision.

## Context

PR1 registered verified sessions as best-effort observations. PR2 must let a signed-in User list their own observed sessions, revoke one other session, and revoke all other sessions while keeping the current one. Once a revocation commits, the next protected DEMI authorization decision for that session must deny access. Already completed requests, data already downloaded and independently issued external capabilities are not recalled.

## Terms

1. **Session observation** records that DEMI saw a verified session: `firstSeenAt`, throttled `lastSeenAt` and device families. It is metadata and stays best effort.
2. **Session authorization** is the per-decision check that the verified session's digest is registered to the same canonical User, uses hash version 1 and is not revoked. It fails closed.
3. **Application-level revocation** sets `AccountSession.revokedAt` and `revokeReason` once. DEMI denies that digest from then on, whatever token carries it.
4. **Provider-side session invalidation** means Supabase Auth deletes a session (`POST /logout?scope=…` with that session's JWT). After that, `getUser` returns `session_not_found` for its tokens.
5. **Provider refresh-token invalidation** is a consequence of 4. A revoked-in-DEMI session that the provider has not invalidated can still refresh, and every refreshed token keeps the same `session_id`, so DEMI still denies it.
6. **Previously issued access-token expiry**: a JWT stays signature-valid until `exp`. Anything that checks only the signature (PostgREST, Storage, Realtime, external consumers) accepts it until then.

## Provider capability (verified from installed sources and official docs)

Installed versions: `@supabase/ssr` 0.12.4, `@supabase/supabase-js` 2.112.3 and `@supabase/auth-js` 2.112.3.

| Capability | Supported? | Evidence and use |
| --- | --- | --- |
| Revoke an arbitrary session by ID | No | `GoTrueAdminApi` has no session list, get or delete. `admin.signOut(jwt, scope)` needs that session's own JWT. DEMI stores no tokens, so single-session revocation is application-level only. |
| End all other sessions of the caller | Yes | `logout?scope=others` with the current JWT ([sign-out guide](https://supabase.com/docs/guides/auth/signout)). Used for revoke-all-others. |
| Accurate outcome of a logout | Only through `admin.signOut` | `GoTrueClient._signOut` treats 401/403/404 as success. `GoTrueAdminApi.signOut(jwt, scope)` only sends `POST /logout?scope=` with the anon key and that JWT (no service key). DEMI calls it on a stateless anon-key client with its own 10 s timeout and maps the result: no error → `CONFIRMED`; `AuthApiError` (401/403/404) → `FAILED`; 5xx (raised by the SDK as a retryable fetch error), network failure, timeout or a request that was never sent → `UNCONFIRMED`. |
| Target a logout by creation time | No | `others` ends every session of the user except the caller's **at the moment it runs**. A session created after DEMI's local commit but before the provider call executes is ended too. |
| Detect a provider-ended session | Yes, through `getUser` | [Advanced SSR guide](https://supabase.com/docs/guides/auth/server-side/advanced-guide): only `getUser()` sees server-side session end; `getClaims()` does not. Ordinary DEMI resolution already calls `getUser`. |
| Invalidate issued access tokens | No | "Access Tokens of revoked sessions remain valid until their expiry time" ([sign-out guide](https://supabase.com/docs/guides/auth/signout)). |
| Verified original session creation time | No | `iat` changes on refresh. `firstSeenAt` is a DEMI observation. `amr[].timestamp` is not documented as session creation. None is used. |

No live Supabase project was exercised for this ADR. HTTP behaviour comes from SDK sources, official docs and simulated-HTTP tests.

## Decision

### Enforcement boundary

`authorizeAccountSession(owner, digest, source, userAgent)` in `account-session-registry.ts` is the single decision. It returns `ALLOWED`, `REVOKED` or `CONFLICT` and throws `InfrastructureError` when it cannot decide. It runs only after:

1. the provider verified identity (`getUser` HTTP 200 bound to its own bearer, ADR-0039);
2. the canonical User was resolved;
3. account eligibility passed: `ACTIVE` status and no recovery quarantine. A valid session never overrides those.

Callers:

- **Ordinary actor** (`createActorProvider` → `resolveCurrentActorAccess`): `authorizeSession` replaces PR1's `observe`. It covers every render (`getRequestApplicationActor`), Server Action and Route Handler that uses `getProtectedApplicationActor`, plus the login, landing and legal pages. A provider response without `authorizeSession` fails closed with `InfrastructureError`. `REVOKED` and `CONFLICT` map to `UNAUTHENTICATED`.
- **Exact session** (`getLiveExactSession`): after its getClaims, getUser(jwt) and owner checks, it authorizes the same `session_id`. This covers LINE disconnect, recovery preparation and recovery release.
- **LINE session** (`getCurrentLineSession`): captures one access token from the session (transport only; it may refresh, as the ambient `getClaims()` did before), then calls `getClaims(jwt)` and `getUser(jwt)` for that same token. Claims go through the shared issuer, audience, expiry and session-UUID validation. The account digest and the unchanged LINE session HMAC both derive from that one `session_id`. Before this revision both SDK calls read the stored session independently, so nothing tied them to one bearer (review F-05). This covers every `/api/line/account/*` handler.
- Only `ALLOWED` binds the digest to that exact actor object, through a process-local `WeakMap` in `verified-account-session.ts`. The digest is never placed on `ActorContext`, which `getActorContextAction` can return to the browser. A copied or fabricated actor has no binding, and session operations reject it.

The proxy keeps refreshing cookies only. It is not an authorization gate.

Isolated password-verifier clients, LIFF proof, recovery capabilities and workspace handoffs never reach `authorizeAccountSession`. ADR-0039's guard test still proves that verifier sessions are never observed.

### Failure semantics

| Condition | Outcome |
| --- | --- |
| Revoked digest; registry owner differs from the canonical User; hash version ≠ 1; `sub` mismatch; invalid issuer, audience, expiry or `session_id` | Authentication rejection (`UNAUTHENTICATED`, redirect to login). Cookies are not cleared. |
| Missing or ambiguous transport bearer; registry read, enrollment, owner lock or boundary check unavailable; `IDENTITY_HASH_SECRET` missing | `InfrastructureError` (controlled error page or `UNAVAILABLE`). Never reported as a logout, and never clears credentials. |
| Throttled `lastSeenAt` write fails | Reported. Access continues. |

A revoked browser is denied on every protected request. The login page shows the form because UNAUTHENTICATED does not redirect again, so there is no loop. A new password login replaces the cookies. Read-only Server Components never try to mutate cookies. Denied requests write nothing, so a revoked session cannot produce unbounded audit events.

### Revocation semantics

- **Reasons:** `USER_REVOKED`, `OTHER_SESSIONS_REVOKED`, `PASSWORD_CHANGED`, `CREDENTIAL_RESET` and `SIGNED_OUT`. Every revocation updates only rows with `revokedAt IS NULL`, so the original timestamp and reason are never rewritten and a row never reactivates. The activity write also requires `revokedAt IS NULL`.
- **Revoke one (`revokeMyAccountSession`):**
  - Input is the internal `AccountSession.id` of the target and the confirmed current session.
  - Under the owner lock it rechecks the current session, refuses to revoke it (`CURRENT_SESSION`) and conditionally updates `id + userId + revokedAt IS NULL`.
  - Unknown, foreign and already revoked targets all return `NOT_ACTIVE`.
  - `SESSION_REVOKED` is audited in the same transaction only when the update changed a row.
  - No provider call: none is supported.
- **Confirmed session (added 2026-12-22, PR #134):** both revocations require `expectedCurrentSessionId`, the internal id of the current session the person confirmed with. It is compared with the id from the in-transaction recheck, before any write or provider call; a mismatch is `SESSION_CHANGED` and changes nothing. It is a consistency condition and never an authorization source.
- **Revoke all others (`revokeAllOtherMyAccountSessions`):**
  1. The Server Action resolves the ordinary actor freshly.
  2. The exact session is verified again and must carry the same digest; this also provides the verified JWT.
  3. One transaction: owner lock, recheck the current session, revoke every other unrevoked row, increment `User.accountSessionGeneration` to G and insert the pending `AccountSessionBoundary` with generation G. `OTHER_SESSIONS_REVOKED` (with `revokedCount` and `generation`) is audited only when `revokedCount > 0`. Everything rolls back together: generation, boundary, revocations and audit.
  4. After commit, outside any lock, one provider `others` logout runs with the verified JWT.
  5. Only `CONFIRMED` sets `providerConfirmedAt` on pending boundaries with `generation <= G`. `FAILED` and `UNCONFIRMED` leave them pending, audit `SESSION_PROVIDER_INVALIDATION_FAILED` (`scope`, `outcome`, `generation`) and are returned as `providerInvalidation`.

  Local denial is never undone. A repeated call is a new operation with generation G+1, so nothing is retried automatically and no delayed retry can sign out a session created later without a new request from the User. Within a single call, step 4 can still end a password login that DEMI admitted after step 3 (provider limitation above). The result does not promise otherwise.
- **Listing (`listMyAccountSessions`):**
  - Owner-scoped, unrevoked, hash version 1. The verified current session comes first on page one, then the others by `lastSeenAt DESC, id DESC`.
  - Pages hold 20 rows. The cursor is an owned session id; an unknown or foreign cursor, or one that continues the list of another current session, returns page one.
  - Two bounded queries on page one; three on later pages (the anchor, the current session and the rows).
  - Revoked history stays in the database and is not listed.
  - The DTO holds id, device, browser, OS and client families, `firstObservedAt`, `lastObservedAt` and `isCurrent`. It contains no digest, token, user agent or IP.
  - These are observations only: not sign-in time, not online presence, not proof that the provider session is valid.

### Durable revocation ordering and unseen sessions

PR1 was observational, so a provider session may exist that DEMI has never registered. Updating registered rows cannot reach it. The first version of this ADR admitted every `LOGIN` enrollment and closed boundaries by `createdAt <= application clock`. Review found that a password login which started before a committed revoke-all, and enrolled after it, was admitted (F-01). It also found that a delayed confirmation could close a newer boundary under skewed or equal clocks (F-04). Both reproduced on PostgreSQL. Ordering now comes from the database:

- **Generation.** `User.accountSessionGeneration` (default 0) only increases. It is incremented under the owner lock by every account-wide revocation: revoke-all, password-change reconciliation and credential reset. Each boundary stores the generation it allocated (`UNIQUE (userId, generation)`). Timestamps stay for audit and display only.
- **Password login.** `authenticateWithPassword` reads the generation of the canonical User mapped from the national ID before `signInWithPassword`. Unknown identities perform the same read against a fixed non-subject, so the read does not reveal account existence. The capture is bound to that login's actor provider (server-only, never from the client). It must name the same User that the provider subject maps to, otherwise the result is `CONFLICT` and nothing is written. Enrollment compares it, under the owner lock, with the current generation:
  - higher now → a boundary committed after the login began. The session may predate it, so it is inserted already revoked (`OTHER_SESSIONS_REVOKED`, audit `source: STALE_LOGIN`), whatever the provider outcome. The login then ends only that new provider session (`signOut({ scope: "local" })`, so no cookie remains) and fails with the existing retry message. A fresh login captures the new generation and succeeds.
  - equal → the provider session was created after every committed boundary. It is admitted even while a boundary is pending.
- **Anything else** (an ordinary request, or a login without a capture): while any boundary of the owner is pending, the unregistered digest is inserted already revoked (`source: ENROLLMENT_BOUNDARY`). A missing registry row cannot bypass the decision, and later requests find the terminal row.
- **Confirmation.** A provider confirmation for the operation that allocated G closes pending boundaries with `generation <= G`. Those were all committed before that operation's provider call, so every session they guard against existed when the provider ended all other sessions. Later generations stay pending, whatever the clocks say. A late `FAILED` reopens nothing, and confirmation never touches `AccountSession`, so no revoked row can come back.
- `iat`, `firstSeenAt` and `amr` are never used as creation evidence.

Coverage is complete for DEMI-mediated access only when the provider step succeeds, or until it does, through the pending boundary. Outside DEMI, see "Direct resource access".

### Concurrency and transactions

Lock order is always the `User` row, then that User's `AccountSession` rows. A path that also serializes credential operations takes the per-User credential advisory lock (`lockCredentialOperation`) first, so the full order is: password-change lease (its own connection, non-blocking probe) → credential advisory lock → `User` row → `AccountSession` rows → `AccountSessionBoundary` insert:

- Enrollment, single revoke, revoke-all, password-change reconciliation, sign-out reconciliation and credential reset take `FOR NO KEY UPDATE` on `User`; generation reads and increments happen under that lock.
- Sensitive rechecks (`assertAccountSessionAllowedInTransaction`) take `FOR SHARE` on `User`, then `FOR SHARE` on the session row.

Consequences:

- Concurrent first observations still insert once (`ON CONFLICT DO NOTHING`, unique digest).
- Revoke versus revoke: one terminal transition and one audit event.
- Revoke-all versus enrollment: an enrollment that commits first is revoked; one that commits later sees the boundary (ordinary request) or a higher generation (stale login) and is recorded revoked.
- Revoke-all versus password-change finalization: whichever gets the owner lock second sees the first one's result; a changer whose session was revoked first keeps nothing. Finalization and manual reconciliation are Serializable (credential lock, then owner lock, the same order as mediated reset); single revoke, revoke-all, enrollment and sign-out take only the owner lock. No path takes the owner lock before the credential lock, so the two cannot deadlock. A Serializable finalization that loses to a concurrent owner-row update fails with 40001 and is retried (at most 4 retries); the retried callback is purely local.
- Two devices revoking each other: the second to get the lock fails its own recheck, so exactly one keeps access.
- A sensitive mutation that already holds the share lock commits before a revocation. A mutation that starts after the revocation is denied.
- Locks are per owner, never global. No process-local mutex is used for correctness. The `WeakMap` is an association only; revocation state is always read from PostgreSQL.
- Provider HTTP never runs inside a transaction or while holding a lock.

See "Sensitive mutation coverage" for which mutations recheck inside their transaction.

### Password and credential lifecycle

- **Self-service password change** (review F-02, F-03). Password policy, throttling, the isolated verifier session, the fence and the 60 s provider deadline are unchanged.
  1. Before any provider effect, `getLiveExactSessionWithProviderLogout()` re-verifies the exact session. It must be the session this request's actor was authorized with (same User, same digest), otherwise `UNAUTHENTICATED` and nothing changes. A session already revoked stops here.
  2. The provider password update runs. The adapter no longer sends its own `signOut({ scope: "others" })`, which hid 401/403/404, and reports no session outcome; a missing outcome is never read as success.
  3. Local security finalization (review F-09), one Serializable transaction, still inside the lease: credential advisory lock; revalidate the operation ID, that it is not marked reconciliation-required and that no reset is unresolved; revoke earlier unclaimed recovery capabilities; then `reconcileAccountSessionsAfterPasswordChangeInTransaction` takes the owner lock, rechecks the session from step 1 (unrevoked, owned, hash version 1) and keeps it only if still valid, revokes every other unrevoked session (`PASSWORD_CHANGED`), allocates generation G with a pending boundary and audits `OTHER_SESSIONS_REVOKED` if rows changed; the required `ACCOUNT_PASSWORD_CHANGED` audit (operation ID, G, kept, count) is written; and only then is the operation cleared. Any failure rolls all of it back. A terminal row is never reopened. There is no longer a separate session-reconciliation transaction after the operation is cleared, and no `UNAVAILABLE` outcome.
  4. After commit, outside the lease and any lock, one provider request with the step-1 JWT: `others` when the session was kept; `global` when it was not, because the credential changed and no session may be preserved.
  5. `CONFIRMED` closes boundaries `<= G`; anything else leaves them pending and is audited. A confirmation that cannot be stored leaves the boundary pending (sanitized diagnostic only).
  6. Reported `otherSessionsRevoked` is true only for a committed finalization plus `CONFIRMED`. The LINE security notice is sent after that, best effort, and never changes the outcome.
- **Unsettled password change (review F-09).** A provider credential update cannot be rolled back by a PostgreSQL rollback, so if finalization does not commit the operation stays outstanding and the account is quarantined: `readActorUser`, the exact-session owner lookup and the LINE account session owner lookup apply `settledPasswordChangeWhere`, which denies access while an operation is marked reconciliation-required (ambiguous provider outcome, or finalization failed after a confirmed update) or is older than the 2-minute settlement window (the process stopped, even if it could not write the mark). A healthy change inside the window is not quarantined. The window equals the lease timeout (60 s provider deadline plus margin) and is measured from when the lease-held operation started; it compares application clocks across instances, so it assumes NTP-synchronized hosts (skew of a few seconds only shifts when a stopped operation starts quarantining). When the provider may have changed the credential and finalization did not commit, the request also spends its one verified provider logout on `global`; nothing is confirmed or reported from it. The quarantine is lifted only by a committed finalization or by manual reconciliation, which in one transaction revokes unclaimed recovery capabilities and **every** registered session (none is kept; no session identity is taken from operator input), allocates a generation with a pending boundary, audits and releases the operation. It makes no provider request because DEMI stores no token for one, so the boundary stays pending until a later provider confirmation; a genuine new password login is still admitted (its capture is newer). Repeating it for the same operation returns `ALREADY_RELEASED` with no new generation or audit; a stale operation ID never releases a newer operation. See `docs/operations/ADMIN_RECOVERY.md`.
- **Mediated or LINE credential reset:** the transaction that switches `authSubject` also revokes every registered session (`CREDENTIAL_RESET`). Old JWTs already fail the canonical mapping, and the old provider identity is deleted through the existing cleanup.
- **Workforce activation and provisioning:** these set the first `authSubject`, so there are no prior sessions.
- **Patient account recovery:** remains disabled (`assertIndependentCredentialRecoverySupported`).
- **Deactivation and suspension:** denied by account status before the session check.
- **Partial failures** (password change; the provider credential update cannot be rolled back once confirmed):

  | Failure location | Provider credential | Operation | Session registry | Boundary | Reported | Recovery |
  | --- | --- | --- | --- | --- | --- | --- |
  | Session revoked before step 1 | unchanged | none | unchanged | none | `UNAUTHENTICATED` | none needed |
  | Definite rejection (current password, policy, not started, rate limit) | unchanged | cleared | unchanged | none, no generation | specific error | none needed |
  | Rejection, but the fence cannot be cleared | unchanged | outstanding, unmarked | unchanged | none | outcome uncertain | quarantined after the window; manual reconciliation |
  | Provider outcome ambiguous | unknown | outstanding, marked | unchanged | none | outcome uncertain | quarantined; `global` logout attempted; manual reconciliation |
  | Confirmed, finalization rolled back | changed | outstanding, marked (or unmarked if the database is down) | unchanged | none | outcome uncertain (never "old password still valid") | quarantined; `global` logout attempted; manual reconciliation |
  | Process stops after the provider update, before finalization commits | changed or unknown | outstanding, unmarked | unchanged | none | request lost | quarantined once older than 2 min; manual reconciliation |
  | Process stops after finalization commits, before provider logout | changed | cleared | others revoked, current kept if eligible | G pending | request lost | none needed: unseen sessions denied by G; a later confirmed logout closes it |
  | Provider logout FAILED/UNCONFIRMED | changed | cleared | others revoked | G pending | changed, others not confirmed | as above |
  | Logout CONFIRMED, confirmation not stored | changed | cleared | others revoked | G pending | changed, others signed out | as above |
  | Session revoked during step 2 | changed | cleared | all revoked, terminal row kept | G | changed; this device must sign in again (`global`) | none needed |
  | All succeed | changed | cleared | others revoked | G confirmed | changed, others signed out | none |

### Local logout (review F-06)

`logoutAction` and the LINE account switch call `signOutCurrentDevice()`:

1. one bounded `GET /auth/v1/user` on a writable sign-out client, whose transport binds the bearer exactly as for actors;
2. the canonical owner is read;
3. `revokeCurrentAccountSessionOnSignOut` marks only that owner's matching unrevoked row `SIGNED_OUT`, with its `SESSION_REVOKED` audit in the same transaction;
4. the existing `signOut({ scope: "local" })` runs.

Rules:

- Steps 1–3 are best effort and never block step 4. A provider-ended or unmapped session changes nothing.
- Missing transport evidence never falls back to cookie contents.
- A registry outage is reported (sanitized) and the row may stay listed until it expires (PR4 retention).
- The SDK removes the local session even when the provider logout fails, so cookies are always cleared. The existing retry message is still shown on a provider error.
- Repeated or already-revoked sign-outs change nothing.
- No other device is affected, and no global scope is used.
- The sign-out client never authorizes or enrolls a session.

### Audit and privacy

Events:

- `SESSION_REVOKED`: resource is the target `AccountSession`; metadata holds `reason` and, for enrollment-time denial, `source` (`ENROLLMENT_BOUNDARY` or `STALE_LOGIN`).
- `OTHER_SESSIONS_REVOKED`: metadata holds `reason`, `revokedCount`, `currentSessionPreserved` and, for revoke-all, `generation`.
- `SESSION_PROVIDER_INVALIDATION_FAILED`: metadata holds `scope` (`OTHERS`/`GLOBAL`), `outcome` (`FAILED`/`UNCONFIRMED`), `revokedCount` and `generation`.
- `SESSION_REGISTERED`: unchanged from ADR-0039.

Local revocation audits commit atomically with the change, and an audit failure rolls the revocation back. The provider-failure audit is best effort after commit.

Never logged or persisted: tokens, cookies, authorization headers, raw provider errors, user agents, IP addresses or digests in DTOs, audit records or error reports.

### Sensitive mutation coverage (review F-07)

The first version of this ADR attributed its recheck scope to a Product Owner decision. No such recorded approval exists; the requester chose that scope while PR2 was being implemented. The text below is an engineering proposal with its residual risk, pending Product Owner confirmation.

Risk model:

- **Tier 1** changes credentials, sessions or sign-in capabilities.
- **Tier 2** grants or removes authority over other accounts or organisations.
- **Tier 3** changes domain data.

Every listed entry point resolves the actor freshly through `getProtectedApplicationActor` (registry check before the transaction). "Recheck" means `assertRequiredActorSessionInTransaction` ([ADR-0041](./0041-transactional-session-authorization.md)) / `assertAccountSessionAllowedInTransaction` inside the mutation's transaction, taken first (actor `User` then its `AccountSession`, both `FOR SHARE`, before any domain lock).

| Tier | Operation (entry point) | Transaction and locks | In-transaction recheck | Tests |
| --- | --- | --- | --- | --- |
| 1 | Revoke one, revoke all others (`account-session-actions.ts`) | owner `User` NO KEY UPDATE | yes | revocation integration |
| 1 | Password change (`changeAuthenticatedPasswordAction`) | fence/lease; reconciliation under owner lock | exact session before the provider call; reconciliation recheck after it | unit + integration |
| 1 | Local sign-out (`logoutAction`) | owner lock | marks only the verified row | SDK HTTP + integration |
| 1 | LINE link and unlink (`/api/line/account/link`, `/unlink`) | serializable; `User FOR UPDATE`, intent | yes (after the existing `User` lock) | LINE integration suites (existing behaviour); helper covered |
| 1 | LINE disconnect, recovery prepare and release | exact session before the transaction | fresh exact session only | exact-session unit |
| 1 | Mediated reset issuance (`issueMediatedPasswordResetAction`) | serializable; target credential lock | yes, first statement | helper integration; existing reset suite |
| 1 | Suspected-takeover lock (`lockSuspectedTakeoverAction`) | serializable; target credential lock | yes, first statement | helper integration; existing suite |
| 1 | Mediated reset completion | capability, not a session | n/a (credential reset revokes all sessions) | reset suite |
| 2 | User record deletion, person-name correction | service transactions | yes, first statement (ADR-0041) | sensitive-session integration |
| 2 | Membership and OSM suspension, membership changes, hospital suspension and restore, governance | service transactions | yes, first statement (ADR-0041) | sensitive-session integration |
| 2 | Family and caregiver grants (propose, accept, revoke) | service transactions | yes, first statement (ADR-0041) | sensitive-session integration |
| 3 | Patient health data, evidence upload, appointments, follow-ups, reports | service transactions | **no**: fresh authorization at entry only | — |

What each class means:

- **Requests authorized after a revocation commits** are denied on every path above.
- **Requests already authorized before the commit:** Tier 3 mutations may still commit. The window is one request, bounded by the database transaction and its timeouts.
- **Rechecked transactions** are serialized against the revocation: either they commit first, or they roll back with `UNAUTHENTICATED`.
- **External side effects** cannot be rolled back: provider credential updates, LINE pushes, provider logouts, and evidence files already uploaded or downloaded through a signed URL.

**Tier 2 follow-up (resolved by [ADR-0041](./0041-transactional-session-authorization.md)):** the first-statement recheck now covers the Tier 2 operations above. Tier 3 is unchanged.

### Direct resource access

| Path | Covered by DEMI revocation? | Notes |
| --- | --- | --- |
| DEMI pages, Server Actions, Route Handlers, LINE account APIs, exact-session operations | Yes | Registry decision on every protected request. |
| Patient evidence | Yes at issue time | Issued only through an authorized route as a 300 s admin-signed URL. A URL issued before revocation works until it expires. |
| Supabase Auth (`/user`, refresh) | Partly | `others` logout ends the other sessions. A single revoked session can still refresh at the provider, but DEMI denies it. |
| PostgREST, Storage and Realtime with a user JWT | **Not covered** | The browser holds the anon key and the user JWT, and no DEMI code uses a browser client. Table grants to `anon` and `authenticated` on public tables are not reviewed here beyond the two session tables (revoked, RLS with no policies). Signature-only checks accept a revoked session's JWT until `exp`, and a single-revoked session's refreshed JWTs indefinitely. |
| External JWT consumers | Unknown | None are known in the repository. |

The PostgREST, Storage and Realtime row is a **release blocker** for the remote-logout guarantee until effective grants, RLS policies and bucket policies for `anon` and `authenticated` are verified in the deployed project. If any grant exists, it must be removed, or the access path must check the registry.

## Rollout

Two additive migrations:

- `20261222100000_account_session_boundary`: one table with an FK to `User` (`RESTRICT`), the `(userId, providerConfirmedAt)` index, RLS, and revokes `PUBLIC`, `anon` and `authenticated`.
- `20261223100000_account_session_generation`:
  - adds `User.accountSessionGeneration INT NOT NULL DEFAULT 0` (`CHECK >= 0`);
  - adds `AccountSessionBoundary.generation` (`NOT NULL`, `CHECK > 0`, `UNIQUE (userId, generation)`);
  - backfills existing boundaries with generations 1..n per owner in `(createdAt, id)` order and sets each owner's generation to their maximum. Pending boundaries stay pending, which is the conservative choice.

  Neither migration rewrites `AccountSession`. Upgrade was verified manually on the disposable database (see the PR); a clean install is exercised in CI.

No new secret, service or dependency. `IDENTITY_HASH_SECRET` must stay stable.

> Amended 2026-12-24 by [ADR-0046](./0046-identity-hash-key-rotation.md): the secret still never changes, but an outer key can be added with a rehearsed rotation. Enrollment also refuses to run under keys that are not those of the database, so a wrong key can no longer turn a revoked session into a new one.

1. `npm ci`
2. `npm run prisma:generate`
3. `npm run prisma:migrate:deploy`, before new code serves traffic
4. `npm run build`
5. Restart.

**Behaviour change at deploy:** every authorized request now requires the registry. A database outage, which PR1 already made fatal for actor reads, now also blocks on the registry lookup. Predeployment sessions enroll on first request unless a boundary is pending, and no boundary exists at deploy.

**Rollback:** redeploy the previous application and keep the schema; both migrations are additive. F-09 adds no migration. Rolling back to pre-F-09 code reopens the crash window and removes the unsettled-password-change quarantine; reconcile any outstanding password-change operation (`--list`) with the F-09 command before rolling back.

- PR1 code ignores `AccountSessionBoundary` and the generation, and treats revoked rows as observation-only. Revocations stop being enforced until PR2 is redeployed.
- Never drop the tables or columns, rewrite `revokedAt`, or lower a generation.

## Query budget

Prisma statements per decision, excluding `BEGIN`/`COMMIT`. Counts only; no latency was measured.

| Path | PR1 | PR2 |
| --- | --- | --- |
| Normal authenticated request (seen < 5 min) | 1 read | 1 read |
| Shared SSR render (`cache()`) | 1 read per render | 1 read per render |
| Activity due | 1 read + 1 update | same |
| Password login | provider grant + 1 GET; 1 read + insert + audit | +1 generation read before the grant; enrollment: 1 read + owner lock (returns generation) + insert + audit. A stale login adds 1 provider logout (local). |
| Lazy enrollment (ordinary request) | 1 read + insert + audit | 1 read + owner lock + 1 boundary read + insert + audit |
| Token refresh with same `session_id` | as normal request | as normal request |
| Revoked session | 1 read, then allowed | 1 read, then denied; no write |
| Unseen session under pending boundary | n/a | 1 read + lock + boundary read + insert + audit, once; then 1 read |
| Exact session | 0 | +1 registry read |
| LINE session | getClaims() + getUser() HTTP | getSession (no HTTP unless refresh) + getClaims(jwt) + getUser(jwt): same HTTP; +1 registry read |
| Local sign-out | 1 provider logout | +1 provider GET /user, +1 owner read, owner lock + conditional update + audit (only if a row changes) |
| Password change | 5 provider requests | +exact-session getClaims/getUser (1–2 HTTP); the adapter's SDK logout is replaced by the verified logout (same count); the session reconciliation (owner lock, recheck, update, generation update, boundary insert, audit if any) and the now-required password audit run inside the existing finalization transaction instead of a second transaction (F-09: one transaction and one connection checkout fewer); +confirmation update or failure audit. Connections: the lease connection plus one at a time, as before |
| Actor resolution and exact-session owner lookup | 1 read | same read; the unsettled-password-change predicate is three column conditions on the already-read `User` row (no join, no extra statement) |
| Manual password-change reconciliation | lock + reads + capability updates + release + audit | + owner lock, session update, generation update, boundary insert, session audit (same transaction) |
| List sessions | n/a | 2 bounded reads (+1 anchor on later pages) |
| Revoke one | n/a | lock + recheck + update + audit |
| Revoke all others | n/a | exact-session checks + lock + recheck + update + generation update + boundary insert + audit (if any), provider logout, boundary update or failure audit |
| Sensitive recheck (Tier 1 above; Tier 2 since ADR-0041) | n/a | 2 locking reads (ADR-0041 adds 1 eligibility read) |

Lock contention: owner locks are per User and held only for these short transactions, never across HTTP. An enrollment or sign-out waits behind a revocation of the same account, and the reverse. Serializable callers (reset issuance, takeover lock) may retry on a serialization failure under their existing retry policy.

No provider request is added to ordinary resolution. Revoke-all adds one `getUser` (exact session) and one `logout` call.

## Remaining release prerequisites

The production release gate (review F-08) is tracked in [`docs/engineering/ACCOUNT_SESSION_RELEASE_CHECKLIST.md`](../engineering/ACCOUNT_SESSION_RELEASE_CHECKLIST.md). No live provider verification has been performed. It needs:

- the direct-access review (grants, RLS, Storage, Realtime);
- isolated-provider verification of logout scopes, `session_not_found`, refresh continuity and propagation;
- the manual two-browser checklist;
- Product Owner confirmation that Tier 3 keeps request-entry authorization only.

## Consequences

Revocation is enforced for every DEMI-mediated path and survives restarts and multiple instances (it lives in PostgreSQL). Each authorized request depends on the registry being available. Complete remote logout outside DEMI depends on the direct-access review. PR3 builds UI on the Server Actions in `src/modules/auth/transport/account-session-actions.ts`. Retention of stale and terminal rows and boundaries, and the lasting provider warning, are decided in [ADR-0042](./0042-account-session-retention.md).
