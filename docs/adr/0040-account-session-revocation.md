# ADR-0040 — Account session revocation and application authorization enforcement

Proposed 2026-12-22 for PR2 of Account Session & Device Management. Builds on [ADR-0039](./0039-account-session-registry.md), which stays in force except where this ADR turns observation into a fail-closed authorization decision.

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
| Accurate outcome of `others` | Only through `admin.signOut` | `GoTrueClient._signOut` treats 401/403/404 as success. DEMI calls `client.auth.admin.signOut(verifiedJwt, "others")`, which returns every error. |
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
- **LINE session** (`getCurrentLineSession`): authorizes the `session_id` from verified claims whose `sub` matches `getUser`. This covers every `/api/line/account/*` handler.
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

- **Reasons:** `USER_REVOKED`, `OTHER_SESSIONS_REVOKED`, `PASSWORD_CHANGED` and `CREDENTIAL_RESET`. Every revocation updates only rows with `revokedAt IS NULL`, so the original timestamp and reason are never rewritten and a row never reactivates. The activity write also requires `revokedAt IS NULL`.
- **Revoke one (`revokeMyAccountSession`):**
  - Input is the internal `AccountSession.id` only.
  - Under the owner lock it rechecks the current session, refuses to revoke it (`CURRENT_SESSION`) and conditionally updates `id + userId + revokedAt IS NULL`.
  - Unknown, foreign and already revoked targets all return `NOT_ACTIVE`.
  - `SESSION_REVOKED` is audited in the same transaction only when the update changed a row.
  - No provider call: none is supported.
- **Revoke all others (`revokeAllOtherMyAccountSessions`):**
  1. The Server Action resolves the ordinary actor freshly.
  2. The exact session is verified again and must carry the same digest; this also provides the verified JWT.
  3. One transaction: owner lock, recheck the current session, revoke every other unrevoked row, insert an `AccountSessionBoundary`. `OTHER_SESSIONS_REVOKED` (with `revokedCount`) is audited only when `revokedCount > 0`.
  4. After commit, the provider `others` logout runs with the verified JWT.
  5. On success, every pending boundary created at or before this one gets `providerConfirmedAt`. On failure, the boundaries stay pending, `SESSION_PROVIDER_INVALIDATION_FAILED` is audited and the result reports `providerInvalidation: "FAILED"`.
  
  Local denial is never undone. A repeated call is a fresh, User-initiated retry: zero new local rows, a new provider attempt. Nothing retries automatically, so no delayed retry can sign out a session created later without a new request from the User.
- **Listing (`listMyAccountSessions`):**
  - Owner-scoped, unrevoked, hash version 1. The verified current session comes first on page one, then the others by `lastSeenAt DESC, id DESC`.
  - Pages hold 20 rows. The cursor is an owned session id; an unknown or foreign cursor returns page one.
  - Two bounded queries per page, plus an anchor read on later pages.
  - Revoked history stays in the database and is not listed.
  - The DTO holds id, device, browser, OS and client families, `firstObservedAt`, `lastObservedAt` and `isCurrent`. It contains no digest, token, user agent or IP.
  - These are observations only: not sign-in time, not online presence, not proof that the provider session is valid.

### Unseen and predeployment sessions

PR1 was observational, so a provider session may exist that DEMI has never registered. Updating registered rows cannot reach it. The durable account-wide boundary covers it:

- While any `AccountSessionBoundary` of the owner has `providerConfirmedAt IS NULL`, an unregistered digest first seen on an ordinary request (`REQUEST`) is inserted already revoked (`OTHER_SESSIONS_REVOKED`, one `SESSION_REVOKED` audit) and denied. A missing registry row therefore cannot bypass the decision. Later requests find the terminal row.
- A password login (`LOGIN`) proves a new session: DEMI just created it with `signInWithPassword` in the same request. It enrolls normally, so a genuine new login after the boundary stays possible. No other flow creates a DEMI provider session; verifier clients are isolated.
- Once the provider confirms `others` logout, every session that existed at that moment except the current one has ended at the provider. Their next `getUser` fails with `session_not_found` before the registry is consulted, so new unseen digests may enroll again.
- `iat`, `firstSeenAt` and `amr` are never used as creation evidence.

Coverage is complete for DEMI-mediated access only when the provider step succeeds, or until it does, through the pending boundary. Outside DEMI, see "Direct resource access".

### Concurrency and transactions

Lock order is always the `User` row, then that User's `AccountSession` rows:

- Enrollment, single revoke, revoke-all, password-change reconciliation and credential reset take `FOR NO KEY UPDATE` on `User`.
- Sensitive rechecks (`assertAccountSessionAllowedInTransaction`) take `FOR SHARE` on `User`, then `FOR SHARE` on the session row.

Consequences:

- Concurrent first observations still insert once (`ON CONFLICT DO NOTHING`, unique digest).
- Revoke versus revoke: one terminal transition and one audit event.
- Revoke-all versus enrollment: an enrollment that commits first is revoked; one that commits later sees the boundary and is recorded revoked.
- Two devices revoking each other: the second to get the lock fails its own recheck, so exactly one keeps access.
- A sensitive mutation that already holds the share lock commits before a revocation. A mutation that starts after the revocation is denied.
- Locks are per owner, never global. No process-local mutex is used for correctness. The `WeakMap` is an association only; revocation state is always read from PostgreSQL.
- Provider HTTP never runs inside a transaction or while holding a lock.

In-transaction rechecks run in the revocation operations, in password-change reconciliation and in LINE link and unlink (after their existing `User FOR UPDATE`). Other domain mutations keep fresh pre-transaction authorization. A request already authorized when a revocation commits may finish; the next one is denied. Product Owner scope decision, 2026-12-22.

### Password and credential lifecycle

