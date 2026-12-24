# ADR-0042 — Account session retention, maintenance and persistent provider warning

Accepted 2026-12-22, merged in PR #135. PR4 of Account Session & Device Management. Builds on [ADR-0039](./0039-account-session-registry.md), [ADR-0040](./0040-account-session-revocation.md) and [ADR-0041](./0041-transactional-session-authorization.md). It changes no authorization decision.

## Context

The registry only grew: unused devices stayed in one long list, revoked rows kept device metadata forever, and the warning about an unconfirmed provider sign-out disappeared on reload.

## Lifecycle, as implemented

| Event | `AccountSession` | `User.accountSessionGeneration` / `AccountSessionBoundary` |
| --- | --- | --- |
| Password login | inserted as `LOGIN`; inserted **already revoked** when the generation rose after the login captured it | generation read before the grant, compared under the owner lock |
| Ordinary request, exact session, LINE session | read by digest; an **unknown digest is enrolled**, or inserted revoked while a boundary is pending | pending boundary read only when the digest is unknown |
| Repeated use, including after a token refresh | same `session_id`, same row; `lastSeenAt` at most every 5 minutes, only while unrevoked | — |
| Revoke one | `revokedAt` once; **no provider call exists for it** | — |
| Revoke all others | every other row revoked | generation + 1 and a pending boundary; closed by a `CONFIRMED` provider answer up to that generation |
| Password change, manual password reconciliation | others (or all) revoked | generation + 1 and a pending boundary, closed the same way; reconciliation makes no provider call |
| Credential reset | all revoked | generation + 1, no boundary |
| Ordinary logout | own row `SIGNED_OUT` | — |
| Unsettled password change | unchanged; the account is quarantined by its own `User` columns | — |
| Deleting a user record | refused when any session or boundary exists | same |

`lastSeenAt` is evidence that DEMI saw a session. It is not proof of presence, logout, expiry or provider validity.

## Provider facts

