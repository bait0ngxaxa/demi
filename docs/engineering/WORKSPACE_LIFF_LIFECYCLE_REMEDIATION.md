# Workspace LIFF lifecycle

How the Workspace LIFF starts, and what must not change around it. The decision is [ADR-0031](../adr/0031-workspace-liff-for-operational-line-entries.md). Read this before you change `proxy.ts`, `app/workspace-liff-*`, `app/workspace-liff-document/` or `src/components/line/workspace-liff-document.ts`.

## The rule

A new document that belongs to the Workspace LIFF finishes `liff.init()` before DEMI changes its URL, asks for protected content or redirects. Until then the page is a public shell with no navigation controls.

## SDK and framework facts

Sources: [Developing LIFF apps](https://developers.line.biz/en/docs/liff/developing-liff-apps/), [Opening LIFF apps](https://developers.line.biz/en/docs/liff/opening-liff-app/), [LIFF reference](https://developers.line.biz/en/reference/liff/), [Additional URL information](https://developers.line.biz/en/tips/2026/07/16/liff-url-additional-info/), [Next.js Proxy flags](https://nextjs.org/docs/app/api-reference/file-conventions/proxy#advanced-proxy-flags), and the installed `@line/liff` 2.31.1.

- **Primary document (`/`):** with `liff.state` in the URL, the SDK itself navigates to a second document. The first `liff.init()` promise never settles in that case. This is normal and is not an application redirect.
- **Secondary document:** it is a new document, so it initializes again. A route change inside the same document does not need another init.
- **No URL change before init completes.** LINE forbids it, single-page routers included. During init the SDK reads the current URL for the LINE Login callback (`code`, `liffClientId`), `liff.hback` and the Android `lineAppVersion`. Cached tokens do not make an early redirect safe.
- **`liff.id` is null before init.** It is the ID given to init, not proof of the app that opened the page. DEMI uses it only to detect a conflict with another app.
- **`liff.isInClient()`** can be called before init.
- **Next.js can stream a redirect** from a protected page as a router redirect or a meta refresh, even in a document that is still initializing. A parent layout that omits its children does not stop this, because Next.js renders the child route on its own.

## How DEMI keeps the rule

- The Proxy rewrites a document request internally to a public shell (`app/workspace-liff-document`). The visible address stays the same and the protected route tree is not rendered. The page asks for the protected route as RSC only after init.
- `skipProxyUrlNormalize` in `next.config.ts` keeps the raw origin and Flight headers, so that the rewrite stays internal behind a reverse proxy on loopback. Without it, the rewrite becomes an HTTP redirect to the canonical host before init. Only literal `_rsc` segments are removed when the login return path is derived; other query bytes stay raw and in order.
- The rewrite decides transport only and grants nothing. Every read and action still checks the session, role and scope on the server.
- A failed init, or one longer than 10 seconds, asks the user to close the page and open it again from LINE. The timeout does not cancel the SDK. DEMI does not continue, start another init or reload.
- Three protected continuations to the same target within 60 seconds are allowed. The next document stops and shows no application controls. The root entry stops in the same way after four returns from LINE Login within 60 seconds.
- An ordinary browser never loads the SDK and asks for RSC at once. The cost of the shell is one more RSC request, and the first load needs JavaScript.
- `useSearchParams()` for the history marker stays inside the protected Suspense boundary; outside it the production build fails.

## Lifecycle timeline

`D1` and `D2` are different browser documents. Workspace is the configured Workspace LIFF ID; these labels describe transport, never DEMI identity.

| Step | Active document / owner | SDK status and redirect phase | URL / parameter handling | DEMI boundary |
| --- | --- | --- | --- | --- |
| 1. LINE opens Workspace deep link | LINE launcher, before DEMI document | Platform selects Workspace LIFF URL | LINE-managed navigation | No DEMI grant |
| 2. Primary reaches `/` | D1, Workspace entry signal | Not started; primary | `liff.state`, bookkeeping and possibly credential fragment untouched | Public transport only |
| 3. Root starts init | D1, Workspace | SDK load then primary init pending | Exact allowlisted one-shot handoff recorded; no app URL mutation | No session creation from LINE tokens |
| 4. SDK secondary redirect | D1 replaced by D2, Workspace | SDK owns redirect; D1 promise need not resolve | SDK consumes credentials/state and composes secondary URL, preserving its bookkeeping | No protected data |
| 5. `/app/...` loads | D2, matched Workspace handoff | New-document init required, then pending | Internal rewrite renders only the dedicated transport shell; visible path/query/fragment unchanged | Protected tree not requested yet |
| 6. Protected actor resolution | D2, Workspace | **Only after D2 init resolves**; RSC request | History marker recorded without changing URL; same-document refresh | Existing server actor resolver runs |
| 7. No DEMI session | D2, initialized Workspace | Ready | Allowlisted login return derived from original request | Server denies protected access |
| 8. Next emits streamed redirect | D2, initialized Workspace | Ready, no competing init | RSC redirect can now be consumed; no pre-init HTML meta-refresh exists | Existing server decision |
| 9. Hydration | D2 | Transport shell hydrated before steps 5–6; protected RSC merges after ready | No routing effect is used as an initialization barrier | No client auth authority |
| 10. Init starts/resumes | D2 | Starts at step 5; remount joins the actual document promise, not another init | Required URL remains intact until completion | Transport only |
| 11. Navigate `/login` | D2, initialized Workspace | Ready; ordinary SPA navigation | Next changes URL after init. Login form can then handle its own fragment | Login page reads current server access |
| 12. DEMI authenticates | D2 | Same initialized SDK; no re-init for SPA | Actual password server action + Supabase SSR cookie semantics | Server verifies credentials and mapped active actor |
| 13. Restore destination | D2 | Ready | Existing login allowlist restores exact approved destination; no arbitrary URL added | Destination services authorize again |

If the secondary SDK itself needs LINE Login, a pre-init one-shot match for that exact document allows the SDK-owned callback to open D3 and initialize afresh before step 6. This is independent of DEMI login and never reuses D2's promise in D3.

An existing session skips steps 7–12 and receives the authorized page. An expired session follows the same server reauthentication path. A full-document reload of a marked Workspace entry uses the gate again. BFCache reuses the initialized document; its context callback does not initialize again. A fresh ordinary navigation from the Account LIFF is not a Workspace restoration.

## Identity and restoration rules

How a page was reached never proves which LIFF app owns it. Workspace initialization does not read `PerformanceNavigationTiming.type`.

| Concept | Evidence / lifetime | Use |
| --- | --- | --- |
| Last known LIFF app | Existing session `{ current, workspace }` | Link presentation only; cannot select document initialization |
| Current navigation origin | Root entry writes a handoff for the exact approved destination; a proven Workspace document can separately prepare its own current URL for an SDK-owned LINE Login return. Consumed once, expires after 60 seconds; invalidated by an Account entry; cleared on successful init or actual rejection | Primary/secondary and SDK callback transport only; stored paths are compared, never navigated or passed as DEMI `returnTo` |
| Current document app | In-memory observation recorded by that document's own app after `isInClient()` | Prevent history bookkeeping from another app; lost on a new document |
| Init status | Existing single-flight gateway slot in that document | Distinguishes pending/ready/timed out; remounts cannot race another init |
| Saved Workspace history entry | Marker written only after actual init succeeds, preserving Next-owned state and URL | Reload/non-BFCache restoration of that entry; never inferred from navigation type |
| Ordinary same-origin entry | No matching handoff or marked history entry | No Workspace SDK load, including later reload/back-forward |

The SDK-return writer reads only the proven document's current app/login URL (bounded to 4096 characters); it does not accept an arbitrary destination argument. Resource-page callback matching does not expand the separate DEMI login-return allowlist. A callback after handoff expiry or storage loss cannot imply Workspace identity. Platform-bearing URLs without ownership remain on explicit recovery without SDK initialization or navigation; clean ordinary URLs continue as web documents.

Neither cookies, user IDs, LINE tokens, roles, Hospital scopes nor authorization grants are stored in these transport markers. No server authorization code reads them. Corrupted/unavailable storage and mismatched/expired handoffs cannot create or extend sessions: clean ordinary URLs continue on the web, while unowned platform-bearing URLs require close/reopen recovery without discarding SDK parameters. LIFF feature availability when storage is lost remains a device limitation, not an inferred Workspace identity.

## Tests and commands

The browser harness copies the repository into a temporary directory, leaves out `.env*`, links the installed dependencies and replaces only the LINE SDK, in that copy. The routes, layouts, services and server actions are the real ones. They run against a local synthetic Supabase provider and the disposable database. Production code has no mock flag. Each scenario prints ordered events as JSON.

Install the optional browser tooling outside the repository:

```powershell
npm install --prefix "$env:TEMP/demi-liff-browser-tools" --no-package-lock --no-audit --no-fund playwright@1.58.2
$env:DEMI_PLAYWRIGHT_MODULE="$env:TEMP/demi-liff-browser-tools/node_modules/playwright/index.mjs"
npm run test:db:up
try {
  npm run prisma:migrate:test
  if ($LASTEXITCODE -ne 0) { throw 'Migration failed' }
  npm run test:workspace-liff:browser
  if ($LASTEXITCODE -ne 0) { throw 'Browser test failed' }
  npm run test:workspace-liff:browser -- --production
  if ($LASTEXITCODE -ne 0) { throw 'Production browser test failed' }
} finally {
  npm run test:db:down
}
```

Install the matching Chromium in the same tooling directory, or set `DEMI_CHROMIUM_EXECUTABLE` to an installed Chrome. If an installed Chrome fails with `ERR_NAME_NOT_RESOLVED` for `demi.example.org`, use the Playwright Chromium.

- `--production` runs the same scenarios against `next build` and `next start`. Only the copy gets a Turbopack alias for `@line/liff`. Chromium maps `demi.example.org:80` to the local server, so the canonical host guard stays active. If TypeScript runs out of memory, set `NODE_OPTIONS=--max-old-space-size=4096`, as CI does.
- `--baseline` puts an old version of the entry files into the copy. **It must fail**: it shows that the test catches a redirect before init.
- `npm run test:workspace-liff:next-smoke`, after `npm run build`, checks the document and RSC responses of the production server. It reads `.env` and `.next` from the working directory. Its former-screening case is open as H-13 in [HANDOFF](../HANDOFF.md).

| Scenario | Executable evidence |
| --- | --- |
| A: init finishes, destination opens without loop | Browser A/F |
| B: module load delayed; then init independently delayed | Browser B/E; protected RSC/URL mutation prohibited until ready |
| C: pending past timeout | Browser C; URL retained, no protected RSC/application navigation controls |
| D: rejects | Browser D; explicit close/reopen recovery |
| E: no DEMI session; login; exact return | Browser B/E, real password server action and destination services |
| F: existing session | Browser A/F, authorized medication page without login |
| G: session expires | Browser G, provider revokes current session; server requires exact reauthentication |
| SDK independently requires LINE Login | Additional browser scenario: SDK-owned callback creates a third document with `code`/`liffClientId`; delayed callback init finishes before protected RSC and DEMI login; LINE Login does not establish a DEMI session |
| H: ordinary browser and refresh | Browser H, no SDK module import |
| I: Account isolation | Browser I, real app endpoints with their own mocked SDK IDs |
| Workspace → Account → Workspace URL | Browser I; root/secondary init for new entry |
| Workspace → Account → Back | Browser I; marked original Workspace entry restored and reinitialized if a new document |
| Account → ordinary app → reload/back-forward | Browser I; Workspace init count does not increase |
| Workspace refresh vs ordinary refresh | Browser A/F and H |
| Corrupted/unavailable storage, expiry, mismatch, re-encoded/conflicting query | `src/components/line/workspace-liff-document.test.ts` |
| StrictMode/remount, pending/rejection, no session identity authority | Gate/gateway unit tests |
| Production Next document vs protected RSC login return | `npm run test:workspace-liff:next-smoke` after `npm run build` |
| Query destination (`/app/patients/assigned?task=screening`): init → protected RSC → no session → login → exact return; existing session | Browser J, including `--production` |
| Single protected RSC network failure / 503 non-RSC response after init | Browser K: Next same-URL document fallback, one init per document, protected RSC only after recovery init, screening renders |
| Persistent protected RSC failure (LIFF and ordinary) | Browser L: three continuations, fourth document stops without init/RSC and shows no application controls; continuation latch unit tests |


## Limits

These tests prove routing in Chromium with synthetic providers. They do not prove the behavior of LIFF on Android or iOS, live consent, storage between LIFF apps or the native back-forward cache. Run the [LINE UAT](../operations/LINE_WORKSPACE_LIFF_UAT.md) on both platforms before a production rollout.
