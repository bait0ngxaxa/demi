# ADR-0039 — Observe verified account sessions

Accepted 2026-12-21, merged in PR #131. Supabase authenticates. DEMI owns observations and future application revocation.

## Discovery from source

- The auth login action calls authenticateWithPassword (national ID to alias, throttle, password grant, expected subject check). Local sign-out clears the current provider session. Proxy getClaims maintains SSR cookies. resolveCurrentActorAccess uses getUser and unique User.authSubject, active status and recovery exclusions. Only AUTHORIZED yields a mapped User UUID. Layout/page render cache shares this resolution. Actions and handlers resolve fresh. By-ID lookups and settings, legal, role, hospital and family selections supply no new session evidence.
- Exact-session operations capture getSession for transport, verify getClaims and getUser on that token, restrict issuer/audience/expiry and reread eligibility. Writable cookies, blocked token exchange and a ten-second deadline make this unsuitable for rendering. LINE additionally binds a separate HMAC to a session. ADR-0035 retires the MINI workflow in Phase 17J3B. Workspace LIFF, proof, recovery handoffs and bindings never establish DEMI access.
- Account security verifies passwords with isolated clients and local cleanup, and uses others sign-out after password change. Administrative password updates, recovery/reset and workforce activation capabilities are outside ordinary actor login. Never observe the shared client factory or verifier sessions.
- Manifest ranges ^0.12.4 SSR and ^2.112.3 supabase-js resolve to these versions with auth-js 2.112.3. GoTrueClient loads and may refresh near-expiry storage before GET /user. The actor transport accepts only a direct HTTP 200 from the configured GET /auth/v1/user URL, using its effective Authorization header. Require the same final URL and no redirect. Each getUser result binds its own observation to one successful bearer. Missing, overlapping or ambiguous evidence cannot register. The provider authenticates this exact token, as in the SDK's symmetric getClaims fallback. Only after successful getUser and canonical mapping does the private observer parse its payload, validate issuer, audience, expiry, session UUID and matching subject, then discard it. No cookie payload is used as identity evidence.
- Calling getClaims on the shared client could repeat getUser, turn session_not_found into removal and notify SIGNED_OUT. Observation now has no SDK calls or provider timeout. Primary failures and cleanup remain authoritative. In controlled HS256 HTTP tests login costs one password grant and one user GET, ordinary resolution one user GET and refresh one refresh grant plus one user GET. Each previously incurred a second user GET. Observation adds zero provider requests regardless of JWKS. Proxy and stricter exact-session calls are separate. Awaited Prisma work still incurs pool, lock and query latency under existing database settings. No separate registry deadline.

## Provider evidence