- **Self-service password change:** existing provider behaviour is unchanged (the verifier session is isolated, then `signOut({ scope: "others" })` runs on the cookie client). The new step `reconcileAccountSessionsAfterPasswordChange` then revokes every other registered session with `PASSWORD_CHANGED` and keeps the digest captured before the provider call. If the provider did not confirm, it also adds a pending boundary.
  - The User is told other devices are signed out only when both the provider and the registry confirm.
  - An actor without a verified session gets `false` and no registry change.
  - That SDK call still treats 401/403/404 as success. This is unchanged and is listed under remaining risks.
- **Mediated or LINE credential reset:** the transaction that switches `authSubject` also revokes every registered session (`CREDENTIAL_RESET`). Old JWTs already fail the canonical mapping, and the old provider identity is deleted through the existing cleanup.
- **Workforce activation and provisioning:** these set the first `authSubject`, so there are no prior sessions.
- **Patient account recovery:** remains disabled (`assertIndependentCredentialRecoverySupported`).
- **Deactivation and suspension:** denied by account status before the session check.
- **Partial failures:** a provider password change that succeeds while the registry reconciliation fails returns `otherSessionsRevoked: false`, and the sanitized failure is reported. A provider `others` failure leaves a pending boundary.

### Local logout

Unchanged: `signOut({ scope: "local" })` with writable cookies, which also works during a registry or database outage. Logout does not mark the registry row, because that would need verified session evidence and an extra provider GET. The provider ends the session, so its next `getUser` fails. The stale row stays listed until PR4 retention. A revoked row is never recreated: the digest is unique and terminal.

### Audit and privacy

Events:

- `SESSION_REVOKED`: resource is the target `AccountSession`; metadata holds `reason` and, for enrollment-time denial, `source`.
- `OTHER_SESSIONS_REVOKED`: metadata holds `reason`, `revokedCount` and `currentSessionPreserved`.
- `SESSION_PROVIDER_INVALIDATION_FAILED`: metadata holds `scope` and `revokedCount`.
- `SESSION_REGISTERED`: unchanged from ADR-0039.

Local revocation audits commit atomically with the change, and an audit failure rolls the revocation back. The provider-failure audit is best effort after commit.

Never logged or persisted: tokens, cookies, authorization headers, raw provider errors, user agents, IP addresses or digests in DTOs, audit records or error reports.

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

Additive migration `20261222100000_account_session_boundary` adds one table with an FK to `User` (`RESTRICT`), the `(userId, providerConfirmedAt)` index, RLS, and revokes `PUBLIC`, `anon` and `authenticated`. It needs no backfill and no new secret, service or dependency. `IDENTITY_HASH_SECRET` must stay stable.

1. `npm ci`
2. `npm run prisma:generate`
3. `npm run prisma:migrate:deploy`, before new code serves traffic
4. `npm run build`
5. Restart.

**Behaviour change at deploy:** every authorized request now requires the registry. A database outage, which PR1 already made fatal for actor reads, now also blocks on the registry lookup. Predeployment sessions enroll on first request unless a boundary is pending, and no boundary exists at deploy.

**Rollback:** redeploy the previous application. Keep both tables. The PR1 code ignores `AccountSessionBoundary` and treats revoked rows as observation-only, so revocations stop being enforced until PR2 is redeployed. Never drop the tables or rewrite `revokedAt`.

## Query budget

Prisma statements per decision, excluding `BEGIN`/`COMMIT`. Counts only; no latency was measured.

| Path | PR1 | PR2 |
| --- | --- | --- |
| Normal authenticated request (seen < 5 min) | 1 read | 1 read |
| Shared SSR render (`cache()`) | 1 read per render | 1 read per render |
| Activity due | 1 read + 1 update | same |
| First login or lazy enrollment | 1 read + insert + audit | 1 read + owner lock + insert + audit (`REQUEST` adds 1 boundary read) |
| Token refresh with same `session_id` | as normal request | as normal request |
| Revoked session | 1 read, then allowed | 1 read, then denied; no write |
| Unseen session under pending boundary | n/a | 1 read + lock + boundary read + insert + audit, once; then 1 read |
| Exact session or LINE session | 0 | +1 read (same budget as normal) |
| List sessions | n/a | 2 bounded reads (+1 anchor on later pages) |
| Revoke one | n/a | lock + recheck + update + audit |
| Revoke all others | n/a | exact-session checks + lock + recheck + update + boundary insert + audit (if any), provider logout, boundary update |
| Sensitive recheck | n/a | 2 locking reads |

No provider request is added to ordinary resolution. Revoke-all adds one `getUser` (exact session) and one `logout` call.

## Remaining release prerequisites

1. Verify `anon` and `authenticated` grants, RLS policies and Storage bucket policies in the deployed project (blocker above).
2. In an isolated Supabase project, verify:
   - `admin.signOut(jwt, "others")` ends other sessions and keeps the current one;
   - `getUser` returns `session_not_found` for ended sessions;
   - refresh keeps `session_id`;
   - the response URL and evidence binding hold through the deployed fetch.
3. Run the manual two-browser checklist in `docs/engineering/ACCOUNT_SESSION_REVOCATION.md`.
4. Decide whether password change should switch to `admin.signOut(verifiedJwt, "others")` to get an accurate provider outcome. Today an SDK-masked 401/403 is reported as success, so no boundary is added in that case.

## Consequences

Revocation is enforced for every DEMI-mediated path and survives restarts and multiple instances (it lives in PostgreSQL). Each authorized request depends on the registry being available. Complete remote logout outside DEMI depends on the direct-access review. PR3 builds UI on the Server Actions in `src/modules/auth/transport/account-session-actions.ts`. PR4 owns retention of stale and terminal rows and boundaries.
