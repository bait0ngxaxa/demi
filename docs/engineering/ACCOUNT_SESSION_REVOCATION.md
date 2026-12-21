# Account session revocation: coverage, verification and PR3 handoff

The decision record is [ADR-0040](../adr/0040-account-session-revocation.md). This page is operational evidence only. It does not authorize or disable any flow.

## Authorization coverage matrix

| Entry point | Identity source | Existing decision | Session evidence | Enforcement location | Failure behaviour | Regression tests |
| --- | --- | --- | --- | --- | --- | --- |
| Password login (`loginAction` → `authenticateWithPassword`) | `signInWithPassword` + `getUser` (actor client, `LOGIN`) | expected subject, `ACTIVE`, recovery exclusions | bearer of the 200 `GET /auth/v1/user` | `resolveCurrentActorAccess` → `authorizeSession` | registry outage → `AUTH_INFRASTRUCTURE_FAILURE`; may enroll under a pending boundary | `actor-provider.test.ts`, `authentication-service.test.ts` |
| SSR render with cookies (layout, pages, page contexts) | `getRequestApplicationActor` (one resolution per render) | same | same | same | revoked → `UNAUTHENTICATED` → `/login`; outage → error boundary | `request-application-actor.test.ts`, `family-scoped-sharing.integration.test.ts` |
| Access-token refresh (`getUser` refreshes near expiry) | refreshed bearer, same `session_id` | same | renewed bearer | same | same digest, so still revoked | `actor-provider.test.ts` (renewed bearer); registry keyed by `session_id` |
| Server Actions | `getProtectedApplicationActor` (fresh) | same, plus domain checks | same | same | `UnauthenticatedError` | `request-application-actor.test.ts` |
| Route Handlers (`/api/v1/*`, evidence, slips, content images) | `getProtectedApplicationActor` | same | same | same | 401 or controlled error | same resolver |
| Exact-session operations (LINE disconnect, recovery prepare, release) | `getLiveExactSession`: getSession transport → getClaims(jwt) → getUser(jwt) | `ACTIVE`, recovery exclusions | verified claims `session_id` | after the owner check | `UNAUTHENTICATED`; outage → `INFRASTRUCTURE` | `exact-session-service.test.ts` |
| LINE account APIs (`/api/line/account/*`) | `getCurrentLineSession`: getClaims + getUser subject match | DEMI mapping | claims `session_id` | after the mapping | `UNAUTHENTICATED` / `INFRASTRUCTURE` | `line-session-service.test.ts` |
| LINE link and unlink transactions | `CurrentLineSession` | `User FOR UPDATE`, intent | `accountSessionHash` | `assertAccountSessionAllowedInTransaction` (owner lock held) | rolls back with `UNAUTHENTICATED` | helper covered in `account-session-revocation.integration.test.ts` |
| Workspace, hospital and family context switches | route and service selection on the same actor | membership, grant and relationship checks | ordinary actor | ordinary actor | denied like any request | `family-scoped-sharing.integration.test.ts` |
| Legal acceptance pages and actions | ordinary actor | legal gates | ordinary actor | ordinary actor | denied | ordinary resolver |
| Password change | ordinary actor + `updateAuthenticatedPassword` | verifier isolation, fence | bound digest captured before the provider call | `reconcileAccountSessionsAfterPasswordChange` | registry failure → `otherSessionsRevoked: false` | `password-change-service.test.ts`, integration |
| Mediated and LINE credential reset | capability, not a session | existing reset rules | n/a | `revokeAllAccountSessionsInTransaction` in the `authSubject` switch | rolls back with the switch | integration |
| Local logout | cookie client | n/a | n/a | unchanged `signOut({ scope: "local" })` | works during a database outage | `authentication-service.test.ts` |
| Direct Supabase resource access | user JWT | PostgREST, Storage, Realtime policy | none | **not covered** | release blocker (ADR-0040) | manual |

## Manual verification checklist (isolated Supabase project only)

