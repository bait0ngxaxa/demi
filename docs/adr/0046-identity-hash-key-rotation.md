# ADR-0046 — The identity hash key is replaced by wrapping the stored hashes

Accepted 2026-12-24. Builds on [ADR-0037](./0037-encrypted-national-id-for-report-export.md), [ADR-0039](./0039-account-session-registry.md) and [ADR-0040](./0040-account-session-revocation.md). It replaces the rule of ADR-0039 that the key can only be changed after multi-key reads and provider invalidation.

## Context

`IDENTITY_HASH_SECRET` keys every permanent lookup: the identity of a Person, session digests and LINE fingerprints. It could never change. With any other value a login finds nobody, adding an existing person creates a second Person, and a revoked session is unknown and is enrolled again. The last two are silent, and a typing mistake in the environment file causes them just as a rotation does.

## Decision

### 1. Wrap, do not rehash

```text
h1 = HMAC-SHA256(IDENTITY_HASH_SECRET, message)
hn = HMAC-SHA256(Kn, "demi.identity-hash.wrap.v1\0" + hex(hn-1))      n = 2, 3, …
```

K2, K3, … are in the optional `DEMI_IDENTITY_HASH_WRAP_KEYS`, written like the national-ID keyring. Without it there is one layer and every hash is what it was before. A lookup computes all layers. A rotation applies only the newest one to the stored values, because a stored hash can be wrapped without the value that it was made from.

`src/modules/identity/services/persistent-hash.ts` is the only code that computes these hashes. `AccountSession.hashVersion` stays 1: it is the version of the message format, not of the key. `LineAccountBinding.lineSubjectFingerprintKeyId` identifies the outermost key.

### 2. The database knows its keys

`IdentityHashKeyState` holds one row: the number of layers and the full chain over a fixed text. It contains no secret. `assertIdentityHashKeysMatch` compares it with the process in the transaction of every write of a freshly computed hash, under a shared lock. On a mismatch the write is refused with one sanitized report. So with wrong keys people are not found, but nothing wrong is stored and a revoked session stays out. `/api/health` reports the same comparison as `checks.identityHashKeys` and never writes.

**Known limit.** A database without the row records the keys of the first process that writes. A key that is wrong at that moment is recorded as right. The runbook therefore checks one login right after the first deploy.

`mediated-password-reset-service.ts` writes without the guard, because it only copies the fingerprint of the binding. `identity-hash-writers.test.ts` fails when any other file does.

### 3. The rotation is one offline transaction

`npm run identity:hash:rotate` runs with the new environment file while the application is stopped ([DEPLOY_VPS](../operations/DEPLOY_VPS.md) §5). It continues only when the recorded keys equal all configured layers but the last, which proves that the old keys are right and exactly one is new. It locks the row and the six tables, wraps in batches, compares the number of changed rows, records the new state and one audit event with counts, and commits everything or nothing. PostgreSQL never receives a key. `updatedAt` and `version` do not change.

`identity-hash-columns.test.ts` requires every schema column named like a hash or a fingerprint to be classified, so a new one cannot be forgotten.

## Threat model

| Event | Result |
| --- | --- |
| The old key leaks, then a rotation, then a new dump leaks | The dump cannot be searched by national ID without the new key |
| A dump that leaked together with the old key | Stays searchable for ever. A rotation protects future copies only; this is a personal-data breach |
| The server or its environment file leaks | All layers leak. Rotate after the server is clean |
| A key is mistyped, missing or in excess | Guarded writes are refused and health is 503 |
| An old layer is lost | Every lookup fails until it is restored. No layer may ever be removed |

## Alternatives not chosen

- **Rehash when a person returns.** The old key could never retire for people who do not return, every lookup would try two values, and a person added in between could exist twice.
- **Recompute from the encrypted national ID (ADR-0037).** Not every Person has a stored national ID, and the session IDs and LINE subjects of old rows are gone.
- **Hash inside PostgreSQL with `pgcrypto`.** The key would reach the database and possibly its logs.
- **Rotate while the application runs.** It needs reads under both keys and a second unique value for each row. A short stop is acceptable for one server.

## Consequences

- The keys only accumulate. Each layer costs one HMAC for each lookup.
- After the commit there is no way back except a backup, and a backup needs the number of layers that it was made with.
- After a rotation, a release older than this ADR must not run on that database: it ignores the new variable and has no guard.
- Rate-limit and throttle buckets made from an identity hash start again after a rotation.
