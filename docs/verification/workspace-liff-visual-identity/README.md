# Phase VI.6 Workspace LIFF visual verification

> Superseded 2026-12-10: the entry-state table below records the pre-ENTRY-A screen (see [DESIGN.md](../../../DESIGN.md) Loading → Workspace entry screen).

Baseline: `main` at `98c194f0fa637abefb6300d548ab4f8ee184b3dd` (Phase VI.5, PR #82), with 22 canonical SVGs. Workspace LIFF remains transport only ([ADR-0031](../../adr/0031-workspace-liff-for-operational-line-entries.md)). Operational LINE entries still open the existing `/app/...` routes, and there is no LIFF route tree, dashboard or design system.

## Entry-state inventory

`WorkspaceLiffEntryScreen` is the only presentation shared by the root entry (`/`) and the public document shell (`/workspace-liff-document`). The changed presentation is limited to its header, indicator slot and panel border. `WorkspaceLiffEntry`, `WorkspaceLiffBootstrap`, the gateway, the history marker, the handoff store and Proxy are unchanged.

| State | Title (unchanged) | Busy | Indicator | Panel border | Slow hint |
| --- | --- | --- | --- | --- | --- |
| `CONTINUING` | กำลังเปิด DEMI | `aria-busy="true"` | `LoadingIndicator` | `line` | After 5 s |
| `INITIALIZING` | กำลังเชื่อมต่อกับ LINE | `aria-busy="true"` | `LoadingIndicator` | `line` | After 5 s |
| `REDIRECTING` | กำลังเปิดหน้า DEMI | `aria-busy="true"` | `LoadingIndicator` | `line` | After 5 s |
| `INIT_FAILED` | เปิดผ่าน LINE ไม่สำเร็จ | None | Attention glyph | `warning/30` | Never |
| `UNAVAILABLE` | ยังเปิด DEMI ผ่าน LINE ไม่ได้ | None | Attention glyph | `warning/30` | Never |
| `NAVIGATION_INVALID` | ลิงก์นี้ไม่ถูกต้อง | None | Attention glyph | `warning/30` | Never |
| `LOOP_STOPPED` | เปิดผ่าน LINE ซ้ำหลายครั้ง | None | Attention glyph | `warning/30` | Never |
| `CONTINUATION_FAILED` | เชื่อมต่อ DEMI ไม่สำเร็จ | None | Attention glyph | `warning/30` | Never |

Every state keeps its existing body copy, `role="status"` with `aria-live="polite"`, the `aria-labelledby` heading association and the 36 rem readable panel. Every state shows the decorative 40 px `workspace-entry` drawing in the header. No state adds a link, button, retry, reload, continue, close, timer or navigation side effect. The ordinary root's `noscript` web exit and the shell's `noscript` notice are outside the screen and unchanged.

## Entry evidence

[`scripts/workspace-liff-entry-visual.mjs`](../../../scripts/workspace-liff-entry-visual.mjs) copies the repository into a disposable directory. It adds a fixture page there that renders the production `WorkspaceLiffEntryScreen` for each state, then runs real Next.js dev and Chromium. It uses no database, LINE SDK or production switch. The slow-loading hint appears through its real five-second timer. `--baseline <ref>` renders that commit's `app/workspace-liff-entry.tsx` in the copy. The script asserts zero interactive elements, no horizontal overflow, the expected busy and spinner state, the polite live region, decorative loaded artwork and no cross-origin requests for every capture.

`--output` and `--compare` must resolve strictly inside `.artifacts/` ([`scripts/artifact-output-path.mjs`](../../../scripts/artifact-output-path.mjs)). The script rejects the repository root, `.artifacts/` itself, traversal, and a symlink or junction at any existing component beneath `.artifacts/` (intermediate, final or dangling). It does this before any server starts. With no alias left on either path, overlap between output and comparison directories is checked on the physical spelling, with case-insensitive matching on Windows. It never deletes recursively. A rerun removes only the files listed in the previous run's `.evidence-manifest.json`, and stops on any other content. Cleanup ([`scripts/evidence-cleanup.mjs`](../../../scripts/evidence-cleanup.mjs)) attempts manifest writing, browser shutdown, server termination, provider shutdown and disposable-copy removal independently. It reports each cleanup failure and rethrows the original run failure, never replacing it. Tests: `scripts/artifact-output-path.test.mjs`, `scripts/evidence-cleanup.test.mjs`.

| Evidence | Files |
| --- | --- |
| All eight states, after | [320](entry/after-states-320.png), [360](entry/after-states-360.png), [390](entry/after-states-390.png), [430](entry/after-states-430.png), [1440 px](entry/after-states-1440.png) |
| All eight states, before (`98c194f0`) | [320](entry/before-states-320.png), [360](entry/before-states-360.png), [390](entry/before-states-390.png), [430](entry/before-states-430.png), [1440 px](entry/before-states-1440.png) |
| Before and after at 390 px | [CONTINUING](entry/compare-continuing-390.png), [INITIALIZING](entry/compare-initializing-390.png), [REDIRECTING](entry/compare-redirecting-390.png), [INIT_FAILED](entry/compare-init-failed-390.png), [UNAVAILABLE](entry/compare-unavailable-390.png), [NAVIGATION_INVALID](entry/compare-navigation-invalid-390.png), [LOOP_STOPPED](entry/compare-loop-stopped-390.png), [CONTINUATION_FAILED](entry/compare-continuation-failed-390.png) |
| Slow-loading hint, before and after | [CONTINUING](entry/compare-continuing-slow-hint-390.png), [INITIALIZING](entry/compare-initializing-slow-hint-390.png), [REDIRECTING](entry/compare-redirecting-slow-hint-390.png), [INITIALIZING at 320 px](entry/compare-initializing-slow-hint-320.png) |
| Measured facts for all 44 captures | [summary.json](entry/summary.json) |
| Current registry (23 drawings) | [artwork-contact.png](artwork-contact.png) |

The 320, 360, 390, 430 and 1440 px sheets and the before and after comparisons were inspected. Thai headings wrap without clipped marks at 320 px, and failure states read as attention states rather than progress.

```powershell
npm install --prefix "$env:TEMP/demi-mobile-layout-tools" --no-package-lock --no-audit --no-fund playwright@1.58.2
$env:DEMI_PLAYWRIGHT_MODULE="$env:TEMP/demi-mobile-layout-tools/node_modules/playwright/index.mjs"
$env:DEMI_CHROMIUM_EXECUTABLE='C:/Program Files/Google/Chrome/Application/chrome.exe'
node scripts/workspace-liff-entry-visual.mjs --baseline 98c194f0fa637abefb6300d548ab4f8ee184b3dd --output .artifacts/workspace-liff-entry-visual-before
node scripts/workspace-liff-entry-visual.mjs --output .artifacts/workspace-liff-entry-visual --compare .artifacts/workspace-liff-entry-visual-before
npm run artwork:contact-sheet
npm run test -- app/workspace-liff-entry-screen.test.tsx app/workspace-liff-entry.test.tsx src/lib/artwork
```

## Shared Workspace reuse

LINE Rich Menu or Quick Reply → `https://liff.line.me/<Workspace LIFF ID><fixed path>` → root entry (`/`, `liff.init()`) → SDK secondary redirect → Proxy rewrites the document to the public shell → shell initializes → `router.refresh()` requests the existing protected route as RSC → existing app shell, Patient Home or Work Home.

| Concern | Source of truth | Phase VI.6 change |
| --- | --- | --- |
| Operational destinations | `LINE_WEB_NAVIGATION_PATHS` (12 fixed paths, including `/app` and `/app/personal`) | None |
| Patient Home shortcuts | `HomeShortcutGrid` with `resolveHomeArtwork()` | None |
| Work Home tiles and tool rows | Work Home projection, `HomeShortcutGrid` and `WorkHomeToolGroups` | None |
| Shell, header, sidebar, bottom navigation, screen model (ADR-0036) | `src/components/app-shell/*` | None |
| Account LIFF and transitions | `app/line/**`, `line-account-navigation.tsx` | None |

No LIFF resolver, grid, dashboard, route or role projection was added. `git diff 98c194f0 -- app/app src/components/home src/components/app-shell src/modules/line app/line` is empty.

## Ordinary browser and mocked Workspace LIFF

`npm run test:mobile:layout -- --home --liff` opens each Home through the Workspace LIFF entry. It uses the same real Next routes, protected layout, Supabase SSR cookies, sign-in server action, disposable PostgreSQL fixture and widths as the ordinary `--home` run. The mocked SDK is aliased only in the disposable copy. Every LIFF row asserted that the SDK performed the Workspace secondary redirect, and that the destination document initialized the Workspace LIFF before Home was measured.

Both runs used this branch on the same host. Both passed 91 of 91 cases, covering 10 role accounts and their Home routes at 320, 360, 390, 430, 1024, 1440 and 1920 px. Neither had page overflow, containment escapes or undersized links. The roles are Patient, OSM, Member, Owner, Parent network Owner, platform ADMIN, Patient + ADMIN, Patient + Member, Patient + OSM and restricted Member. The audit also checks four mobile grid columns, visible keyboard focus, decorative loaded SVGs, artwork inside each link and the multi-role switch to Personal.

```text
node scripts/compare-home-visual-audits.mjs --same-presentation <ordinary>/summary.json <liff>/summary.json
{ "views": 91, "links": 437, "illustratedLinks": 387,
  "contractSha256": "634239aa9f8e80ada0e92e9ab44fc9789080d7b503ba1610fde43bfde44a3a6c" }
```

The same projected destination shows the same artwork, label, order, group and touch target in both containers. The contract digest equals the Phase VI.5 final digest, so Home destinations, labels and grouping are unchanged since VI.5. Summaries: [ordinary](home/ordinary-summary.json), [Workspace LIFF](home/liff-summary.json).

| Ordinary (left) and Workspace LIFF (right) | Files |
| --- | --- |
| Patient Home | [320](home/ordinary-vs-liff-patient-personal-320.png), [390](home/ordinary-vs-liff-patient-personal-390.png), [430](home/ordinary-vs-liff-patient-personal-430.png), [1440 px](home/ordinary-vs-liff-patient-personal-1440.png) |
| OSM Work Home | [390 px](home/ordinary-vs-liff-osm-work-390.png) |
| Hospital staff (Member) Work Home | [390 px](home/ordinary-vs-liff-member-work-390.png) |
| Hospital Owner Work Home | [320](home/ordinary-vs-liff-owner-work-320.png), [390](home/ordinary-vs-liff-owner-work-390.png), [1440 px](home/ordinary-vs-liff-owner-work-1440.png), [Parent network Owner at 430 px](home/ordinary-vs-liff-network-owner-work-430.png) |
| Multi-role | [Patient + OSM Work](home/ordinary-vs-liff-patient-osm-work-390.png), [Patient + OSM Personal](home/ordinary-vs-liff-patient-osm-personal-390.png), [Patient + Member with long Hospital name](home/ordinary-vs-liff-patient-member-work-390.png) |
| Restricted workspace | [Member without tools](home/ordinary-vs-liff-restricted-member-work-390.png) |

The inspected pairs differ only in fixture appointment minutes, because fixture times are relative to each run. Full-page captures render the fixed bottom navigation at its viewport position, as in VI.5. A mocked Chromium LIFF is not the native Android or iOS LINE WebView. LINE's own header and footer are not represented.

### Comparator finding from VI.5

The VI.5 review found that the Home comparison did not enforce complete, unique role, route and viewport coverage. The Home matrix is now declared once in [`scripts/home-visual-audit-profile.mjs`](../../../scripts/home-visual-audit-profile.mjs): 10 roles, their routes and 7 widths, for 91 cases. `mobile-layout-audit --home` captures from that profile, and `scripts/compare-home-visual-audits.mjs` requires each summary to equal it exactly. The comparator rejects duplicate cases, incomplete row identities, missing expected cases and unexpected cases. This holds even when both summaries lack the same role or width. It also matches cases by identity instead of capture order. `--same-presentation` adds the artwork and touch-target equality used above. The original VI.5 mode is unchanged. Against the VI.5 artifacts it returns the same 91, 437 and 387 counts and the same digest as the previous comparator. It now rejects VI.5's partial recheck summaries, which cover only eight cases. Focused tests: `scripts/compare-home-visual-audits.test.mjs`. Hosted CI still runs only the standard layout audit, and the targeted Home profiles remain local evidence (deferred to VI.9).

```powershell
npm run test:db:up
try {
  npm run prisma:migrate:test
  npm run test:mobile:layout -- --home
  Copy-Item -Recurse .artifacts/home-visual-identity .artifacts/home-visual-identity-vi6-ordinary
  npm run test:mobile:layout -- --home --liff
  node scripts/compare-home-visual-audits.mjs --same-presentation .artifacts/home-visual-identity-vi6-ordinary/summary.json .artifacts/home-visual-identity-liff/summary.json
} finally {
  npm run test:db:down
}
```

## Protected source diff

Production changes are limited to presentation in `app/workspace-liff-entry.tsx` (`WorkspaceLiffEntryScreen` JSX and two imports), the shared `AttentionGlyph`, one registry entry and one SVG.

```text
git diff --stat 98c194f0 -- app/workspace-liff-gateway.ts app/workspace-liff-bootstrap.tsx app/workspace-liff-history.tsx \
  app/workspace-liff-document src/components/line src/modules/line proxy.ts next.config.ts app/page.tsx \
  src/lib/auth src/modules/auth app/line app/app src/components/home src/components/app-shell prisma
(empty)
```

The diff of `app/workspace-liff-entry.tsx` was reviewed by function. `WorkspaceLiffEntry` is unchanged: its initial state, effect, SDK loader condition, single-flight start, handoff writes, `flushSync` before `location.replace`, BFCache `pageshow` handler and `noscript` exit. The `copy` table and `WorkspaceLiffEntryState` are also unchanged. `WorkspaceLiffBootstrap` renders the same screen and is unchanged. The new SVG is served from `/assets/artwork/`, which Proxy returns as a static asset before the document rewrite.

## Asset integrity

[asset-digests.json](asset-digests.json) records SHA-256 values for every baseline file read from `98c194f0` and from the committed index.

| Group | Baseline | Current | Unchanged |
| --- | --- | --- | --- |
| Canonical SVGs | 22 | 23 (adds `workspace-entry.svg`) | All 22 byte-identical |
| LINE Rich Menu PNGs (`public/line/rich-menus`) | 18 | 18 | All byte-identical |
| LINE deterministic hash fixtures | 2 | 2 | Byte-identical |

`LineRichMenuArtworkKey` is still derived from the eleven-entry `illustrationTones` table in `scripts/line-rich-menu-illustrations.ts`, which is unchanged. No LINE provider, provisioning or reconciliation command was run.

## Real-device UAT boundary

**REAL DEVICE UAT — NOT EXECUTED.** The evidence here comes from Chromium with a mocked SDK. It does not establish native Android or iOS LIFF rendering, LINE's header or footer, LIFF-to-LIFF storage or native BFCache. Run the focused checks below with the existing [Workspace LIFF UAT](../../operations/LINE_WORKSPACE_LIFF_UAT.md) on an authorized build, and record results there.

| Check | Android LINE | iOS LINE | Chrome | Safari |
| --- | --- | --- | --- | --- |
| Entry header artwork renders sharply at 40 px and does not shift layout | | | | |
| กำลังเชื่อมต่อกับ LINE and the slow-loading hint are readable and calm | | | | |
| A failure state (for example an invalid LIFF path, UAT row 18) shows the attention mark and no control | | | | |
| Patient Home and Work Home artwork matches the ordinary browser | | | | |
| Workspace → Account (UAT rows 22, 29) and Account → Workspace (rows 27, 30) | | | — | — |
| Login return keeps the exact destination (rows 12, 31) | | | | |
| Back and refresh do not loop (rows 21, 26) | | | | |
| No ordinary in-app browser footer in Workspace flows | | | — | — |

Older UAT text expects “ลิงก์นี้ไม่ถูกต้อง” with a DEMI button (row 18) and quotes “กำลังเปิด DEMI ผ่าน LINE” (rows 21 and 27). ADR-0031 decisions 3 and 12 removed application controls from transport screens, and the current titles are listed in the inventory above. This phase did not restore the button or edit that historical checklist.

## Verification levels

| Level | Evidence |
| --- | --- |
| Source review | Protected diff above. Function-level review of the entry file. Asset digests |
| Automated tests | Entry presentation, lifecycle, Proxy, artwork registry and contact sheet, Home, LINE and comparator tests (commands below) |
| Browser emulation | Entry harness (44 captures), Home audits (2 × 91 cases), Workspace LIFF lifecycle harness in development and production modes |
| Production HTTP | Next smoke against a production build made in a disposable copy with synthetic configuration |
| Actual devices | Not executed |
| Assumptions | Mocked SDK timing approximates LINE. Windows Chromium rendering stands in for mobile WebViews. Owner visual acceptance pending |

## Lifecycle regression

All runs used isolated synthetic credentials, mocked LINE SDK responses, a local synthetic Supabase provider and the disposable PostgreSQL fixture. No LINE provider was contacted.

| Check | Result |
| --- | --- |
| `npm run test:workspace-liff:browser` (Next dev) | Passed 14 of 14 scenarios: A/F, B/E, C, D, G, H, I, J ×2, K ×2, L ×2, plus the SDK-owned LINE Login callback |
| `npm run test:workspace-liff:browser -- --production` (`next build` + `next start` in the disposable copy) | Passed the same 14 scenarios |
| Next smoke against a production build | 6 of 7 cases passed. The legacy OSM screening case failed, and failed identically at `98c194f0` (see below) |
| Static artwork from the production server | `/assets/artwork/workspace-entry.svg` returned 200 `image/svg+xml` and was not rewritten, both as an image request and with document headers |

Covered by these scenarios: SDK module and init delay before any protected RSC or URL change; the ten-second timeout without application controls; SDK rejection; LINE Login loop and continuation latches; exact login return; existing and expired sessions; the ordinary browser never loading the SDK; Workspace → Account → ordinary `/app` → reload → back/forward; BFCache and history restoration; and protected RSC failure recovery and stop. Unit coverage for StrictMode, handoff expiry and one-time consumption, storage failure, Proxy rewrite and the destination allowlist ran in the focused suite. The lifecycle assertions, fixtures and timings were not changed.

The first production attempt used the installed Chrome (`DEMI_CHROMIUM_EXECUTABLE`), which did not apply the harness's `--host-resolver-rules` mapping (`ERR_NAME_NOT_RESOLVED` for `demi.example.org`), so no scenario ran. The documented alternative — Playwright's own Chromium installed in the external tooling directory — then passed. This is a local browser environment difference, not an application result.

The Next smoke reads `.env` and `.next` from its working directory. To avoid building developer credentials, it ran unchanged inside a disposable copy with a synthetic `.env` (unreachable database, synthetic LIFF IDs). It was repeated on a `git archive` of `98c194f0`.

**Pre-existing finding (not addressed, outside VI.6 scope).** The smoke case `/app/patients/assigned?task=screening&liff.hback=2` expects a streamed redirect to `/login?returnTo=%2Fapp%2Fpatients%2Fassigned%3Ftask%3Dscreening`. The server instead streams a redirect to `/app/services` without a session, both at `98c194f0` and on this branch. This appears to be the OSM-SCREENING-IN-ROUND1 legacy redirect running ahead of the login-return path, or a stale smoke expectation. The real-browser scenario J (signed-out login with exact return, then จัดบริการ) passes. It needs a separate decision.

## Engineering commands executed

```text
npm run test -- app/workspace-liff app/page.test.tsx app/document-navigation.test.ts app/class-string-assertion-guard.test.ts \
  app/copy-distill.test.ts src/lib/artwork src/components/home src/components/app-shell src/components/line src/components/ui \
  src/modules/line src/lib/auth src/modules/auth app/app/personal/patient-personal-home.test.tsx app/app-header-family.test.ts \
  scripts --maxWorkers=3                                   140 files, 1,740 tests passed
npm run lint                                               passed (no new unbounded findMany)
npm run typecheck                                          passed
npm run line:rich-menu:assets -- --output .artifacts/line-verify-vi6
npm run line:rich-menu:assets -- --check --output .artifacts/line-verify-vi6   18 PNGs verified
npm run line:rich-menu:assets -- --check                   18 committed PNGs verified
npm run test:workspace-liff:browser                        14/14
npm run test:workspace-liff:browser -- --production        14/14 (Playwright Chromium)
npm run test:mobile:layout -- --home                       91/91
npm run test:mobile:layout -- --home --liff                91/91
node scripts/workspace-liff-entry-visual.mjs ...           44/44 captures, before and after
git diff --check 98c194f0                                  clean
```

Not executed: the complete default Vitest suite, PostgreSQL integration suite, hosted CI and a production build of the repository working directory. The smoke and production harness builds ran in disposable copies. Client bundle size was not measured. The production change adds one `<img>` element, one inline SVG glyph and no dependency.

## Remaining work

Owner visual acceptance. Real Android and iOS LINE UAT. Phase VI.4 provider rollout. Phase VI.7 workspace header identity. Phase VI.8 sidebar and navigation identity. Phase VI.9 consolidation, including hosted execution of the targeted Home profiles. The legacy screening smoke finding above.
