# UI-FINISH: Thai dates on the wellness pages, 14px badges and service-step text — handoff

- Branch `fix/ui-finish`, baseline `ca0f44d8` (#126). Follows [UI-POLISH](UI_POLISH.md).
- Scope: presentation only. Routes, queries, form values, stored data and access rules are unchanged.

## F1: Thai dates

`formatPatientIsoDate` (beside `formatPatientDateOnly`) turns a stored `YYYY-MM-DD` into "19 ธันวาคม 2569". It reads the date in UTC, so the browser's time zone cannot move it. Text that is not a real calendar date is returned unchanged.

| File in `app/app/personal/wellness/` | Text |
| --- | --- |
| `personal-wellness-workspace.tsx` | ภาพรวมวันที่ |
| `personal-meal-workspace.tsx`, `personal-exercise-workspace.tsx` | Date on a record, บันทึกประจำวันที่, the empty-list title, the edit/delete button names, the edit and delete dialogs |
| `personal-weight-goal-workspace.tsx` | วันที่เป้าหมาย, on the card and in the delete dialog (found by the search, not in the original list) |

- Every `<time>` keeps its ISO `dateTime`. Date inputs and submitted values keep ISO.
- No other ISO date is shown under `app/app/personal` or `app/app/family`. The medication list shows a short Thai date ("19/12/2569"), which is not ISO, so it was left.
- Years 1 to 99, which the date input accepts, are also returned unchanged: `Date.UTC` reads them as 1900 to 1999.

## F2: 14px badges and step text

- `StatusBadge`: `text-sm` with `py-1`. Height is 26.9px; it was 28.2px.
- `RoundStepTimeline`: ตามแนวทาง, the by-patient label and the date/meta line are `text-sm leading-5`.
- The components that stay at 12px are listed in `DESIGN.md` (Typography).

### Call sites changed because a badge wrapped

| Where | Problem | Fix |
| --- | --- | --- |
| Patient detail summary, `patients/[relationshipId]/page.tsx` | At 360px "โหลดความคืบหน้าไม่ได้" took two lines in its half-width cell | ความคืบหน้ารอบ spans both columns below `lg`; nothing was beside it |
| Patient directory, `patient-directory-view.tsx` | At 1024px "ลงทะเบียนเองเมื่อ …" took two lines | `whitespace-nowrap`; it uses 12px of the 32px column gap |
| จัดบริการ rows and their header, `care-tracking-workspace-view.tsx` | At 1280px "ไม่มีความเคลื่อนไหว" already took two lines at 12px, and longer stage names would follow | The status column is at least `10.75rem` wide from `xl`; the round strip shows three rounds per line there instead of four |

**Left open:** จัดบริการ between 1024 and 1279px. Its status column is only 80px wide at 1024px, so badges already took up to four lines. At 14px they take one line more and the rows are taller. Widening that column squeezed the round strip into a single vertical line, so a fix needs a different layout for that range.

Measured at 360, 1024 and 1280px with the longest labels: users, workforce and patient directories, appointment list, จัดบริการ, program rounds, patient summary, service card and wellness. Except for จัดบริการ at 1024px, no badge takes two lines, and no page scrolls sideways. Report rows and the other pages with badges were checked by reading their layout only.

## Screenshots

Before (ก่อน) and after (หลัง):

- F1 wellness, with and without records: [360px](../verification/ui-finish/f1-wellness-360.png), [1280px](../verification/ui-finish/f1-wellness-1280.png)
- F2 patient service card: [360px](../verification/ui-finish/f2-service-card-360.png), [1280px](../verification/ui-finish/f2-service-card-1280.png)
- F2 users directory and appointment list: [360px](../verification/ui-finish/f2-lists-360.png), [1280px](../verification/ui-finish/f2-lists-1280.png)
- F2 changed call sites: [360px](../verification/ui-finish/f2-layout-fixes-360.png), [1280px](../verification/ui-finish/f2-layout-fixes-1280.png)

These are the real components with sample data in Chromium, not a signed-in session. The patient summary is a copy of the page's markup, because the page does not export it. Phones and screen readers were not tested. Signed-in screenshots are in the CI artifact `mobile-layout-<PR number>`.
