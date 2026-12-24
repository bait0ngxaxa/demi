# Tier 2 session authorization coverage

Operational inventory for [ADR-0041](../adr/0041-transactional-session-authorization.md). It does not authorize or disable any flow.

Common to every row in the first table:

- **Actor source:** `getProtectedApplicationActor`, passed by reference.
- **Session check:** `assertRequiredActorSessionInTransaction`, first statement of the transaction.
- **Tests:** every entry point is called without evidence and with a revoked session in `tests/integration/sensitive-session-authorization.integration.test.ts`. "Ordering" marks operations that also run there against a concurrent revocation in both orders.

| Area | Operations | Domain authority re-read in the transaction | Further evidence |
| --- | --- | --- | --- |
| User management | `deleteUnusedUserRecord` | OWNER of the hospital, target eligibility and blockers | Ordering |
| | `lockSuspectedTakeover`, `issueMediatedPasswordReset` (Tier 1) | issuer and owner rules; target credential advisory lock | reset suite |
| Person names | `correctPatientName`, `correctWorkforcePersonName` | membership, relationship, name version | Ordering (workforce) |
| Workforce | `provisionHospitalMember`, `provisionOsm`, `provisionWorkforceBulk`, `updateWorkforceContactPhone`, `updateHospitalMembershipProfession`, `releaseWorkforceRelationship` | OWNER membership, target state and version | bulk stop after revocation |
| Workforce activation | `regenerateWorkforceActivation`, `revokeWorkforceActivation`, `revokeIssuedWorkforceActivation`, `issueWorkforceActivationSlips` | OWNER membership or issuer | workforce suite |
| Membership | `promoteHospitalOwner`, `demoteHospitalOwner`, `suspendHospitalMembership`, `restoreHospitalMembership` | OWNER membership, last-owner rule, version | Ordering (promotion), overlapping owners |
| OSM | `suspendOsmRelationship`, `restoreOsmRelationship` | OWNER membership, version | Ordering, retry |
| OSM assignment | `assignOsmToPatient`, `assignOsmToPatients`, `unassignOsmFromPatient` | membership, OSM and patient scope | assignment suites |
| Hospital governance | `createHospital`, `renameHospital`, `suspendHospital`, `restoreHospital`, `retireHospital`, `retireHospitals`, `restoreRetiredHospital`, `applyHospitalBulkRegistration` | ADMIN role, version | Ordering (suspension) |
| Hospital network | `setHospitalNetworkRole`, `clearHospitalNetworkRole`, `adminEndHospitalServiceArea`, `transferHospitalServiceArea`, `attachHospitalServiceArea`, `endHospitalServiceArea` | ADMIN role or parent OWNER | no-retry conflict |
| Child facilities | `createChildFacility`, `renameChildFacility`, `cancelPendingChildFacility`, `issueChildOwnerLink`, `revokeChildOwnerLink`, `changeChildOwnerInvitee`, `inviteReplacementChildOwner`, `acceptChildOwnerInvitation`, `declineChildOwnerInvitation` | parent OWNER, or the invited User | child onboarding suite |
| Parent owners | `inviteParentOwner`, `changeParentOwnerInvitee`, `issueParentOwnerLink`, `revokeParentOwnerLink`, `cancelParentOwnerInvitation` | ADMIN role | parent invitation suite |
| Onboarding review | `approveHospitalOnboarding`, `rejectHospitalOnboarding` | ADMIN role, application state | Ordering (rejection) |
| First activation | `reconcileFirstActivation` | ADMIN role, target credential advisory lock, stuck state; repeated in each of its transactions | first activation reconciliation suite |
| Hospital setting | `setHospitalSelfRegistrationEnabled` | OWNER membership | settings suite |
| Caregiver relationship | `createCaregiverInvitation`, `reissueCaregiverInvitationLink`, `revokePendingCaregiverInvitation`, `acceptCaregiverInvitation`, `rejectCaregiverInvitation`, `revokeCaregiverRelationship`, `withdrawOwnCaregiverRelationship`, `updateCaregiverRelationshipLabel` | patient ownership, or the invited caregiver | Ordering (revocation) |
| Caregiver grants | `proposeResourceGrant`, `acceptResourceGrant`, `revokeResourceGrant`, `proposeAppointmentGrant`, `acceptAppointmentGrant`, `revokeAppointmentGrant` | relationship and grant state | Ordering (proposal), accept against revoke |

## Not covered

| Operation | Reason |
| --- | --- |
| Patient provisioning, patient activation issuance, care-relationship end and reopen | Not on the ADR-0040 Tier 2 list; request-entry authorization only |
| Health data, evidence, appointments, follow-ups, goals, reports, content, legal documents | Tier 3 |
| Capability completions, public onboarding, operator commands, post-commit provider steps | No browser session authorizes them (ADR-0041) |
| Report-export permission and workforce password reset | Features are disabled; no reachable mutation |