[Supabase sessions](https://supabase.com/docs/guides/auth/sessions) last indefinitely by default and refresh tokens do not expire. Time-box and inactivity limits are optional project settings, checked at the next refresh. DEMI neither sets nor verifies them, so it assumes **no** finite provider session lifetime. The access-token expiry says nothing about the session.

## Decision

Periods and cutoffs live only in `src/modules/auth/domain/account-session-retention.ts`: three constants, equal today, that can change separately. A cutoff is the current UTC instant minus 90 × 24 hours. Only a strictly earlier instant is past it; a value equal to the cutoff is still inside the period.

| Record | Rule | Result |
| --- | --- | --- |
| Unrevoked, `lastSeenAt >= cutoff` | recent | listed under อุปกรณ์อื่น |
| Unrevoked, `lastSeenAt < cutoff` | stale | listed under อุปกรณ์ที่ไม่ได้ใช้งานมานาน; still works, still revocable, never revoked or deleted for its age |
| The current session | always "this device" | own section, whatever its `lastSeenAt` |
| Revoked, `revokedAt < cutoff` | minimize | `deviceType`, `browserName`, `osName`, `clientType` become `UNKNOWN`/`Unknown`; the row stays |
| Pending boundary | no age limit | kept until a provider confirmation |
| Confirmed boundary, `providerConfirmedAt < cutoff` | delete | row removed; the owner generation is untouched |
| Audit events | existing policy | untouched |

### Stale sessions are not revoked

Inactivity proves nothing about the provider session, and revoking would be a new idle timeout. The next verified request updates `lastSeenAt` through the existing observation, and the device is recent again.

### Revoked rows are kept forever

An unknown digest on an ordinary request is enrolled as a new session when no boundary is pending. A singly revoked session was never ended at the provider, so it can still refresh with the same `session_id`. Deleting its row would therefore admit it again (`account-session-retention.integration.test.ts` shows this). No finite provider lifetime is guaranteed, so no age makes deletion safe. The row is itself the durable evidence; a tombstone table would be a second source of truth.

Kept: id, owner, digest, hash version, `firstSeenAt`, `lastSeenAt`, `signedInAt`, `revokedAt`, `revokeReason`, `createdAt`. Audit events refer to the id. `updatedAt` changes once, when the row is minimized. No code reads the device fields of a revoked row.

### Confirmed boundaries can be deleted

Every reader and writer of the table was checked:

1. Enrollment and the provider warning read only rows with `providerConfirmedAt IS NULL`.
2. A confirmation updates only such rows, so a confirmed row never changes again and never becomes pending.
3. Ordering uses `User.accountSessionGeneration`, never `MAX(boundary.generation)`. It only increases, so a deleted generation is not allocated again and a login older than the revocation is still refused.
4. Password-change quarantine uses `User` columns only.
5. No foreign key or audit event refers to a boundary id. Audit metadata carries the generation number itself.
6. User-record deletion requires no sessions as well. An account with a boundary once had a session, and session rows are never deleted.

One thing is lost: the row was the only record of *when* the provider confirmed. No rule or screen uses it, and it is not an audit event.

### Provider warning

The source of truth is one fact that already existed: **the account has a pending boundary**. The same query decides enrollment (`hasPendingRevocationBoundary`), so there is no new column, cookie or browser storage. `listMyAccountSessions` returns it as `providerConfirmationPending`, scoped to the verified actor.

- Any number of pending generations gives one warning. A confirmation for generation G closes only generations up to G, so a newer pending one keeps it.
- Pending covers in progress, refused, unanswered, interrupted and confirmed-but-not-stored. DEMI does not store which one, so the text says that the confirmation has not arrived. It claims neither failure nor success.
- A sign-out of all others answers two separate things: `providerInvalidation`, the provider's answer to that operation, and `accountProviderConfirmation`, the state of the whole account, read from the boundaries after the operation settled. Overlapping operations settle in any order, so neither follows from the other: an older confirmation can leave a newer boundary pending, and a newer one can already have confirmed the generation of an operation that failed.
- `accountProviderConfirmation` is `SETTLED`, `PENDING` or `UNKNOWN`. `UNKNOWN` means that the read failed after the revocation committed. The page then says that DEMI denies the devices and that the state could not be checked; it claims neither success nor provider failure.
- On the page, an answer applies only while no newer first page has arrived. After that, the page's own read wins in both directions. The success message is shown only while the account's state is `SETTLED`.
- If the lookup of the page itself fails, the page is unavailable, or keeps the previous list and warning. It never shows a confirmed state.
- A password change and a manual reconciliation leave the same kind of boundary, so they show the same warning. The boundary of a manual reconciliation always needs this retry, or a later confirmed operation.
- Opening the page changes nothing. A retry is an explicit, newly confirmed "sign out all others" with the existing `expectedCurrentSessionId` check.

### Stale list paging

One keyset order (`lastSeenAt DESC, id DESC`) covers both groups, so every recent session precedes the first stale one and paging does not depend on the cutoff. The server computes `staleBefore`; the client keeps the value of the first page while that list is extended, and drops late answers by list generation and identity as before. A session observed again while the list is being paged moves to the top, and a refresh shows it there.

### Maintenance

`runAccountSessionMaintenance`, called only by `npm run account:sessions:cleanup`. It is never called by a request, a login or Next.js.

- Dry run by default; `--apply` writes.
- Keyset batches: 500 records, 20 batches per step; at most 1,000 and 200.
- Each write is one autocommitted statement that rechecks eligibility under the row lock with `FOR UPDATE SKIP LOCKED`. It takes no owner lock: application transactions lock only unrevoked sessions and pending boundaries, so the lock order of ADR-0040 is unaffected.
- Overlapping runs skip each other's rows. A killed run loses at most one uncommitted statement. A repeated run finds nothing, because eligibility itself excludes finished records.
- It writes no audit event: no access or account state changes, and the aggregate output goes to the operator's journal.

Runbook: [ACCOUNT_SESSION_MAINTENANCE.md](../operations/ACCOUNT_SESSION_MAINTENANCE.md).

## Database

Migration `20261224100000_account_session_retention` adds one partial index, `AccountSession_revoked_metadata_idx (revokedAt, id)`, holding only revoked rows that still have device metadata. Minimized rows leave it, so a run does not scan the retained evidence. A test reads the plan of the real query on 20,000 rows. The per-account boundary lookup uses the existing `(userId, providerConfirmedAt)` index.

No index was added for the global boundary cleanup. `LIMIT` does not bound what that query reads: every batch scans the whole table and sorts what is eligible. It was measured on 2026-12-22 with `EXPLAIN (ANALYZE, BUFFERS)` on the disposable PostgreSQL 17, after `VACUUM (ANALYZE)`, with 2,000 owners, 5% pending rows, rows in random order and groups of equal confirmation times (best of four runs, warm cache):

| Rows | Eligible | Batch | Current schema | With the candidate index |
| ---: | --- | --- | --- | --- |
| 20,000 | none | first | Seq Scan, 20,000 rows, 206 buffers, 2.6 ms | Index Only Scan, 0 rows, 2 buffers, < 0.1 ms |
| 20,000 | 80% | first / next | Seq Scan, 20,000 rows, top-N sort, 206 buffers, 5.1 / 5.1 ms | 501 rows, 5 buffers, 0.1 / 0.2 ms |
| 100,000 | none | first | Seq Scan, 100,000 rows, 1,030 buffers, 12.5 ms | 0 rows, 3 buffers, < 0.1 ms |
| 100,000 | 1% | first / next | Seq Scan, 100,000 rows, sort, 1,030 buffers, 13.1 / 13.8 ms | 501 rows, 6 buffers, 0.1 / 0.1 ms |
| 100,000 | 80% | first / next | parallel Seq Scan, 100,000 rows, top-N sort, 1,075 buffers, 19.0 / 19.5 ms | 501 rows, 6 buffers, 0.1 / 0.1 ms |
| 100,000 | — | pending count | Seq Scan, 100,000 rows, 1,030 buffers, 4.7–5.2 ms | not applicable |

The candidate was a partial index on `("providerConfirmedAt", "id") WHERE "providerConfirmedAt" IS NOT NULL`. It is much faster in relative terms and removes the repeated scan, but it saves milliseconds in a daily job: a full default run of 20 batches over 100,000 rows spends about 0.4 s in these reads. The index would take almost half the table's size and add a write to every confirmation. The table grows by one row per account-wide sign-out or password change and is trimmed to 90 days, so 100,000 rows is already far above the expected size.

The cost grows with rows × batches. Reconsider the index when the reported `durationMs` reaches several seconds, or when the table holds about a million rows; adding it later is a purely additive migration.

| Path | Added statements |
| --- | --- |
| Ordinary request, login, exact session, LINE | 0 |
| Device list, any page | +1 indexed `LIMIT 1` read (3 on a first page, 4 on a cursor page) |
| Revoke all others | +1 indexed `LIMIT 1` read after the provider answered, outside any transaction or lock |
| Revoke one, password change | 0, apart from the revalidated page |

## Rollout and rollback

Apply the migration, then deploy. No environment variable, backfill or dependency. The index is additive, and older code ignores it.

**Minimized metadata and deleted boundaries come back only from an authorized backup.** Reverting the application does not restore them. Older code runs correctly without either, but shows one list and loses the warning on reload. Stop the timer before rolling back: the older release has no such command.

## Consequences

Revocation evidence grows with the number of sessions ever revoked, about one narrow row each. Deleting it would first need a verified, enforced maximum provider session lifetime, or a confirmed provider sign-out of that very session. The live checks in the [release checklist](../engineering/ACCOUNT_SESSION_RELEASE_CHECKLIST.md) stay open; nothing here is live-provider evidence.