[Sessions](https://supabase.com/docs/guides/auth/sessions), [claims](https://supabase.com/docs/reference/javascript/auth-getclaims) and [sign-out](https://supabase.com/docs/reference/javascript/auth-signout) describe session_id, rotating refresh tokens with reuse exceptions, optional inactivity and lifetime limits evaluated on refresh, and local, others and global scopes. Issued JWTs can survive logout until expiry. No arbitrary session-ID revoke or account session inventory method found in installed Auth client/admin interfaces. No live test here. Verify actual project policies, refresh continuity, signing mode, liveness and logout propagation in isolated provider tests before enforcement.

## Decision

Use HMAC-SHA256 over DEMI_ACCOUNT_SESSION_V1 plus canonical session UUID with the existing persistent IDENTITY_HASH_SECRET. The app signing key can rotate freely and is unsuitable for persistent witnesses. A globally unique digest binds one immutable User owner to an internal UUID, independent of subject changes, device, tab and context. Capture bounded presentation families only. No IP, raw identifiers, tokens or UA in persistence or logs. Leave sign-in unknown. Record initial source through transactional AuditEvent only.

PR1 reports sanitized integrity or availability failures and retries on later access without changing authorization. Neither recent activity nor absence of revocation proves online status or provider validity. Closed browsers, expiration and provider cleanup can leave stale rows.

PR2 must independently fail closed on missing evidence, inconsistent ownership, unavailable checks or revocation at every protected boundary including exact-session, LINE, legal/password and fresh mutation paths. Serialize enrollment and account-wide revocation per owner, conditionally mark owned rows once, excluding the verified current digest for others. Recheck inside sensitive transactions. Cover unseen predeployment sessions with a provider-wide cutoff or verified invalidation before promising complete coverage. Reconcile password/reset events and separately track provider refresh invalidation, retry partial failures without clearing local denial. Review direct Auth, REST, Storage (including issued patient evidence signed URLs), Realtime and any external consumers. Uncovered access blocks remote logout release.

Do not rotate persistent keys in place. Before rotation deploy multi-key reads everywhere, lock across versions, deny on any revoked match or missing required key, migrate on verified presentation and retain old keys and witnesses until provider reuse and outstanding JWTs are impossible. Digests cannot be rehashed offline. Otherwise require confirmed provider invalidation and JWT expiry first. Define privacy retention for stale observations and audit separately in PR4. No scheduled deletion.

> Amended 2026-12-24 by [ADR-0046](./0046-identity-hash-key-rotation.md), which replaces the paragraph above for the key. Digests cannot be recomputed offline, but they can be wrapped with a new outer key. The rotation wraps every `sessionHash`, revoked rows included, in one transaction, so a revoked session stays refused without provider invalidation. `IDENTITY_HASH_SECRET` itself still never changes and must be the same in every instance.

## Rollout and query budget

Keep IDENTITY_HASH_SECRET stable across instances. Use existing npm ci, prisma:generate, build and prisma:migrate:deploy pipeline. Apply migration 20261221100000 before serving new code. Check that the trusted Prisma role owns the table under the existing RLS convention and that browser roles have no effective grants or policies. Observation needs SELECT, INSERT and conditional UPDATE plus audit insertion. No DELETE is used. No configuration, backfill, new service or seed. Roll back application code only and retain the additive schema. Existing audit and session references block hard deletion.

Expected additional Prisma operations per authorized actor resolution, excluding transaction control and retries (not a latency benchmark)

| Path | Reads | Write statements |
| --- | ---: | --- |
| Login or existing cookie first observed | 1 | Registry INSERT RETURNING and audit INSERT in one transaction |
| Seen under five minutes or revoked | 1 | 0 |
| Due at five minutes | 1 | 1 guarded UPDATE |
| Concurrent first insert loser | 2 | 1 attempted INSERT ON CONFLICT DO NOTHING, plus guarded UPDATE only if due |

Each process pays its own reads and competing due requests each issue SQL even when only one updates. Render components sharing getRequestApplicationActor pay once. Independent fresh resolutions pay separately. Exact-session-only and LINE-only operations without ordinary actor resolution do not touch activity. No general online presence or exhaustive activity guarantee.

Local PostgreSQL proves migration, uniqueness, FK, terminal preservation and audit count under contention. SDK tests use simulated HTTP, including rotation with stable session identity. Confirm effective deployed role grants, custom domain issuer, actual SDK endpoint and response URL through the deployed fetch implementation, logout propagation, session limits and operational latency in an isolated provider environment before PR2. Monitor sanitized observation failures since unavailable tracking can leave gaps.

## Verification boundaries

The PostgreSQL 17 Compose init fixture runs only on disposable cluster creation. It creates NOLOGIN browser roles and simulates SELECT, INSERT, UPDATE and DELETE grants specifically at AccountSession creation, before the migration revokes them. The test requires the grant marker, both roles, no effective privileges, no PUBLIC ACL or policies, and enabled RLS. Each operation against the seeded table runs in its own transaction under SET LOCAL ROLE and must fail with table permission error 42501. Trusted operations run as the fixture table owner. Check actual Supabase ownership and grants separately.

The family integration fixture uses the installed SSR SDK with synthetic HTTP and cookie storage plus real PostgreSQL. One PATIENT/HOSPITAL/CAREGIVER account moves between personal and work routes, two direct owner hospital contact contexts, an accepted family relationship and self. These are route and service selections, not auth grants. Every resolution must observe the same digest, one row and one registration event. A separate login with a different session UUID must add a second row and event. No browser E2E or live provider behavior is inferred.
