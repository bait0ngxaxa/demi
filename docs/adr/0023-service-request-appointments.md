# ADR-0023: Service requests become appointment requests

- Status: Accepted — Product Owner decisions SR-D1..SR-D7, 2026-10-30
- Supersedes: the approve-then-book lifecycle of patient service requests (APPROVE with a permanent อสม. reassignment, then a separate "สร้างนัดหมายจากคำขอนี้"), effective when SR-B ships.
- Related: [ADR-0006](0006-transactional-business-operations.md), [ADR-0016](0016-network-patient-read.md), [ADR-0021](0021-caregiver-accounts-by-invitation.md)
- Amended by: [ADR-0027](0027-appointment-assignees.md) (2026-11-03) — a one-off visit no longer needs a service request; any ACTIVE อสม. of the Hospital may be an appointment's อสม. at any location.
- Amended by: [ADR-0029](0029-native-patient-services.md) (2026-11-04) — the three services are native to DEMI and always requestable at an ACTIVE Hospital; supersedes SR-D5 and the `HospitalServiceOffering` catalog.

## Context

"การขอรับบริการ" was a request for a service with an optional preferred อสม. Staff approved it by picking an อสม., which permanently reassigned the patient (`assignOsmToPatientInTransaction`), because an appointment may only target the patient's current assigned อสม.; staff then created an appointment from the approved request, which moved it to STARTED. The request carried no date, slot or note, the appointment lost the requested service (only `type`), and a new Hospital offered no service because offerings defaulted to disabled and missing rows read as disabled.

The Product Owner confirmed on 2026-10-30 that a service request is the patient asking for an อสม. home visit for one service, and that the hospital confirms it as an appointment.

## Decision

### Product decisions

- **SR-D1 — Confirm creates the appointment.** The hospital confirms a request ("ยืนยันนัด"), which creates the appointment in the same transaction; the อสม. then accepts or asks to reschedule through the existing appointment flow. Rejecting a request needs a reason, shown to the patient.
- **SR-D2 — One-off visit.** Choosing an อสม. other than the patient's assigned อสม. is a one-off visit: a request or its confirmation never changes the patient's `PatientOsmAssignment`.
- **SR-D3 — Choosing the อสม.** The patient chooses from the ACTIVE อสม. of the patient's own Hospital, with the assigned อสม. listed first and preselected, or "ไม่ระบุ — ให้โรงพยาบาลจัดให้". There is no area model finer than the Hospital/รพ.สต. (`OsmHospitalRelationship` has no area or village), so "อสม. ในพื้นที่" means the อสม. of that Hospital.
- **SR-D4 — Service on the appointment.** The requested service is stored on the appointment and the appointment type is derived from it: SCREENING → ASSESSMENT, FOLLOW_UP → FOLLOW_UP, EMPOWERMENT → EDUCATION (`SERVICE_APPOINTMENT_TYPE`). Hospital-initiated appointments may set the service too (optional).
- **SR-D5 — Offered by default.** Every Hospital offers all three services by default; staff can switch a service off. *Superseded 2026-11-04 by [ADR-0029](0029-native-patient-services.md): the services are native and always requestable at an ACTIVE Hospital; no Hospital setting switches them off, and a request stores its `serviceCode`.*
- **SR-D6 — Preferred date and slot.** The patient states a preferred date, from tomorrow to 60 days ahead on the Asia/Bangkok calendar (`isValidPreferredDate`), and a slot เช้า / บ่าย / ตามสะดวก, plus an optional note (≤ 500 characters); no exact time. Staff set the exact time on confirmation.
- **SR-D7 — Patients only.** Caregivers do not request on the patient's behalf in this release.

### Two appointment sources

An appointment comes either from the hospital booking the patient (unchanged; `sourceServiceRequestId` null, service optional) or from a patient request the hospital confirms (`sourceServiceRequestId` set, service required).

### Request lifecycle

```text
PENDING ──ยืนยันนัด (appointment created)──▶ STARTED  "ยืนยันนัดแล้ว"
PENDING ──ไม่อนุมัติ (reason required)──────▶ REJECTED
PENDING ──patient withdraws───────────────▶ WITHDRAWN
APPROVED (legacy) ──book──────────────────▶ STARTED
```

The enum values are kept. STARTED now means the appointment is booked. APPROVED is legacy: no new writes after SR-B; existing APPROVED rows stay readable and can still be booked.

