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
