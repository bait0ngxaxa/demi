# Account session revocation: coverage, verification and PR3 handoff

The decision record is [ADR-0040](../adr/0040-account-session-revocation.md). This page is operational evidence only. It does not authorize or disable any flow.

## Authorization coverage matrix

| Entry point | Identity source | Existing decision | Session evidence | Enforcement location | Failure behaviour | Regression tests |
| --- | --- | --- | --- | --- | --- | --- |
| Password login (`loginAction` → `authenticateWithPassword`) | `signInWithPassword` + `getUser` (actor client, `LOGIN`) | expected subject, `ACTIVE`, recovery exclusions | bearer of the 200 `GET /auth/v1/user`; owner generation captured before the grant | `resolveCurrentActorAccess` → `authorizeSession` (generation compared under the owner lock) | stale login → terminal witness, local sign-out of the new session, retry message; outage → `AUTH_INFRASTRUCTURE_FAILURE` | `actor-provider.test.ts`, `authentication-service.test.ts`, revocation integration (ordering) |
| SSR render with cookies (layout, pages, page contexts) | `getRequestApplicationActor` (one resolution per render) | same | same | same | revoked → `UNAUTHENTICATED` → `/login`; outage → error boundary | `request-application-actor.test.ts`, `family-scoped-sharing.integration.test.ts` |
| Access-token refresh (`getUser` refreshes near expiry) | refreshed bearer, same `session_id` | same | renewed bearer | same | same digest, so still revoked | `actor-provider.test.ts` (renewed bearer); registry keyed by `session_id` |
| Server Actions | `getProtectedApplicationActor` (fresh) | same, plus domain checks | same | same | `UnauthenticatedError` | `request-application-actor.test.ts` |
| Route Handlers (`/api/v1/*`, evidence, slips, content images) | `getProtectedApplicationActor` | same | same | same | 401 or controlled error | same resolver |
| Exact-session operations (LINE disconnect, recovery prepare, release) | `getLiveExactSession`: getSession transport → getClaims(jwt) → getUser(jwt) | `ACTIVE`, recovery exclusions | verified claims `session_id` | after the owner check | `UNAUTHENTICATED`; outage → `INFRASTRUCTURE` | `exact-session-service.test.ts` |
| LINE account APIs (`/api/line/account/*`) | `getCurrentLineSession`: one captured JWT → `getClaims(jwt)` + `getUser(jwt)`, subject match | DEMI mapping; issuer, audience, expiry, session UUID | claims `session_id` of that JWT | after the mapping | `UNAUTHENTICATED` / `INFRASTRUCTURE` | `line-session-service.test.ts` |
| LINE link and unlink transactions | `CurrentLineSession` | `User FOR UPDATE`, intent | `accountSessionHash` | `assertAccountSessionAllowedInTransaction` (owner lock held) | rolls back with `UNAUTHENTICATED` | helper covered in `account-session-revocation.integration.test.ts` |
| Workspace, hospital and family context switches | route and service selection on the same actor | membership, grant and relationship checks | ordinary actor | ordinary actor | denied like any request | `family-scoped-sharing.integration.test.ts` |
| Legal acceptance pages and actions | ordinary actor | legal gates | ordinary actor | ordinary actor | denied | ordinary resolver |
| Password change | ordinary actor + exact session (same digest) before the provider call | verifier isolation, fence | exact-session JWT | exact session before; `reconcileAccountSessionsAfterPasswordChangeInTransaction` inside the finalization transaction that clears the operation (F-09) | see ADR-0040 failure matrix; unsettled changes quarantine the account | `password-change-service.test.ts`, `password-change-finalization.integration.test.ts`, revocation integration, reset suite |
| Unsettled password change (marked, or older than 2 min) | `readActorUser`, exact-session owner lookup and `getCurrentLineSession` owner lookup | `settledPasswordChangeWhere` | n/a | account quarantined until finalization or manual reconciliation | denied like an unmapped account | `password-change-finalization.integration.test.ts`, `actor-context-service.test.ts` |
| Mediated reset issuance, suspected-takeover lock | ordinary actor | existing issuer and owner rules | bound digest | `assertRequiredActorSessionInTransaction`, first statement | rolls back with `UNAUTHENTICATED` | sensitive-session integration, existing suites |
| Tier 2 mutations ([inventory](./SENSITIVE_MUTATION_AUTHORIZATION.md)) | ordinary actor | domain authority re-read in the transaction | bound digest | same helper, first statement | rolls back with `UNAUTHENTICATED` (`CONFLICT` where the operation never retries) | sensitive-session integration |
| Mediated and LINE credential reset | capability, not a session | existing reset rules | n/a | `revokeAllAccountSessionsInTransaction` in the `authSubject` switch | rolls back with the switch | integration |
| Local logout (`logoutAction`) | writable sign-out client: one `GET /auth/v1/user` | canonical owner | bearer of that response | `revokeCurrentAccountSessionOnSignOut`, then the unchanged local sign-out | registry or provider outage never blocks clearing cookies | `actor-provider.test.ts`, revocation integration |
| Direct Supabase resource access | user JWT | PostgREST, Storage, Realtime policy | none | **not covered** | release blocker (ADR-0040) | manual |

