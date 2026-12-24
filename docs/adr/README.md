# DEMI Architecture Decision Records

Architecture Decision Record (ADR) ใช้บันทึก decision ที่กำหนดรูปทรงหรือ boundary สำคัญของ DEMI พร้อมเหตุผล ทางเลือก ผลกระทบ และคำถามที่ยังเปิดอยู่ ADR ไม่ใช่ requirement specification และไม่ใช้บันทึก implementation detail ทั่วไป

## Status

| Status | Meaning |
| --- | --- |
| `Proposed` | อยู่ระหว่างพิจารณา ยังไม่ใช่ source of truth |
| `Accepted` | ยอมรับแล้วและมีผลกับ architecture ปัจจุบัน |
| `Superseded` | ถูกแทนด้วย ADR ใหม่; เก็บไว้เป็นประวัติและต้องลิงก์ไปฉบับใหม่ |
| `Deprecated` | เลิกใช้โดยไม่มี decision ทดแทนโดยตรง; เก็บไว้เป็นประวัติ |

## Naming Convention

ใช้ชื่อไฟล์ `NNNN-short-kebab-case-title.md` โดยเลข ADR เพิ่มขึ้นตามลำดับและไม่ reuse หมายเลขเดิม เช่น `0008-example-decision.md`

## Index

| ADR | Status | Decision |
| --- | --- | --- |
| [ADR-0001](./0001-person-and-user-identity.md) | Accepted | Person and User Identity |
| [ADR-0002](./0002-role-capability-scope-authorization.md) | Accepted | Role, Capability and Scope Authorization |
| [ADR-0003](./0003-hospital-led-onboarding.md) | Accepted | Hospital-Led Onboarding |
| [ADR-0004](./0004-patient-provisioning-and-activation.md) | Accepted | Patient Provisioning and First-Time Activation |
| [ADR-0005](./0005-server-side-application-boundary.md) | Accepted | Server-Side Application Boundary |
| [ADR-0006](./0006-transactional-business-operations.md) | Accepted | Transactional Business Operations |
| [ADR-0007](./0007-client-transport-and-mobile-ready-architecture.md) | Accepted | Client Transport and Mobile-Ready Architecture |
| [ADR-0008](./0008-workforce-provisioning-and-activation.md) | Accepted (amended 2026-10-14) | Workforce Provisioning and First-Time Activation |
| [ADR-0009](./0009-demi-line-oa-liff-identity-and-messaging.md) | Accepted | DEMI LINE OA, LIFF Identity and Messaging Boundary |
| [ADR-0010](./0010-production-ready-mvp-and-deployment-neutral-runtime.md) | Accepted | Production-Ready MVP and Deployment-Neutral Runtime |
| [ADR-0011](./0011-patient-import-profile-persistence.md) | Accepted | Patient Import Profile Persistence and Hospital Ownership |

## Change Rules

- ห้าม rewrite เนื้อหาของ Accepted ADR แบบเงียบ ๆ จนเหตุผลหรือ decision ในอดีตเปลี่ยนความหมาย
- การแก้ typo, formatting หรือลิงก์ทำใน ADR เดิมได้เมื่อไม่เปลี่ยนสาระ
- หาก decision เปลี่ยนสาระสำคัญ ให้สร้าง ADR ใหม่ ระบุ ADR เดิมเป็น `Superseded` และเชื่อมลิงก์ทั้งสองทาง
- เมื่อ current architecture เปลี่ยน ให้ update [Architecture Baseline](../architecture/DEMI_ARCHITECTURE_BASELINE.md) และ [Project Context](../CONTEXT.md) ให้สอดคล้องกับ Accepted ADR ใหม่

## When to Create an ADR

สร้าง ADR เมื่อ decision มีอย่างน้อยหนึ่งลักษณะต่อไปนี้:

- เป็น architectural boundary หรือกำหนด dependency direction
- revert ยากหรือมีต้นทุนสูง
- กระทบหลาย module หรือหลาย workflow
- เป็น security, privacy หรือ data-integrity boundary
- มีเหตุผลที่มีแนวโน้มถูกถามซ้ำในอนาคต

