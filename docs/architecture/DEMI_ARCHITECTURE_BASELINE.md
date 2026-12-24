# DEMI Architecture Baseline

The architectural principles of DEMI and the reasons behind its boundaries. Decisions and their history are in the [ADRs](../adr/README.md). Present modules, flows and operations are in [CONTEXT.md](../CONTEXT.md). When an Accepted ADR changes something here, edit the section in place in the same change.

## 1. Context

DEMI replaces an application whose user model mixed identity, business role, Hospital affiliation, authorization, sessions and operational responsibility. The redesign separates them, and it moves the work to the people closest to it:

- Hospital staff and อสม. are the main operational actors.
- Patients do for themselves what policy allows.
- The platform ADMIN governs, verifies, audits, recovers and reconciles. ADMIN is not part of routine patient work.

The previous application is a reference for behavior and domain knowledge only. Do not copy its authentication or authorization patterns.

## 1.1 Production-Ready MVP and Deployment-Neutral Runtime

There is one production-ready codebase for every compatible runtime. A deployment environment decides infrastructure configuration and release operations, never business behavior or authorization. Hosting provider, `NODE_ENV`, project identity and deployment labels grant nothing. Synthetic fixtures belong in tests and controlled test databases. See [ADR-0010](../adr/0010-production-ready-mvp-and-deployment-neutral-runtime.md).

---

# 2. Core Architecture Principles

## 2.1 Identity, role, permission, and scope are separate concepts

```text
Role + Capability + Scope = Authorization Decision
```

- **Role:** what kind of actor the user is in DEMI.
- **Capability:** what action the actor may perform.
- **Scope:** which resources the action may touch.
- **Policy:** the server-side rule that evaluates actor, capability, resource and scope.

Every decision is made on the server and fails closed. A role comparison alone is never an authorization decision ([ADR-0002](../adr/0002-role-capability-scope-authorization.md)).

---

# 3. Top-Level Roles

There are five top-level roles: `ADMIN`, `HOSPITAL`, `OSM`, `PATIENT` and `CAREGIVER`. They are broad on purpose. Doctor, nurse and coordinator are professions, not roles.

## 3.1 ADMIN

The DEMI **platform** administrator, not a Hospital administrator. ADMIN registers Hospitals and their network role, decides onboarding applications, moves a Child between Parents, recovers accounts, reopens ended care, publishes legal documents, receives problem reports and reads reports by Hospital. ADMIN has no routine access to patient records and is not needed for registration, screening, appointments or case management.

## 3.2 HOSPITAL

A member of a Hospital or health service. Authority comes from the membership, never from the role alone. OWNER and MEMBER have the same operational rights; Hospital management and user management belong to the OWNER ([ADR-0026](../adr/0026-member-operational-parity.md)).

## 3.3 OSM

A village health volunteer (อสม.) who works in the field. `OsmHospitalRelationship` associates the อสม. with a Hospital and is separate from `HospitalMembership`. It does not express an area, a patient list or clinical access. Access to a patient comes only from an active assignment, or for one appointment from a one-off visit ([ADR-0027](../adr/0027-appointment-assignees.md)). An อสม. does not register patients or manage users.

A person cannot hold a Hospital membership and an OSM relationship at the same time, in any Hospital, unless one of them has ended ([HOSPITAL_OSM_COMPATIBILITY](../requirements/HOSPITAL_OSM_COMPATIBILITY.md)).

## 3.4 PATIENT

An active actor, not only a record that staff manage. The scope is `SELF`. A patient never reaches another patient's data by changing browser state or request parameters. In an open service round the patient may record a limited set of items, and never replaces what staff recorded ([ADR-0022](../adr/0022-plan-driven-service-rounds.md)).

## 3.5 CAREGIVER

A person whose account was created by accepting a patient's invitation ([ADR-0021](../adr/0021-caregiver-accounts-by-invitation.md)). The role implies no patient, workforce or administrative authority. What a caregiver may read comes from exact grants that the patient chose and the caregiver accepted, and a caregiver with another role receives them in the same way.

---

# 4. Person and User Are Different Concepts

## 4.1 Person

`Person` is the real human known to DEMI. A Person may exist before that human has, or needs, an interactive account: a patient whom a Hospital imported and who never signed in is a valid state.

## 4.2 User

`User` is the application account: status, roles, relationships and the link to the authentication provider. An external provider proves a login. It does not define a DEMI identity or grant DEMI authority. See [ADR-0001](../adr/0001-person-and-user-identity.md).

---

# 5. One Human, One Core Identity, Multiple Roles

