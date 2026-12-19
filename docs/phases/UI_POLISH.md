# UI-POLISH: readable text, focus reveal, switcher field, long titles — handoff

- Branch `feat/ui-polish`, baseline `d4b8a3c8` (#124). PR 1 of 2; PR 2 (shared `EmptyState`) follows after this one merges.
- Scope: presentation only. Copy, routes, queries, data and access rules are unchanged.

## U1: at least 14px on patient, caregiver and อสม. screens

| File | Text | Now |
| --- | --- | --- |
| `patient-health-summary.tsx` | Date and source under a health fact | `text-sm leading-5` |
| same | BMI explanation | `text-sm leading-5`, clamp removed |
| `personal-appointment-hub.tsx` | Subtitle in a family member's chip | `text-sm leading-5`, still one line below `lg` |
| `profile-editor.tsx` | ค่าปัจจุบัน | `text-sm leading-5` |
| `password-change-form.tsx` | Password policy | `text-sm leading-5` |
| `line-password-recovery-nudge.tsx` | ยืนยันล่าสุด | `text-sm leading-6`, like the text around it |
| `personal-weight-goal-controls.tsx` | Slider scale | `text-sm leading-5` |
| `assigned-patient-directory-view.tsx` | สถานะผู้ป่วย | `text-sm leading-5` |
| `service-progress-card.tsx` | Who does a step | `text-sm leading-5` |

- The BMI sentence needs about five lines in its tile at 360px, so the two-line clamp is gone. At 12px it already cut the height's date and source off. The BMI tile, and รอบเอว beside it, are taller.
- The chip keeps its 16rem limit and is 4px taller. The longer text means slightly less of the Hospital name fits before the ellipsis.
- The rule is in `DESIGN.md` (Typography) and `app/readable-text.test.ts` checks the five folders, with no exemptions.

[360px](../verification/ui-polish/u1-360.png), and the desktop-only อสม. label at [1280px](../verification/ui-polish/u1-assigned-1280.png)

## U2: a focused tab is revealed fully

`revealActiveTab(nav)` is now `revealTab(nav, tab)`. `HorizontalTabNav` uses it for the current tab on mount, as before, and for a link that gets keyboard focus.

It ignores focus from a mouse or touch press (`:focus-visible`). Otherwise the bar would scroll between press and release, the pointer would be over another tab, and the click could be lost.

[360px](../verification/ui-polish/u2-360.png): "คำขอที่รอดำเนินการ" was cut by 27px and is now fully visible.

## U3: the whole report Hospital field opens the picker

`HomeHospitalSwitcher` has `presentation?: "row" | "field"` instead of `surface`. `field` draws the white box on the row that the select covers. Its size is unchanged: 62px high for one line, at most `max-w-xl`.

- The keyboard focus ring is now around the field; it was inside it.
- The no-JavaScript "เปลี่ยน" button is now below the field instead of inside it, so its ring offset is `canvas`, the page colour.
- The select covers the area inside the field's 1px border, not the border line itself.

[360px](../verification/ui-polish/u3-360.png), [1280px](../verification/ui-polish/u3-1280.png)

## U4: the tile aligns with the first line of a long title

The title row is `items-start`, and the title moves down by half of (tile height − one line), in CSS (`1lh`). The offsets sit beside the tile sizes in `header-artwork-size.ts`. They apply only when a tile precedes the title, so a header without one is unchanged.

Measured at 360, 390, 640, 1023 and 1280px: one-line titles and the skeletons have the same positions and heights as before, with artwork and with a glyph. A title of several lines makes the panel 7 to 11px taller, because its text starts beside the tile's centre.

[360px](../verification/ui-polish/u4-360.png), [1280px](../verification/ui-polish/u4-1280.png)

## Not done, on purpose

- The platform ADMIN Work Home skeleton reserves a tile its hero does not have (a small shift for that one account type): accepted.
- The switch-row divider fades over the large header circle (`header-border` is the same colour as `brand-pale`): accepted.
- `FilterSegments` in `app/app/admin/support/page.tsx` and the filter in `app/app/admin/hospitals/hospital-network-directory.tsx` are filters, not tabs, and wrap by design. They do not use `TabLinks`.

## Still 12px, outside this phase's list

Decided in [UI-FINISH](UI_FINISH.md): badges and step text are now 14px, the rest of the named components stay at 12px.

These also reach patients, caregivers or อสม., and need an owner decision because staff screens share them:

- `round-step-timeline.tsx`: ตามแนวทาง, ผู้ป่วยบันทึกเอง and the date under a step, on the patient's service card; `round-strip.tsx`: the round numbers.
- `StatusBadge`, the mobile bottom navigation labels and `mobile-workspace-label.tsx`.
- `hospital-content-image-list.tsx`: the "N รูป" label on a picture.
- Patient detail, program, form and จัดบริการ pages under `app/app/patients/[relationshipId]` and `app/app/services`, which อสม. and Hospital staff both use.

## Screenshots

Before and after, from the real components with sample data in desktop Chrome, not a signed-in session. The same pages were used to measure U4, to press Tab and click through the tabs (U2), and to check which element receives a tap near each corner of the field (U3). Phones and screen readers were not tested. Signed-in screenshots are in the CI artifact `mobile-layout-<PR number>`.
