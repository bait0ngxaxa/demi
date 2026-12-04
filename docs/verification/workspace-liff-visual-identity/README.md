# Phase VI.6 Workspace LIFF visual verification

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

The VI.5 review found that the Home comparison did not enforce complete, unique role, route and viewport coverage. `scripts/compare-home-visual-audits.mjs` now rejects duplicate cases, incomplete row identities, and any role and route missing at an audited viewport. It also rejects cases present on only one side, and matches cases by identity instead of capture order. `--same-presentation` adds the artwork and touch-target equality used above. The original VI.5 mode is unchanged. Against the VI.5 artifacts it returns the same 91, 437 and 387 counts and the same digest as the previous comparator. It now rejects VI.5's partial recheck summaries, which cover only eight cases. Focused tests: `scripts/compare-home-visual-audits.test.mjs`. Hosted CI still runs only the standard layout audit, and the targeted Home profiles remain local evidence (deferred to VI.9).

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
