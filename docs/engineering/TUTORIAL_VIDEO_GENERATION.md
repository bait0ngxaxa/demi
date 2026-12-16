# Guided tutorial videos

The tutorial engine is a local documentation tool. The [Mobile Layout Audit](MOBILE_LAYOUT_AUDIT.md) still owns CI layout checks and screenshots. No workflow invokes video generation. Nothing here authorizes a product action or changes production configuration.

## Discovery and guides

From the repository root after npm ci, run these commands without Docker, Playwright or media tools.

```bash
npm run tutorial:generate -- --list
npm run tutorial:generate -- --validate
npm run tutorial:generate -- --scenario patient-medications --manual
```

Listing and validation parse the entire explicit registry without importing the browser harness or writing files. Validation checks static definitions only. Manual mode needs Git and creates a new run containing only user-guide.md. It renders allowlisted Thai fields from the same steps, with a scenario hash prefix and source HEAD. Use committed sources for distribution. A manual makes no claim about playback or approval.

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

The OSM workspace links to /app/services. The fixture assigns one synthetic patient with round 1 open. The patient heading and named action in care-tracking-workspace-view.tsx identify that patient. The osm-services walkthrough opens the round, checks its fixture-specific URL and first heading, and stops before saving. No LINE or clinical submission is involved.

Each successful recording atomically publishes `.artifacts/tutorials/<scenario-id>/<run-id>/user-guide.md` and sibling device directories with tutorial.mp4, manifest.json and verification.json. Older runs remain separate. Raw WebM stays in a private pending directory until verified conversion. Normal errors remove pending files. After abrupt interruption, inspect ownership before removing a leftover .pending- directory. Never commit or publish recordings automatically.

Desktop is 1920×1080. Mobile is touch-enabled Chromium emulation at 390×844 CSS pixels. The encoder trims elapsed initial navigation time, converts to constant 25 fps H.264 yuv420p with fast start and no audio, and never scales or pads. The report records trim and source characteristics. FFprobe checks both streams and FFmpeg decodes the entire MP4. Timing can vary with machine load. Inspect frames at each step and around navigation, including first and last frames, for readable Thai, correct highlights and taps, unintended loading, sensitive data or errors. For example, run `ffmpeg -ss 3 -i tutorial.mp4 -frames:v 1 review.png` inside the artifact directory. Business verification applies only to the mutation profile below.

## Authoring

Start with the [coverage catalog](../user-manual/TUTORIAL_CATALOG.md) and [Thai presentation guide](../user-manual/TUTORIAL_STYLE_GUIDE.md). Verify current policy, persisted scope, entry points and labels on both devices. Copy a definition in scripts/tutorials/scenarios and explicitly import it in registry.mjs. Keep stable IDs unique. Supply Thai title, category, purpose, prerequisite, outcome and caution, the authenticated role, supported devices, required baseline, initial and completion states and ordered steps. Extend the validated role and guide labels together. Record one ID at a time with `--scenario <id> --device desktop|mobile|all`.

Standard profiles reuse the mobile-layout fixture. Tutorial-only preparation can add a separate intake patient, a pending request, a performed activity or earlier service rounds through existing services. The sacrificial warm-up visits initial and then only the optional warmup list of { path, visible } states. Never infer destinations from expected steps. Use only independently reachable reads without future IDs or submissions. Omit warmup for initial only. Do not pre-create an outcome being taught. New prerequisites need a verified synthetic setup under the same lock and identity checks before becoming eligible.

|ID|Role and requirement|Observable checks|
|---|---|---|
|osm-services|OSM assigned-round|Assigned name, open round 1 and first section|
|osm-round-vitals-save|OSM round-vitals-ready|Editable first round without vitals, six saved measurements and one audit event|
|hospital-staff-patient-search|MEMBER hospital-directory|Direct hospital relationship, submitted name query and matching detail URL and heading|
|patient-medications|PATIENT personal-medication|Own active item, detail control and saved schedule section|