### Visiting อสม. access (SR-B: appointment level only)

An อสม. reads and records only for patients currently assigned to them. A one-off visiting อสม. (`isOneOffVisitOsm`: the appointment comes from a request and its อสม. is not the patient's current assignment) gets, conservatively, access to that one appointment only; access to the care record is SR-B2, for the Product Owner.

- Who: the appointment's `assignedOsmUserId`, an ACTIVE อสม. with an ACTIVE relationship to the appointment's ACTIVE Hospital (`hasOneOffVisitOsmScope`, the `visitOsm` scope of `resolveAppointmentAccessContext` when the caller names the appointment).
- Window: from confirmation while the appointment is SCHEDULED and no later than 24 hours after `scheduledAt`; completing, cancelling or no-show ends it.
- Scope: the appointment's detail as its อสม. sees it (patient display name, the contacts and location the appointment shows its อสม.), and the appointment actions of an assigned อสม. (`VISIT_OSM_APPOINTMENT_CAPABILITIES`): acknowledge on the patient's behalf, accept, ask to reschedule, record coordination. The appointment is listed in the อสม.'s work appointments. An assigned อสม. has no completion action, so neither has the visiting one; editing, cancelling and requesting cancellation are not included either.
- Not included: the patient directory and profile, appointment history, Program, rounds, screening, follow-ups, goals, evidence and care tracking; every other access service is unchanged and stays assignment-based.

The appointment's อสม. is checked when it is booked or changed: the patient's current assignment for a hospital booking, any ACTIVE อสม. of the Hospital for an appointment from a request. *Amended 2026-11-03 by [ADR-0027](0027-appointment-assignees.md): any ACTIVE อสม. of the Hospital for either source, and `isOneOffVisitOsm` no longer needs a request; the scope, window and exclusions above are unchanged.*

### Confirming and rejecting (SR-B)

- `confirmPatientServiceRequest` books the appointment through the staff booking path in one serializable transaction: type from the service, `serviceCode`, HOME_VISIT, the chosen อสม., `sourceServiceRequestId`; the request (PENDING, or legacy APPROVED) moves to STARTED with the reviewer and starter. It never assigns the อสม. The appointment nonce makes a retry return the same appointment. A request is booked only this way; `createAppointment` no longer accepts `sourceServiceRequestId`.
- `rejectPatientServiceRequest` needs a reason (trimmed, at most 500 characters), stored in `rejectionReason` and shown to the patient. Only a PENDING request is rejected.
- Both stay with an ACTIVE direct OWNER of the request's Hospital ([ADR-0019](0019-owner-administration-and-import-only-roster.md)). *Superseded 2026-11-01 by [ADR-0026](0026-member-operational-parity.md): an ACTIVE OWNER or MEMBER confirms and rejects; every other rule here is unchanged.*
- A patient request needs a preferred date and slot, checked on the server clock; a second open request (PENDING or APPROVED) for the same service is refused with a message. The patient may still withdraw a PENDING or legacy APPROVED request.
- A hospital booking may name a service (`serviceCode`), which sets the type; `type` alone is still accepted. Editing keeps the service and its type.

### Notifications (SR-B)

- A new request queues `OSM_SERVICE_REQUESTED` for the preferred อสม., else the patient's assigned อสม. (none without either): "มีคำขอรับบริการ<service> วันที่ <date> <slot> กรุณาเข้าสู่ระบบ DEMI เพื่อตรวจสอบ", with the same LINE binding and preference checks as other intents and no patient detail. It is sent only while the request is PENDING and its recipient still the one it names. The row names its request (`patientServiceRequestId`); the event value and the column come in two migrations because PostgreSQL cannot use a new enum value in the transaction that adds it.
- A confirmed visit queues the staff-booking notifications; `OSM_APPOINTMENT_ASSIGNED` goes to the visiting อสม., who is checked at send time as an ACTIVE อสม. of the Hospital.
- Requests no longer assign an อสม., so nothing writes `OSM_PATIENT_ASSIGNED` any more; queued rows are still delivered or dropped as before. *Superseded 2026-12-24: assigning a patient to an อสม. writes `OSM_PATIENT_ASSIGNED` again, one row for one action; a request or its confirmation still never assigns.*

### Data model (SR-A)

- `PatientServiceRequest` gains `preferredDate DATE`, `preferredSlot PatientServiceRequestSlot { MORNING AFTERNOON ANY }`, `note VARCHAR(500)` and `rejectionReason VARCHAR(500)`, all nullable for legacy rows. CHECKs: date and slot both null or both set; `note` trimmed and non-blank when present; `rejectionReason` trimmed, non-blank and only on REJECTED rows. The service requires a reason for every rejection from SR-B on; requests rejected before this ADR have none.
- `PatientAppointment.serviceCode PatientServiceCode NULL`, backfilled from the source request's offering. CHECK `sourceServiceRequestId IS NULL OR serviceCode IS NOT NULL`. No index is added until a query needs one.
- `HospitalServiceOffering.enabled` defaults to true. The migration inserts every missing (Hospital, service) row enabled and keeps existing rows unchanged. A Hospital that predates this ADR may have no ACTIVE OWNER yet (an ADMIN-registered Parent awaiting onboarding, a Child whose OWNER has not activated), so its rows are attributed to the earliest ACTIVE OWNER, otherwise to the user who registered it (`registeredByUserId`); a Hospital with neither makes the migration fail with the count. Every Hospital creation path (`createHospital`, bulk registration, `createChildFacility`) creates the three rows enabled in the same transaction, with the creator as actor; the creation is the audited event. *Superseded 2026-11-04 by [ADR-0029](0029-native-patient-services.md): `HospitalServiceOffering` is dropped, `PatientServiceRequest.serviceCode` replaces `offeringId`, and Hospital creation writes no service rows.*

### Phasing

- **SR-A:** this ADR, the migration, domain definitions (`SERVICE_APPOINTMENT_TYPE`, service and slot labels, `isValidPreferredDate`, `isOneOffVisitOsm`) and the create schema accepting `preferredDate`, `preferredSlot` and `note` (optional, not yet stored). The only behaviour changes are the enabled defaults and new Hospitals' offerings; booking from a request stores the service. No authorization, UI flow or notification change.
- **SR-B:** services: create with preferences, confirm (appointment in the same transaction, no reassignment), reject with a reason, visiting อสม. access at appointment level, the new-request notification, and the minimum UI to use them.
- **SR-B2:** the visiting อสม.'s access to the care record, once the Product Owner decides it.
- **SR-C:** patient and staff UX polish and notifications.

## Consequences

- A newly registered Hospital accepts every service request type immediately once it is ACTIVE; staff who do not offer a service must switch it off.
- The EMPOWERMENT label becomes "เสริมพลังใจ" everywhere, read from one domain definition.
- Writers that create appointments from a request outside the services (tests, scripts) must set `serviceCode`.

## Open questions

- SR-B2: whether a visiting อสม. may read or record the care items of the requested service.
- *Closed 2026-12-24 (Product Owner):* a visiting อสม. hears about a reschedule and a cancellation of the visit, as the patient's assigned อสม. and caregivers do. When the same edit gives the visit to someone else, a new one-off อสม. gets `OSM_APPOINTMENT_ASSIGNED` only and the former one `OSM_APPOINTMENT_UNASSIGNED` (amendment below).

## Amendment — an อสม. is told not to go (Product Owner, 2026-12-24)

- **Care ends.** The end cancels every SCHEDULED appointment, overdue ones included. The อสม. of each future one gets `CANCELLED`, whether they are the patient's own อสม. or a one-off visitor. The patient, caregivers and staff get nothing, and an overdue appointment tells nobody. This is the only message that is sent for an ended relationship. It needs the recipient to be the appointment's own อสม. and still an ACTIVE อสม. of the ACTIVE Hospital.
- **The visit is given to someone else.** When an edit removes or replaces a one-off อสม. while the old time is still ahead, they get `OSM_APPOINTMENT_UNASSIGNED`, whether the visit goes to an อสม., to staff or to nobody. The patient's current อสม. gets none, because they still see the appointment.
- **Its row survives later edits.** It keeps the old time in `previousScheduledAt`, because the same edit may move the visit and the former อสม. knows it by that time. At send time the appointment's version and status are not compared, so it is also sent after a cancellation or the end of care. It is dropped when the visit is theirs again, when the old time has passed, or when they are no longer an ACTIVE อสม. of the ACTIVE Hospital. A CHECK allows the old time on this event only.
- **Not covered:** a new assigned อสม. for the patient, whose future visits move with them, and an อสม. who leaves the Hospital.
