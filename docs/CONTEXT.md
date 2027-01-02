# DEMI Project Context

The orientation document for people and agents who work on DEMI. It describes the present system and links to the owner of each rule. When behavior changes, edit the affected section in place; do not append dated notes.

## What DEMI is

DEMI is a Thai-language NCD (diabetes and pre-diabetes) care application. A Hospital imports its patients, assigns a village health volunteer (อสม.), and records a care Program in service rounds. Patients and the caregivers they choose follow the same care on their phones, mostly from LINE. Product intent is in [PRODUCT.md](../PRODUCT.md) and visual rules are in [DESIGN.md](../DESIGN.md).

Delivery status:

- One production-ready codebase. No feature depends on an environment, a release label or a gate record ([ADR-0010](./adr/0010-production-ready-mvp-and-deployment-neutral-runtime.md)).
- UAT has passed for almost every flow. Production is not live. All data so far is synthetic.
- The demo runs on Vercel. The production target is one VPS ([DEPLOY_VPS](./operations/DEPLOY_VPS.md)).
- What still blocks opening is in [RELEASE_GATE](./operations/RELEASE_GATE.md). Open work is in [HANDOFF](./HANDOFF.md).

## Source of Truth

[AGENTS.md](../AGENTS.md) §3 defines the order in which sources win. It is the only ordering; this document does not repeat it. If a business rule that you need is written nowhere, do not guess: keep the operation fail-closed and ask.

## Domain vocabulary

### People and accounts