Use role paths in mobile-layout-routes.mjs. The audit samples the shared patient detail route as OWNER. The schema admits specific shared routes for MEMBER based on server-side direct membership policies, independently of audit sampling. This is a documentation allowlist only. The server still enforces access. Use placeholders for fixture-specific resources. Keep warm-up destinations independently reachable and safe to open.

Each step needs a short Thai heading and description, target and expected state (path and visible locator, optionally input value or search matching the submitted value query parameter). Use exact role and name with optional mobile name and optional scope (main or mobileNavigation for the mobile bottom bar), or text, label or testId. Supported actions are navigate (expected path), click, fill and select (synthetic value), schedule (a week ahead) and today (date only), scroll, wait and instruction. Targets must be visible before presentation. The runner scrolls to the target, tracks geometry and waits for expected state after presentation and action. Use seconds for explicit reading time or leave it proportional to text length. Disable cursor or spotlight independently. Choose small targets with space for a caption. An inert, hidden-from-accessibility popover follows the target and fails if no placement fits.

For failures use the reported stage and step. Check PATH, libx264, Chromium installation, Thai fonts, database startup and migrations, then compare semantic names with the live synthetic UI. Avoid printing browser state or tokens. Run `npm run test -- scripts/tutorials/tutorial.test.mjs` for focused feedback.

## Reliability and local review

The harness observes Next exit by code or signal, registering before shutdown. Windows uses taskkill on the spawned tree and other hosts signal the owned child. An unconfirmed exit after five seconds fails cleanup and prevents publication. A prior failure remains primary. On Windows only, transient busy or access errors during recording removal or atomic rename get up to four bounded retries. Persistent errors still fail the run. Check for orphan workers after abnormal exits.

For each device save timestamped frames under review-frames/ alongside the MP4. Review the opening, each instruction, transitions around each click or tap and the ending. Note loading intervals, any risks and source revision in a local REVIEW.md. Require an independent review before approval. Never infer visual quality from the manifest.

The integration runner owns the 127.0.0.1:55433 listener through database cleanup. Full, focused and benchmark tests run via Vitest's Node API in that process. Direct Vitest runs with the integration or benchmark config acquire the same listener during global setup. The mobile audit, Workspace LIFF browser and tutorial also participate. The OS releases the listener on process exit. A standalone migration probes identity before locking so an invalid marker remains independently detectable, then checks it again under lock before deploy. Reset checks the marker inside its transaction. The lock covers individual commands only. Use one network namespace and never overlap Windows and WSL runners. After a crash check for surviving workers and stop only your own processes before restarting.

Warm-up uses a sacrificial fixture. For each recording the harness resets and provisions the database again, replaces synthetic sessions, verifies a fresh relationship and signs in again. The server and browser process are reused. Browser contexts and storage state are separate. Both variants must finish encoding, verification and harness cleanup before a combined directory is renamed into place. Earlier runs remain intact.

Each instruction checks geometry and visibility during animation frames and at the reading boundary. Disconnection, replacement, loss of visibility, missing popover or invalid placement aborts the run. The completion step is checked again after its state assertion. Click and tap first use Playwright trial actionability. A trusted pointerdown on the target positions the ripple at the real coordinates and dismisses the caption. Navigation may shorten the ripple. No artificial wait delays the application. Fill and select use Playwright directly without fabricating a click.

The CLI writes a JSON diagnostic to stderr with scenario, device when known, stage, category and safe reason. Step failures include step and action. A secondary cleanup failure is reported separately. For DATABASE_BUSY check competing commands, for OVERLAY_INTERRUPTED check placement and target stability, and for VIDEO_VERIFICATION_FAILED check media tools and source dimensions. Keep raw provider, browser and database errors private.

Run local checks with the external Playwright environment above.

```bash
npm run test -- scripts/tutorials scripts/integration-lock.test.mjs scripts/integration-database-safety.test.mjs
node scripts/tutorials/browser-check.mjs
```

The browser check serves synthetic markup through Playwright routing. It is separate from actual DEMI video review. Run lock tests outside active disposable workflows. Capture evidence from a committed revision and check revision and dirty status in each manifest. For local handoff create review-frames inside each device directory and extract frames with timestamps in seconds, for example

