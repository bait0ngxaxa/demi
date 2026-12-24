# ADR-0043 — One transaction retry policy

Accepted 2026-12-24, merged in PR #138. Builds on [ADR-0041](./0041-transactional-session-authorization.md). It changes no schema, isolation level, timeout or authorization rule.

## Context

Thirteen services had their own copy of the Serializable retry loop, each with its own idea of a retryable error. Three problems followed.

- A deadlock or serialization failure of a **raw** query (`SELECT … FOR UPDATE`) reaches the code as `P2010`, not `P2034`. Most loops did not recognize it, so a normal wait on a row lock ended as an unexpected failure.
- Most loops retried **every** `P2002`. That repeats a definitive answer ("this code already exists") and hides a wrong constraint behind three attempts.
- The LINE worker invocations and the medication preference had no retry at all.

## Decision

`runSerializableTransaction` (`src/lib/db/serializable-transaction.ts`) is the only place that opens a Serializable transaction and the only Serializable retry loop. `src/lib/db/transaction-error.ts` is the only classifier. A unit test scans `src/` for both rules.

### What is retried

| Error | Retried | Reason |
| --- | --- | --- |
| `P2034` | yes | PostgreSQL aborted an ORM statement or the commit |
| `P2010` with SQLSTATE `40001` or `40P01` | yes | the same, from a raw query |
| Unknown request error with the engine text `PostgresError { code: "40P01"` | yes | how Prisma 6 reports a deadlock on an ORM statement; it has no code and no metadata |
| `P2002` on a constraint that the operation lists | yes | a lost race that a reread resolves |
| Any other `P2002`, or one without usable metadata | no | a definitive duplicate, or unknown |
| Other raw errors, `P2003`, `P2025` | no | not caused by timing |
| `ApplicationError` (validation, authorization, conflict, …) | no | a decision, not a failure |
| `P1001`, `P1017`, `P2024`, `P2028`, any other error | no | does not prove a rollback |

The last row matters most. After a lost connection the commit may have happened. Running again could apply the change twice, so these errors go to the caller. A workflow that must know the outcome reads it back, as platform-admin bootstrap, activation and Hospital contact do.

### Number of attempts

`retryLimit` counts retries. The default is 2, so at most 3 executions; 0 means exactly one. When the limit is reached the runner throws the last error object unchanged. The service maps it to its safe application error.

The runner adds no pause. The rounds and workforce services keep the backoff and jitter they already had through `retryDelayMs`. The others keep retrying at once, as before: the wait for the lock has already spread the competitors. Add a delay when measured contention needs it.

### Unique violations

A service passes `retryUniqueViolations`, a list of `{ model, fields }`. List a constraint only if the next attempt reads the committed winner **and can then give a better answer**: replay the same submission, reuse the row, take the next number, or update instead of create. If the next attempt can only confirm the duplicate, do not list it; map it to the existing error.

Lists are typed against the Prisma models, live next to the service as exported `*_UNIQUE_RACES`, and an integration test compares each entry with the unique indexes that really exist.

### What the callback must do

1. Verify the session as the first statement where ADR-0041 requires it. It then runs again on every attempt.
2. Read authority, state and versions inside the callback, never from outside.
3. Write the audit event in the same transaction, so an aborted attempt leaves none.
4. Return its result. Do not assign to outer variables: an aborted attempt would leave its value behind.
5. Call no provider, storage or queue. External effects start after the commit.
6. Never open or retry another transaction inside. A service that receives a `TransactionClient` lets transient errors pass, so that only the owner of the transaction retries.

Lock order stays as it was: actor `User`, `AccountSession`, target locks, domain rows (ADR-0041); `User`, `LineAccountBinding`, preference for LINE preferences. A retry recovers from a deadlock; it does not excuse an inconsistent order.

### Operations that never replay (`retryLimit` 0)

The person must see the conflict and decide, or a provider effect is compensated around the transaction. The limit is written at the call site.

- Service areas, Child facilities and Parent/Child OWNER invitations (ADR-0041).
- Hospital creation and bulk registration: a duplicate code is a conflict; a repeated submission is found by its nonce after the failure.
- Edits guarded by the version the person loaded: contact email, Hospital profile, health history, exercises, meals, legal drafts.
- Evidence removal, Hospital onboarding submission and platform-admin finalization: storage or the identity provider is involved right after.

### When a direct `$transaction` is right

- **Read Committed with row locks or conditional updates** (outbox claims with `SKIP LOCKED`, scheduler, weight goals, content images, account-session registry): the lock alone gives the order, and the statement after the lock must see the newest rows. Serializable would add failures without adding safety.
- **Repeatable Read** for a consistent multi-query read.
- **Hospital contact and content** keep their own Read Committed loop, because it also resolves an unconfirmed commit. They use the shared classifier.

## Choosing

1. Does a rule depend on rows that another request may change, and no single lock covers them? Use the runner.
2. Would a second run be wrong or misleading for the person? Pass 0.
3. Can a unique index lose a race that a reread resolves? List that index.
4. Does one row lock decide everything, or is it a queue? Use Read Committed directly.

## Examples

**Replay-safe.** Everything the decision depends on is read inside.

```ts
await runSerializableTransaction(database, async (tx) => {
  await assertRequiredActorSessionInTransaction(tx, actor);
  const current = await tx.hospital.findUniqueOrThrow({ where: { id } });
  // decide, write, recordAuditEvent(…, tx)
});
```

**No replay.** The loaded version decides.

```ts
return await runSerializableTransaction(database, work, 0);
// catch: isTransactionConflictError(error) → ConflictError
```

**Legitimate unique race.** The next attempt updates the row that the other request created.

```ts
await runSerializableTransaction(database, work, undefined, {
  retryUniqueViolations: [{ model: "LineMedicationReminderPreference", fields: ["userId"] }],
});
```

**Read Committed with row locks.**

```ts
await database.$transaction(async (tx) => {
  const claimed = await tx.$queryRaw`SELECT "id" … FOR UPDATE SKIP LOCKED LIMIT 10`;
  // mark as claimed
}, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
```

**Provider workflow.** Only the short local steps are transactions.

```ts
await runSerializableTransaction(database, claimInvocation); // may run again
await drainOutbox();                                         // runs once, after the commit
```

## LINE worker invocation

The signed timestamp is parsed once and never regenerated. Each attempt locks the worker row, rereads `lastInvocationAt` and accepts only a later timestamp. A competitor that committed first therefore makes the next attempt a real duplicate (409). Exhausted retries are thrown as they are and answered with 503, so the scheduler does not take them for a completed run.

## Consequences

- A wait on a row lock that ends in a serialization failure is retried in every Serializable service.
- A definitive duplicate answers after one attempt instead of three.
- Requests that overlap still end in *a* serial order, not in order of arrival. An opt-out that overlaps an opt-in may be ordered before it and answer that nothing changed.
- The match for ORM deadlocks reads engine text. Recheck it when Prisma is upgraded; `transaction-retry.integration.test.ts` fails if the shape changes.
