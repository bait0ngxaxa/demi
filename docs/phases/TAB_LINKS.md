# TABS-1: one component for link tabs — handoff

- Branch `feat/tab-links`, baseline `55f4c4a7` (#122). PR 1 of 2; PR 2 moves the report Hospital select to `HomeHospitalSwitcher`.
- Scope: presentation of tabs that are links. Hrefs, labels, order, visibility rules, data and copy are unchanged.

## Problem

Seven pages wrote their own link tabs, in four looks. Height and padding differed, and five of them had no focus style of their own (only the browser's default outline, which a scroll container can clip).

| Page | Before | Now |
| --- | --- | --- |
| คำขอบริการผู้ป่วย | Primary and secondary buttons | Underline |
| ผู้ใช้และสิทธิ์ | Underline, 44px, wrapped | Underline |
| เจ้าหน้าที่และ อสม. | Underline, 44px, wrapped | Underline |
| นัดหมาย | Underline, 48px | Underline |
| รายละเอียดผู้ป่วย | Underline, 48px | Underline |
| นัดหมายของผู้ป่วย | Segmented below `lg`, underline from `lg` | Same (`segmentedBelowLg`) |
| รายงาน scope switch | Segmented | Same (`variant="segmented" fillBelowLg`) |

## Decisions

| ID | Decision | Where |
| --- | --- | --- |
| T-D1 | One component, `TabLinks`: `<nav aria-label>`, a list, links with `aria-current="page"`, no prefetch by default | `src/components/ui/tab-links.tsx` |
| T-D2 | One underline spec, always inside `HorizontalTabNav`; the focus ring is inset because the scroll container clips an outer ring | same |
| T-D3 | The segmented look is the one exported by `LocalNavigation`, whose button API is unchanged | `local-navigation.tsx` (not edited) |
| T-D4 | All seven pages use it; `HospitalReportScopeSwitch` is a thin wrapper | the pages above |
| T-D5 | Steppers, filter chips and client-side tabs are not link tabs | — |

## Behaviour to know

- Links on ผู้ใช้และสิทธิ์, เจ้าหน้าที่และ อสม. and the report scope switch used Next's default prefetch. They no longer prefetch, like the other tabs.
- On ผู้ใช้และสิทธิ์ and เจ้าหน้าที่และ อสม. tabs that do not fit on a narrow phone now scroll sideways instead of wrapping.
- The report switch and the patient hub now also render a list, so a screen reader announces the number of tabs in the report switch too.
- In the patient hub the ring is outside the segment below `lg`, as before, because the segmented track has room for it. From `lg` it is inset.
- When a keyboard user tabs to a tab that is already mostly in view, Chrome does not scroll it fully into view. On นัดหมาย at 360px, "คำขอที่รอดำเนินการ" then shows with its last 27px cut off. `HorizontalTabNav` reveals only the current tab, on mount, and is unchanged.

## Not changed

Two admin pages also have hand-written segmented links that were not in the list for this phase: the filter on `app/app/admin/hospitals/hospital-network-directory.tsx` and `FilterSegments` on `app/app/admin/support/page.tsx`. They already use the segmented colours and a focus ring, but wrap on narrow screens.

## Tests

- `src/components/ui/tab-links.test.tsx`: markup, current page, prefetch, focus ring, reveal for underline only, and the three looks.
- `hospital-service-requests-workspace.test.tsx`: the groups are tabs with no button classes.
- `work-appointment-mobile.test.tsx`, `responsive-layout.test.tsx`, `patient-detail-page.test.ts` and `scroll-region-coverage.test.ts` follow the shared spec and file.

## Screenshots

Before and after, and the keyboard focus ring: [360px](../verification/tab-links/tab-links-360.png), [1280px](../verification/tab-links/tab-links-1280.png).

These are the real components rendered to static HTML with sample data in desktop Chrome, not a signed-in session. The active-tab reveal was run with the real `revealActiveTab` function, since static HTML does not hydrate. At 360px the four tabs of รายละเอียดผู้ป่วย all fit, so only นัดหมาย shows the scroll. Signed-in screenshots are in the CI artifact `mobile-layout-<PR number>`.