An อสม. who becomes a patient keeps the same Person and User and gains a role. Never create a second identity for another role, another Hospital or a way around a rule. Resolve the identity before provisioning anyone.

---

# 6. Roles Must Not Be a Single `users.role` Column

One role and one Hospital column cannot express several roles, several Hospitals, a profession that changes independently, or a scope wider than one Hospital. Roles, Hospital memberships, OSM relationships and patient profiles are therefore separate records.

---

# 7. Hospital Membership Model

`HospitalMembership` links a User and a Hospital with a membership type (OWNER or MEMBER), an optional profession and a status. A User may have memberships in several Hospitals.

## 7.1 Profession Is Not a Top-Level Role

`DOCTOR`, `NURSE`, `COORDINATOR` and `OTHER` describe a member. No policy reads them as authority. If a requirement ever needs a difference, it is a new policy, not a new identity model.

---

# 8. Hospital Owner Is Not Platform Admin

OWNER is a membership level. The OWNER administers one Hospital and receives no platform authority. A Hospital always keeps at least one ACTIVE OWNER, and an OWNER may promote a MEMBER to OWNER. An OWNER of a Parent does not manage the staff or patients of a Child.

---

# 9. Signup and Onboarding Strategy

## 9.1 No General Public User Signup

No screen lets a person choose a role. Every role starts from a trusted context: a Hospital that adds the person, a patient who invites a caregiver, or an ADMIN decision.

`/register` is not an exception. It lets a person whom a Hospital already added set a first credential ([ADR-0020](../adr/0020-self-registration-by-national-id.md)).

## 9.2 Public Signup Is Hospital Organization Onboarding

A representative applies for a Parent Hospital that ADMIN registered and that is still `PENDING_VERIFICATION`. The application is a record of its own (`PENDING`, then `APPROVED` or `REJECTED`), so that rejected history survives and no active organization exists before approval. Approval activates the Hospital, gives the applicant `HOSPITAL` with OWNER membership and writes the audit event in one transaction.

- The Hospital identity comes from the ADMIN registry ([ADR-0017](../adr/0017-retire-hospital-master.md)), never from text that an applicant typed.
- A national ID finds an identity. It does not prove that the applicant owns an existing one, so an ambiguous match fails closed.
- Child facilities do not apply. Their Parent OWNER creates them and invites the first OWNER ([ADR-0018](../adr/0018-parent-led-child-onboarding.md)). ADMIN may also invite a Parent's first OWNER ([ADR-0024](../adr/0024-admin-parent-owner-invitation.md)).

---

# 10. Staff and OSM Are Provisioned, Not Self-Assigned

The Hospital OWNER adds staff and อสม. ([ADR-0008](../adr/0008-workforce-provisioning-and-activation.md), [ADR-0019](../adr/0019-owner-administration-and-import-only-roster.md)). DEMI resolves the Person first, reuses an existing identity, and creates the relationship. A new account starts `PROVISIONED`, and its owner sets the credential through a one-time activation. An ACTIVE User gains a relationship without a new credential.

An activation is one capability with several presentations (link, QR, printed slip, assisted in person). It is random, stored only as a hash, expiring, single-use, revocable, bound to its issuer, Hospital, relationship and purpose, and re-authorized before the provider is called and again at finalization.

The first credential of a User is global, so one Hospital's staff must not establish it for authority that another party granted:

- A User who has the Patient domain and no active account is not activated through the workforce flow.
- A `PROVISIONED` User with pending workforce authority is not activated through the patient flow.
- Pending workforce state may exist in one Hospital only.

A conflicting request is refused before anything commits. Self-registration is the accepted exception ([ADR-0020](../adr/0020-self-registration-by-national-id.md)).

---

# 11. Patient Registration and Provisioning

A Hospital OWNER adds patients by importing an Excel roster, also for one patient ([ADR-0019](../adr/0019-owner-administration-and-import-only-roster.md)). Nobody registers a patient manually, and อสม. and MEMBER do not register patients. A patient whom a Hospital added never registers again.

Identity resolution is mandatory before a Person is created. Each row commits as one unit: person, account, role, patient profile, Hospital relationship, Hospital-owned profile, Baseline values and audit. A repeated import never overwrites established data ([ADR-0011](../adr/0011-patient-import-profile-persistence.md)).

---

# 12. Patient First-Time Activation Instead of Re-Registration

Registration and activation are separate operations. Care can start for a patient who has no login. The patient activates later, by a link, with help in person, or at `/register`, and sets the credential. The interface never asks an imported patient to “สมัครสมาชิก” again ([ADR-0004](../adr/0004-patient-provisioning-and-activation.md)).

