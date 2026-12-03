# Mobile layout audit

`npm run test:mobile:layout` (`scripts/mobile-layout-audit.mjs`) renders every app page the fixture can open, signed in and public, in real Chromium at two phone viewports and one desktop viewport. It does two things:

1. Saves a full-page screenshot of every route × viewport to `.artifacts/mobile-layout/<viewport>/<role>/<route>.png` (ignored by git) for human before/after review in redesign PRs. Screenshots are **not** compared pixel by pixel.
2. On the phone viewports, checks for horizontal page overflow (`document.documentElement.scrollWidth > window.innerWidth + 1`). When a page overflows, it reports the deepest visible elements that extend past the viewport and are not inside a clipping scroller (tag, id, the start of the class attribute, up to 40 characters of text). Text comes from the synthetic fixture only.

It follows the model of the Workspace LIFF browser test ([WORKSPACE_LIFF_LIFECYCLE_REMEDIATION.md](WORKSPACE_LIFF_LIFECYCLE_REMEDIATION.md)).

## In CI

The `Mobile layout audit` job of the DEMI CI workflow (`.github/workflows/full-integration.yml`) runs on every pull request to `main` and on manual dispatch, next to the other four jobs. It:

1. installs dependencies, generates Prisma Client, starts the disposable PostgreSQL (`npm run test:db:up`) and applies migrations (`npm run prisma:migrate:test`);
2. installs Playwright 1.58.2 in `$RUNNER_TEMP/demi-mobile-layout-tools` (outside the workspace, no lockfile change) with its Chromium and system dependencies, and points `DEMI_PLAYWRIGHT_MODULE` at it; the browser download is cached per Playwright version;
3. runs `npm run test:mobile:layout` in the default mode (development server, not `--production`);
4. always writes a table built from `summary.json` (`scripts/mobile-layout-summary.mjs`, failures first) to the job's step summary, uploads `.artifacts/mobile-layout/`, and stops PostgreSQL (printing its log first when the audit failed).

The job uses no repository secrets: every value is synthetic and run-scoped, as described below.

**What fails the job:** the same rules as the default local mode (next section): unlisted overflow at a phone viewport, a stale allowlist entry, a 4xx/5xx response, an unexpected redirect or a route that does not load. A harness failure before any route is checked (database, Next startup, sign-in) fails it too; the step summary then says no `summary.json` was written.

**Screenshots:** open the workflow run from the PR's checks → **Summary** → **Artifacts** → `mobile-layout-<PR number>` (`mobile-layout-<run id>` for a manual run). The zip holds `360x740/`, `390x844/` and `1280x800/` with one folder per role, plus `summary.json`. Artifacts are kept for 14 days; a re-run attempt replaces them. UI pull requests no longer attach screenshots by hand: reviewers use this artifact.