```bash
mkdir review-frames
ffmpeg -ss 2 -i tutorial.mp4 -frames:v 1 review-frames/02s.png
ffmpeg -i tutorial.mp4 -vf "fps=2,scale=360:-2,tile=5x4" review-frames/sequence-%02d.jpg
```

Check the opening, each caption, scrolling, navigation, interaction timing at full frame rate and completion. Record timestamps for selected frames. Keep automated results, agent inspection and independent reviewer approval separate. Review frames are local evidence prepared after generation. Do not upload recordings or frames.

## Verified mutation example

Use `npm run tutorial:generate -- --scenario osm-round-vitals-save --manual` without infrastructure, or replace --manual with --device all inside the guarded workflow above. The example in scenarios/osm-round-vitals-save.mjs reuses the OSM entry sequence, selects fixture "round-vitals-ready", fills the six numeric labels from measurements, clicks the visible submit control and requires the exact “รู้จักตัวฉันเอง” heading and checks step=KNOW_SELF when present (the server action can refresh in place) on the same resolved first round. Directory search still uses search for the value parameter. Duplicate expected query keys fail verification. Vitals use the existing program and round. Newly created appointment IDs are scoped to a single recording.

Register role compatibility in fixtures.mjs and implement the corresponding trusted verifyFixture checks there. Every fresh device uses the harness Prisma client after the locked identity-checked reset. Check active user, live relationship and direct membership, personal medication ownership or current OSM assignment as applicable. The pilot additionally checks the active program, first round without completion, VITALS and KNOW_SELF items without skips and absence of the target row. It relies on the seeded first round and real UI for field availability. Never seed a demonstrated result. The dated form uses the application default. This pilot does not test date editing, partial saves, corrections or repeated submission retries.

The returned read-only check runs after browser completion before encoding. It requires an open round, one additional vitals row with the six exact values, displayed service date, relationship, program, round and author, and one corresponding new audit event. FIXTURE_FAILED or BUSINESS_VERIFICATION_FAILED aborts the whole pending publication. Only pass indicators enter verification.json under business. No row, ID or credentials are exported. This is evidence of one committed operation, not a network request count. Automated checks do not confer visual approval. Keep review-frames and REVIEW.md beside the local evidence as described above and record agent and owner decisions separately.

## Hospital staff recordings

Use the MEMBER learning matrix in the [catalog](../user-manual/TUTORIAL_CATALOG.md) to select a single workflow. Run the discovery command after edits. For example, within the isolated recording procedure above run:

```powershell
npm run tutorial:generate -- --scenario hospital-staff-round-complete --device all
npm run tutorial:generate -- --scenario hospital-staff-program-followup --manual
```

The profile in fixtures.mjs selects prerequisite data independently of the actor. Each profile lists compatible roles. The optional verify function checks preconditions and returns a workflow-specific read-only check. Its presence selects business verification. A profile without it is a read-only lesson and may check additional prerequisites. A new mutation must register both parts. The browser does the demonstrated write. The shared fixture has no tutorial options enabled in normal audit runs.

For example, staff-closing prepares a completed custom activity through the service, leaving the round open. The UI confirms closure. The verifier inspects the completion, system skips and following guideline round. The learner navigates back to the overview. Opening a seventh round instead starts after six completions, verifies an empty plan in the UI and adds one custom item. Plan review, goal, Follow-up and adjusted goal are separate records.

- Capture service dates from the displayed date field before input or submission. Date-only database columns use the displayed calendar day at UTC midnight. The day is never recomputed from the recording end time. Appointment fields use Bangkok local time and the verifier checks the instant with +07:00. The schedule action targets 10:30 seven days ahead. Routine entry uses the current Bangkok date.
- For an appointment, only accept a UUID on the exact same-origin patient appointment detail path. Check it against the new row, creator, sole assignee, schedule, audit and suppressed notification intents. A request confirmation also checks the originating request. No LINE delivery worker participates. For other creations, verify scoped absence and cardinality before resolving the matching row. No arbitrary resource expansion is supported.
- The recording context checks the visible destination and inspects persisted outcomes before encoding. Failed checks discard both pending variants. Manual-only output skips the harness. Use the run manifest for source revision, dirty flag, profile, scenario hash, completed device-specific steps and video properties. Keep local review notes in REVIEW.md and frame sequences in each device's review-frames folder. Keep the local T2B1-INDEX.md separate from source control.
- For later OSM work reuse the measurements, booklet fields and per-device reset where appropriate. Resolve assignment, permissions, links and authorship independently. Staff access to hospital reporting, classification, program management or appointments does not establish OSM access. No photo upload, network write or external delivery is demonstrated.

