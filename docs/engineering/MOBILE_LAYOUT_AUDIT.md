# Mobile layout audit

`npm run test:mobile:layout` (`scripts/mobile-layout-audit.mjs`) renders every app page the fixture can open, signed in and public, in real Chromium at two phone viewports and one desktop viewport. It covers 114 of the 116 app pages; the other two are Workspace LIFF entries that cannot render without LINE (see [Coverage guard and exclusions](#coverage-guard-and-exclusions)).

1. Saves a full-page screenshot of every route × viewport to `.artifacts/mobile-layout/<viewport>/<role>/<route>.png` (ignored by git) for human before/after review in redesign PRs. Screenshots are **not** compared pixel by pixel.
2. On the phone viewports, checks for horizontal page overflow (`document.documentElement.scrollWidth > window.innerWidth + 1`). When a page overflows, it reports the deepest visible elements that extend past the viewport and are not inside a clipping scroller (tag, id, the start of the class attribute, up to 40 characters of text). Text comes from the synthetic fixture only.
3. At both phone viewports, checks rendered absolutely positioned descendants of elements with computed `overflow-x: auto` or `scroll`. An `escape` means the descendant's `offsetParent` is outside its scroller, even if all content currently fits. The detail identifies the descendant and its scroller. Make the scroller `relative` at the breakpoint where it scrolls, or position an ancestor of the descendant inside it. Fixed descendants and `hidden`/`clip` truncation containers are outside this check.

It follows the model of the Workspace LIFF browser test ([WORKSPACE_LIFF_LIFECYCLE_REMEDIATION.md](WORKSPACE_LIFF_LIFECYCLE_REMEDIATION.md)).

## In CI

The `Mobile layout audit` job of the DEMI CI workflow (`.github/workflows/full-integration.yml`) runs on every pull request to `main` and on manual dispatch, next to the other four jobs. It:

1. installs dependencies, generates Prisma Client, starts the disposable PostgreSQL (`npm run test:db:up`) and applies migrations (`npm run prisma:migrate:test`);
2. installs Playwright 1.58.2 in `$RUNNER_TEMP/demi-mobile-layout-tools` (outside the workspace, no lockfile change) with its Chromium and system dependencies, and points `DEMI_PLAYWRIGHT_MODULE` at it; the browser download is cached per Playwright version;
3. runs `npm run test:mobile:layout` in the default mode (development server, not `--production`);
4. always writes a table built from `summary.json` (`scripts/mobile-layout-summary.mjs`, failures first) to the job's step summary, uploads `.artifacts/mobile-layout/`, and stops PostgreSQL (printing its log first when the audit failed).

The job uses no repository secrets: every value is synthetic and run-scoped, as described below.

**What fails the job:** unlisted overflow at a phone viewport, a containment escape, a stale allowlist entry, a 4xx/5xx response, an unexpected redirect or a route that does not load. A harness failure before any route is checked (database, Next startup, sign-in) fails it too; the step summary then says no `summary.json` was written.

**Screenshots:** open the workflow run from the PR's checks → **Summary** → **Artifacts** → `mobile-layout-<PR number>` (`mobile-layout-<run id>` for a manual run). The zip holds `360x740/`, `390x844/` and `1280x800/` with one folder per role, plus `summary.json`. Artifacts are kept for 14 days; a re-run attempt replaces them. UI pull requests no longer attach screenshots by hand: reviewers use this artifact.

Local runs still work exactly as described in [Running it](#running-it).

## What runs

- **App:** a disposable copy of the repository (tracked and untracked non-ignored files, no `.env*`, no `.next`), with `node_modules` linked. Default: `next dev`. With `--production`: `next build` then `next start`, reached through the canonical public host like the LIFF harness. Both use Turbopack; the only changes to the copy are the Turbopack root (so the linked `node_modules` resolves) and `devIndicators: false` (so the dev badge does not cover screenshots).
- **Server environment:** the CORE deployment variables get synthetic, run-scoped values (identity hash secret, reporting cursor secret, a service-role key that only reaches the synthetic provider, an evidence bucket name, the public origin). No LINE variables are set, so LINE features render as unconfigured.
- **Sign-in:** the real `/login` page and server action. Only Supabase Auth is synthetic: a local provider with signed JWTs answers password sign-in and `/auth/v1/user` for the fixture accounts.
- **Database:** the disposable integration database only. The script checks `assertDisposableIntegrationEnvironment` and `assertDisposableIntegrationDatabase`, then **resets it** with the integration global setup (`tests/integration/database-isolation.global-setup.ts`) before seeding. The fixture stays in the database until the next reset.
- **Fixture** (`tests/mobile-layout/mobile-layout-fixture.ts`), with synthetic, run-scoped values only. One account per role key; every account has accepted the current legal terms.
  - **Fixture Hospital** (ACTIVE, outside any network): its OWNER (`OWNER`), one MEMBER (`MEMBER`) and one OSM (`OSM`) assigned to one ACTIVE Patient (`PATIENT`). The Patient has a Baseline, a Program with round 1 open, one upcoming FOLLOW_UP appointment assigned to the OSM, one personal medication with doses at 08:00, 18:00 and 23:59, one screening (PAM), one Goal Plan and one Follow-up outside the Program (so round 1 stays as it was), and one support report. The Hospital has one published knowledge item (FOOD), which the Patient's knowledge list shows.
  - **CAREGIVER** (`CAREGIVER`): a new account claimed from the Patient's invitation (`createCaregiverInvitation`, `createCaregiverAccountFromInvitation`), with an appointment grant the Patient proposed and the caregiver accepted.
  - **Platform ADMIN** (`ADMIN`): created by the trusted bootstrap (`bootstrapPlatformAdmin`). One pending hospital onboarding application (`submitHospitalOnboarding`) gives the ADMIN onboarding pages a record.
  - **Network** (`NETWORK_OWNER`): a separate network Parent Hospital with its own OWNER and one ACTIVE Child facility (`createChildFacility`, then `completeWorkforceActivation` for the Child OWNER). The Parent has its own Patient whose Program was taken to round 3 through the round services (round 1 closed with a done CUSTOM item, the round 2 Program Goal Plan, round 2 closed, then the round 3 Program Follow-up). The fixture Hospital stays outside the network, so the `OWNER` route `/app/hospitals/network` keeps its no-network state.
  - **Raw inserts:** Hospital registry rows (the fixture Hospital, the network Parent and the pending onboarding Hospital) and the OWNER, OSM and MEMBER account rows are inserted the way the integration tests insert them, because no service creates them outside the platform ADMIN registry or an interactive activation. The Patient account is made ACTIVE directly instead of through interactive activation. Everything else goes through the application services.

## Routes and viewports

The routes live in `scripts/mobile-layout-routes.mjs`, shared by the audit and the coverage guard. Each entry names:

- `page`: the file route, the path of the `page.tsx` directory under `app/` with bracket segments exactly as on disk (for example `/app/patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]`);
- `path`: what the audit visits, the same segments with each bracket segment replaced by a placeholder or a literal value (for example `/app/patients/[rel]/programs/[pid]/rounds/1`). `path` is also the route name in `summary.json`, the screenshot file name and the allowlist key;
- `role`: `PATIENT`, `OSM`, `OWNER`, `PUBLIC` (no session), `ADMIN`, `MEMBER`, `CAREGIVER` or `NETWORK_OWNER`, each a fixture account (`ROLES`, in run order). The audit fails if a role has no fixture account or two accounts share a role key.

Placeholders (`PLACEHOLDERS`) resolve after seeding, and the audit fails if one has no value. `[rel]`, `[pid]` and `[aid]` are the fixture Patient's relationship, Program and appointment. `[hid]` is the fixture Hospital. `[followup]`, `[goal]`, `[screening]`, `[report]` and `[content]` are that Patient's records and the knowledge item. `[onboarding]` is the onboarding application. `[osm-rel]` and `[member-rel]` are the OSM and MEMBER relationship ids used by the workforce detail. `[caregiver-rel]` and `[grant]` are the caregiver relationship and appointment grant. `[net-rel]`, `[net-pid]`, `[net-goal]` and `[net-followup]` are the network Parent's Patient, Program, Program Goal Plan and Program Follow-up. `[terms-label]` and `[terms-id]` are the label and id of the published Terms version the fixture accepted, read from the database. Add a placeholder only for an id the fixture returns.

Pick the role that legitimately opens a page. A page that answers 403/404 or redirects away for the chosen role is a wrong role choice, not a finding. Some routes show a fallback state on purpose: the LINE pages show their not-configured state (no LINE variables are set), `/app/family/invitations` shows its invalid-link state as `PATIENT` and as `PUBLIC` (no invitation token; its new-account form is audited [at the end](#back-during-a-one-time-link)), `/app/no-such-page` shows the not-found page inside the shell (`/app/[...missing]`), and `/app/hospitals/network` shows its no-network state (the fixture Hospital is not a network parent).

Viewports: `360x740` and `390x844` (device scale factor 3, `isMobile`, `hasTouch`), and `1280x800`. `EXPECTED_REDIRECTS` in the same module lists routes that redirect by design; their screenshot shows where they land. Today: the per-Hospital appointment history opens the appointment hub while care is ongoing (AF-4); the caregiver's grant appointment list only redirects to the appointment hub for that grant; `/app/hospitals/areas` only redirects to the network view of hospital reporting.

### Coverage guard and exclusions

`scripts/mobile-layout-route-coverage.test.mjs` runs in `npm run test` (no database). It enumerates every `app/**/page.tsx` (route groups `(...)` drop out of the path, private folders `_...` are skipped) and fails when:

- a page is neither audited nor excluded (the failure lists the missing pages);
- a page is both audited and excluded;
- a route or exclusion names a page that no longer exists;
- an exclusion is malformed: unknown category, a vague reason, `pending-fixture` without `removedBy`, or `removedBy` on another category;
- any `pending-fixture` exclusion remains: M6-2b added every account and record the earlier ones named, so extend the fixture instead;
- a route's `path` does not match its `page` segment by segment, or a route, expected redirect or allowlist entry is duplicated or not audited.

A new page therefore has to be added to `ROUTES` (preferred) or excluded in `scripts/mobile-layout-route-exclusions.json`, an array of `{ "page", "category", "reason", "removedBy" }`. Categories (closed list):

| Category | Meaning | `removedBy` |
| --- | --- | --- |
| `pending-fixture` | Needs accounts or records the fixture does not have yet | the phase that adds them |
| `requires-external` | Cannot render without an external system the harness deliberately does not configure (LINE Login/LIFF, a third-party callback) | `null` |
| `non-page` | Returns a file or stream, or only performs an action, with nothing to lay out | `null` |

`reason` says concretely what is missing (for example "needs a CaregiverAppointmentGrant id"). Before excluding a public or token page, audit its real fallback: if it answers 200 without redirecting (an invalid-link message, a not-configured state, an empty state), audit that state. Exclude only a route that cannot render at all in the harness.

Full-page screenshots draw fixed elements (the bottom tabs) once, at the position they had in the first viewport, so the tab bar can appear partway down a long image. That is how full-page capture works, not a layout defect.

## Search directory profile

`npm run test:mobile:layout -- --search --output .artifacts/search-directory/after` uses the same disposable database and Chromium harness. It checks the Hospital Patient Directory as OWNER and network OWNER, Assigned Patients as OSM, User Management, and the appointment patient picker at 320, 360, 390, 430, 768, 1024, 1280, 1440 and 1920 CSS pixels. Desktop cases capture the expanded and collapsed sidebar. The 430px case uses reduced motion. The fixture includes a long Thai patient name.

The OWNER case at 390px also runs in the default audit. It exercises keyboard mode switching, Enter submission, an exact HN, independent filter submission, Escape to clear the applied term, history restoration, and focus after clearing. It saves the HN, expanded filters, collapsed applied filters, and filter-only empty state as additional PNGs. The search profile also checks that authorized network Hospital switching clears an exact HN and preserves the read-only explanation.

To capture the prior layout, run `npm run test:mobile:layout -- --search --baseline 74ec4499ae62b384de23c700d5f59afb6aadd14f --output .artifacts/search-directory/before`. Each run resets the approved fixture database. Use separate output directories before comparing screenshots.

## Account devices profile

`npm run test:mobile:layout -- --devices --output .artifacts/account-devices/after` exercises `/app/settings/devices` as PATIENT at 320, 360, 375, 390, 430, 768, 1024 and 1440 CSS pixels (`scripts/account-devices-audit-profile.mjs`); `--widths 390,1440` limits it. It adds synthetic `AccountSession` rows, then uses the real page and Server Actions: one sign-out (cancelled, dropped connection, confirmed), paging, the group of devices not used for more than 90 days (alone, beside recent ones, opened by keyboard, and reached only by the second page), and signing out all others with a failing and then a successful provider answer, with a reload, another page and a second tab in between, and two overlapping sign-outs from two tabs whose provider answers arrive in reverse order. It checks the rows in PostgreSQL, focus, target sizes and overflow, and saves one PNG per state. The default audit runs the same exercise at 390 and 1280 px. The provider's logout answer is synthetic.

At 390, 1280 and 1440 px it then opens two tabs in one new browser context, with new synthetic sessions of the PATIENT and CAREGIVER accounts. The second tab signs out and in while the first holds an open confirmation. The first tab's focus and visibility events are blocked, so the shell's refresh cannot help and the server has to refuse. The exercise compares sessions, generations, boundaries and audit events in PostgreSQL before and after, and revokes only the sessions it created.

## Back during a one-time link

At the end of the default audit, after every route, `scripts/credential-handoff-audit-profile.mjs` runs once at 390x844 and once at 1280x800 as PATIENT, with the real Next router. It opens `/app/family` through a link and creates a caregiver invitation. Back has to show the confirmation without changing the URL, and returning has to show the same link. After Back again and closing without handing over, the page and its notice have to be there. After a second invitation is handed over, one Back has to return to the previous page.

The second invitation shares everything on offer. The audit then opens it signed out, checks that the form for a new caregiver account has one heading and that the token has left the address, saves `public/app__family__invitations-new-account.png`, and at 390 px checks overflow. It creates no account.

It runs last because the invitations stay in the fixture. No screenshot shows a link and a failure names only the step, so no link reaches the log or the artifacts. The results appear in `summary.json` under `/app/family (Back during a one-time link)` and `/app/family/invitations (new caregiver account)`. Playwright navigates history directly and does not apply the browser rules that skip entries added without a user gesture. The device check in [RELEASE_GATE](../operations/RELEASE_GATE.md) T-29 covers those.

## Known overflow allowlist

`scripts/mobile-layout-known-overflow.json` lists overflow that is already known, as `{ "route", "viewport", "reason", "removedBy" }`. `route` is a route `path` from `scripts/mobile-layout-routes.mjs` (for example `/app/patients/[rel]/programs/[pid]/rounds/1`), `viewport` is a phone viewport name, and `removedBy` is the redesign phase that removes it (for example `M5`). A newly audited route that overflows is allowlisted with the overflowing element the audit printed as its reason and fixed in a later phase, not in the PR that adds the route.

The default mode fails when:

- a phone viewport overflows and the route/viewport is not in the allowlist;
- an absolute descendant escapes a scroller, with no allowlist for escapes;
- an allowlisted route/viewport no longer overflows (stale entry: delete it in the PR that fixed it);
- a route answers 4xx/5xx, redirects away from the requested path, or fails to load.

`--report-only` collects screenshots and the summary and never fails. Results are also written to `.artifacts/mobile-layout/summary.json`.

Each route/viewport has one status, in precedence order: `error`, `overflow`, `escape`, `stale-allowlist`, `known-overflow`, `ok`. Escape details are included even when another failure takes precedence.

## Running it

Install Playwright outside the repository (no application dependency or lockfile change):

```powershell
npm install --prefix "$env:TEMP/demi-mobile-layout-tools" --no-package-lock --no-audit --no-fund playwright@1.58.2
$env:DEMI_PLAYWRIGHT_MODULE="$env:TEMP/demi-mobile-layout-tools/node_modules/playwright/index.mjs"
$env:DEMI_CHROMIUM_EXECUTABLE='C:/Program Files/Google/Chrome/Application/chrome.exe'
npm run test:db:up
try {
  npm run prisma:migrate:test
  if ($LASTEXITCODE -ne 0) { throw 'Migration failed' }
  npm run test:mobile:layout -- --report-only
  npm run test:mobile:layout
  if ($LASTEXITCODE -ne 0) { throw 'Mobile layout audit failed' }
} finally {
  npm run test:db:down
}
```

Without an installed Chrome, install the matching Playwright Chromium in the tooling directory and omit `DEMI_CHROMIUM_EXECUTABLE`. Add `-- --production` to audit the production build.

The targeted Home profile (`-- --home`) writes `.artifacts/home-visual-identity/`. Adding `--liff` (`-- --home --liff`) opens every Home view through the Workspace LIFF entry instead (`/?liff.state=<route>`). The mocked SDK is aliased only in the disposable copy, and the run asserts the secondary redirect and destination-document initialization before measuring. It writes `.artifacts/home-visual-identity-liff/`. Compare the two runs with `node scripts/compare-home-visual-audits.mjs --same-presentation <ordinary summary> <liff summary>`. The comparator checks both summaries against the shared matrix in `scripts/home-visual-audit-profile.mjs` and rejects duplicate, missing or unexpected cases. Use an explicit `--output` under `.artifacts/` to keep the Home run separate from earlier evidence. The targeted CI workflow below runs the ordinary Home profile.

The header profile (`-- --header`, matrix in `scripts/header-visual-audit-profile.mjs`) measures content headers, the root `AppHeader` and `MobileTopBar` at 320, 390, 768 and 1440 px, with the sidebar also collapsed at 1440 px. It writes to `--output` (default `.artifacts/workspace-header-visual-identity`) under the VI.6 artifact-path and manifest rules. `--baseline <ref>` renders that commit's `app/` and `src/` for before captures, and `--compare <before-dir>` writes before | after sheets. `--liff` limits it to fixed LINE destinations. Compare runs with `node scripts/compare-header-visual-audits.mjs [--markdown] <before summary> <after summary>`. The current matrix is 35 role routes × 4 widths (140 cases), including Network reporting under the parent-network Owner. Use `--vi7-matrix` on the comparator to replay the original 136-case evidence. The mocked LIFF subset is 92 cases.

The navigation profile (`-- --navigation`, matrix and declared artwork in `scripts/navigation-visual-audit-profile.mjs`) measures the desktop sidebar, the collapsed rail at 1440 px and the mobile bottom navigation for 26 role routes at 320, 390, 768 and 1440 px. It records each link's destination, name, current state, row, icon slot, label and pending count or dot geometry and every navigation image. It checks the action button, and opens the account menu with the sidebar expanded and collapsed. At 1440 px it runs with `prefers-reduced-motion: reduce`, checks keyboard focus on the current link and the rail tooltip, and on the declared cases holds one navigation to capture the pending spinner. It shares `--output` (default `.artifacts/navigation-visual-identity`), `--baseline`, `--compare` and `--liff` (390 px only) with the header profile. Compare runs with `node scripts/compare-navigation-visual-audits.mjs [--same-presentation] [--liff] [--markdown] <before summary> <after summary>`. The mocked LIFF subset is 14 cases and omits held pending captures. Same-build comparisons check the ordinary reference against the full ordinary matrix before selecting the LIFF cases.

For a focused desktop recheck, add `--desktop` to `--header` or `--home`. It runs only the declared 1440 px cases and defaults to a separate output directory. The harness waits for the Sidebar width to reach the 72 px rail before taking the collapsed screenshot.

## Targeted visual regression in CI

[Targeted visual regression](../../.github/workflows/visual-regression.yml) supports manual dispatch and path-filtered pull requests. A relevant change runs ordinary Home, Header and Navigation, then mocked LIFF Header and Navigation in one job. Running them sequentially lets each audit use the same disposable PostgreSQL instance without competing to reset it, and both mocked profiles can reuse the ordinary summaries. All captures use fixture accounts, a local synthetic auth provider and the isolated mock SDK.

The audit commands validate current artwork, capture requirements and geometry on the declared profiles and fail normally. To recheck raw evidence captured with the current harness, run the corresponding comparator with `--current <summary>` and add `--liff` for a mocked Header or Navigation summary. An approved historical comparison uses a pinned pre-change revision and a separate `--compare` directory. Use the two-summary same-presentation mode to compare one build across transports. The workflow uses current contracts and compares ordinary and LIFF summaries for matching cases.

Approved destination changes should update the independent fixture contracts in `scripts/home-visual-audit-profile.mjs` and `scripts/navigation-visual-audit-profile.mjs` in the same PR. Review the expected hrefs, labels, group or section order, accessibility names and current items against the intended role and workspace policy, including the collapsed rail and pending-action overrides. Keep the synthetic Hospital and relationship placeholders so changes in scope remain visible. Review the expected list and the new browser evidence together. The validators read these declarations directly, and the same-build LIFF comparison also keeps its separate ordinary and mocked case matrices.

Each audit step has an 8–10 minute budget, with a 55-minute job cap. The mocked harness logs database, provider, Next, authentication and SDK stages, uses 45-second browser step bounds and fails early if its first case does not complete. Logs, raw summaries and representative 390/1440 px captures are uploaded even on failure and retained for 14 days, enough for PR review without retaining the entire screenshot matrix. The existing five-job CI workflow remains in place. This document makes no branch protection claim for the targeted check.

## What it does not establish

Screenshots come from desktop Chromium with mobile emulation. Real Android/iOS and LINE rendering require separate acceptance. Screenshots support review, while CI assertions check measured contracts. The overflow check covers page-level horizontal scrolling. Clipping inside an element's own scroller remains outside its scope.
