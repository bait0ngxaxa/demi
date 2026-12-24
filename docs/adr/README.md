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

บันทึกราย phase ถูกลบเมื่อ 2026-12-24 อ่านได้ด้วย `git show cafc70f:docs/phases/<FILE>.md`

## Index

| ADR | Status | Decision | Relations |
| --- | --- | --- | --- |
| [0001](./0001-person-and-user-identity.md) | Accepted | A real human (`Person`) is separate from the application account (`User`); one human has one identity | — |
| [0002](./0002-role-capability-scope-authorization.md) | Accepted | Authorization is Role + Capability + Scope, on the server, fail-closed | — |
| [0003](./0003-hospital-led-onboarding.md) | Accepted, partly superseded | No public role choice; Hospitals onboard through a public application that ADMIN decides | Partly superseded by 0017 and 0018 |
| [0004](./0004-patient-provisioning-and-activation.md) | Accepted, partly superseded | Patients are provisioned by a trusted actor and activate later; they never register twice | Partly superseded by 0019; first credential at `/register`: 0020 |
| [0005](./0005-server-side-application-boundary.md) | Accepted | Business operations live in server-side application services behind thin adapters | — |
| [0006](./0006-transactional-business-operations.md) | Accepted | Related writes and their audit event commit together or not at all | Retry policy: 0043 |
| [0007](./0007-client-transport-and-mobile-ready-architecture.md) | Accepted | Web first and mobile-ready; HTTP APIs only for identified clients | — |
| [0008](./0008-workforce-provisioning-and-activation.md) | Accepted, amended | Staff and อสม. are provisioned; a one-time activation lets each person set the first credential | MEMBER provisioning superseded by 0019; reset part by 0012; exception 0020 |
| [0009](./0009-demi-line-oa-liff-identity-and-messaging.md) | Accepted, partly superseded | One DEMI LINE provider; a LINE identity is bound to an existing User and never grants authority | Amended by 0031; MINI App parts superseded by 0035 |
| [0010](./0010-production-ready-mvp-and-deployment-neutral-runtime.md) | Accepted | One production-ready codebase; the environment never changes business behavior | — |
| [0011](./0011-patient-import-profile-persistence.md) | Accepted, amended | Roster import stores a Hospital-owned profile for each relationship; date of birth belongs to the patient | Template versions amended in place |
| [0012](./0012-global-credential-recovery-proof.md) | Accepted, amended | A global credential is replaced only by mediated reset, LINE recovery or break-glass | Supersedes the reset part of 0008; applied to caregivers by 0021 |
| [0013](./0013-responsibility-areas.md) | Accepted, mostly superseded | A responsibility area is a direct Child Hospital, with a nine-value summary for the Parent | Superseded in part by 0014, 0016, 0017 and 0025 |
| [0014](./0014-operational-hospital-service-areas.md) | Accepted, partly superseded | Parent OWNERs manage operational service areas, apart from Hospital identity | Amends 0013; partly superseded by 0015 |
| [0015](./0015-admin-governed-hospital-network.md) | Accepted, partly superseded | ADMIN sets the PARENT/CHILD role, registers Hospitals and transfers Children | Amends 0014; partly superseded by 0018 |
| [0016](./0016-network-patient-read.md) | Accepted, partly superseded | A Parent reads the patients of active Children, read-only and audited | Amends 0013; partly superseded by 0018; MEMBER grant superseded by 0026 |
| [0017](./0017-retire-hospital-master.md) | Accepted | Hospital Master is retired; ADMIN registration is the only source of Hospitals | Amends 0003, 0013, 0015 and 0016 |
| [0018](./0018-parent-led-child-onboarding.md) | Accepted, amended | Public onboarding is for Parents; a Parent OWNER creates Children and invites their first OWNER | Amends 0003, 0015 and 0016; amended by 0024 |
| [0019](./0019-owner-administration-and-import-only-roster.md) | Accepted, partly superseded | The OWNER administers the Hospital; patients are added only by Excel import | Amends 0004 and 0008; operational rows superseded by 0026 |
| [0020](./0020-self-registration-by-national-id.md) | Accepted, amended | A person whom a Hospital already added may set a first credential by national ID at `/register` | Exception to 0008 and 0012 |
| [0021](./0021-caregiver-accounts-by-invitation.md) | Accepted, amended | A caregiver without a DEMI identity creates an account only from a patient's invitation | Uses the reset of 0012 |
| [0022](./0022-plan-driven-service-rounds.md) | Accepted, amended | Each opened round stores its own plan: rounds 1–6 from the guideline, up to 12 | Exported file limited to rounds 1–6 by amendment |
| [0023](./0023-service-request-appointments.md) | Accepted, partly superseded | A patient's service request becomes an appointment when the Hospital confirms it | Amended by 0026 and 0027; offering catalog superseded by 0029 |
| [0024](./0024-admin-parent-owner-invitation.md) | Accepted | ADMIN may invite the first OWNER of a Parent, beside the public application | Amends 0018 |
| [0025](./0025-network-report-export.md) | Accepted, amended | A Parent operator exports one workbook for the network, at most 5,000 Programs | Amends 0013; column D amended by 0037 |
| [0026](./0026-member-operational-parity.md) | Accepted | MEMBER has every OWNER right except Hospital management and user management | Amends 0016, 0019 and 0023 |
| [0027](./0027-appointment-assignees.md) | Accepted | An appointment has one assignee: any operator or any ACTIVE อสม. of the Hospital | Amends 0023 |
| [0028](./0028-legal-documents-and-consent-records.md) | Accepted, amended | Versioned legal documents; acceptance at account creation; optional consents that are only recorded | Marketing consent switch added by amendment |
| [0029](./0029-native-patient-services.md) | Accepted | The three patient services are native and can be requested at every ACTIVE Hospital | Amends 0023 |
| [0030](./0030-password-policy-length-8.md) | Accepted | Passwords have at least 8 characters, no composition rules, and a blocklist | — |
| [0031](./0031-workspace-liff-for-operational-line-entries.md) | Accepted, partly superseded | A second LIFF app, Workspace, opens the operational LINE entries | Amends 0009; MINI App parts superseded by 0035 |
| [0032](./0032-platform-admin-reopens-ended-care.md) | Accepted | Only ADMIN reopens ended care, and reopening restores nothing else | Extended by 0045 |
| [0033](./0033-line-flex-notification-cards.md) | Accepted, amended | LINE notifications are Flex cards with a lock-screen-safe summary; text is the rollback | Amended by 0038 |
| [0034](./0034-patient-evidence-soft-removal.md) | Accepted | Evidence photos are removed softly, with a reason | — |
| [0035](./0035-retire-line-mini-app.md) | Accepted | The LINE MINI App is retired | Amends 0009 and 0031 |
| [0036](./0036-mobile-screen-model.md) | Accepted | Mobile screens are root, stack or flow screens, each with its own navigation | — |
| [0037](./0037-encrypted-national-id-for-report-export.md) | Accepted, amended | The national ID is stored encrypted and decrypted only for the report export | Amends 0025; key rules amended by 0046 |
| [0038](./0038-grouped-medication-reminders.md) | Accepted | Medication reminders due in the same minute are one push for the recipient | Amends 0033 |
| [0039](./0039-account-session-registry.md) | Accepted, amended | DEMI registers each verified session as a hash with basic device details | Enforced by 0040; key rotation amended by 0046 |
| [0040](./0040-account-session-revocation.md) | Accepted, amended | A revoked session is refused on every protected request; live provider check still open | Builds on 0039; extended by 0041; key rotation amended by 0046 |
| [0041](./0041-transactional-session-authorization.md) | Accepted | Sensitive mutations check the exact session inside their own transaction | Builds on 0040 |
| [0042](./0042-account-session-retention.md) | Accepted | Old sessions are listed, not revoked; revoked rows stay, without device details after 90 days | Builds on 0039 to 0041 |
| [0043](./0043-transaction-retry-policy.md) | Accepted | One Serializable runner and one classifier decide which errors are retried | Builds on 0006 and 0041 |
| [0044](./0044-first-activation-reconciliation.md) | Accepted | A platform ADMIN releases a stuck first activation after its provider identity is confirmed absent | Builds on 0008, 0041 and 0043 |
| [0045](./0045-care-end-closes-program.md) | Accepted | The end of care closes an open Program as a derived state that never counts as completed | Builds on 0032 |
| [0046](./0046-identity-hash-key-rotation.md) | Accepted | The identity hash key is replaced by wrapping the stored hashes; the database refuses writes under other keys | Amends 0037, 0039 and 0040 |

“Amended” means that the ADR carries dated amendments; read them to the end. “Partly superseded” names the ADR that wins for the affected part.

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
