# ADR-0045 — The end of care closes a Program without a stored status

Accepted 2026-12-24 (Product Owner). Builds on [ADR-0032](./0032-platform-admin-reopens-ended-care.md), whose decision 6 stays true: an ACTIVE Program continues after a reopen.

## Context

Ending care left the open Program ACTIVE. In reports that include ended care it looked like a Program in progress, and the Patient saw it as open. The Product Owner decided that it closes because care ended, that it does not count as completed, and that it continues where it stopped when a platform ADMIN reopens care.

## Decision

1. **The state is derived.** A Program is closed by the end of care when its stored status is ACTIVE and its relationship has `endedAt`. `patientProgramDisplayState` and `patientProgramDisplayStateWhere` in `src/modules/patient-program/domain/patient-program-display-state.ts` are the one definition, as `CARE_ENDED`. The end writes nothing to the Program. A COMPLETED Program stays COMPLETED.
2. **Reports count it on its own.** With ended care included, the dashboard, the filters, the rows and the Excel files show it as "สิ้นสุดการดูแลก่อนจบโปรแกรม". It is in neither the active nor the completed number, and its end-date cell stays empty. The default cohort and the nine Child values contain no ended care, so they do not change.
3. **The Patient sees it in their own history** with the same label and the date on which care ended.
4. **A reopen needs no step for the Program.** `endedAt` is cleared, so the Program is ACTIVE again with its rounds and its start date. Cancelled appointments stay cancelled.

## Why it is not stored

- `PatientProgramStatus` has ACTIVE and COMPLETED. A third stored value would need a migration and a review of every reader and of the database rules about completion.
- The end and the reopen would both have to change the Program, and a reopen would have to know which Programs the end had closed. The derived state cannot disagree with the relationship.
- Writing COMPLETED would claim a final assessment and a completion date that do not exist.

## Consequences

- A new reader of a Program's status that an ended relationship can reach must use the shared definition, not the stored status.
- Overdue and future appointments are stored as CANCELLED by the end, because an appointment is a separate record that a reopen does not restore ([ADR-0023](./0023-service-request-appointments.md) says who is told).
