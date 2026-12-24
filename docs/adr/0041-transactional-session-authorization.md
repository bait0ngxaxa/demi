# ADR-0041 — Transactional session authorization for sensitive domain mutations

Accepted 2026-12-22, merged in PR #133. Resolves the Tier 2 half of review finding F-07 recorded in [ADR-0040](./0040-account-session-revocation.md). ADR-0039 and ADR-0040 stay in force; no schema, generation, provider or UI change.

## Context

ADR-0040 checks the account session registry when a request resolves its actor. A Tier 2 mutation (one that grants or removes authority over another account or organisation) then ran in its own transaction without looking at the session again. A revocation that committed between the two did not stop that one mutation.

## Decision

Every Tier 2 mutation that a signed-in User performs calls `assertRequiredActorSessionInTransaction(tx, actor)` as the **first statement of its own transaction**, before any domain read or lock.

- If the revocation commits first, the mutation is rolled back and writes nothing, including no success audit event.
- If the mutation takes its locks first, the revocation waits until it commits or rolls back. The revocation does not undo a mutation that already committed.

### Identity: the actor object itself

`getProtectedApplicationActor` binds the verified session digest to the actor object it returns, in a module-private `WeakMap` (ADR-0040). Nothing else identifies the session:

- The digest is not a field of `ActorContext`, so it cannot be serialized, sent by a form or put in a URL.
- A copied (`{ ...actor }`), deserialized or hand-built actor has no digest. The helper rejects it with `UNAUTHENTICATED` before any query. The earlier optional helper, which let such actors through, is removed.
- The digest must match an `AccountSession` row of **that** User, with hash version 1 and `revokedAt IS NULL`.

**Rule for callers:** pass the resolved actor by reference from the entry point to the transaction. Do not rebuild it from ids.

### Work without a browser session

There is no `skipSessionCheck`-style flag. Work that no session authorizes has its own server-only entry point and never calls the helper:

| Path | Authority |
| --- | --- |
| Activation, mediated reset and LINE recovery completion | single-use capability |
| Hospital onboarding submission | public form, rate limit |
| Break-glass platform administrator and password-change reconciliation commands | operator with server access |
| Post-commit provider steps of a takeover lock or caregiver-credential reset | continuation of a mutation that was authorized and committed |

The last row matters: skipping that step because the session ended meanwhile would leave the locked account with live provider sessions.

### What the helper checks

1. Lock the actor's `User` row `FOR SHARE`.
2. Lock the actor's `AccountSession` row `FOR SHARE`; reject a missing, foreign, revoked or unsupported row (`UNAUTHENTICATED`).
3. Read the account's eligibility: `ACTIVE`, no unsettled password change (2-minute settlement window unchanged), no claimed credential reset or recovery. Otherwise `FORBIDDEN`. An integration test compares this statement with actor resolution for every condition.

It authorizes the session, not the operation. Each service still re-reads the actor's role, membership, relationship and hospital scope from the database inside the same transaction, as before.

### Transaction policy

- Services keep their isolation level: Serializable everywhere except `rejectHospitalOnboarding`, which is Read Committed. There the row lock alone gives the ordering.
- Each retry runs the whole callback again, so the session, the account and the domain authority are evaluated afresh. `UNAUTHENTICATED` and `FORBIDDEN` are never retried.
- A serialization failure or deadlock on the raw row locks arrives from Prisma as `P2010` and passes the helper unchanged. The shared classifier of [ADR-0043](./0043-transaction-retry-policy.md) recognizes it, so every runner retries it or maps it to `CONFLICT`.
- A multi-transaction import (`provisionWorkforceBulk`) checks in every transaction. After a revocation it stops at the next row; rows already committed stay committed and keep their receipts.
- No provider request runs while the locks are held. External effects start after the commit.

### Lock order

actor `User` (SHARE) → actor `AccountSession` (SHARE) → target credential advisory lock, where one is used → domain rows and target `User` rows.

