# EMPTY-STATE: one shared empty box — handoff

- Branch `feat/empty-state`, baseline `f2309503` (#125). UI-POLISH PR 2 of 2.
- Scope: presentation only. Every message, the condition that shows it, its position and its links are unchanged.

## Decisions

| ID | Decision |
| --- | --- |
| ES-D1 | One component, `EmptyState` in `src/components/ui/empty-state.tsx`: `title`, optional description (`children`), optional `action`, `className` for spacing only |
| ES-D2 | One look: white, dashed `border`, left-aligned, no icon. The title is a `<p>`, not a heading |
| ES-D3 | Every hand-written box in the table below uses it. `PatientSelfEmptyState` and `SavedRecordEmpty` are deleted |
| ES-D4 | A one-line "ยังไม่มี…" in a card that holds other content stays plain text |

## Inventory

All of these now have the one look. "Centred" and "left" describe the old alignment.

| File | Before |
| --- | --- |
| `app/app/personal/`: `appointments/personal-appointment-hub.tsx` (2), `patient-self-appointment-content.tsx`, `patient-self-care-journey-view.tsx` (5), `patient-self-program-detail-view.tsx` (3), `patient-self-record-detail-views.tsx` (2) | `PatientSelfEmptyState`: this look already, so nothing changes on screen |
| `app/app/personal/`: `care/patient-followup-summaries.tsx`, `measurements/patient-self-measurement-workspace.tsx`, `medications/personal-medication-workspace.tsx`, `wellness/personal-{exercise,meal,weight-goal}-workspace.tsx` | `SavedRecordEmpty`: darker dashed border, no background, muted text, `py-5` |
| `app/app/services/care-tracking-workspace-view.tsx` | Local `EmptyState`: centred, `py-8` |
| `app/app/admin/hospital-onboarding/page.tsx` | Centred, `py-12`, larger title |
| `app/app/admin/reporting/global-admin-reporting-workspace.tsx` (2) | `Panel` with a dashed border, centred |
| `app/app/appointments/new/patient-picker-view.tsx`, `work-appointment-view.tsx` | Centred, `py-9` |
| `app/app/patients/patient-directory-view.tsx`, `assigned/assigned-patient-directory-view.tsx`, `activation/patient-activation-actions-workspace.tsx` | Centred, `py-8` |
| `app/app/patients/provision/patient-provisioning-workspace.tsx` | Centred, grey background, muted text |
| `app/app/patients/assign-osm/patient-osm-bulk-assignment-workspace.tsx`, `[relationshipId]/assignment/patient-osm-assignment-workspace.tsx` (2), `src/components/assignee/assignee-search-picker.tsx` | Left, grey background, `py-4`, muted text |
| `app/app/patients/[relationshipId]/`: appointment, follow-up and screening history, `goals/goal-plan-overview-view.tsx` (2), `programs/[programId]/program-{followup,goal}-history-view.tsx` | Centred, `py-8` |
| `app/app/patients/[relationshipId]/programs/[programId]/`: `followup-workspace.tsx`, `service-two-workspace.tsx` | Left, `py-8` |
| `src/components/support/support-report-list.tsx` | Centred, `py-10`, muted text |
| `app/app/hospitals/contacts/page.tsx`, `content/page.tsx`, `reporting/network-report-workspace.tsx`, `reporting/export/network-export-panel.tsx` | Solid border, no background, muted text |
| `app/app/workforce/workforce-import-workspace.tsx` | Solid border, centred, `py-8`, muted text |

`PatientSelfEmptyState` had 13 places in use, not 18; the other matches are imports and its definition.

## Details to know

- **Single-sentence boxes** were muted text and are now a title, so they read darker and slightly bolder.
- **เป้าหมายน้ำหนัก:** "ตั้งเป้าหมายน้ำหนัก" is now under the sentence. From `sm` it was at the right.
- **Meals and exercise:** `title` is a string, so the date in "… ในวันที่ {date}" is plain text instead of a `<time>` element. The words are the same.
- **Network export:** the "ไม่พบหน่วยบริการ…" box was announced to screen readers (`role="status"`). A wrapper keeps that, because `EmptyState` has no role.

## Borderline cases, left as they were

| Case | Reason |
| --- | --- |
| `hospital-content-list-workspace.tsx` and two in `hospital-report-workspace.tsx`: a solid `Panel` with a heading | Not in the requested list; `EmptyState` has no heading, so moving them would change the page's outline |
| `program-round-detail-view.tsx`: "ยังไม่มีรายการ เพิ่มรายการที่จะทำในครั้งนี้" in a solid `Panel` | Not in the requested list; it sits between the plan editor and the progress count |
| Neutral `Alert` boxes, e.g. คำขอบริการผู้ป่วย and the program report | Alerts are out of scope |
| `reporting-chart-frame.tsx`: the grey area of a chart with no data | Takes the chart's place inside a filled card |
| One-line muted text in cards and lists, e.g. `hospitals/network/page.tsx`, `hospital-network-directory.tsx` | ES-D4 |

## Tests

- `src/components/ui/empty-state.test.tsx`: title, description, action, no heading or role, and the look.
- `app/empty-state-guard.test.ts`: `border-dashed` is allowed only in `empty-state.tsx` and `round-strip.tsx` (the round in progress). There is no dashed drop zone.
- `work-appointment-mobile.test.tsx` no longer checks the old box's padding.
- `personal-weight-goal-review-lifecycle.test.tsx` and `wellness-private-response-matrix.test.tsx` walk React elements through `children`. They now also walk what `EmptyState` renders, so their "must not show" checks still see its text.

## Screenshots

Before and after: [360px](../verification/empty-state/empty-state-360.png), [1280px](../verification/empty-state/empty-state-1280.png). These use the real components with sample data in desktop Chrome, not a signed-in session. No page overflowed sideways at either width. Signed-in screenshots are in the CI artifact `mobile-layout-<PR number>`.
