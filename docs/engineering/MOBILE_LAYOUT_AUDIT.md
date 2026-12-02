# Mobile layout audit

`npm run test:mobile:layout` (`scripts/mobile-layout-audit.mjs`) renders the main signed-in and public routes in real Chromium at two phone viewports and one desktop viewport. It does two things:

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
- **Fixture** (`tests/mobile-layout/mobile-layout-fixture.ts`): one ACTIVE Hospital, its OWNER, one OSM assigned to one ACTIVE Patient with a Baseline, a Program with round 1 open, one upcoming appointment and one personal medication with doses at 08:00, 18:00 and 23:59. All three accounts have accepted the current legal terms. Accounts, roles and memberships are inserted the way the integration tests insert them. The Patient (`provisionPatientFixture`), OSM assignment, Baseline, Program, appointment and medication go through the application services. The Patient account is made ACTIVE directly instead of through interactive activation. No caregiver is seeded because none of the audited routes is a family route.

## Routes and viewports

| Role | Routes |
| --- | --- |
| PATIENT | `/app/personal`, `/app/personal/appointments`, `…/appointments/[rel]`, the appointment detail, `/app/personal/care`, `…/care/[rel]`, `…/care/[rel]/programs/[pid]`, `/app/personal/health`, `/medications`, `/measurements`, `/services`, `/profile`, `/password`, `/app/more` |
| OSM | `/app`, `/app/patients/assigned`, `/app/patients/[rel]`, `…/appointments`, `…/programs/[pid]`, `…/programs/[pid]/rounds/1`, `/app/services`, `/app/more` |
| OWNER | `/app`, `/app/patients`, `…/patients/[rel]/appointments/new`, `/app/appointments`, `/app/appointments/new`, `/app/patients/service-requests`, `/app/users`, `/app/workforce`, `/app/hospitals/reporting`, `/app/more` |
| Public | `/login`, `/register`, `/recover` |

Viewports: `360x740` and `390x844` (device scale factor 3, `isMobile`, `hasTouch`), and `1280x800`. The route list lives in the `ROUTES` constant of the script. `EXPECTED_REDIRECTS` lists routes that redirect by design (today: the per-Hospital appointment history opens the appointment hub while care is ongoing, AF-4); their screenshot shows where they land.

Full-page screenshots draw fixed elements (the bottom tabs) once, at the position they had in the first viewport, so the tab bar can appear partway down a long image. That is how full-page capture works, not a layout defect.

## Known overflow allowlist

`scripts/mobile-layout-known-overflow.json` lists overflow that is already known, as `{ "route", "viewport", "reason", "removedBy" }`. `route` is the pattern from `ROUTES` (for example `/app/patients/[rel]/programs/[pid]/rounds/1`), `viewport` is a phone viewport name, and `removedBy` is the redesign phase that removes it (for example `M5`).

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