| Situation | Result |
| --- | --- |
| Two mutations by the same or different actors | SHARE locks do not conflict with each other. |
| Mutation against revoke-one, revoke-all-others, sign-out or password-change reconciliation of the actor | These take the owner's `User` row `FOR NO KEY UPDATE` first, so the two are serialized on one row, in one order. |
| Two owners demoting or suspending each other | Memberships are not locked by the helper. Serializable conflict detection lets one commit; the other retries, re-reads its authority and is denied. |
| Actor and target are the same User | The takeover lock refuses it. The caregiver-credential lock applies only to caregiver-invited identities, which are suspended before they can hold an operator role. Record deletion accepts only accounts that were never activated. If a transaction did write its own actor's row, it would upgrade a lock that it already holds. |
| Actor A targets User B while B targets A, both writing the target's `User` row | Not reachable today: only owners and administrators act, and neither can be the target of an operation that writes `User` in a session transaction. If a future operation allows it, PostgreSQL ends one side with a deadlock error, which is retried and re-authorized or reported as `CONFLICT`. |
| Activity refresh (`lastSeenAt`, at most every 5 minutes) of the acting session | Waits for the mutation, or the mutation waits for it. |

### Errors

| Condition | Error |
| --- | --- |
| No binding, wrong owner, missing, revoked or unsupported session | `UNAUTHENTICATED` |
| Account suspended or quarantined; insufficient domain authority | `FORBIDDEN` |
| Stale version or serialization conflict | `CONFLICT` |
| Registry not readable | `INFRASTRUCTURE` (the mutation is refused) |

Existing Thai copy is unchanged. Three action mappers that reported `UNAUTHENTICATED` as a temporary failure now use their existing "not authorized" result.

## Coverage

The entry points, their session requirement and their evidence are listed in [SENSITIVE_MUTATION_AUTHORIZATION.md](../engineering/SENSITIVE_MUTATION_AUTHORIZATION.md).

## Query budget

Provider HTTP requests added: 0. Per transaction, not per affected row:

| Family | Session statements before | After |
| --- | --- | --- |
| User management, workforce, membership, OSM, governance, service areas, family, assignment | 0 | 3 (two row-locking reads by unique key, one keyed eligibility read) |
| Mediated reset issuance, suspected-takeover lock (Tier 1) | 2 | 3 |
| Bulk import of *n* rows | 0 | 3 for the batch transaction and 3 for each row transaction |

Read-only pages, previews and lists take no session lock.

## Limitations

- **Operations that never retry** (service areas, child facilities, parent invitations, hospital creation and bulk registration) report a revocation that commits while they wait as `CONFLICT`, not `UNAUTHENTICATED`. Nothing is written, and the next request is `UNAUTHENTICATED`. A concurrent activity refresh of the same session can cause the same retryable `CONFLICT`.
- **Long transactions:** bulk OSM assignment may run up to 60 s and a workforce release up to 20 s. A revocation of that actor waits meanwhile and may reach its own 5 s timeout; it then reports a temporary failure and must be repeated.
- **Activation compensation:** if issuing a link succeeds but local sign-out fails, `revokeIssuedWorkforceActivation` withdraws the link. If the session was revoked in between, the withdrawal is refused and the existing "contact the administrator" message is shown. The link expires by itself.
- **Tier 3** (health data, evidence, appointments, follow-ups, reports, content) still authorizes at request entry only. So do patient provisioning, patient activation issuance and care-relationship end or reopen, which were not on the Tier 2 list. Extending the check to them needs its own decision.
- Direct Supabase access with a revoked session's JWT is outside this ADR and remains the F-08 release blocker.

## Guidance for new mutations

1. Resolve the actor with `getProtectedApplicationActor` and pass that object on.
2. Make `assertRequiredActorSessionInTransaction(tx, actor)` the first statement of the transaction.
3. Re-read domain authority in the same transaction, then lock targets, then write and audit.
4. Start provider requests after the commit.
5. If no session authorizes the work, write a separate server-only entry point that names its authority.
6. Add the entry point to the table in `sensitive-session-authorization.integration.test.ts`.

## Rollout and rollback

No migration, environment variable, dependency or worker. Deploy as usual. Rolling back the application restores the one-request window described in the context; no data needs repair.