## Role deliveries

Keep the existing guarded generator for internal scenes, including manual-only runs. Compose offline from the repository root with the same FFmpeg, FFprobe and Playwright setup. The command never starts the application, accesses PostgreSQL, runs fixtures or publishes externally.

```sh
npm run tutorial:compose -- --list
npm run tutorial:compose -- --role MEMBER --validate
npm run tutorial:compose -- --role MEMBER --device desktop
npm run tutorial:compose -- --role MEMBER --device mobile
npm run tutorial:compose -- --role MEMBER --device all
```

### Pinning a reviewed selection

Create the private UTF-8 file `.artifacts/tutorials/hospital-staff.inputs.json`. Use the exact run paths in T2B1-INDEX.md and T2A-cfa8807b.md, then deliberately replace each affected run. Never select by date. Record these fields.

- `composition` is `hospital-staff`. Set `reviewedAt` to the full commit reviewed for shared behavior.
- `clips[scenarioId][device]` contains `run` (directory UUID), `revision` from manifest.json, and lowercase SHA-256 hex digests `sha256` for tutorial.mp4, `manifest` for manifest.json and `report` for verification.json. Use Get-FileHash with SHA256 on the original bytes. Include `review` (actual visual status) and `disposition` (reason for compatibility).
- Treat the selection as trusted reviewer input. Compare recorder, overlays, setup, fixtures, verification, app and scenario diffs from each recorded revision. Check dirty runs against the evidence, completed steps and current definition. A dirty flag cannot reconstruct an uncommitted tree. Retain original manifests. Reject uncertainty and replace only the affected device through the guarded recording workflow above. Include recorded revisions in local Git history.
- For T2B.1 use the T2A search run `945b63f7-b9e6-46f8-8542-f32d9e8ae09c` at cfa8807b. Its entire Git tree must equal squash commit cbe340ba. The scenario added only warmup. Verify its hash without that property. Subsequent recorder changes add activity-specific actions, mobile step filtering, locators and navigation waits. Search has no mobile-only steps. No production or overlay changes intervened. The other indexed clips retain their instruction hashes and completion evidence. Replace create, reschedule and request processing on both devices after the location checks. The reschedule fixture specifies 45 minutes because the edit form supplies 30 when absent.
- Validate checks paths, evidence, Git ancestry and changes since review, stream format and full decoding before launching Chromium. A changed recording path requires renewed review. Preserve the lock with each release. To reconstruct it use the input manifest's composition, reviewedAt and inputs grouped by scenario and device with the pin fields above.

### Assembly and review