- **Person** is the human; **User** is the application account. One person has one Person and at most one User, whatever the number of roles or Hospitals ([ADR-0001](./adr/0001-person-and-user-identity.md)). A person is found by an HMAC of the Thai national ID. The number itself is stored only in the encrypted vault ([ADR-0037](./adr/0037-encrypted-national-id-for-report-export.md)).
- **Role** has five values. A User may hold several, within the limits in [Invariants](#invariants).

| Role | Who |
| --- | --- |
| `ADMIN` | DEMI platform administrator: Hospital registry and network, onboarding decisions, account recovery, legal documents, problem reports, system reporting. No routine patient care. |
| `HOSPITAL` | Staff of a Hospital, through a membership |
| `OSM` | อสม., through an OSM relationship with a Hospital |
| `PATIENT` | A person under care |
| `CAREGIVER` | An account created by accepting a patient's invitation ([ADR-0021](./adr/0021-caregiver-accounts-by-invitation.md)) |

- **OWNER / MEMBER** is the membership type of a `HOSPITAL` user in one Hospital. An **operator** is an ACTIVE OWNER or MEMBER; an **administrator** is an ACTIVE OWNER. Both need an ACTIVE User and an ACTIVE Hospital. The only definition is `src/modules/identity/services/hospital-authority.ts` ([ADR-0026](./adr/0026-member-operational-parity.md)).
- **Profession** (`DOCTOR`, `NURSE`, `COORDINATOR`, `OTHER`) describes a member. It grants nothing.
- **OSM relationship** links an อสม. to a Hospital. It gives no access to patients. **OSM assignment** (`PatientOsmAssignment`) links one อสม. to one patient relationship and gives care access to that patient. An อสม. is not a family caregiver.
- **Patient relationship** (`PatientHospitalRelationship`) links a patient to one Hospital. Care data, HN and Hospital profile belong to it. Name, date of birth, the DM / Pre-DM classification and the patient's own records belong to the person and are shared by all Hospitals ([ADR-0011](./adr/0011-patient-import-profile-persistence.md)).

### Hospitals and network

- **Hospital registry:** ADMIN registers Parent Hospitals, one at a time or by CSV. There is no Hospital Master ([ADR-0017](./adr/0017-retire-hospital-master.md)).
- **Network role:** ADMIN sets PARENT or CHILD. Names, codes and history never imply it ([ADR-0015](./adr/0015-admin-governed-hospital-network.md)).
- **Parent / Child network** (แม่ข่าย / ลูกข่าย): a Parent OWNER creates Child facilities (รพ.สต., PCU, PCC). A Child stays `PENDING_VERIFICATION` until its first OWNER activates ([ADR-0018](./adr/0018-parent-led-child-onboarding.md)).
- **Service area** (`HospitalServiceArea`): the operational Parent–Child association, with at most one active Parent for a Child. Ending it keeps history and ends the former Parent's access at once ([ADR-0014](./adr/0014-operational-hospital-service-areas.md)).
- **`RETIRED` Hospital** (ถอนออกจากรายชื่อ): an unclaimed registration that ADMIN withdrew with a reason. It is outside onboarding, network and reports, is never deleted, and ADMIN can restore it.
- **`hospitalCode`** (`H-XXXXXX`) is generated and internal. No screen, message, search or Excel cell shows or matches it. A list with duplicate names appends “· ลูกข่ายของ {Parent}” or “· ขึ้นทะเบียน {date}” (`src/modules/hospital-hierarchy/presentation/hospital-display-names.ts`). Child names must be unique inside one network.

### Care

- **Program:** one course of care on a patient relationship, `ACTIVE` or `COMPLETED`.
- **Round** (ครั้งที่ N): one service round of a Program. Rounds 1–6 follow the customer's booklet guideline; staff may add rounds up to 12 (`src/modules/patient-program-rounds/domain/round-catalog.ts`).
- **Plan item:** one task of a round's stored plan: a guideline step or a custom item. It is done, skipped with a reason, or removed softly ([ADR-0022](./adr/0022-plan-driven-service-rounds.md)).
- **Round tool** (เครื่องมือรายครั้ง, `RoundTool`): one of the eight booklet tools, recorded in the round whose plan lists it. "Service 1" is its retired name.
- **Follow-up** (การติดตาม, `PatientFollowup`): the measured result against a Goal Plan. Inside a Program it belongs to rounds 3 and later, and Follow-up 1 is round 3 (`toProgramRoundNumber`).
- **Baseline / Final Assessment:** the starting and closing state of a Program.
- **Three services:** คัดกรอง, ติดตาม and เสริมพลังใจ. They are native to DEMI, and a patient may request each at any ACTIVE Hospital that cares for them ([ADR-0029](./adr/0029-native-patient-services.md)).

### Family

- **Delegated caregiver:** an authenticated person who receives exact, read-only access from a patient. A delegated caregiver needs no PATIENT role. Kinship labels and the relationship itself grant no health data.
- **Caregiver invitation:** proposed by the patient, bound to the recipient's national ID, valid for 24 hours. A link or QR transports it and grants nothing.
- **Resource grant** (`PROFILE_SUMMARY`, `HEALTH_PLAN`, `MEDICATION`) and **appointment grant:** each is chosen by the patient, accepted by the caregiver under a versioned text, and revocable (`src/modules/family/domain/caregiver-sharing-contract.ts`).
- **Emergency contact** is contact information only. It is not a relationship, a grant or a legal representative.

### LINE

- **LINE binding:** the active link between a DEMI User and a verified LINE identity. It is an access channel, never identity or authority.
- **LINE readiness:** LINKED, plus a verified FRIEND, plus an APPLIED Rich Menu. UNKNOWN means unverified. Binding does not imply readiness, and neither implies that notifications are on: that is a separate opt-in ([ADR-0009](./adr/0009-demi-line-oa-liff-identity-and-messaging.md)).

### Contact phones

- **เบอร์ติดต่อโรงพยาบาล** (`HospitalContact`): what the Hospital publishes to its patients.
- **เบอร์ติดต่อบุคลากร:** see [WF-PHONE](#wf-phone--เบอร์ติดต่อบุคลากร).

### Decision IDs in comments

A comment may cite these IDs. WB is [WB_ALIGNMENT_DECISIONS](./requirements/WB_ALIGNMENT_DECISIONS.md), BF is [BUSINESS_FLOW_GAP_CANONICAL](./requirements/BUSINESS_FLOW_GAP_CANONICAL.md). `scripts/naming.test.mjs` reads the first column.

| ID | Meaning | Document |
| --- | --- | --- |
| `WB-DF-*` | Default chosen for the customer's whiteboard, open to correction | WB §ก |
| `WB-PD-*` | Whiteboard question that waited for a decision | WB §ข |
| `ก-*` | Customer decision | WB §จ–§ช |
| `SR-D*` | Service round rules. Self-registration is written `ADR-0020 SR-D*`, service requests `ADR-0023 SR-D*` | WB §R1; §SR-1; ADR-0023 |
| `R2-*` | Forms of the patient booklet | WB §R2 |
| `G-D*` | Booklet guideline of rounds 1–6 | WB, Booklet guideline |
| `FR-D*` | Flexible service rounds | WB §FR, ADR-0022 |
| `AS-*` | Staff-entered Achieve score | ADR-0022 |
| `BR-*` | Base rules of the report file | WB, มติพื้นฐานของไฟล์รายงาน |
| `V2-D*` | Report template v2 | WB, Report template v2 |
| `E3-D*`, `E4-D*` | Rounds 1–6 in the report file; the report screen | WB, Report rounds 1-6 only |
| `C-D*` | DM / Pre-DM counts in the report header | WB, Report DM / Pre-DM header counts |
| `NID-D*` | National ID in the report file | ADR-0037 |
| `N1-D*` | Hospital registry: withdraw, restore, repeat-safe registration | WB §N1, ADR-0017 |
| `N-D*` | Name shown for self-confirmation | WB §SR-1 |
| `UM-D*` | User management by the OWNER | WB §UM-1 |
| `O-D*` | Parent and Child onboarding | ADR-0018 |
| `LG-D*` | Legal documents and consent | ADR-0028 |
| `AF-*` | Appointment, caregiver and sharing work packages | WB §AF-1–§AF-6 |
| `AP-*` | Appointment assignees | ADR-0027 |
| `CARE-*`, `RPT-*` | Customer capabilities: care, reporting | BF §8.2, §8.5 |
| `M5-*` | Work screens below `lg` (`MOB-M5-*`) | [DESIGN](../DESIGN.md) |

## Invariants

### Architecture and transport

```text
Web page / LIFF → Server Action ─┐
LINE, exports, worker → HTTP API ┼→ Application Service → Policy → Prisma → PostgreSQL
Operator CLI ────────────────────┘
```

- Server Actions and Route Handlers are adapters: resolve the actor, validate, call a service, map the answer. Business rules, policies and Prisma orchestration live in `src/modules/` ([ADR-0005](./adr/0005-server-side-application-boundary.md), [ADR-0007](./adr/0007-client-transport-and-mobile-ready-architecture.md)).
- Add an HTTP endpoint only for a client that exists today. “A native app may need it” is not a reason.
- Workflow state lives in PostgreSQL, not in the browser, LINE or `localStorage`.
- Provider, storage and LINE calls never run inside a database transaction. External effects start after the commit.
- LINE messages come from the transactional outbox. A request never sends a push itself.

### Authorization

- Every decision is Role + Capability + Scope, on the server, from persisted state, and it fails closed ([ADR-0002](./adr/0002-role-capability-scope-authorization.md)). Menus, client state and request parameters grant nothing.
- MEMBER equals OWNER in everything except **Hospital management** and **user management**, which are OWNER-only. The capability table is in [OWNER_ADMINISTRATION_AND_CARE](./requirements/OWNER_ADMINISTRATION_AND_CARE.md). A guard test keeps every OWNER gate classified in [AUTHZ_CAPABILITY_INVENTORY](./requirements/AUTHZ_CAPABILITY_INVENTORY.md).
- An อสม. reads and records only for currently assigned patients. The one exception is a one-off visit: that appointment only, while it is SCHEDULED and until 24 hours after its time ([ADR-0027](./adr/0027-appointment-assignees.md)).
- Operators of a Parent read the patients of active Children, read-only, and every read is audited. The network path never authorizes a write ([ADR-0016](./adr/0016-network-patient-read.md)).
- Hospital **OWNER/MEMBER and OSM are mutually exclusive** for one person, across all Hospitals, while either relationship has not ended. Either may be combined with PATIENT ([HOSPITAL_OSM_COMPATIBILITY](./requirements/HOSPITAL_OSM_COMPATIBILITY.md)).
- A User with the ADMIN role, whatever its other roles, has no Family entry, cannot accept a caregiver invitation or grant, and cannot submit a problem report.
- A Hospital keeps at least one ACTIVE OWNER. Nobody assigns themself a role.

### Sessions

- Each verified browser session is an `AccountSession` row, stored as a hash ([ADR-0039](./adr/0039-account-session-registry.md)). A revoked session is refused on every protected request, even if the provider token is still valid ([ADR-0040](./adr/0040-account-session-revocation.md)).
- Sensitive account and governance mutations check that exact session as the first statement of their transaction ([ADR-0041](./adr/0041-transactional-session-authorization.md); coverage in [SENSITIVE_MUTATION_AUTHORIZATION](./engineering/SENSITIVE_MUTATION_AUTHORIZATION.md)). Pass the resolved actor object by reference; a copied actor is refused.
- An old session is never revoked for its age. Revoked rows are kept, without device details after 90 days ([ADR-0042](./adr/0042-account-session-retention.md)).

### Transactions and data

- `runSerializableTransaction` is the only Serializable runner and `src/lib/db/transaction-error.ts` the only classifier ([ADR-0043](./adr/0043-transaction-retry-policy.md)). Read authority and state inside the callback, and write the audit event in the same transaction.
- A user-visible create carries a submission nonce, so that a retry returns the first result. Look the nonce up within the caller's own scope, after authorization and before any rule that depends on the clock: a limit applies to a new record and never turns a saved one into a refusal. A used nonce with other values is refused, never confirmed.
- **Outcome of a write:** a validation, permission, session, conflict or not-found error saved nothing. An infrastructure or unknown error proves nothing (`isUnconfirmedOutcome`): the answer is `UNAVAILABLE` and the page shows an unknown outcome, never a failure. A cache refresh that fails after a commit leaves the save confirmed (`refreshAfterCommit`). H-54 in the [HANDOFF](./HANDOFF.md) lists what does not follow this yet.
- **Feedback belongs to its submission.** Messages, confirmations and the resend describe the request they came from, and disappear when the user starts another one. An unresolved request keeps its payload and nonce and locks the form until an answer proves the result. A refusal made from the saved record itself, such as a used nonce, proves it too: the resend goes, the draft stays, and only a new nonce can save it. A late answer never replaces a newer draft. A refused version keeps the draft and blocks the save until the user has compared it with the setting read again.
- History is ended, removed softly or superseded, not deleted. Database triggers guard append-only and frozen records.
- Audit metadata, logs and LINE payloads carry no national ID, password, token, phone number, free-text reason or health value.
- Row Level Security is on for every table and has no policies: only the server's database role reads data.
- Migration names and guards are described in the [README](../README.md#migrations).

### Text

Thai domain terms and user-facing copy stay in Thai. Copy rules are in [PRODUCT_LANGUAGE_GUIDELINES](./ux/PRODUCT_LANGUAGE_GUIDELINES.md).

## Module map

Each directory of `src/modules/`:

| Module | Responsibility | Decision |
| --- | --- | --- |
| `account-security` | Password change, mediated reset, LINE password recovery, takeover locks, break-glass | ADR-0012, 0030 |
| `account-settings` | Own contact details in personal settings | — |
| `appointments` | Appointments, requests to change them, work list, LINE appointment outbox | ADR-0023, 0027, 0033 |
| `audit` | `AuditEvent` writer and metadata schema | ADR-0006 |
| `auth` | Login, actor resolution, session registry, password policy, attempt throttle | ADR-0030, 0039–0042 |
| `care-tracking` | “จัดบริการ” work list, next step and care signals | ADR-0022, 0026 |
| `exercises` | Patient's own exercise records | — |
| `family` | Caregiver invitations, relationships and grants | ADR-0021 |
| `followups` | Follow-up records and achievement rate | ADR-0022 |
| `goals` | Goal Plans and activities, booklet catalog | ADR-0022 |
| `hospital-contact` | Published Hospital contact and location | — |
| `hospital-content` | News and knowledge that a Hospital publishes | — |
| `hospital-governance` | ADMIN registry: create, CSV, rename, suspend, retire | ADR-0017, 0018 |
| `hospital-hierarchy` | Read-only network structure and display names | ADR-0015 |
| `hospital-onboarding` | Public Parent application, ADMIN decision, Parent OWNER invitation | ADR-0003, 0024 |
| `hospital-service-areas` | Child facilities, associations, transfer, network read authority | ADR-0014–0016, 0018 |
| `hospital-settings` | Self-registration switch | ADR-0020 |
| `identity` | Identity hash, person and user resolution, Hospital authority, national-ID vault, workforce compatibility | ADR-0001, 0026, 0037 |
| `legal` | Versioned legal documents, acceptances, consent events | ADR-0028 |
| `line` | Binding, webhook, replies, Rich Menu, LIFF entry, LINE recovery | ADR-0009, 0031, 0033, 0035 |
| `meals` | Patient's own meal records | — |
| `medications` | Patient's own medication list, schedule and LINE reminders | ADR-0038 |
| `notification-scheduler` | Scheduler tick and readiness | ADR-0038 |
| `patient-activation` | Patient activation links, slips and first credential | ADR-0004, 0019 |
| `patient-assignment` | อสม. assignment, single and bulk | ADR-0026 |
| `patient-baseline` | Baseline of a Program | ADR-0011 |
| `patient-classification` | กลุ่มผู้ป่วย: DM / Pre-DM classification | — |
| `patient-directory` | Patient lists and detail for staff and อสม. | ADR-0016 |
| `patient-evidence` | Evidence photos in private storage, soft removal | ADR-0034 |
| `patient-final-assessment` | Final Assessment | ADR-0022 |
| `patient-hospital-profile` | Hospital-owned profile, health history, name correction | ADR-0011 |
| `patient-hospital-relationship` | End care (OWNER) and reopen care (ADMIN) | ADR-0032 |
| `patient-program` | Program lifecycle and round-one tools | ADR-0022 |
| `patient-program-rounds` | Rounds, plans, vitals, skips, Achieve score | ADR-0022 |
| `patient-provisioning` | Excel roster import | ADR-0011, 0019 |
| `patient-self` | Patient's own home, health summary, care and profile reads | — |
| `patient-self-measurements` | Values the patient measures (ค่าที่วัดเอง) | — |
| `patient-service-requests` | Request a service, confirm, reject, withdraw | ADR-0023, 0029 |
| `pending-actions` | Menu indicators, see [PENDING_ACTION_INDICATORS](./engineering/PENDING_ACTION_INDICATORS.md) | — |
| `platform-admin-bootstrap` | First ADMIN from the operator CLI | ADR-0028 |
| `reporting` | Dashboards, report rows, Excel and network export | ADR-0025, 0037 |
| `screening` | PAM and PROMs assessments | — |
| `self-registration` | Public `/register` by national ID | ADR-0020 |
| `support` | Problem reports to the ADMIN inbox | — |
| `user-management` | “ผู้ใช้และสิทธิ์” directory, unused-record deletion, suspected takeover | ADR-0020 |
| `weight-goals` | Patient's own weight goal | — |
| `workforce` | Staff and อสม. provisioning, lifecycle, activation, slips | ADR-0008, 0019 |

Shared code is in `src/lib/`, `src/shared/` and `src/components/`. Routes are in `app/`.

## Core flows

### Hospital onboarding

1. ADMIN registers a Parent Hospital. Its first OWNER comes from the public application at `/hospital/onboarding`, which ADMIN approves, or from an ADMIN invitation ([ADR-0024](./adr/0024-admin-parent-owner-invitation.md)). The two never run together: an open invitation hides the Hospital from the public list.
2. The Parent OWNER creates Child facilities at `/app/hospitals/network` and invites each first OWNER. Before the Child is ACTIVE the Parent reads nothing from it.

### Accounts

- **Staff and อสม.:** the Hospital OWNER adds them, one at a time or in bulk. They set their own password through an activation link: 72 hours, or 15 minutes for assisted activation. OWNER invitations for a Child or Parent last 24 hours. Five failed identity checks revoke a link. An existing ACTIVE User keeps the current credential.
- **Bulk submissions** keep receipts that replay the same result for each row. A revoked session stops them at the next row.
- **Patients:** only an OWNER adds patients, only by Excel import, also for one patient. There is no manual registration. Import adds new patients only: an existing one is reported as already present or in conflict and is never changed. Each file is bound to one Hospital, holds at most 500 records and commits row by row. Failed rows can be downloaded. The template has no dropdowns: staff type the values, and the server accepts only the exact words (`กลุ่มเสี่ยง` / `เบาหวาน`; `มี` / `ไม่มี` / `ไม่ทราบ`). The contract is `patient-import-v4-complete-baseline` (`src/modules/patient-provisioning/import/patient-import-contract.ts`).
- **First patient login:** a 24-hour activation link, an assisted activation, or `/register` with the national ID. `/register` works for people the Hospital already added, with no time limit, unless the OWNER switched it off ([ADR-0020](./adr/0020-self-registration-by-national-id.md)).
- **Pending accounts:** one activation path never sets the credential of a person who also holds pending authority of another kind or in another Hospital; it is refused ([ADR-0008](./adr/0008-workforce-provisioning-and-activation.md)). The exception is `/register`, within the relationships its capability names.
- **Caregivers:** a patient invites by national ID. A person without a DEMI identity creates a CAREGIVER-only account from that invitation. If a Hospital later adds the same identity, the account is suspended until a verified reset by ADMIN.

### Service rounds

- Creating a Program opens round 1. Ending round *n* opens round *n*+1 up to round 6; staff add later rounds. Each round stores its own plan, so a later guideline change never rewrites it.
- A round ends only with at least one done item. The rest is recorded as `NOT_DONE_AT_CLOSE`. A completed round is frozen, except for the staff-entered Achieve score.
- The assigned อสม., MEMBER and OWNER record and edit plans. The patient may record allowed items in the open round, and never overwrites a staff record. Staff see “ผู้ป่วยบันทึกเอง”.
- A Final Assessment needs at least six opened rounds, all completed.
- A service date in the future is refused. One before the latest date of the earlier rounds, or more than 30 days ago, is saved only after the user confirms a warning (vitals, Follow-up, Final Assessment); the stored date of vitals recorded again is not asked about twice, and ending a round only shows the same warnings.
- A Baseline can be edited until a Program uses it, and is then immutable. Its date cannot be in the future (Asia/Bangkok), in the form or the Excel import.
- The round strip and step timeline are shared components (`src/modules/patient-program-rounds/presentation/round-strip.tsx`) with one look for staff, patients and caregivers. Patient and caregiver projections are allowlists: they never carry the Achieve score, recorder names, clinical answers, free-text notes or staff controls.
- PAM and PROMs keep the versioned booklet forms in `src/modules/screening/`. Official wording is still pending ([HANDOFF](./HANDOFF.md)).

#### OSM-SCREENING-IN-ROUND1

แบบประเมิน PAM/PROMs ของโปรแกรมบันทึกจากครั้งที่ 1 เท่านั้น โดยเข้าทาง “จัดบริการ” (`/app/services`)

- ไม่มีเมนู “รอคัดกรอง” และไม่มีแท็บ “คัดกรอง” บนมือถือ
- แบบประเมินที่บันทึกโดยไม่มี `programId` ไม่นับในครั้งที่ 1 หน้า `/screenings/new` จึงเตือนและพาไปบันทึกจากครั้งที่ 1 เมื่อโปรแกรมยังขาดแบบประเมินนั้น
- Rich Menu ของ อสม. มี ผู้ป่วยที่ดูแล · จัดบริการ · งานทั้งหมด

### Appointments and service requests

- An appointment comes from a staff booking or from a patient request that an operator confirms. It has one assignee: any operator, or any ACTIVE อสม. of the Hospital. It shows who made it (ผู้นัดหมาย).
- An appointment cannot be created in, or moved to, the past: the time must be later than now, for staff, an อสม. and a confirmed request alike. An overdue appointment can still be edited without moving it.
- A booking or a move that overlaps another SCHEDULED appointment of the same assignee or patient in the same Hospital is saved only after the user confirms a warning; it is never refused. The warning says who is busy and when, without a name, and says nothing about other Hospitals.
- The assigned อสม. accepts or asks to reschedule. The patient acknowledges or asks to reschedule or cancel; an operator decides.
- A request states a preferred date (from tomorrow to 60 days ahead) and a part of the day; staff set the exact time. A second open request for the same service is refused. Rejecting needs a reason, which the patient sees. A one-off visit never changes the patient's assigned อสม. Caregivers do not make requests.
- An open request whose preferred date is before today in Bangkok is marked “เลยวันที่สะดวกแล้ว” for both sides and stays open; it is never closed automatically. The confirm dialog suggests a time only while it is later than now.

### End and reopen care

Only the OWNER ends care. Ending cancels every open appointment, overdue ones included, closes open requests, ends the อสม. assignment and revokes unused activation links. An open Program is closed because care ended: this state is derived from the relationship, not stored, and is not a completion ([ADR-0045](./adr/0045-care-end-closes-program.md)). Only ADMIN reopens, with a reason. The Program then continues where it stopped, and reopening restores nothing else ([ADR-0032](./adr/0032-platform-admin-reopens-ended-care.md)).

### Personal records and Hospital content

- Meals, exercise, the weight goal, self-measured values and the medication list belong to the patient, who alone writes them. They are kept apart from care records and are never treated as a clinical measurement. Reports use only the exercise minutes.
- Evidence photos are stored in a private bucket and shown through short-lived signed URLs, within the same patient scope.
- A Hospital publishes news and knowledge to its own current patients and staff.

### Reports and export

- Operators read their Hospital's dashboard and rows and may include ended care. A Program that the end of care closed is then counted on its own, neither active nor completed. Parent operators also read Child summaries and export the network, at most 5,000 Programs in one file, after a confirmation and with an audit for each Hospital ([ADR-0025](./adr/0025-network-report-export.md)). ADMIN reads the system report and exports one selected Hospital. Audiences and disclosure rules are in [REPORTING_ACCESS_CANONICAL](./requirements/REPORTING_ACCESS_CANONICAL.md).
- `docs/Dashboard App Demi.xlsx` is the **runtime export template**, not documentation. `next.config.ts` ships it and `src/modules/reporting/services/hospital-report-workbook-service.ts` fills it. Do not move or edit it as a document.
- The file covers rounds 1–6 only; later rounds are read on screen. A missing value is an empty cell. Column D is the national ID, decrypted only while the file is built. Screens show the HN.

### LINE entry and notifications

- One LINE Login channel holds two LIFF apps: **Account** (`/line/account`: link, unlink, recovery) and **Workspace** (operational entries, `/app/...`) ([ADR-0031](./adr/0031-workspace-liff-for-operational-line-entries.md)). The MINI App is retired ([ADR-0035](./adr/0035-retire-line-mini-app.md)).
- Linking needs a DEMI login, a fresh LINE proof and the DEMI password. Unlinking also withdraws the LINE authorization of the Account channel and then signs out. After that, another User may link the same LINE. CAREGIVER-only accounts cannot link.
- Rich Menus are chosen from current persisted roles. A change of menu content needs a reconcile run ([LINE_PRODUCTION_SETUP](./operations/LINE_PRODUCTION_SETUP.md)).
- A chat message gets one reply through the Reply API: exact keywords give the next appointment, anything else gives help, at most once in 10 minutes for unmatched text. Message text is never stored.
- Appointment and medication pushes go only to an ACTIVE recipient with a live binding, the preference on, and a verified FRIEND observation that is at most 30 days old. Without a fresh observation the row is suppressed as `LINE_INELIGIBLE` ([LINE_PRODUCTION_SETUP §7.1](./operations/LINE_PRODUCTION_SETUP.md#71-ความสดของสถานะเพื่อน-line-j4a-od05-2026-11-16)). A caregiver also needs an active appointment grant.
- Who hears about what:
  - The patient and granted caregivers: an appointment that is created, rescheduled or cancelled.
  - The patient's currently assigned อสม.: a reschedule, a cancellation, and a created appointment that names no อสม.
  - The appointment's own อสม.: that the appointment is assigned to them, and a later reschedule or cancellation, also of a one-off visit. When the time and the assignee change together, a new one-off อสม. hears only about the assignment.
  - A former one-off อสม.: that the visit is no longer theirs, by its old time and without the patient's name.
  - When care ends: only the อสม. of a future appointment, that it is cancelled, without the patient's name. Nobody hears about an overdue one.
  - An อสม. who is given patients: one message for one patient, or one message with the number of patients for a bulk assignment. It is sent while at least one of those patients is still assigned. Removing an อสม. sends nothing.
  - The อสม. whom the patient chose, or otherwise the assigned one: a service request.
  - The staff creator: a reschedule request from the อสม.
  - Nothing reminds a person before an appointment.
- Medication reminders are one push for each recipient and minute, first attempted within 15 minutes of the due time ([ADR-0038](./adr/0038-grouped-medication-reminders.md)). `DEMI_LINE_FLEX_MESSAGES_ENABLED` switches card or text layout only ([ADR-0033](./adr/0033-line-flex-notification-cards.md)).

**Compatibility with menus and messages already sent.** Keep these working:

| Old entry | Behavior |
| --- | --- |
| Text “นัด” and postback `DEMI_LINE_PATIENT_NEXT_APPOINTMENT_V1` | Same answer as “ตรวจสอบนัดหมาย” |
| `/app/patients/assigned?task=screening` and `?task=followup` | Redirect to `/app/services`, keeping `hospitalId`; both stay in the login-return allowlist (`src/modules/line/domain/line-navigation-intents.ts`) |
| Intent `OPEN_PATIENT_CARE` | `/app/personal/care`, menu “บริการ” |
| `/app/admin/reporting?hospitalId=…` | Redirect to the selected Hospital's report |
| `liff.*` and `lineAppVersion` on any entry URL | Platform parameters: ignore, never reject |

### Account recovery and devices

- **Knows the password:** change it at `/app/personal/password`. Other devices are signed out.
- **Forgot it, has LINE:** `/recover` or the LINE account page sends a 15-minute link to the bound LINE.
- **Forgot it, no LINE:** an OWNER (single-Hospital targets without higher authority) or ADMIN issues a reset: 15 minutes in person, 24 hours online. The issuer verifies the person outside the system, and the person confirms the national ID ([ADR-0012](./adr/0012-global-credential-recovery-proof.md)).
- **Last ADMIN locked out:** break-glass CLI ([ADMIN_RECOVERY](./operations/ADMIN_RECOVERY.md)).
- After a completed reset the person can sign in at once with the new password, unless the network (IP) itself is blocked.
- An interrupted reset or password change quarantines the account until it is reconciled. A quarantined account cannot sign in.
- **First activation is stuck:** an ADMIN releases it at `/app/admin/recovery`; the old link is closed and the person needs a new one ([ADR-0044](./adr/0044-first-activation-reconciliation.md)).
- **Suspected takeover:** the OWNER suspends the account; only a verified reset releases it.
- **Devices** (`/app/settings/devices`): lists sessions, signs out one or all others.

### Legal and consent

Creating an account requires accepting the current Terms and Privacy versions. A newer version shows a banner and never blocks login. Consents are optional, offered to patients only, append-only, and gate nothing. Marketing consent is offered only when `FEATURE_MARKETING_CONSENT` is exactly `true` ([ADR-0028](./adr/0028-legal-documents-and-consent-records.md)). The published texts are placeholders until the agency supplies them ([legal](./legal/README.md)).

### Problem reports

Every ACTIVE User without the ADMIN role may report at `/app/support` and sees only their own reports. Only ADMIN reads the inbox (`/app/admin/support`). A Hospital role never sees reports. Only the report detail names the reporter, without identifiers or contact details. There are no replies or notifications.

## Screen rules that are easy to lose

The shell, breakpoints and components belong to [DESIGN.md](../DESIGN.md), [DEMI_UI_FOUNDATION](./ui/DEMI_UI_FOUNDATION.md), [ADR-0036](./adr/0036-mobile-screen-model.md) and [visual-identity](./design/visual-identity.md). Personal and Work are separate navigation workspaces. Every `app/app/*` folder must be classified as personal, work or shared.

### PH-1 — ข้อมูลสุขภาพของผู้ป่วย

“ข้อมูลสุขภาพ” (`/app/personal/health`) แสดง 13 รายการที่ลูกค้ายืนยัน เรียงลำดับ 1→13 คงที่ ของโรงพยาบาลที่เลือกด้วย `relationshipId` ค่าที่ไม่ใช่ของตนหรือสิ้นสุดการดูแลแล้วจะกลับไปโรงพยาบาล ACTIVE แรก

- ค่าร่างกายล่าสุดเลือกทีละช่องจาก Baseline, ค่าที่วัดในครั้งบริการ, การติดตาม และ Final Assessment ไม่ใช้ค่าที่วัดเอง ซึ่งแสดงแยกพร้อมป้ายและลิงก์ไป `/app/personal/measurements`
- BMI ใช้น้ำหนักและส่วนสูงล่าสุด แสดงวันที่และที่มา ไม่มีคำแปลผล
- รายการยาเป็นของผู้ป่วย ใช้ร่วมทุกโรงพยาบาล แสดงไม่เกิน 50 รายการ
- อสม.ผู้ดูแลแสดงเฉพาะชื่อและเบอร์ของการมอบหมายปัจจุบัน ไม่มีเบอร์เจ้าหน้าที่

### WF-PHONE — เบอร์ติดต่อบุคลากร

เบอร์ที่ OWNER ระบุให้เจ้าหน้าที่หรือ อสม. ในโรงพยาบาลแต่ละแห่ง แยกจากเบอร์ส่วนตัวและเบอร์ผู้ป่วย เจ้าของเบอร์แก้เองไม่ได้

- OWNER ของโรงพยาบาลนั้นดูและแก้ไขได้ OWNER/MEMBER เห็นเบอร์ อสม. ที่ดูแลผู้ป่วยในบริบทการดูแล
- ผู้ป่วยเห็นเฉพาะเบอร์ อสม. ที่ดูแลตนในปัจจุบัน และไม่เห็นเบอร์เจ้าหน้าที่
- ผู้อ่านผ่านเครือข่ายเห็นเฉพาะเบอร์ `HospitalContact` ผู้ดูแลในครอบครัวไม่เห็นเบอร์บุคลากรใด
- ไม่ใส่เบอร์บุคลากรใน LINE, audit metadata, log หรือใบเปิดใช้งาน

### UX-01 — ผู้ใช้และการตั้งค่าโรงพยาบาล

- “ผู้ใช้และสิทธิ์” (`/app/users`) เป็นรายชื่อหลักของเจ้าหน้าที่ อสม. และผู้ป่วย
- การเปิดบัญชีผู้ป่วยเริ่มจากรายละเอียดผู้ป่วย แล้วไปที่ `/app/patients/activation` ลิงก์เดิมยังใช้ได้ การเปิดบัญชีครั้งแรกแยกจากการรีเซ็ตรหัสผ่าน
- “ตั้งค่าโรงพยาบาล” (`/app/hospitals/settings`) รวมข้อมูลติดต่อ (`/app/hospitals/contact`) และการลงทะเบียนด้วยตนเอง
- `/app/settings` เป็นการตั้งค่าบัญชีส่วนตัวเท่านั้น

### PATIENT-SERVICES-HUB — เมนู “บริการ”

เมนูที่ 4 ของผู้ป่วยชื่อ “บริการ” คง id `followup` และ route `/app/personal/care`

- `?tab=rounds` (ค่าเริ่มต้น) แสดงความคืบหน้ารายครั้งและรายการที่บันทึกเองได้ `?tab=followups` แสดงผลการติดตาม วันที่ทำได้ อัตราความสำเร็จ และแผนล่าสุด โดยไม่แสดงข้อความอุปสรรค
- “ครั้งที่ N” ของการติดตามคือครั้งของโปรแกรม การติดตามที่ไม่ผูกโปรแกรมแสดงเป็น “ก่อนเริ่มโปรแกรม”
- เลือกโรงพยาบาลด้วย `relationshipId` ค่าที่ใช้ไม่ได้จะกลับไปโรงพยาบาลแรก หน้าอ่านเฉพาะสองค่านี้และไม่ปฏิเสธ query อื่น เพราะ LIFF เติม `liff.*`
- “ขอรับบริการ” อยู่ที่ `/app/personal/services` “ประวัติการรับบริการ” อยู่ที่ `/app/personal/care/[relationshipId]` และเปิดได้แม้สิ้นสุดการดูแลแล้ว

## Runtime and operations

### Stack

| Part | Version in `package.json` |
| --- | --- |
| Next.js / React | 16.4.5 / 19.2.8 |
| Prisma | ^6.19.2 |
| TypeScript | ^5 |
| Zod | ^4.6.7 |
| Tailwind CSS | ^4 |
| Supabase | `@supabase/ssr` ^0.12.4, `@supabase/supabase-js` ^2.112.3 |
| LIFF SDK | 2.31.1 |
| Vitest | ^4.1.10 |
| ExcelJS / Recharts | ^4.4.0 / 3.10.1 |

CI runs PostgreSQL 17. Supabase provides the managed database, Auth and private file storage; it is never the application's authorization. CI jobs are described in [GITHUB_ACTIONS_INTEGRATION_CI](./engineering/GITHUB_ACTIONS_INTEGRATION_CI.md).

### Topology

- **Production (planned):** one VPS running exactly one `next start` process under PM2, behind nginx and the Cloudflare proxy. A systemd timer calls the scheduler on `127.0.0.1`. The Supabase project and the LINE provider are separate from the demo's ([DEPLOY_VPS](./operations/DEPLOY_VPS.md), [SUPABASE_PRODUCTION](./operations/SUPABASE_PRODUCTION.md), [LINE_PRODUCTION_SETUP](./operations/LINE_PRODUCTION_SETUP.md)).
- **Demo:** Vercel, with its own Supabase project. No scheduler is wired there, so no queued notification is sent on its own.
- `GET /api/health` is readiness and `GET /api/health/live` is liveness.

### Secrets

Never reuse one value for two purposes. `npm run env:check` finds missing, equal and retired variables.

| Variable | May be used for |
| --- | --- |
| `IDENTITY_HASH_SECRET` | Permanent hashes only: identity keys, LINE subject fingerprint, session digests. **Never change it.** It is replaced by adding an outer key ([ADR-0046](./adr/0046-identity-hash-key-rotation.md)). |
| `DEMI_IDENTITY_HASH_WRAP_KEYS` | Optional outer keys of the same hashes. Add one only with `npm run identity:hash:rotate`; never remove one. The database records which keys it was written with, and a process with other keys writes no such hash and is not ready. |
| `DEMI_APP_SIGNING_SECRET` | Short-lived signing only: page cursors, throttle and rate-limit buckets, import-preview binding, bulk-submission fingerprints, LINE intent and session hashes. May be rotated. |
| `DEMI_NATIONAL_ID_KEYS`, `DEMI_NATIONAL_ID_KEY_CURRENT` | National-ID vault keyring (AES-256-GCM) |
| `DEMI_HOSPITAL_REPORTING_CURSOR_SECRET` | Report cursors |
| `DEMI_SCHEDULER_SECRET` | Bearer of the scheduler endpoints; `CRON_SECRET` is the fallback name |
| `DEMI_LINE_*` worker and channel secrets | Drain routes, webhook signature, Messaging and Login channels |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only: Auth administration and private storage |

`DEMI_ALLOW_TEST_NATIONAL_IDS` is the only testing switch. Exactly `true` skips only the national-ID checksum. It must not be set in production.

### Rate limits

Hospitals and Thai mobile networks put many people behind one public IP, so the limits for each IP are wide and the limits for each identity are narrow. An IPv6 client counts by /64. Without a trusted client IP, public registration is refused (`src/shared/http/trusted-client-ip.ts`).

| Area | Limit | Source |
| --- | --- | --- |
| Login, password change, recovery identity | 5 failures for an identity, 30 for an IP, in 15 minutes; then that key is blocked for 15 minutes | `src/modules/auth/services/auth-attempt-throttle-service.ts` |
| `/register` lookup | 60 for an IP in 15 minutes; 10 not-found answers for an IP in 15 minutes; 5 for a national ID in 24 hours; 1,000 in total in an hour | `src/modules/self-registration/services/public-self-registration-rate-limit.ts` |
| Hospital application | 10 for an IP in an hour, 200 in total in 24 hours; name search 60 for an IP in 5 minutes | same file |
| Caregiver invitation | 10 for a patient and 10 for a recipient in 24 hours; claims 5 for an invitation and 60 for an IP in 15 minutes | same file |

Supabase Auth sees the VPS as one IP, so all users share its limit. A provider 429 is reported as a busy system and never counts as a wrong password. The project limits and the Cloudflare rule are in [RATE_LIMIT_OPERATIONS](./operations/RATE_LIMIT_OPERATIONS.md).

### Scheduler

- `GET /api/internal/scheduler/tick` sends due medication and appointment messages and purges finished rows. The timer runs every minute, and a completed tick blocks the next for 60 seconds.
- One tick handles at most 400 claims for each queue inside a 180-second launch window, one LINE request at a time.
- When the monthly LINE quota is used up, both queues stop. Appointment messages wait; medication reminders expire.
- `GET /api/internal/scheduler/readiness` reports backlog, last success and quota. `scripts/ops-alert.mjs` emails the operator when it or the app is unhealthy, or when the app logs an event that needs attention. Capacity and alerts are in [DEPLOY_VPS](./operations/DEPLOY_VPS.md).
- Session maintenance is a separate daily job ([ACCOUNT_SESSION_MAINTENANCE](./operations/ACCOUNT_SESSION_MAINTENANCE.md)).

## Known limits

Open defects, unbuilt decisions and items that wait on others are in [HANDOFF](./HANDOFF.md). Unanswered architecture questions are in the [baseline §23](./architecture/DEMI_ARCHITECTURE_BASELINE.md#23-explicitly-unresolved-questions), and open requirements in [REMAINING_GAPS](./requirements/REMAINING_GAPS.md).