ไม่ต้องสร้าง ADR สำหรับ implementation detail ปกติ การตั้งชื่อภายใน หรือ choice ที่เปลี่ยนได้ง่ายและไม่กระทบ boundary

- [ADR-0012 — Global credential recovery proof](./0012-global-credential-recovery-proof.md): security restriction superseding assisted-recovery ownership assumptions; independent proof remains pending.
- [ADR-0013 — Responsibility areas as direct Child Hospitals](./0013-responsibility-areas.md): accepted 2026-10-17 (จ-1..จ-5); area = active direct Child, Parent OWNER nine-value summary view/export (RPT-32) only.

- [ADR-0014 — Operational Hospital Service Area Ownership](./0014-operational-hospital-service-areas.md): Phase A; partially supersedes H1 of ADR-0013, keeps H2–H5 and official Master authority unchanged; no Patient/workforce/report inheritance.
- [ADR-0015 — Platform-governed Hospital network roles and transfers](./0015-admin-governed-hospital-network.md): Platform ADMIN sets PARENT/CHILD roles, registers/renames Hospitals and transfers areas; OWNERs attach any free CHILD; partially supersedes ADR-0014.
- [ADR-0016 — Read-only network Patient access](./0016-network-patient-read.md): Parent OWNER (and granted MEMBERs) read Child Patients read-only with audit; Parent reports follow the network; supersedes ADR-0013 H5.
- [ADR-0017 — Retire Hospital Master](./0017-retire-hospital-master.md): ADMIN registers every Hospital; Master seed/reconcile and `Hospital.parentHospitalId` removed; hierarchy service projects the network.
- [ADR-0018 — Parent-led Child onboarding](./0018-parent-led-child-onboarding.md): ADMIN bulk-registers Parents from CSV; public onboarding is Parent-only; Parent OWNERs create Children and invite their first OWNER through the workforce activation link (`CHILD_OWNER_ONBOARDING`); partially supersedes ADR-0003/0015/0016; resolves WB-PD-12.

