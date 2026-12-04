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