## Manual verification checklist (isolated Supabase project only)

The production release gate and the evidence status live in [ACCOUNT_SESSION_RELEASE_CHECKLIST.md](./ACCOUNT_SESSION_RELEASE_CHECKLIST.md).

Never use production or shared data. Record each result with its date, project ref and commit.

1. Sign in on browser A and on browser B with the same account. Each appears once in `listMyAccountSessionsAction()`, and only on its own browser is the entry `isCurrent`.
2. On A, revoke B by its `id`. B's next page load redirects to `/login`. Copy B's access token before the revocation and replay it to a protected Route Handler: denied.
3. Expire B's access token. The refresh at the provider succeeds, but the next DEMI request is still denied.
4. Sign in on a third browser C. On A, run `revokeAllOtherMyAccountSessionsAction()`. Expect `providerInvalidation: "CONFIRMED"`. C is denied. Raw `GET /auth/v1/user` with C's token returns `session_not_found`. A still works.
5. Predeployment session: deploy PR1, sign in on D, then deploy PR2 without visiting D. Run revoke-all from A, then open D: denied. Block the provider call (for example with a network rule) and repeat: `FAILED`, D still denied, a new password login works.
6. Change the password on A. B and C are denied, and A stays signed in. The success message appears only when both the provider and the registry confirm. Then repeat with the app process stopped right after the provider update (see the release checklist): the account is denied everywhere within 2 minutes and recovers only through `account:password-change:reconcile`.
7. Complete a mediated reset for the account. Every previous browser is denied, and the new password logs in.
8. Direct access: with a revoked session's JWT and the anon key, call PostgREST for every public table, Storage buckets and Realtime channels. Record the effective `anon` and `authenticated` grants (`has_table_privilege`), the RLS policies and the bucket policies.
9. Through the deployed fetch, confirm the request evidence: the URL of the `GET /auth/v1/user` response equals `NEXT_PUBLIC_SUPABASE_URL/auth/v1/user` and is not redirected.
10. Confirm that the browser roles have no grant on `AccountSession` or `AccountSessionBoundary`.

## PR3 backend contract

Server Actions live in `src/modules/auth/transport/account-session-actions.ts`. Each one resolves the actor freshly and accepts no account id.

```ts
listMyAccountSessionsAction(input?: { cursor?: string; expectedCurrentSessionId?: string }): Promise<AccountSessionActionResult<AccountSessionPage>>
revokeMyAccountSessionAction(input: { accountSessionId: string; expectedCurrentSessionId: string }): Promise<AccountSessionActionResult<{ status: "REVOKED" | "NOT_ACTIVE" | "CURRENT_SESSION" }>>
revokeAllOtherMyAccountSessionsAction(input: { expectedCurrentSessionId: string }): Promise<AccountSessionActionResult<{ revokedCount: number; providerInvalidation: "CONFIRMED" | "FAILED" | "UNCONFIRMED"; accountProviderConfirmation: "SETTLED" | "PENDING" | "UNKNOWN" }>>

type AccountSessionActionResult<T> =
  | { status: "SUCCESS"; data: T }
  | { status: "ERROR"; code: "UNAUTHENTICATED" | "FORBIDDEN" | "SESSION_CHANGED" | "INVALID_INPUT" | "UNAVAILABLE" };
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
  "nextCursor": null,
  "staleBefore": "2026-09-23T08:00:00.000Z",
  "providerConfirmationPending": false
}
```