Never use production or shared data. Record each result with its date, project ref and commit.

1. Sign in on browser A and on browser B with the same account. Each appears once in `listMyAccountSessionsAction()`, and only on its own browser is the entry `isCurrent`.
2. On A, revoke B by its `id`. B's next page load redirects to `/login`. Copy B's access token before the revocation and replay it to a protected Route Handler: denied.
3. Expire B's access token. The refresh at the provider succeeds, but the next DEMI request is still denied.
4. Sign in on a third browser C. On A, run `revokeAllOtherMyAccountSessionsAction()`. Expect `providerInvalidation: "CONFIRMED"`. C is denied. Raw `GET /auth/v1/user` with C's token returns `session_not_found`. A still works.
5. Predeployment session: deploy PR1, sign in on D, then deploy PR2 without visiting D. Run revoke-all from A, then open D: denied. Block the provider call (for example with a network rule) and repeat: `FAILED`, D still denied, a new password login works.
6. Change the password on A. B and C are denied, and A stays signed in. The success message appears only when both the provider and the registry confirm.
7. Complete a mediated reset for the account. Every previous browser is denied, and the new password logs in.
8. Direct access: with a revoked session's JWT and the anon key, call PostgREST for every public table, Storage buckets and Realtime channels. Record the effective `anon` and `authenticated` grants (`has_table_privilege`), the RLS policies and the bucket policies.
9. Through the deployed fetch, confirm the request evidence: the URL of the `GET /auth/v1/user` response equals `NEXT_PUBLIC_SUPABASE_URL/auth/v1/user` and is not redirected.
10. Confirm that the browser roles have no grant on `AccountSession` or `AccountSessionBoundary`.

## PR3 backend contract

Server Actions live in `src/modules/auth/transport/account-session-actions.ts`. Each one resolves the actor freshly and accepts no account id.

```ts
listMyAccountSessionsAction(cursor?: string): Promise<AccountSessionActionResult<AccountSessionPage>>
revokeMyAccountSessionAction(accountSessionId: string): Promise<AccountSessionActionResult<{ status: "REVOKED" | "NOT_ACTIVE" | "CURRENT_SESSION" }>>
revokeAllOtherMyAccountSessionsAction(): Promise<AccountSessionActionResult<{ revokedCount: number; providerInvalidation: "CONFIRMED" | "FAILED" }>>

type AccountSessionActionResult<T> =
  | { status: "SUCCESS"; data: T }
  | { status: "ERROR"; code: "UNAUTHENTICATED" | "FORBIDDEN" | "INVALID_INPUT" | "UNAVAILABLE" };
```

Example page:

```json
{
  "sessions": [
    { "id": "5b0f…", "deviceType": "DESKTOP", "browserName": "Chrome", "osName": "Windows", "clientType": "WEB",
      "firstObservedAt": "2026-12-21T02:10:00.000Z", "lastObservedAt": "2026-12-22T08:00:00.000Z", "isCurrent": true },
    { "id": "9c41…", "deviceType": "MOBILE", "browserName": "Unknown", "osName": "iOS", "clientType": "LINE_IN_APP",
      "firstObservedAt": "2026-12-20T11:00:00.000Z", "lastObservedAt": "2026-12-20T11:05:00.000Z", "isCurrent": false }
  ],
  "nextCursor": null
}
```

UI copy rules for PR3:

- Say "first seen by DEMI" and "last activity seen", never "signed in at" or "online".
- `NOT_ACTIVE` means the session is already gone; refresh the list.
- `UNAVAILABLE` is temporary; never show it as signed out.
- `providerInvalidation: "FAILED"` means DEMI already blocks the other devices, but the provider step must be retried. Offer a retry.
- `UNAUTHENTICATED` means this device itself was signed out; send the User to login.
- Server Components may call `listMyAccountSessions(await getRequestApplicationActor())`. The page that PR3 creates must revalidate itself after a mutation.
