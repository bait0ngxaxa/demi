# Guided tutorial videos

T1 is a local documentation tool. The [Mobile Layout Audit](MOBILE_LAYOUT_AUDIT.md) still owns CI layout checks and screenshots. No workflow invokes video generation. Nothing here authorizes a product action or changes production configuration.

## Local setup

Use the repository Node version, npm ci, npm run prisma:generate, Git, Docker Compose and a Thai-capable font. Put FFmpeg with libx264 and FFprobe on PATH. Use a trusted external Playwright installation matching the audit. Its own recording helper is separate from the system encoder.

Windows PowerShell (Docker may run in WSL through the existing integration runner)

```powershell
$tools = Join-Path $env:TEMP demi-video-tools
npm install --prefix $tools --no-package-lock playwright@1.58.2
& "$tools/node_modules/.bin/playwright.cmd" install chromium
$env:DEMI_PLAYWRIGHT_MODULE = "$tools/node_modules/playwright/index.mjs"
npm run tutorial:generate -- --list
npm run test:db:up
if ($LASTEXITCODE) { throw "Database startup failed" }
try {
  npm run prisma:migrate:test
  if ($LASTEXITCODE) { throw "Migration failed" }
  npm run tutorial:generate -- --scenario osm-services --device all
  if ($LASTEXITCODE) { throw "Recording failed" }
} finally {
  npm run test:db:down
  if ($LASTEXITCODE) { Write-Error "Database teardown failed" }
}
```

WSL with a Linux checkout, Linux dependencies and authorized Docker access

```bash
set -e
tools=$(mktemp -d)
npm install --prefix "$tools" --no-package-lock playwright@1.58.2
"$tools/node_modules/.bin/playwright" install chromium
export DEMI_PLAYWRIGHT_MODULE="$tools/node_modules/playwright/index.mjs"
npm run test:db:up
trap 'npm run test:db:down' EXIT
npm run prisma:migrate:test
npm run tutorial:generate -- --scenario osm-services --device desktop
npm run tutorial:generate -- --scenario osm-services --device mobile
```

Run from the repository root. Use one host and network namespace for all commands against this Compose instance. Each integration command, audit and tutorial takes a process-lifetime loopback lock on 55433. A busy port means stop and check for other runs. The lock cannot coordinate separate network namespaces, direct SQL or manual Compose operations. Never run those concurrently. Never use production .env, override connection strings, enable test national IDs or bypass Docker permissions. The disposable fixture resets data. Only start and tear down an instance dedicated to your session.

## Recording and review

The CLI checks arguments, committed integration settings, encoder support and a short Chromium recording. The shared audit harness checks the actual database identity before reset, provisions the existing mobile-layout fixture and runs a temporary Next copy without local environment files or dev indicators. It signs in through the real login form against local synthetic Supabase and passes in-memory state to separate warm-up and recording contexts. Keep credentials and patient data out of scenarios. Recording requests are restricted to the local app origin.

The OSM workspace links to /app/services. The fixture assigns one synthetic patient with round 1 open. The patient heading and named action in care-tracking-workspace-view.tsx identify that patient. The walkthrough opens the round, checks its fixture-specific URL and first heading, and stops before saving. No LINE or clinical submission is involved.

Each successful run atomically publishes .artifacts/tutorials/osm-services/<run-id>/<device>/ with tutorial.mp4, manifest.json and verification.json. Older runs remain separate. Raw WebM stays in a private pending directory until verified conversion. Normal errors remove pending files. After abrupt interruption, inspect ownership before removing a leftover .pending- directory. Never commit or publish recordings automatically.

Desktop is 1920×1080. Mobile is touch-enabled Chromium emulation at 390×844 CSS pixels. The encoder trims elapsed initial navigation time, converts to constant 25 fps H.264 yuv420p with fast start and no audio, and never scales or pads. The report records trim and source characteristics. FFprobe checks both streams and FFmpeg decodes the entire MP4. Timing can vary with machine load. Inspect frames at each step and around navigation, including first and last frames, for readable Thai, correct highlights and taps, unintended loading, sensitive data or errors. For example, run `ffmpeg -ss 3 -i tutorial.mp4 -frames:v 1 review.png` inside the artifact directory. Automated verification covers media and browser states only.

## Authoring

Copy scripts/tutorials/scenarios/osm-services.mjs and register the definition in runner.mjs, extending discovery and CLI tests when adding a second scenario. T1 ships one definition. Use a unique lowercase ID, Thai title, authenticated fixture role, devices, mobile-layout fixture, initial and completion states, and ordered steps. Paths must belong to the role in mobile-layout-routes.mjs. Use fixture placeholders. Warm-up visits each distinct destination directly, so use safe independently reachable pages.

Each step needs a short Thai heading and description, target and expected state (path and visible locator, optionally input value). Use exact role and name with optional mobile name, or text, label or testId. Supported actions are navigate (expected path), click, fill and select (synthetic value), scroll, wait and instruction. Targets must be visible before presentation. The runner scrolls to the target, tracks geometry and waits for expected state after presentation and action. Use seconds for explicit reading time or leave it proportional to text length. Disable cursor or spotlight independently. Choose small targets with space for a caption. An inert, hidden-from-accessibility popover follows the target and fails if no placement fits.

For failures use the reported stage and step. Check PATH, libx264, Chromium installation, Thai fonts, database startup and migrations, then compare semantic names with the live synthetic UI. Avoid printing browser state or tokens. Run `npm run test -- scripts/tutorials/tutorial.test.mjs` for focused feedback.