### Confirmation bound to the current session

`expectedCurrentSessionId` is the `id` of the `isCurrent` entry on screen when the confirmation dialog opened. Both revocations require it, and a missing or malformed value is `INVALID_INPUT`.

- **Where it is checked:** inside the revocation transaction, after the owner lock and the recheck of the verified session, and before the first write. The id it is compared with is the one that recheck already returns, so there is no extra query.
- **Mismatch:** `SESSION_CHANGED`. No session, generation, boundary or success audit is written and the provider is not called. The answer does not say whose session the reference was.
- **It never authorizes anything.** The acting account and session still come only from verified evidence. A reference can stop an operation; it cannot select an account or a session. A revoked current session is still `UNAUTHENTICATED`, whatever reference is sent.
- **New sign-in of the same account:** another session, so the earlier confirmation is refused.
- **Access-token refresh:** the same provider `session_id`, so the same registered session, and the confirmation stays valid.
- **Listing:** a cursor page continues the list only when the reference names this request's session. Otherwise the answer is this session's own first page. For lists the reference is optional, because reading changes nothing.

UI copy rules for PR3:

- Say "first seen by DEMI" and "last activity seen", never "signed in at" or "online".
- `NOT_ACTIVE` means the session is already gone; refresh the list.
- `UNAVAILABLE` is temporary; never show it as signed out.
- `providerInvalidation: "FAILED"` or `"UNCONFIRMED"` means DEMI already blocks the other devices, but the provider step is not confirmed. Offer a retry; each retry is a new operation that again ends every other session at the provider.
- A device that signs out through `logoutAction` disappears from the list. A device that simply stops being used stays listed, after 90 days in the group for unused devices (ADR-0042).
- `SESSION_CHANGED` means that the person is signed in, but not as the session they confirmed with. Reload, explain, and ask again; never repeat the operation for them and never sign them out.
- `UNAUTHENTICATED` means this device itself was signed out; send the User to login.
- Server Components may call `listMyAccountSessions(await getRequestApplicationActor())`. Both revocation actions revalidate `/app/settings/devices` when they return `SUCCESS` or `SESSION_CHANGED`, so the response carries the new first page.

## Device management page (PR3)

Route: `/app/settings/devices` (`app/app/settings/devices/`). Entry: ตั้งค่าบัญชีส่วนตัว → ความปลอดภัยของบัญชี → อุปกรณ์ที่เข้าสู่ระบบ. The link is shown to every signed-in account and does not depend on `canChangePassword`. The page is about the account, not the workspace: it takes no Hospital, Patient or relationship parameter and lists only the verified actor's own sessions.

| Shown | Source | Notes |
| --- | --- | --- |
| Device name and icon | `osName`, `browserName`, `deviceType`, `clientType` | "Windows · Chrome"; a LINE in-app browser reads "Android · LINE". Unknown values get one short Thai fallback. |
| พบการใช้งานล่าสุด, พบครั้งแรก | `lastObservedAt`, `firstObservedAt` | DEMI observations in Asia/Bangkok, Buddhist Era. Never a sign-in time or online status. |
| อุปกรณ์นี้ | `isCurrent` only | No sign-out button; the ordinary logout ends this session. |

Session ids are used as action arguments and React keys only. They are not rendered. The dialog and the name of each row's button give the device type and both observation times. Entries that still look exactly alike get "(รายการที่ N)": a label for the current list only, never the target of an operation.

### Outcomes

