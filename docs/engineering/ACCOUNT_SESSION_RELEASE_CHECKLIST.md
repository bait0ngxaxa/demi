# Account session revocation: production release checklist

Release gate for review finding F-08 ([ADR-0040](../adr/0040-account-session-revocation.md)). This page is informational. It does not enable or disable any flow, and the code paths are production code whatever its state. Remote device logout may be announced to Users only after every item below is checked with recorded evidence: date, isolated project ref, commit and operator.

## What each kind of evidence establishes

| Guarantee | Local PostgreSQL (CI and disposable DB) | Controlled SDK HTTP tests | Live provider |
| --- | --- | --- | --- |
| Registry denial, terminal rows, generations, owner locks, audit atomicity, RLS and browser-role grants on the two session tables | Verified | — | not needed |
| Bearer binding of `getUser` evidence; LINE claims and user for one JWT | — | Verified against the installed SDK with simulated responses | **Not verified** |
| Logout outcome mapping (204 → CONFIRMED; 401/403/404 → FAILED; 5xx, network, timeout → UNCONFIRMED) | — | Verified against the installed SDK with simulated responses | **Not verified** |
| `others` keeps the caller and ends every other session; `global` ends all; `local` ends one | — | Assumed from official docs | **Not verified** |
| `getUser` returns `session_not_found` for an ended session | — | Assumed from official docs | **Not verified** |
| Refresh keeps `session_id`; ended sessions cannot refresh | — | Simulated only | **Not verified** |
| Effective `anon`/`authenticated` grants, RLS policies, Storage policies and Realtime on the deployed project | Only the two session tables, on the disposable cluster | — | **Not verified** |

No simulated result above may be reported as live evidence.

## Prerequisites (owner action required)

- An isolated Supabase project with no production data, authorized for this test.
- Two synthetic accounts:
  - **A:** a patient with an active LINE binding, to exercise the LINE paths;
  - **B:** a hospital staff member.
- Synthetic national IDs come from a separate test database (`DEMI_ALLOW_TEST_NATIONAL_IDS` only there).
- Three browsers or profiles, called D1, D2 and D3.
- The project's access-token lifetime (JWT expiry) and session timebox and inactivity settings, recorded first.

## Checks and expected outcomes

| # | Check | Expected |
| --- | --- | --- |
| 1 | Sign A in on D1 and D2. Open ตั้งค่าบัญชีส่วนตัว → อุปกรณ์ที่เข้าสู่ระบบ on each. | Two entries, each `isCurrent` only on its own browser. |
| 2 | On D1, revoke D2 by id. Replay D2's pre-revocation access token to a protected Route Handler. | D2's next page goes to `/login`; the replay is denied. |
| 3 | Wait for D2's token to expire. D2 refreshes at the provider, then makes a DEMI request. | Refresh may succeed (no provider API ends one session); DEMI denies (same `session_id`). |
| 4 | Sign A in on D3. On D1, revoke all others. | `providerInvalidation: "CONFIRMED"`. D3 is denied. Raw `GET /auth/v1/user` with D3's token returns 403 `session_not_found`. D1 still works. |
| 5 | Block `/auth/v1/logout` from the app, then revoke all others again. | `FAILED`/`UNCONFIRMED`. A session that was never seen by DEMI is denied. A login started after the call succeeds. |
| 6 | Start a password login on D2, pause it after the generation read (debugger), run revoke-all on D1, then resume. | The D2 login is refused with the retry message. No D2 cookie remains. A fresh login succeeds. |
| 7 | Run revoke-all on D1 while D2 completes a fresh login before the provider call executes. | Documented limitation: the provider `others` call also ends D2; D2 must sign in again. |
| 8 | Change the password on D1 (D2 and D3 signed in). | D2 and D3 are denied; D1 stays signed in. The success message claims other devices are signed out only when confirmed. |
| 9 | Revoke D1 from D2 while D1's password change is in flight. | The password change completes. D1 must sign in again (`global`). No session remains. |
| 10 | Run a mediated reset for A. | Every previous browser is denied; the new password logs in. |
| 11 | Sign out on D1 normally. | D1 leaves D2's list. D2 is unaffected. Cookies on D1 are cleared even with the database stopped. |
| 12 | Use A's LINE account pages on D1 after D1 is revoked. | `/api/line/account/*` returns 401. |
| 13 | With a revoked session's JWT and the anon key, call PostgREST for every public table, Storage for every bucket, and Realtime channels. | No row, object or channel is readable or writable. Record `has_table_privilege` for `anon`/`authenticated` on every public table and every bucket policy. |
| 14 | Confirm that no browser-side Supabase client and no external JWT consumer exist in the deployment. | None (repository: none found). |
| 15 | Issue an evidence signed URL, then revoke the session. | The URL keeps working for at most 300 s; documented, not revocable. |
| 16 | Observe through the deployed fetch implementation. | The `GET /auth/v1/user` response URL equals `NEXT_PUBLIC_SUPABASE_URL/auth/v1/user` without redirect. |
| 17 | Real process interruption (F-09): change the password on D1 and stop the app process (for example `pm2 stop`) right after the provider update is sent, before the response. Restart it. | Within 2 minutes D1 and D2 are denied (account quarantined). `--list` shows the operation. After 15 minutes the reconcile command returns `RELEASED` with every session revoked; A signs in again with the new password (or the old one if the update never applied). No automated test kills a process; this row is the only such evidence. |

## Device management page

The page (`/app/settings/devices`) makes these operations available to Users. It changes no status in the table above: its automated browser run uses a simulated provider, so F-08 and the process interruption check (row 17) stay open. During the live run, also record:

| # | Check | Expected |
| --- | --- | --- |
| 18 | Repeat rows 2, 4 and 5 through the page on a phone, once in the LINE in-app browser. | Row 5 shows "ยังยืนยันการออกจากระบบได้ไม่ครบทุกขั้นตอน" and a manual retry, also after a reload, after closing the browser and on a second signed-in tab; the retry with the network restored shows the confirmed message. |
| 19 | Revoke D1 from D2 while D1 has the page open, then use any button on D1. | D1 clears the list and goes to `/login`, without a redirect loop. |
| 20 | On D1 open the sign-out-all confirmation as A. In a second tab sign out and sign in as B, then confirm in the first tab. Repeat with a new sign-in of the same account. | "บัญชีหรือการเข้าสู่ระบบของคุณมีการเปลี่ยนแปลง"; no other session of A or B ends, at DEMI or at the provider. |
| 21 | Leave a confirmation open until the access token has been refreshed (see the JWT expiry), then confirm. | The operation succeeds: a refresh keeps the session. |

## Also outstanding

- Session retention ([ADR-0042](../adr/0042-account-session-retention.md)) is implemented. Still to verify on the deployed host: one `--dry-run` and one `--apply` of `account:sessions:cleanup` against an isolated copy, and the timer if it is installed.
- Automated evidence added with ADR-0042 changes no status above. The provider is simulated in it. A test does kill a real process, but that is the maintenance command; row 17 (process stopped during a password change) stays open.
- Product Owner confirmation that Tier 3 mutations keep request-entry authorization only (ADR-0040). Tier 2 mutations recheck the session in their transaction (ADR-0041).