Local runs still work exactly as described in [Running it](#running-it).

## What runs

- **App:** a disposable copy of the repository (tracked and untracked non-ignored files, no `.env*`, no `.next`), with `node_modules` linked. Default: `next dev`. With `--production`: `next build` then `next start`, reached through the canonical public host like the LIFF harness. Both use Turbopack; the only changes to the copy are the Turbopack root (so the linked `node_modules` resolves) and `devIndicators: false` (so the dev badge does not cover screenshots).
- **Server environment:** the CORE deployment variables get synthetic, run-scoped values (identity hash secret, reporting cursor secret, a service-role key that only reaches the synthetic provider, an evidence bucket name, the public origin). No LINE variables are set, so LINE features render as unconfigured.
- **Sign-in:** the real `/login` page and server action. Only Supabase Auth is synthetic: a local provider with signed JWTs answers password sign-in and `/auth/v1/user` for the fixture accounts.
- **Database:** the disposable integration database only. The script checks `assertDisposableIntegrationEnvironment` and `assertDisposableIntegrationDatabase`, then **resets it** with the integration global setup (`tests/integration/database-isolation.global-setup.ts`) before seeding. The fixture stays in the database until the next reset.
- **Fixture** (`tests/mobile-layout/mobile-layout-fixture.ts`): one ACTIVE Hospital, its OWNER, one OSM assigned to one ACTIVE Patient with a Baseline, a Program with round 1 open, one upcoming appointment and one personal medication with doses at 08:00, 18:00 and 23:59. All three accounts have accepted the current legal terms. Accounts, roles and memberships are inserted the way the integration tests insert them. The Patient (`provisionPatientFixture`), OSM assignment, Baseline, Program, appointment and medication go through the application services. The Patient account is made ACTIVE directly instead of through interactive activation. No caregiver or ADMIN is seeded yet: their routes are excluded as `pending-fixture` until M6-2b (see [Coverage guard and exclusions](#coverage-guard-and-exclusions)).

## Routes and viewports

The routes live in `scripts/mobile-layout-routes.mjs`, shared by the audit and the coverage guard. Each entry names:

- `page`: the file route, the path of the `page.tsx` directory under `app/` with bracket segments exactly as on disk (for example `/app/patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]`);
- `path`: what the audit visits, the same segments with each bracket segment replaced by a placeholder or a literal value (for example `/app/patients/[rel]/programs/[pid]/rounds/1`). `path` is also the route name in `summary.json`, the screenshot file name and the allowlist key;
- `role`: `PATIENT`, `OSM`, `OWNER` or `PUBLIC` (no session).

Placeholders: `[rel]`, `[pid]` and `[aid]` resolve to the fixture's Patient relationship, Program and appointment; `[terms-label]` resolves to the label of the published Terms version the fixture accepted, read from the database after seeding. Add a placeholder only for an id the fixture already provides.

Pick the role that legitimately opens a page. A page that answers 403/404 or redirects away for the chosen role is a wrong role choice, not a finding. Some routes show a fallback state on purpose: the LINE pages show their not-configured state (no LINE variables are set), `/app/family/invitations` shows its invalid-link state (no invitation token), and `/app/hospitals/network` shows its no-network state (the fixture Hospital is not a network parent).

Viewports: `360x740` and `390x844` (device scale factor 3, `isMobile`, `hasTouch`), and `1280x800`. `EXPECTED_REDIRECTS` in the same module lists routes that redirect by design (the per-Hospital appointment history opens the appointment hub while care is ongoing, AF-4; `/app/hospitals/areas` opens the network view of hospital reporting); their screenshot shows where they land.

### Coverage guard and exclusions

`scripts/mobile-layout-route-coverage.test.mjs` runs in `npm run test` (no database). It enumerates every `app/**/page.tsx` (route groups `(...)` drop out of the path, private folders `_...` are skipped) and fails when:

- a page is neither audited nor excluded (the failure lists the missing pages);
- a page is both audited and excluded;
- a route or exclusion names a page that no longer exists;
- an exclusion is malformed: unknown category, a vague reason, `pending-fixture` without `removedBy`, or `removedBy` on another category;
- a route's `path` does not match its `page` segment by segment, or a route, expected redirect or allowlist entry is duplicated or not audited.

A new page therefore has to be added to `ROUTES` (preferred) or excluded in `scripts/mobile-layout-route-exclusions.json`, an array of `{ "page", "category", "reason", "removedBy" }`. Categories (closed list):

| Category | Meaning | `removedBy` |
| --- | --- | --- |
| `pending-fixture` | Needs accounts or records the fixture does not have yet (ADMIN, CAREGIVER, record detail pages) | the phase that adds them, e.g. `M6-2b` |
| `requires-external` | Cannot render without an external system the harness deliberately does not configure (LINE Login/LIFF, a third-party callback) | `null` |
| `non-page` | Returns a file or stream, or only performs an action, with nothing to lay out | `null` |

`reason` says concretely what is missing (for example "needs a CaregiverAppointmentGrant id"). Before excluding a public or token page, audit its real fallback: if it answers 200 without redirecting (an invalid-link message, a not-configured state, an empty state), audit that state. Exclude only a route that cannot render at all in the harness.

Full-page screenshots draw fixed elements (the bottom tabs) once, at the position they had in the first viewport, so the tab bar can appear partway down a long image. That is how full-page capture works, not a layout defect.

## Known overflow allowlist

`scripts/mobile-layout-known-overflow.json` lists overflow that is already known, as `{ "route", "viewport", "reason", "removedBy" }`. `route` is a route `path` from `scripts/mobile-layout-routes.mjs` (for example `/app/patients/[rel]/programs/[pid]/rounds/1`), `viewport` is a phone viewport name, and `removedBy` is the redesign phase that removes it (for example `M5`). A newly audited route that overflows is allowlisted with the overflowing element the audit printed as its reason and fixed in a later phase, not in the PR that adds the route.

The default mode fails when:

- a phone viewport overflows and the route/viewport is not in the allowlist;
- an allowlisted route/viewport no longer overflows (stale entry: delete it in the PR that fixed it);
- a route answers 4xx/5xx, redirects away from the requested path, or fails to load.

`--report-only` collects screenshots and the summary and never fails. Results are also written to `.artifacts/mobile-layout/summary.json`.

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

## What it does not establish

Screenshots come from desktop Chromium with mobile emulation. They do not establish rendering on real Android/iOS browsers or inside LINE, and they are not a visual regression gate. The overflow check covers page-level horizontal scrolling only; content clipped inside its own scroller is out of scope by design.