- [ADR-0019 — Owner-only administration and Excel-only patient onboarding](./0019-owner-administration-and-import-only-roster.md): supersedes MEMBER OSM administration, delegated report export and manual patient registration.
- [ADR-0022 — Plan-driven service rounds](./0022-plan-driven-service-rounds.md): each opened round has a materialized plan seeded from the guideline (rounds 1-6, up to 12); partially supersedes SR-D1/SR-D4 and the fixed tool rounds of SR-D8/SR-D11.
- [ADR-0024 — Platform ADMIN invites the first OWNER of a Parent Hospital](./0024-admin-parent-owner-invitation.md): second Parent activation path beside the public application (`PARENT_OWNER_ONBOARDING`); open invitation hides the public path, a PENDING application blocks the invitation; amends ADR-0018 O-D1/O-D2.
- [ADR-0025 — Network report export](./0025-network-report-export.md): an ACTIVE OWNER or MEMBER of a Parent downloads one customer-template workbook for the Parent and all or selected network Hospitals (patient-level rows, ≤ 5,000 Programs, confirmation and audit); supersedes ADR-0013 §3 patient-level export denial and HN-M08 for this export only; RPT-32 and Platform ADMIN export unchanged.
- [ADR-0026 — MEMBER operational parity](./0026-member-operational-parity.md): an ACTIVE MEMBER holds every OWNER capability except Hospital management and user management (reports incl. `INCLUDE_ENDED` and RPT-32, service-request confirm/reject, OSM assignment, network Patient read without a grant, Patient name correction); one predicate module `hospital-authority.ts`; supersedes ADR-0019 for the operational rows and its 2026-10-21 MEMBER export limits, the ADR-0016 MEMBER grant and ADR-0023 OWNER-only confirm.
- [ADR-0023 — Service requests become appointment requests](./0023-service-request-appointments.md): a patient requests an อสม. home visit for one service with a preferred date and slot; the hospital confirms it as an appointment (one-off visit, assignment unchanged); offerings default to enabled; supersedes the approve-then-book lifecycle (SR-B); SR-D5 and the offering catalog superseded by ADR-0029.
- [ADR-0027 — Appointment assignees](./0027-appointment-assignees.md): the staff assignee is any ACTIVE OWNER/MEMBER of the Hospital whatever the profession; the อสม. assignee is any ACTIVE อสม. of the Hospital at any location (one who is not the patient's current อสม. gets the ADR-0023 one-off scope for that appointment only); one assignee per appointment; views show "ผู้นัดหมาย"; amends ADR-0023.
- [ADR-0028 — Legal documents and consent records](./0028-legal-documents-and-consent-records.md): versioned Terms, Privacy Policy and two PDPA consents (ADMIN draft → preview → publish, published versions immutable); one required acceptance in every account-creation step recorded with its source; optional, separate, withdrawable consents for Patients only, recorded only; no login gate, non-blocking banner for a new version; texts and legal basis stay agency-owned (G-01).
- [ADR-0029 — Native patient services](./0029-native-patient-services.md): คัดกรอง, ติดตาม and เสริมพลังใจ are native to DEMI and always requestable at every ACTIVE Hospital; no Hospital setting, route, action or capability switches them; `PatientServiceRequest.serviceCode` replaces the dropped `HospitalServiceOffering`; one open request per service by partial unique index; supersedes ADR-0023 SR-D5.
- [ADR-0031 — Workspace LIFF for operational LINE entries](./0031-workspace-liff-for-operational-line-entries.md): accepted 2026-11-08 (Product Owner direction); one Full LIFF app "DEMI Workspace" in the existing DEMI LINE Login channel, Endpoint `/`; operational Rich Menu/Quick Reply URIs open `https://liff.line.me/<id>/app/...`; Account LIFF, MINI App, DEMI authentication and authorization unchanged; supersedes in part the ordinary-web decision of Phase LINE-QA.A and amends ADR-0009 decision 1.
- [ADR-0032 — Ending care is reversible only by a platform ADMIN](./0032-platform-admin-reopens-ended-care.md): accepted 2026-11-11 (engineering default, open to Product Owner review); a platform ADMIN reopens an ended `PatientHospitalRelationship` with a reason; the single row per Patient and Hospital is kept, the cleared end and the reopen go to an append-only history table, and nothing else is restored.
- [ADR-0033 — LINE Flex notification cards](./0033-line-flex-notification-cards.md): accepted 2026-11-12 (Product Owner); proactive Push notifications become Flex cards with appointment details in the body (D1), a lock-screen-safe `altText` (no Patient name, identifier, free text, medication name or URL), one button that opens a fixed Workspace LIFF page (password recovery keeps the Account LIFF) and DESIGN.md tones (D3); the text path stays behind the server-only rollback flag `DEMI_LINE_FLEX_MESSAGES_ENABLED`; supersedes J4A-OD06.
- [ADR-0034 — Patient evidence soft removal](./0034-patient-evidence-soft-removal.md): accepted 2026-11-17 (engineering default, open to Product Owner review); an evidence photo is soft-removed with a required reason by its uploader or a direct OWNER/MEMBER of the Hospital (same upload access); the row is kept and hidden from every read path, the storage object is deleted after commit (a failure is logged and leaves an unreachable object); a photo attached to Service 1 cannot be removed.
- [ADR-0035 — Retire the LINE MINI App](./0035-retire-line-mini-app.md): accepted 2026-11-17 (Product Owner); the MINI channel, `/line/workflow` routes, MINI identity verification and deauthorization and the `DEMI_LINE_MINI_APP_*` variables are removed; the shared rate-limit table, the Account-only authorization lifecycle and the Workspace LIFF stay; `env:check` fails on any leftover `DEMI_LINE_MINI_APP_*` variable; supersedes the MINI parts of ADR-0009 and ADR-0031.
- [ADR-0036 — Mobile screen model: root, stack and flow screens](./0036-mobile-screen-model.md): accepted 2026-11-30 (Product Owner MOB-Q1..Q5); below `lg` every app page is a root (DEMI header + tabs), stack (sticky Up bar + tabs) or flow (sticky Close bar, no tabs) screen from one tested route table; Up uses the last linked breadcrumb and goes back in history only after a link click from that page, never reading `history.state`; desktop unchanged.
- [ADR-0037 — Encrypted national ID for report export](./0037-encrypted-national-id-for-report-export.md): accepted 2026-12-13 (Product Owner requirement 2026-12-12, NID-D1..NID-D8); the Thai national ID is stored AES-256-GCM encrypted in `PersonNationalIdentity` (AAD bound to the Person, keyring `DEMI_NATIONAL_ID_KEYS` / `DEMI_NATIONAL_ID_KEY_CURRENT`) when a Hospital adds a Person, and decrypted only to write column D "ID" of the hospital, ADMIN and network report workbooks after a check against `Person.identityKeyHash`; matching, screens and on-screen reports keep the hash and the HN; amends Phase 5A "not stored" and ADR-0025.
- [ADR-0038 — Grouped medication reminders](./0038-grouped-medication-reminders.md): accepted 2026-12-20 (Product Owner); one LINE Push per recipient, local date and exact minute, whose card names up to five medications (more: four names and a count); items are frozen at the first attempt, a medication that is stale before the freeze is left out and one that goes stale afterwards suppresses the whole dispatch (`STALE_SOURCE`); replaces the per-schedule outbox with `MedicationLineReminderDispatch` and its items; amends ADR-0033.
- [ADR-0030 — Password policy: 8 characters, no composition rules, blocklist](./0030-password-policy-length-8.md): accepted 2026-11-06; 8–128 code points (and the provider's 72-byte limit), no character-class rules, a bundled common-password and pattern blocklist and a personal-information check (National ID via its keyed hash, phone, HN, birthdate) on every set/change with a stated reason; records the NIST SP 800-63B-4 deviation (15 for single-factor) and its compensating controls; sign-in unchanged.
- [ADR-0039 — Account session registry](./0039-account-session-registry.md) (proposed)
- [ADR-0040 — Account session revocation and application authorization enforcement](./0040-account-session-revocation.md) (proposed); every protected DEMI decision (actor, exact session, LINE session) checks the AccountSession registry fail-closed after account eligibility; Users list their observed sessions, revoke one other (application-level only, no provider API) or all others (registry transaction allocating a database-ordered account generation and pending boundary, then one provider `others` logout with the verified JWT, outcome CONFIRMED/FAILED/UNCONFIRMED); password logins capture the generation before the grant so a login older than a revocation cannot enroll; release gated by `docs/engineering/ACCOUNT_SESSION_RELEASE_CHECKLIST.md`.
- [ADR-0041 — Transactional session authorization for sensitive domain mutations](./0041-transactional-session-authorization.md) (proposed); every Tier 2 mutation verifies the acting account session as the first statement of its own transaction, so a revocation either stops it or waits for it; copied or rebuilt actors are rejected; Tier 3 keeps request-entry authorization.
- [ADR-0042 — Account session retention, maintenance and persistent provider warning](./0042-account-session-retention.md) (proposed); after 90 days without observation a device is only listed apart, never revoked; revoked rows are kept forever with minimized device metadata because deleting one would let its provider session enroll again; confirmed boundaries are deleted after 90 days, pending ones never; the device page derives its provider warning from pending boundaries; run by `account:sessions:cleanup`.
- [ADR-0043 — One transaction retry policy](./0043-transaction-retry-policy.md) (proposed); one Serializable runner and one error classifier (P2034, raw 40001/40P01, ORM deadlock), at most two retries, unique violations retried only for constraints that an operation lists, explicit no-replay operations, and no retry after an unknown commit outcome.