The composition registry validates complete role coverage. Add ordered chapter definitions there as future roles become available. The generator keeps per-scene isolation. Local Chromium renders Thai cards with system fonts. FFmpeg encodes cards with the existing x264 profile. Reject incompatible tracks, timestamps or parameter sets. Use the concat demuxer with automatic bitstream conversion disabled and video stream copy. No rescaling or trimming. See [concat and ffmetadata](https://ffmpeg.org/ffmpeg-formats.html), [stream copy](https://ffmpeg.org/ffmpeg.html), [FFprobe](https://ffmpeg.org/ffprobe.html) and [blackdetect](https://ffmpeg.org/ffmpeg-filters.html).

Compute independent timelines from verified 25 fps frame counts (40 ms per frame). MP4 has a flat intro at zero plus eight Thai chapters so the first chapter starts exactly at its card. Some players hide chapters. Topic timestamps in the combined guide point to the cards. Review the visible cuts even when chapter seeking works.

Each UUID under `.artifacts/tutorials/compositions/hospital-staff/` keeps the input and composition manifests, timeline, verification and REVIEW.md. Per-device directories contain cards, overview sheets with one midpoint per segment, sequence sheets every five seconds and transition sheets with three frames on either side of each cut. Check the final playback, high-complexity steps and Thai readability separately. Automated checks compare every packet hash in presentation order, decode timestamps, keyframes, chapter seeks, metadata, duration, fast start, full decoding and black frames. Only a matching chapter data track may accompany video. Black detection cannot establish instructional correctness.

Single-device output stays internal. Only all-device success renames staging into a fresh `.artifacts/deliveries/<uuid>/hospital-staff/` containing desktop.mp4, mobile.mp4 and user-guide.md. Failures leave previous deliveries untouched. Inspect the reported stage and correct inputs before retrying. Keep full rendering outside required CI. T2B.2 should replace the recorder's Thai label prefix วันที่ with explicit date capture semantics. Keep this behavior unchanged for T2B.1.

## Assigned and appointment-only OSM tutorials

The [capability matrix](../user-manual/OSM_TUTORIAL_SCOPE.md) maps each topic to its entry point, authority, synthetic profile and verification status. The directory profile provisions another patient with the same first name at the same hospital and verifies that the assigned search returns only the intended relationship. Intake uses a separate assigned relationship. Clinical profiles share the stage and persistence checks only after checking the OSM account, hospital and current assignment. The assessment verifier in scripts/tutorials/fixtures/assessments.mjs checks the instrument version, responses, recorder, linked round activity and audit event.

The visit fixture authenticates a second active OSM while preserving the original assignment. It checks the separate assigned directory and limits the tutorial routes to the workspace, appointment list and assigned detail. The server policies and integration cases remain authoritative. The visits verifier checks the regular assignment, current assignee, scheduled visit and suppressed notification intents before recording. After submission it checks the relevant history, author, audit and unchanged appointment. The new home visit uses the creation verifier and checks self-acceptance separately. Use the isolated server environment with no LINE worker, credentials or provider configuration. A browser request filter alone cannot establish server isolation.

### Calendar observations

Declare capture on the step that shows the field. An instruction on a label accepts serviceDate, assessmentDate, baselineDate or followupDate. Use routineDate with today and targetDate or schedule with schedule. The recorder reads the visible input after filling or during the instruction, rejects invalid calendar values and rejects conflicting repeats in the same recording. Date-only columns compare the displayed calendar day, while a local appointment time becomes an instant using +07:00. No Thai label prefix determines business meaning.

The nine pre-capture MEMBER definitions are reconstructed only at their recorded source revisions by removing the new capture annotation for hash comparison. All original media, manifest, verification and business checks remain required. Preserve the historical input lock. Reassess source changes before preparing a new reviewedAt revision.

### Offline assembly

Use the same input lock format as MEMBER in .artifacts/tutorials/osm.inputs.json with composition set to osm. Pin both devices for each scene explicitly after reviewing changes from its source revision. Run these commands from the repository root with the tools described above.

```sh
npm run tutorial:generate -- --scenario osm-round-pam --device all
npm run tutorial:compose -- --list
npm run tutorial:compose -- --role OSM --validate
npm run tutorial:compose -- --role OSM --device all
```

Only the generator needs the guarded disposable PostgreSQL environment. Shut it down before offline assembly. The final directory .artifacts/deliveries/<delivery-id>/osm/ contains desktop.mp4, mobile.mp4 and user-guide.md. Keep review samples and the generated timeline with the separate evidence in .artifacts/tutorials/compositions/osm/<run-id>/. Never publish individual scenes as the role delivery.

The one-off scene stops at the assigned work list. The detail page also queries Program context and handles ForbiddenError there, while the direct assignment filter returns NotFoundError. See the visiting OSM case in patient-core-flow.integration.test.ts. Keep detail mutations blocked for this actor until the product issue is resolved. Recheck access and record fresh clips before extending the composition. The [OSM matrix and review record](../user-manual/OSM_TUTORIAL_SCOPE.md) identify the selected delivery and evidence.