---

# 13. Staff Must Not Know Patient Credentials

Provisioning and credential management are separate. Nobody but the account owner knows or chooses a password, and no credential is derived from a birth date, national ID or phone number. This applies to every role.

Hospital authority does not prove ownership of a global credential. A reset exists only through the ceremonies of [ADR-0012](../adr/0012-global-credential-recovery-proof.md): a mediated reset by an OWNER or ADMIN within scope, a link to the bound LINE, or the break-glass command for the last ADMIN. Every other path is refused.

---

# 14. Account Lifecycle Baseline

| Subject | States |
| --- | --- |
| Hospital | `PENDING_VERIFICATION`, `ACTIVE`, `SUSPENDED`, `RETIRED` (an unclaimed registration that ADMIN withdrew, restorable) |
| Onboarding application | `PENDING`, `APPROVED`, `REJECTED` |
| User | `PROVISIONED`, `INVITED`, `ACTIVE`, `SUSPENDED` |
| Membership and OSM relationship | the User states, plus `ENDED` |
| Patient relationship | active until ended; only ADMIN reopens it ([ADR-0032](../adr/0032-platform-admin-reopens-ended-care.md)) |

Add a state only when a real requirement needs it. A credential operation with an unknown outcome quarantines the account until it is reconciled; quarantine is derived from the operation and is not a User status.

**Sessions.** A session is evidence of a login and never a source of authority. DEMI keeps its own registry of sessions, because the provider cannot revoke one chosen session. A revoked session is refused at once, whatever the provider token says ([ADR-0039](../adr/0039-account-session-registry.md), [ADR-0040](../adr/0040-account-session-revocation.md), [ADR-0042](../adr/0042-account-session-retention.md)).

---

# 15. Capability-Based Authorization

Each module defines the capabilities it needs in its `policies/` directory, taken from a confirmed requirement. There is no generic permission framework, and none is created in advance. The Hospital capabilities and who holds them are listed in [OWNER_ADMINISTRATION_AND_CARE](../requirements/OWNER_ADMINISTRATION_AND_CARE.md).

---

# 16. Scope Is a First-Class Authorization Concept

| Scope | Meaning |
| --- | --- |
| Self | The person's own records |
| Hospital | Resources of a Hospital where the actor has a direct ACTIVE membership |
| Network | Resources of the active Children of the actor's Parent, read-only for patient data ([ADR-0016](../adr/0016-network-patient-read.md)) |
| Assigned patients | Patients whose current assignment names the อสม. |
| One appointment | A one-off visit |
| Grant | Exactly what a patient granted to a caregiver |
| Platform | Governance operations of ADMIN |

A scope is resolved from persisted state for each request. An error or an ambiguous result denies. A failed resolution never widens access, and nothing the client sends is a scope.

---

# 17. Multi-Hospital Membership Must Be Supported

One User may work in several Hospitals. The Hospital chosen on a screen is context, not authority: the server checks the membership in that Hospital on every request.

---

# 18. Trust Chain

```text
Platform ADMIN → Parent OWNER → Child OWNER
                      ↓              ↓
               Hospital staff and อสม. → patient relationship and care
                                              ↓
                                     patient → caregiver
```

Identity, membership and provisioning start from a trusted upstream context. This does not mean that an upstream actor approves each action.

---

# 19. Application Architecture Baseline

```text
Responsive Web, LIFF → Server Action ─┐
Identified clients   → HTTP API ──────┼→ Application Service → Policy → Prisma → PostgreSQL
Operators            → CLI ───────────┘
```

Server Actions, HTTP APIs and operator commands are peer adapters above the Application Service.

## 19.1 Client / UI

Rendering, form interaction and client UX. It never makes the final authorization decision.

## 19.2 Server Action / Route Handler

Transport boundary, input validation, session resolution, calling a service and mapping its result. No business rule, policy or Prisma orchestration.

## 19.3 Application Service

The source of truth for business operations. A service coordinates domain rules, policy and persistence, and accepts application-level input, not Next.js, React or LIFF objects.

## 19.4 Policy / Authorization

Central rules instead of repeated role and scope checks across pages.

## 19.5 Prisma / Database

Typed persistence, scoped queries and transactions. Prisma does not replace authorization. PostgreSQL constraints and triggers protect invariants behind the service checks.

## 19.6 Client and Transport Architecture