| Operation | Backend result | Visible feedback | List | Next action |
| --- | --- | --- | --- | --- |
| Sign out one | `REVOKED` | ออกจากระบบ DEMI บนอุปกรณ์ที่เลือกแล้ว | session removed; revalidated first page | none |
| Sign out one | `NOT_ACTIVE` | already signed out or no longer listed (information, not an alarm) | session removed; revalidated first page | none |
| Sign out one | `CURRENT_SESSION` | use the ordinary logout menu | revalidated first page | ordinary logout |
| Sign out all others | account `SETTLED` (any `revokedCount`) | all other devices are signed out, this one still works | others removed; revalidated first page | none |
| Sign out all others | account `UNKNOWN` | DEMI denies the others, the sign-out state could not be checked; never success | others removed; revalidated first page | รีเฟรชรายการ |
| Sign out all others | account `PENDING`, whatever this operation's own outcome | "ยังยืนยันการออกจากระบบได้ไม่ครบทุกขั้นตอน", which stays until no boundary is pending | others removed; revalidated first page | ลองอีกครั้ง, which opens a new confirmation |
| Either | `SESSION_CHANGED` | บัญชีหรือการเข้าสู่ระบบของคุณมีการเปลี่ยนแปลง … | cleared; the revalidated page of the signed-in session replaces it | review the list, then confirm again |
| Either | `UNAVAILABLE` | temporary failure | unchanged | repeat by hand |
| Either | `INVALID_INPUT` | check the latest list | reloaded | choose again |
| Either | connection lost, no answer | the result is not known | reloaded; if that fails, marked as possibly out of date | check the list, then repeat by hand |
| Any | `UNAUTHENTICATED` | this device is signed out | cleared from the screen | `/login` |
| Any | `FORBIDDEN` | cannot manage devices now | cleared from the screen | `/app` |

- Nothing is removed before the server answers, and no sign-out is repeated automatically. The UI does not show `revokedCount` because it counts registered sessions, not physical devices.
- Every retry is a new operation. Its dialog says that devices that have just signed in are also signed out.
- The warning is server state (ADR-0042). "ออกจากระบบอุปกรณ์อื่นทั้งหมด" is always available, also when no other device is listed, because the provider may hold sessions that DEMI has not seen.

### When the signed-in session changes

Another tab can sign out and in again while this page is open. The page notices when a server answer carries another `isCurrent` id or `SESSION_CHANGED`.

- The list, ended ids, cursor, open dialog, messages and provider warning are dropped together. The panel is keyed by the list's identity.
- Late answers to the earlier session's requests are ignored, including their `UNAUTHENTICATED`.
- If the new list cannot be loaded, nothing of the earlier one is shown and the person can load it again.
- An ordinary refresh of the same session keeps the ended ids and shows the provider warning that the server reports.

The shell already refreshes a stale page on focus (`PendingActionRefresh`, at most every 30 s), which usually replaces the list before the person acts. Correctness does not depend on it, and there is no other cross-tab signal, polling or browser storage.

### List and paging

- The server renders the first page; the client does not fetch it again. "แสดงเพิ่มเติม" loads the next cursor page and "รีเฟรชรายการ" reloads the first one. There is no polling.
- One operation runs at a time. A cursor page requested before the list restarted is dropped.
- Revocation is terminal, so ids confirmed as ended are filtered from every later response while the page is open.
- When a cursor is no longer usable the server answers with a first page (the only page that contains the current session). The client then restarts the list from it.
- A failed read keeps what is on screen.

| Request budget | Server requests | Session list queries |
| --- | --- | --- |
| Open the page | 1 document or RSC request | 3 (current, others, pending boundary) |
| Sign out one or all others | 1 Server Action; the revalidated page is in the same response, rendered with the shell like any navigation | 3, after the operation's own |
| Load more | 1 Server Action | 4 (cursor row, current, others, pending boundary); the current session is read to check whose list it is |
| Refresh | 1 Server Action | 3 |
| Refused as `SESSION_CHANGED` | 1 Server Action with the revalidated page; for all others, the same exact-session check as before and no provider logout | 3 |
| Settings page | unchanged; it reads no session data | 0 |

### Verification

`npm run test:mobile:layout -- --devices` runs the page, the Server Actions and PostgreSQL in Chromium at 320 to 1440 px and saves every state to `.artifacts/account-devices/`. The default audit runs the same exercise at 390 and 1280 px, so CI covers it. At 390, 1280 and 1440 px it also uses two tabs that share cookies: the second signs out and in as another account, then as the same account with a new session, and the first tab's open confirmation must be refused. Sign-in, logout and sessions at the provider are simulated there: this is not evidence for the live checks above.

### Retention and the lasting warning

[ADR-0042](../adr/0042-account-session-retention.md) decides both. Devices not observed for more than 90 days are listed in a closed group of their own, อุปกรณ์ที่ไม่ได้ใช้งานมานาน, and work like any other entry. The provider warning is read from the pending boundaries on every request, so it survives a reload, another tab and a later visit until a confirmation is recorded. Old revoked rows are minimized, never deleted: [maintenance runbook](../operations/ACCOUNT_SESSION_MAINTENANCE.md).
