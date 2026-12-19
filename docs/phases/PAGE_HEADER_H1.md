# HEADER-H1: page headers with depth — handoff

- Branch `feat/page-header-h1`, baseline `9499e21c` (#120)
- Scope: presentation of `PageHeader`, `HomeHero` and their skeletons. Copy, routes, data, artwork files, `MobileTopBar` and navigation are unchanged.

## Problem

The customer found the in-app headers flat: text on a light-green box. Only the module landing pages had artwork; every other header was a title with nothing beside it.

## Decisions (customer, option H1, 2026-12-19)

| ID | Decision | Where |
| --- | --- | --- |
| H1-D1 | Keep the HEADER-A panel: colour, border, radius, padding, layout | — |
| H1-D2 | Two quiet circles in the top-right corner, under the content | `HeaderBackdrop` in `header-depth.tsx` |
| H1-D3 | Artwork on a raised white tile; new `shadow-raised` token | `HeaderTile`, `header-artwork-size.ts`, `globals.css` |
| H1-D4 | No artwork: the module's line glyph on a smaller tile; `icon` overrides it, `null` removes it | `page-header-glyph-tile.tsx` |
| H1-D5 | Everything else in the header keeps its place; the mobile top bar never shows the tile | — |
| H1-D6 | Skeletons reserve the same tile | `loading-skeletons.tsx` |

## Where this differs from the request

- **The panel does not use `isolate overflow-hidden`.** The hospital picker in the platform admin's hospital report (`HospitalReportSwitcher`) opens a list below the header. Clipping the panel would cut it off, and isolating it would put it under later content. Only the circles are clipped.
- **Six headers on pages in `/app` name their glyph**, because `getMoreNavigationIcon` has no match for them and they would have had no tile: ข้อมูลสุขภาพ (`care`, as in the menu), โปรไฟล์ (`profile`), เพิ่มเติม (`more`), เปลี่ยนรหัสผ่าน and บัญชี LINE (`settings`), user detail (`profile`). The resolver is unchanged, so navigation icons are too.
- **The Work Home skeleton now reserves the tile.** It did not before, because the platform admin's hero has no artwork. That account now sees the title move left when the page loads; every other account sees no shift.
- The ข้อมูลสุขภาพ skeleton still had the old Hospital pill placeholder; it now matches the subtitle from #120.

## Worth knowing

- The glyph follows the pathname. A staff appointment detail is under `/app/patients/…`, so it shows the patients glyph; the patient's own appointment detail shows the appointments glyph.
- `header-border` and `brand-pale` are the same colour, so the line above the Hospital switch row fades where it crosses the large circle on phones.

## Tests

- `page-header.test.tsx`: tiles, glyph by pathname, `icon` and `null`, no match, top bar, circles.
- `home-hero.test.tsx`, `loading-skeletons.test.tsx`, `module-header-artwork.test.ts`.
- 50 test files that mock `next/navigation` now also return `usePathname: () => null`. Their assertions are unchanged.

## Visual check

Desktop Chrome 2x, real components with the app's CSS and font and sample data in static HTML (not a signed-in session): [360px](../verification/page-header-h1/phone-360.png), [1280px](../verification/page-header-h1/desktop-1280.png).

- No horizontal overflow in any case.
- Lowest text contrast is 5.82:1. It was computed for each text colour against the panel, each circle and both together, so it holds wherever the text falls.
- Focus rings and open lists are not clipped, because the panel does not clip.
- Skeleton tile and title start at the same position as in the real header when the title is one line.

Signed-in screenshots of every route are in the CI artifact `mobile-layout-<PR number>`.

## Follow-up: report header actions (2026-12-19)

**Problem.** On รายงานโรงพยาบาล for a parent Hospital, "ส่งออก Excel" floated about 60px above the title.

**Cause.** The report page passed its two header buttons as a vertical stack. `PageHeader` aligns the actions with the bottom of the title, so only the second button sat on the title line. This dates from #67; the taller tile made it easier to see.

**Fix.** The buttons are one row (`flex-wrap`, and `sm:flex-nowrap` from `sm`). The nowrap is an addition to the requested classes: without it, at 640px a long error message still pushed the network link to the next line. `PageHeader` and `ExportButton` are unchanged, and `DESIGN.md` now says header `actions` are a single row.

**Screenshots**, before and after, with no message, after a successful export and after a failed one: [360px](../verification/page-header-h1/report-actions-360.png), [768px](../verification/page-header-h1/report-actions-768.png), [1280px](../verification/page-header-h1/report-actions-1280.png). Real components with sample data and a stubbed download, not a signed-in session.

**What remains**, because `PageHeader` and the message column stay as they are:

- The success message makes the actions taller than the title, so the buttons rise about 25px from the centre of the title while it shows.
- A long error message makes the actions too wide to sit beside the title at 768px and 1280px, so the row moves under the title.
- At 360px the two buttons do not fit on one line. They stack under the title as before, with the message between them.

## Follow-up: report scope switch (2026-12-19)

**Problem.** On รายงานโรงพยาบาล, "โรงพยาบาลของฉัน" and "ลูกข่าย (N)" sat above the header: against the panel's top edge on desktop, and above the mobile top bar on phones.

**Cause.** Both report workspaces rendered `HospitalReportTargetSelector` before `PageHeader`, and `PageHeader` starts with the mobile top bar. The links also used button styles, so the page showed two green primary buttons. The child list at `?scope=network` had its own copy of the switch, with the network export as a third button.

**Fix.** The selector is now the first thing under the header, including the Hospital select for accounts with several Hospitals. The links use the segmented look of `LocalNavigation`, which exports its class names for this; its own markup and behaviour are unchanged. They are still links with `aria-current="page"`, and fill the width below `lg`. `DESIGN.md` has the rule.

`HospitalReportScopeSwitch` holds the two links once. The child list uses it too, and its "ส่งออกรายงานเครือข่าย" moved into the header actions. A Hospital without children gets no switch, because one selected segment does nothing; an account with several Hospitals keeps the Hospital select.

**Screenshots**, before and after, for a parent Hospital, its child list, one of its child Hospitals, several Hospitals, and Hospitals without children (one, and several): [360px](../verification/page-header-h1/report-scope-360.png), [768px](../verification/page-header-h1/report-scope-768.png), [1280px](../verification/page-header-h1/report-scope-1280.png). Real components with sample data, not a signed-in session.