- Responsive Web is the implementation platform, and field use is mobile-first. ADMIN and Hospital management may use more of a desktop screen.
- LIFF is a browser container and access channel. It opens the same `/app/...` routes with the same session and authorization ([ADR-0031](../adr/0031-workspace-liff-for-operational-line-entries.md)).
- LINE identity may be bound to an existing User after that User proves both sides. It never supplies a Person, role, membership, capability or scope. Rich Menus are presentation only ([ADR-0009](../adr/0009-demi-line-oa-liff-identity-and-messaging.md)).
- An HTTP API is added for an identified client. An equivalent Server Action is not a reason to create one.
- A native application is not in scope. It would use HTTP APIs, and its authentication needs a decision of its own.

See [ADR-0005](../adr/0005-server-side-application-boundary.md) and [ADR-0007](../adr/0007-client-transport-and-mobile-ready-architecture.md).

### 19.6.1 Mobile UX Architectural Guidance

- Touch-friendly targets, and no workflow that depends on hover or a desktop-only input.
- Lists, cards and detail pages instead of desktop-width tables as the main workflow.
- Long forms in understandable sections, with visible progress.
- Predictable loading, success, validation and error states, and protection against double submission.
- Tolerance of slow or unstable networks. Offline synchronization is not supported.

Concrete rules belong to [DESIGN.md](../../DESIGN.md) and [ADR-0036](../adr/0036-mobile-screen-model.md).

---

# 20. Transaction and Data Integrity Baseline

An operation that changes several related records commits all of them or none, including its audit event. A Person without the patient profile that should come with it is never left behind ([ADR-0006](../adr/0006-transactional-business-operations.md)).

- Consistency-critical operations use one Serializable runner with one error classifier. Read Committed with row locks is right for queues and single-row decisions ([ADR-0043](../adr/0043-transaction-retry-policy.md)).
- A sensitive mutation proves its session inside its own transaction ([ADR-0041](../adr/0041-transactional-session-authorization.md)).
- PostgreSQL and an external provider share no transaction. Provider calls run outside database locks, with a durable operation state, compensation or reconciliation. An unknown outcome is never reported as success.
- Messages leave through an outbox that is written with the business change.
- Bulk operations commit row by row and keep a receipt for each row, so that partial success is visible and a repeated submission does not run twice.

---

# 21. Initial Business Ownership Model

The Hospital owns the care of its patients. The อสม. and the patient act inside that care. ADMIN stays outside the normal path, for governance, verification, audit, recovery and exceptions. This is a deliberate change from the earlier application, where the administrator carried operational work.

---

# 22. Architectural Decisions Marked as Baseline

The rules are in the sections above, and the decisions are in the [ADR index](../adr/README.md). In short:

1. One human has one identity, with any allowed combination of roles and Hospitals.
2. Authorization is Role + Capability + Scope, on the server, fail-closed.
3. Nobody chooses a role; authority starts from a trusted context.
4. Each account owner alone holds the credential.
5. Care access follows a relationship, an assignment or a grant, never a role or an association alone.
6. Business logic is in transport-independent services.
7. Consistency-critical writes are atomic, and provider effects are reconciled explicitly.
8. ADMIN governs and does not operate.

---

# 23. Explicitly Unresolved Questions

Do not invent answers. Until a requirement is confirmed, the present behavior in the right-hand column stays.

| Question | Present behavior |
| --- | --- |
| What evidence proves a Hospital applicant's right to represent it, and will verification ever be automated? | Manual ADMIN decision; no evidence type is prescribed |
| May a rejected applicant apply again, and how are competing claims settled? | A stored decision or relationship can refuse a new application; ADMIN decides case by case |
| May pending accounts span several Hospitals, or pending patient and workforce authority, outside `/register`? | Refused (§10) |
| What proves that a person activating a patient-only account owns that identity? | The Hospital's hand-off; `/register` is an accepted risk (ADR-0020) |
| May a patient change Hospital without staff? | No. The new Hospital imports the patient, and the old one ends care |
| Should a care plan need approval by a profession? | No approval step |
| May a one-off visiting อสม. read or record care items? | Only the appointment (ADR-0027) |
| How are minors, guardians and legal representatives handled? | Not supported |
| Should a consent gate any processing, and what follows a withdrawal? | Consents are recorded only (ADR-0028) |
| How long are clinical data, audit events and LINE identity history kept, and when are they erased? | Kept; only session details have a period (ADR-0042) |
| Should caregiver-only accounts link LINE or recover by themselves? | No (ADR-0021) |
| Is a native application needed, with which authentication, offline use and push? | Not in scope (ADR-0007) |

Governance questions that belong to the partner agency are in [RELEASE_GATE](../operations/RELEASE_GATE.md) (G-01 to G-06).
