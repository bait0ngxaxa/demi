import {
  CaregiverInvitationStatus,
  CaregiverRelationshipStatus,
  Role,
  UserStatus,
} from "@prisma/client";
import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { ConflictError } from "@/shared/errors/application-error";
import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import {
  lookupPublicSelfRegistration,
  SelfRegistrationRateLimitedError,
} from "@/modules/self-registration/services/self-registration-service";
import { resolveOwnPatientContext } from "@/modules/patient-self/services/patient-self-query-service";
import { getFamilyManagementOverview } from "@/modules/family/services/caregiver-relationship-query-service";
import {
  CAREGIVER_INVITATION_TTL_MS,
  acceptCaregiverInvitation,
  createCaregiverInvitation,
  previewCaregiverInvitation,
  previewPublicCaregiverInvitation,
  rejectCaregiverInvitation,
  revokeCaregiverRelationship,
  revokePendingCaregiverInvitation,
  withdrawOwnCaregiverRelationship,
} from "@/modules/family/services/caregiver-relationship-service";
import {
  CaregiverAccountClaimRateLimitedError,
  CaregiverAccountClaimRejectedError,
  createCaregiverAccountFromInvitation,
} from "@/modules/family/services/caregiver-account-claim-service";
import {
  createPublicSelfRegistrationRateLimiter,
  PUBLIC_SELF_REGISTRATION_RATE_LIMITS,
  type PublicSelfRegistrationRateLimitCategory,
} from "@/modules/self-registration/services/public-self-registration-rate-limit";
import { hashCaregiverInvitationToken } from "@/modules/family/services/caregiver-invitation-token-service";
import { accountCreationLegalFields, clearLegalRecords, publishNewerLegalVersion } from "./support/legal";
import { signedInActor } from "../support/signed-in-actor";

const prisma = getPrisma();

let LEGAL: Awaited<ReturnType<typeof accountCreationLegalFields>>;
beforeAll(async () => {
  LEGAL = await accountCreationLegalFields(prisma);
});
const validNationalId = "1000000000009";
const alternateNationalId = "1101700203450";
let sequence = 0;

type TestActor = { actor: ActorContext; userId: string; personId: string };

async function clearDatabase(): Promise<void> {
  await clearLegalRecords(prisma);
  await prisma.auditEvent.deleteMany();
  await prisma.$executeRaw`DELETE FROM "PublicSelfRegistrationRateLimitBucket" WHERE "category" IN ('CG_PATIENT', 'CG_IDENTITY', 'CG_CLAIM_IP', 'IP', 'IP_MISS', 'INVITATION')`;
  await prisma.caregiverRelationship.deleteMany();
  await prisma.caregiverInvitation.deleteMany();
  await prisma.patientOsmAssignment.deleteMany();
  await prisma.patientActivation.deleteMany();
  await prisma.patientHospitalHealthHistory.deleteMany();
  await prisma.patientHospitalRelationship.deleteMany();
  await prisma.patientProfile.deleteMany();
  await prisma.workforceActivation.deleteMany();
  await prisma.osmHospitalRelationship.deleteMany();
  await prisma.hospitalOnboardingApplication.deleteMany();
  await prisma.hospitalMembership.deleteMany();
  await prisma.userRole.deleteMany();
  await prisma.$transaction([
    prisma.$executeRaw`SELECT set_config('demi.service_area_purge', 'demo-reset', true)`,
    prisma.hospitalServiceArea.deleteMany(),
  ]);
  await prisma.hospitalServiceAreaEligibility.deleteMany();
  await prisma.accountSession.deleteMany();
  await prisma.user.deleteMany();
  await prisma.hospital.deleteMany();
  await prisma.person.deleteMany();
}

async function createActor(input: {
  roles: Role[];
  status?: UserStatus;
  nationalId?: string;
  givenName?: string;
  familyName?: string;
}): Promise<TestActor> {
  sequence += 1;
  const person = await prisma.person.create({
    data: {
      identityKeyHash: input.nationalId
        ? hashIdentityReference({
            namespace: THAI_NATIONAL_IDENTITY_NAMESPACE,
            value: input.nationalId,
          })
        : `family-integration-person-${sequence}`,
      givenName: input.givenName ?? `Family${sequence}`,
      familyName: input.familyName ?? "ทดสอบ",
    },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: {
      personId: person.id,
      authSubject: `family-integration-subject-${sequence}`,
      status: input.status ?? UserStatus.ACTIVE,
    },
    select: { id: true },
  });
  if (input.roles.length > 0) {
    await prisma.userRole.createMany({
      data: input.roles.map((role) => ({ userId: user.id, role })),
    });
  }

  return {
    userId: user.id,
    personId: person.id,
    actor: await signedInActor({
      userId: user.id,
      personId: person.id,
      roles: input.roles,
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    }),
  };
}

async function createPatient(input: {
  nationalId?: string;
  extraRoles?: Role[];
} = {}): Promise<TestActor & { patientProfileId: string }> {
  const patient = await createActor({
    roles: [Role.PATIENT, ...(input.extraRoles ?? [])],
    nationalId: input.nationalId,
    givenName: "ผู้ป่วยทดสอบ",
    familyName: "เดมี",
  });
  const profile = await prisma.patientProfile.create({
    data: { personId: patient.personId },
    select: { id: true },
  });

  return { ...patient, patientProfileId: profile.id };
}

function createCredential() {
  const plaintextToken = randomBytes(32).toString("base64url");
  return { plaintextToken, tokenHash: hashCaregiverInvitationToken(plaintextToken) };
}

function accountClaimInput(token: string, nationalId = validNationalId) {
  return {
    token,
    nationalId,
    givenName: "ผู้ดูแลทดสอบ",
    familyName: "แจ้งเอง",
    password: "caregiver-test-password-2026",
    passwordConfirmation: "caregiver-test-password-2026", ...LEGAL,
  };
}

function accountClaimDependencies(overrides: {
  createProviderIdentity?: (input: { userId: string; password: string }) => Promise<{ authSubject: string; providerLoginAlias: string }>;
  deleteProviderIdentity?: (authSubject: string) => Promise<void>;
} = {}) {
  return {
    database: prisma,
    rateLimiter: { consume: async () => true },
    createProviderIdentity: overrides.createProviderIdentity ?? (async ({ userId }) => ({
      authSubject: randomUUID(),
      providerLoginAlias: "caregiver-" + userId + "@test.invalid",
    })),
    deleteProviderIdentity: overrides.deleteProviderIdentity ?? (async () => {}),
  };
}

describe("Phase 17F.1 Family caregiver relationship PostgreSQL workflow", () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it.each([
    { label: "OSM-only", role: Role.OSM, membershipType: null },
    { label: "Hospital MEMBER", role: Role.HOSPITAL, membershipType: "MEMBER" },
    { label: "Hospital OWNER", role: Role.HOSPITAL, membershipType: "OWNER" },
    { label: "platform ADMIN", role: Role.ADMIN, membershipType: null },
  ] as const)("does not give $label another person's Family authority", async ({ role, membershipType }) => {
    const patient = await createPatient({ extraRoles: [Role.HOSPITAL] });
    const caregiver = await createActor({ roles: [], nationalId: validNationalId });
    const wrongAccount = await createActor({ roles: [role] });
    const hospital = await prisma.hospital.create({ data: {
      hospitalCode: randomUUID().slice(0, 30), name: "Family synthetic hospital", status: "ACTIVE",
    } });
    const patientHospitalRelationship = await prisma.patientHospitalRelationship.create({ data: {
      patientProfileId: patient.patientProfileId, hospitalId: hospital.id,
    } });
    await prisma.hospitalMembership.create({ data: {
      userId: patient.userId, hospitalId: hospital.id, membershipType: "MEMBER", status: "ACTIVE",
    } });
    patient.actor = await signedInActor({ ...patient.actor, hospitalMemberships: [{
      hospitalId: hospital.id, membershipType: "MEMBER", profession: null,
      status: "ACTIVE", hospitalStatus: "ACTIVE",
    }] });
    if (membershipType) {
      await prisma.hospitalMembership.create({ data: {
        userId: wrongAccount.userId, hospitalId: hospital.id, membershipType, status: "ACTIVE",
      } });
      wrongAccount.actor = await signedInActor({ ...wrongAccount.actor, hospitalMemberships: [{
        hospitalId: hospital.id, membershipType, profession: null,
        status: "ACTIVE", hospitalStatus: "ACTIVE",
      }] });
    }
    if (role === Role.OSM) {
      await prisma.osmHospitalRelationship.create({ data: {
        userId: wrongAccount.userId, hospitalId: hospital.id, status: "ACTIVE",
      } });
      wrongAccount.actor = await signedInActor({ ...wrongAccount.actor, osmHospitalRelationships: [{
        hospitalId: hospital.id, status: "ACTIVE", hospitalStatus: "ACTIVE",
      }] });
      await prisma.patientOsmAssignment.create({ data: {
        patientHospitalRelationshipId: patientHospitalRelationship.id,
        osmUserId: wrongAccount.userId, assignedByUserId: patient.userId,
      } });
    }
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    await expect(previewCaregiverInvitation(wrongAccount.actor, invitation.plaintextToken)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(acceptCaregiverInvitation(wrongAccount.actor, invitation.plaintextToken)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(rejectCaregiverInvitation(wrongAccount.actor, invitation.plaintextToken)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(revokePendingCaregiverInvitation(wrongAccount.actor, invitation.invitationId)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const overview = await getFamilyManagementOverview(wrongAccount.actor);
    expect(overview).toEqual({ patient: null, caregiver: {
      invitations: [], nextInvitationsCursor: null, relationships: [], nextRelationshipsCursor: null,
    } });
    const accepted = await acceptCaregiverInvitation(caregiver.actor, invitation.plaintextToken);
    await expect(revokeCaregiverRelationship(wrongAccount.actor, accepted.relationshipId)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(withdrawOwnCaregiverRelationship(wrongAccount.actor, accepted.relationshipId)).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await prisma.caregiverRelationship.findUniqueOrThrow({
      where: { id: accepted.relationshipId }, select: { status: true },
    })).toEqual({ status: CaregiverRelationshipStatus.ACTIVE });
    expect(await prisma.auditEvent.count({ where: { actorUserId: wrongAccount.userId } })).toBe(0);
    await revokeCaregiverRelationship(patient.actor, accepted.relationshipId);
  });

  it("keeps an invitation for an unregistered relative bound only to the national-ID hash", async () => {
    const patient = await createPatient();

    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    const stored = await prisma.caregiverInvitation.findUniqueOrThrow({
      where: { id: invitation.invitationId },
      select: { caregiverUserId: true, caregiverPersonId: true, recipientIdentityKeyHash: true, status: true },
    });

    expect(stored).toEqual({
      caregiverUserId: null,
      caregiverPersonId: null,
      recipientIdentityKeyHash: hashIdentityReference({
        namespace: THAI_NATIONAL_IDENTITY_NAMESPACE,
        value: validNationalId,
      }),
      status: CaregiverInvitationStatus.PENDING,
    });
    expect(await prisma.person.count()).toBe(1);
    expect(await prisma.user.count()).toBe(1);
    const audit = await prisma.auditEvent.findFirstOrThrow({
      where: { action: "caregiver_invitation.created" },
      select: { metadata: true },
    });
    expect(JSON.stringify(audit.metadata)).not.toContain(validNationalId);
  });

  it("enforces the recipient-pair and hash-only states with the database CHECK", async () => {
    const patient = await createPatient();
    const activeCaregiver = await createActor({ roles: [], nationalId: alternateNationalId });
    const pairedInvitation = await createCaregiverInvitation(patient.actor, { nationalId: alternateNationalId });
    const hashInvitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });

    await expect(prisma.caregiverInvitation.update({
      where: { id: pairedInvitation.invitationId },
      data: { caregiverUserId: null },
    })).rejects.toThrow(/CaregiverInvitation_recipient_state_check/);
    await expect(prisma.caregiverInvitation.update({
      where: { id: hashInvitation.invitationId },
      data: { status: CaregiverInvitationStatus.EXPIRED },
    })).rejects.toThrow(/CaregiverInvitation_recipient_state_check/);
    expect(await prisma.caregiverInvitation.findUniqueOrThrow({
      where: { id: pairedInvitation.invitationId },
      select: { caregiverUserId: true, caregiverPersonId: true, status: true },
    })).toEqual({
      caregiverUserId: activeCaregiver.userId,
      caregiverPersonId: activeCaregiver.personId,
      status: CaregiverInvitationStatus.PENDING,
    });
  });

  it("gives the caregiver account claim its own per-IP budget, separate from self-registration lookups", async () => {
    const limiter = createPublicSelfRegistrationRateLimiter(prisma);
    const now = new Date();
    const lookupHeavyIp = "198.51.100.140";
    const claimHeavyIp = "198.51.100.141";
    for (let attempt = 0; attempt < PUBLIC_SELF_REGISTRATION_RATE_LIMITS.IP.limit; attempt += 1) {
      await limiter.consume("IP", lookupHeavyIp, now);
    }
    for (let attempt = 0; attempt < PUBLIC_SELF_REGISTRATION_RATE_LIMITS.CG_CLAIM_IP.limit; attempt += 1) {
      await limiter.consume("CG_CLAIM_IP", claimHeavyIp, now);
    }
    const consumed: PublicSelfRegistrationRateLimitCategory[] = [];
    const recordingLimiter = {
      consume: (category: PublicSelfRegistrationRateLimitCategory, principal: string, at: Date) => {
        consumed.push(category);
        return limiter.consume(category, principal, at);
      },
    };
    const patient = await createPatient();
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    const claimDependencies = { ...accountClaimDependencies(), rateLimiter: recordingLimiter, now: () => now };

    await expect(createCaregiverAccountFromInvitation(accountClaimInput(invitation.plaintextToken), { ipAddress: claimHeavyIp }, claimDependencies))
      .rejects.toBeInstanceOf(CaregiverAccountClaimRateLimitedError);
    await expect(lookupPublicSelfRegistration({ nationalId: alternateNationalId }, { ipAddress: claimHeavyIp }, { database: prisma, rateLimiter: limiter, now: () => now }))
      .resolves.toMatchObject({ outcome: "NOT_FOUND" });
    await expect(lookupPublicSelfRegistration({ nationalId: alternateNationalId }, { ipAddress: lookupHeavyIp }, { database: prisma, rateLimiter: limiter, now: () => now }))
      .rejects.toBeInstanceOf(SelfRegistrationRateLimitedError);

    consumed.length = 0;
    await expect(createCaregiverAccountFromInvitation(accountClaimInput(invitation.plaintextToken), { ipAddress: lookupHeavyIp }, claimDependencies))
      .resolves.toMatchObject({ userId: expect.any(String) });
    expect(consumed).toEqual(["CG_CLAIM_IP", "INVITATION"]);
  });

  it("creates an active CAREGIVER account from a matching invitation and keeps /register non-revealing", async () => {
    const patient = await createPatient();
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    const rateLimiter = { consume: async () => true, isExhausted: async () => false };

    await expect(lookupPublicSelfRegistration(
      { nationalId: validNationalId },
      { ipAddress: "203.0.113.20" },
      { database: prisma, rateLimiter },
    )).resolves.toMatchObject({ outcome: "NOT_FOUND" });

    const accepted = await createCaregiverAccountFromInvitation(
      accountClaimInput(invitation.plaintextToken),
      { ipAddress: "203.0.113.21" },
      accountClaimDependencies(),
    );
    const personHash = hashIdentityReference({
      namespace: THAI_NATIONAL_IDENTITY_NAMESPACE,
      value: validNationalId,
    });
    const account = await prisma.user.findUniqueOrThrow({
      where: { id: accepted.userId },
      select: {
        personId: true,
        status: true,
        roles: { select: { role: true } },
        person: { select: { identityKeyHash: true, givenName: true, familyName: true, nameIsSelfAsserted: true } },
      },
    });
    expect(account).toEqual({
      personId: account.personId,
      status: UserStatus.ACTIVE,
      roles: [{ role: Role.CAREGIVER }],
      person: {
        identityKeyHash: personHash,
        givenName: "ผู้ดูแลทดสอบ",
        familyName: "แจ้งเอง",
        nameIsSelfAsserted: true,
      },
    });
    expect(await prisma.caregiverInvitation.findUniqueOrThrow({
      where: { id: invitation.invitationId },
      select: { status: true, caregiverUserId: true, caregiverPersonId: true, recipientIdentityKeyHash: true },
    })).toEqual({
      status: CaregiverInvitationStatus.ACCEPTED,
      caregiverUserId: accepted.userId,
      caregiverPersonId: account.personId,
      recipientIdentityKeyHash: null,
    });
    expect(await prisma.caregiverRelationship.findUniqueOrThrow({
      where: { id: accepted.relationshipId },
      select: { status: true, patientProfileId: true, caregiverUserId: true, sourceInvitationId: true },
    })).toEqual({
      status: CaregiverRelationshipStatus.ACTIVE,
      patientProfileId: patient.patientProfileId,
      caregiverUserId: accepted.userId,
      sourceInvitationId: invitation.invitationId,
    });
    const caregiverActor: ActorContext = {
      userId: accepted.userId,
      personId: account.personId,
      roles: [Role.CAREGIVER],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    };
    const [patientFamily, caregiverFamily] = await Promise.all([
      getFamilyManagementOverview(patient.actor, {}, { database: prisma }),
      getFamilyManagementOverview(caregiverActor, {}, { database: prisma }),
    ]);
    expect(patientFamily.patient?.relationships).toContainEqual(expect.objectContaining({
      relationshipId: accepted.relationshipId,
      participant: { givenName: "ผู้ดูแลทดสอบ", familyName: "แจ้งเอง", nameIsSelfAsserted: true },
    }));
    expect(caregiverFamily.caregiver.relationships).toContainEqual(expect.objectContaining({
      relationshipId: accepted.relationshipId,
      participant: { givenName: "ผู้ป่วยทดสอบ", familyName: "เดมี", nameIsSelfAsserted: false },
    }));

    await expect(lookupPublicSelfRegistration(
      { nationalId: validNationalId },
      { ipAddress: "203.0.113.22" },
      { database: prisma, rateLimiter },
    )).resolves.toMatchObject({ outcome: "NOT_FOUND" });
    const auditRows = await prisma.auditEvent.findMany({ select: { action: true, metadata: true } });
    expect(auditRows.map(({ action }) => action)).toContain("caregiver_account.created");
    expect(auditRows.map(({ action }) => action)).toContain("caregiver_invitation.accepted");
    expect(JSON.stringify(auditRows)).not.toContain(validNationalId);
    expect(JSON.stringify(auditRows)).not.toContain(accountClaimInput(invitation.plaintextToken).password);
  });

  it("creates indistinguishable invitations for unknown, unactivated, and active recipient identities", async () => {
    const patient = await createPatient({ nationalId: "1000000000041" });
    const personWithoutUserId = "1101700203450";
    const provisionedId = "1000000000017";
    const invitedId = "1000000000025";
    const activeId = "1234567890121";
    await prisma.person.create({
      data: {
        identityKeyHash: hashIdentityReference({
          namespace: THAI_NATIONAL_IDENTITY_NAMESPACE,
          value: personWithoutUserId,
        }),
      },
    });
    await createActor({ roles: [], status: UserStatus.PROVISIONED, nationalId: provisionedId });
    await createActor({ roles: [], status: UserStatus.INVITED, nationalId: invitedId });
    await createActor({ roles: [], status: UserStatus.ACTIVE, nationalId: activeId });

    const identities = [validNationalId, personWithoutUserId, provisionedId, invitedId, activeId];
    const invitationResults = [];
    for (const nationalId of identities) {
      invitationResults.push(await createCaregiverInvitation(
        patient.actor,
        { nationalId },
        { database: prisma, rateLimiter: { consume: async () => true } },
      ));
    }

    let providerCreates = 0;
    const usersBeforePublicClaim = await prisma.user.count();
    const personOnlyInvitation = invitationResults[1];
    if (!personOnlyInvitation) throw new Error("Expected the Person-without-User invitation");
    await expect(createCaregiverAccountFromInvitation(
      accountClaimInput(personOnlyInvitation.plaintextToken, personWithoutUserId),
      { ipAddress: "203.0.113.31" },
      accountClaimDependencies({
        createProviderIdentity: async ({ userId }) => {
          providerCreates += 1;
          return { authSubject: randomUUID(), providerLoginAlias: `caregiver-${userId}@test.invalid` };
        },
      }),
    )).rejects.toBeInstanceOf(CaregiverAccountClaimRejectedError);
    expect(providerCreates).toBe(0);
    expect(await prisma.user.count()).toBe(usersBeforePublicClaim);

    const expectedKeys = ["expiresAt", "invitationId", "issuedAt", "plaintextToken"];
    for (const result of invitationResults) {
      expect(Object.keys(result).sort()).toEqual(expectedKeys);
      expect(result.plaintextToken).toMatch(/^[A-Za-z0-9_-]{43}$/u);
      expect(result.expiresAt.getTime() - result.issuedAt.getTime()).toBe(CAREGIVER_INVITATION_TTL_MS);
    }
    for (const nationalId of identities.slice(0, -1)) {
      const hash = hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: nationalId });
      expect(await prisma.caregiverInvitation.findFirst({
        where: { recipientIdentityKeyHash: hash },
        select: { caregiverUserId: true, caregiverPersonId: true },
      })).toEqual({ caregiverUserId: null, caregiverPersonId: null });
    }
    expect(await prisma.caregiverInvitation.findFirst({
      where: { caregiverUser: { person: { identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: activeId }) } } },
      select: { caregiverUserId: true, caregiverPersonId: true, recipientIdentityKeyHash: true },
    })).toMatchObject({ caregiverUserId: expect.any(String), caregiverPersonId: expect.any(String), recipientIdentityKeyHash: null });

    await expect(createCaregiverInvitation(
      patient.actor,
      { nationalId: "1000000000041" },
      { database: prisma, rateLimiter: { consume: async () => true } },
    )).rejects.toBeInstanceOf(ConflictError);
  });

  it("lets an ACTIVE account matching a hash-bound invitation use the existing accept flow", async () => {
    const patient = await createPatient();
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    const caregiver = await createActor({ roles: [], nationalId: validNationalId });

    await expect(previewCaregiverInvitation(caregiver.actor, invitation.plaintextToken)).resolves.toMatchObject({
      status: CaregiverInvitationStatus.PENDING,
    });
    const accepted = await acceptCaregiverInvitation(caregiver.actor, invitation.plaintextToken);

    expect(await prisma.caregiverInvitation.findUniqueOrThrow({
      where: { id: invitation.invitationId },
      select: { status: true, caregiverUserId: true, caregiverPersonId: true, recipientIdentityKeyHash: true },
    })).toEqual({
      status: CaregiverInvitationStatus.ACCEPTED,
      caregiverUserId: caregiver.userId,
      caregiverPersonId: caregiver.personId,
      recipientIdentityKeyHash: null,
    });
    expect(await prisma.caregiverRelationship.findUniqueOrThrow({
      where: { id: accepted.relationshipId },
      select: { caregiverUserId: true, patientProfileId: true },
    })).toEqual({ caregiverUserId: caregiver.userId, patientProfileId: patient.patientProfileId });
  });

  it.each([
    { label: "ADMIN-only", roles: [Role.ADMIN], sessionRoles: [Role.ADMIN] },
    { label: "ADMIN with PATIENT", roles: [Role.ADMIN, Role.PATIENT], sessionRoles: [Role.ADMIN, Role.PATIENT] },
    // A session resolved before the ADMIN grant still meets the persisted role inside the transaction.
    { label: "ADMIN granted after the session", roles: [Role.ADMIN], sessionRoles: [] },
  ])("refuses caregiver acceptance by a $label account matching the invitation (owner decision 2026-11-19)", async ({ roles, sessionRoles }) => {
    const patient = await createPatient();
    const admin = await createActor({ roles, nationalId: validNationalId });
    // Creation is unchanged: the Patient learns nothing about the kind of account behind the national ID.
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    const auditCountBefore = await prisma.auditEvent.count({ where: { actorUserId: admin.userId } });

    await expect(acceptCaregiverInvitation(await signedInActor({ ...admin.actor, roles: sessionRoles }), invitation.plaintextToken))
      .rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(await prisma.caregiverInvitation.findUniqueOrThrow({
      where: { id: invitation.invitationId }, select: { status: true },
    })).toEqual({ status: CaregiverInvitationStatus.PENDING });
    expect(await prisma.caregiverRelationship.count({ where: { caregiverUserId: admin.userId } })).toBe(0);
    expect(await prisma.auditEvent.count({ where: { actorUserId: admin.userId } })).toBe(auditCountBefore);
  });

  it("audits an ID mismatch without creating a Person, User, or relationship", async () => {
    const patient = await createPatient();
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    let providerCreates = 0;

    await expect(createCaregiverAccountFromInvitation(
      accountClaimInput(invitation.plaintextToken, alternateNationalId),
      { ipAddress: "203.0.113.23" },
      accountClaimDependencies({
        createProviderIdentity: async ({ userId }) => {
          providerCreates += 1;
          return { authSubject: randomUUID(), providerLoginAlias: "caregiver-" + userId + "@test.invalid" };
        },
      }),
    )).rejects.toMatchObject({
      name: CaregiverAccountClaimRejectedError.name,
    });

    expect(providerCreates).toBe(0);
    expect(await prisma.person.count()).toBe(1);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.caregiverRelationship.count()).toBe(0);
    const audit = await prisma.auditEvent.findFirstOrThrow({
      where: { action: "caregiver_invitation.account_claim_rejected" },
      select: { resourceId: true, metadata: true },
    });
    expect(audit).toEqual({
      resourceId: invitation.invitationId,
      metadata: { result: "REJECTED" },
    });
    expect(JSON.stringify(audit)).not.toContain(alternateNationalId);
    expect(JSON.stringify(audit)).not.toContain(validNationalId);
  });

  it.each(["EXPIRED", "REVOKED"] as const)("returns one generic failure for a %s hash-only invitation", async (status) => {
    const patient = await createPatient();
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    if (status === "EXPIRED") {
      const issuedAt = new Date(Date.now() - 48 * 60 * 60 * 1000);
      await prisma.caregiverInvitation.update({
        where: { id: invitation.invitationId },
        data: { issuedAt, expiresAt: new Date(issuedAt.getTime() + CAREGIVER_INVITATION_TTL_MS) },
      });
    } else {
      await revokePendingCaregiverInvitation(patient.actor, invitation.invitationId);
    }

    await expect(createCaregiverAccountFromInvitation(
      accountClaimInput(invitation.plaintextToken),
      { ipAddress: "203.0.113.24" },
      accountClaimDependencies(),
    )).rejects.toMatchObject({
      name: CaregiverAccountClaimRejectedError.name,
    });
    expect(await prisma.person.count()).toBe(1);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.caregiverRelationship.count()).toBe(0);
  });

  it("names the fields of a shape failure, keeps the neutral rejection for a bad token, and audits both", async () => {
    const patient = await createPatient();
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    const claim = (overrides: Record<string, string>) => createCaregiverAccountFromInvitation(
      { ...accountClaimInput(invitation.plaintextToken), ...overrides },
      { ipAddress: "203.0.113.28" },
      accountClaimDependencies(),
    );

    await expect(claim({ passwordConfirmation: "another-test-password-2026" }))
      .rejects.toMatchObject({ name: "CaregiverAccountClaimInvalidFieldsError", fields: ["passwordConfirmation"] });
    await expect(claim({ nationalId: "0000000000000", givenName: " " }))
      .rejects.toMatchObject({ name: "CaregiverAccountClaimInvalidFieldsError", fields: ["nationalId", "givenName"] });
    await expect(claim({ token: "malformed", nationalId: "0000000000000" }))
      .rejects.toMatchObject({ name: CaregiverAccountClaimRejectedError.name });
    expect(await prisma.auditEvent.count({ where: { action: "caregiver_invitation.account_claim_rejected" } })).toBe(3);
    // The invitation was not used: the corrected form still works.
    await expect(claim({})).resolves.toMatchObject({ userId: expect.any(String) });
  });

  it("expires and audits an unclaimed invitation when its public preview is requested after expiry", async () => {
    const patient = await createPatient();
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    const issuedAt = new Date(Date.now() - 48 * 60 * 60 * 1000);
    await prisma.caregiverInvitation.update({
      where: { id: invitation.invitationId },
      data: { issuedAt, expiresAt: new Date(issuedAt.getTime() + CAREGIVER_INVITATION_TTL_MS) },
    });

    await expect(previewPublicCaregiverInvitation(invitation.plaintextToken))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await prisma.caregiverInvitation.findUniqueOrThrow({
      where: { id: invitation.invitationId },
      select: { status: true, caregiverUserId: true, caregiverPersonId: true, recipientIdentityKeyHash: true },
    })).toEqual({
      status: CaregiverInvitationStatus.EXPIRED,
      caregiverUserId: null,
      caregiverPersonId: null,
      recipientIdentityKeyHash: null,
    });
    const audit = await prisma.auditEvent.findFirstOrThrow({
      where: { action: "caregiver_invitation.expired", resourceId: invitation.invitationId },
      select: { actorUserId: true, metadata: true },
    });
    expect(audit).toEqual({ actorUserId: null, metadata: { status: CaregiverInvitationStatus.EXPIRED } });
    expect(JSON.stringify(audit)).not.toContain(validNationalId);
  });

  it("treats a used invitation as a generic failure on retry without duplicating the account", async () => {
    const patient = await createPatient();
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    const input = accountClaimInput(invitation.plaintextToken);

    const accepted = await createCaregiverAccountFromInvitation(
      input,
      { ipAddress: "203.0.113.25" },
      accountClaimDependencies(),
    );
    await expect(createCaregiverAccountFromInvitation(
      input,
      { ipAddress: "203.0.113.25" },
      accountClaimDependencies(),
    )).rejects.toMatchObject({
      name: CaregiverAccountClaimRejectedError.name,
    });

    expect(await prisma.user.count()).toBe(2);
    expect(await prisma.caregiverRelationship.count()).toBe(1);
    expect(await prisma.caregiverRelationship.findUniqueOrThrow({
      where: { id: accepted.relationshipId },
      select: { caregiverUserId: true },
    })).toEqual({ caregiverUserId: accepted.userId });
  });

  it("serializes two concurrent account claims into one User and one active relationship", async () => {
    const patient = await createPatient();
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    let createCount = 0;
    let releaseProviders: (() => void) | undefined;
    const providerGate = new Promise<void>((resolve) => { releaseProviders = resolve; });
    const deletedSubjects: string[] = [];
    const dependencies = accountClaimDependencies({
      createProviderIdentity: async ({ userId }) => {
        createCount += 1;
        if (createCount === 2) releaseProviders?.();
        await providerGate;
        return { authSubject: randomUUID(), providerLoginAlias: "caregiver-" + userId + "@test.invalid" };
      },
      deleteProviderIdentity: async (authSubject) => { deletedSubjects.push(authSubject); },
    });

    const outcomes = await Promise.allSettled([
      createCaregiverAccountFromInvitation(accountClaimInput(invitation.plaintextToken), { ipAddress: "203.0.113.26" }, dependencies),
      createCaregiverAccountFromInvitation(accountClaimInput(invitation.plaintextToken), { ipAddress: "203.0.113.27" }, dependencies),
    ]);

    expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(createCount).toBe(2);
    expect(deletedSubjects).toHaveLength(1);
    expect(await prisma.user.count()).toBe(2);
    expect(await prisma.user.count({ where: { roles: { some: { role: Role.CAREGIVER } } } })).toBe(1);
    expect(await prisma.caregiverRelationship.count({
      where: { sourceInvitationId: invitation.invitationId, status: CaregiverRelationshipStatus.ACTIVE },
    })).toBe(1);
  });

  it("serializes acceptance against caregiver rejection with exactly the winning lifecycle audit", async () => {
    const patient = await createPatient();
    const caregiver = await createActor({ roles: [], nationalId: validNationalId });
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    const outcomes = await Promise.allSettled([
      acceptCaregiverInvitation(caregiver.actor, invitation.plaintextToken),
      rejectCaregiverInvitation(caregiver.actor, invitation.plaintextToken),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
    const finalInvitation = await prisma.caregiverInvitation.findUniqueOrThrow({
      where: { id: invitation.invitationId }, select: { status: true },
    });
    expect([CaregiverInvitationStatus.ACCEPTED, CaregiverInvitationStatus.REJECTED]).toContain(finalInvitation.status);
    const accepted = finalInvitation.status === CaregiverInvitationStatus.ACCEPTED;
    const relationships = await prisma.caregiverRelationship.findMany({
      where: { sourceInvitationId: invitation.invitationId }, select: { id: true, status: true },
    });
    expect(relationships).toEqual(accepted ? [{ id: expect.any(String), status: CaregiverRelationshipStatus.ACTIVE }] : []);
    const audits = await prisma.auditEvent.findMany({
      where: { actorUserId: caregiver.userId }, select: { action: true, resourceId: true },
    });
    expect(audits.map(({ action }) => action).sort()).toEqual(accepted
      ? ["caregiver_invitation.accepted", "caregiver_relationship.activated"]
      : ["caregiver_invitation.rejected"]);
    expect(audits.map(({ resourceId }) => resourceId).sort()).toEqual(
      [invitation.invitationId, ...relationships.map(({ id }) => id)].sort(),
    );
    await expect(acceptCaregiverInvitation(caregiver.actor, invitation.plaintextToken)).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(rejectCaregiverInvitation(caregiver.actor, invitation.plaintextToken)).rejects.toMatchObject({ code: "CONFLICT" });
  });


  it("enforces invitation TTL, exact caregiver identity and lifecycle evidence in PostgreSQL", async () => {
    const patient = await createPatient();
    const caregiver = await createActor({ roles: [], nationalId: validNationalId });
    const otherCaregiver = await createActor({ roles: [] });
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    await expect(prisma.$executeRaw`
      UPDATE "CaregiverInvitation"
      SET "expiresAt" = "issuedAt" + INTERVAL '23 hours'
      WHERE "id" = ${invitation.invitationId}::uuid
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } });
    await expect(prisma.caregiverInvitation.update({
      where: { id: invitation.invitationId },
      data: { caregiverPersonId: otherCaregiver.personId },
    })).rejects.toMatchObject({ code: "P2003" });
    await expect(prisma.$executeRaw`
      UPDATE "CaregiverInvitation"
      SET "status" = 'ACCEPTED'
      WHERE "id" = ${invitation.invitationId}::uuid
    `).rejects.toMatchObject({ code: "P2010", meta: { code: "23514" } });
    expect(await prisma.caregiverInvitation.findUniqueOrThrow({
      where: { id: invitation.invitationId },
      select: { status: true, caregiverUserId: true, caregiverPersonId: true, issuedAt: true, expiresAt: true },
    })).toEqual({
      status: CaregiverInvitationStatus.PENDING, caregiverUserId: caregiver.userId,
      caregiverPersonId: caregiver.personId, issuedAt: invitation.issuedAt, expiresAt: invitation.expiresAt,
    });
    expect(await prisma.caregiverRelationship.count()).toBe(0);
  });

  it("denies acceptance at or after a database-clock expiry threshold and audits expiry atomically", async () => {
    const patient = await createPatient();
    const caregiver = await createActor({ roles: [], nationalId: validNationalId });
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    // Anchor at millisecond-truncated DB time without sleeps. The following
    // acceptance runs at or after this threshold; the service's strict SQL >
    // predicate separately proves equality is excluded.
    const [threshold] = await prisma.$queryRaw<{ issuedAt: Date; expiresAt: Date }[]>`
      WITH boundary AS MATERIALIZED (
        SELECT date_trunc('milliseconds', clock_timestamp()) AS expires_at
      )
      UPDATE "CaregiverInvitation" AS invitation
      SET "issuedAt" = boundary.expires_at - INTERVAL '24 hours',
          "expiresAt" = boundary.expires_at
      FROM boundary
      WHERE invitation."id" = ${invitation.invitationId}::uuid
      RETURNING invitation."issuedAt", invitation."expiresAt"
    `;
    expect(threshold).toBeDefined();
    if (!threshold) throw new Error("Invitation expiry threshold was not recorded");
    expect(threshold.expiresAt.getTime() - threshold.issuedAt.getTime()).toBe(CAREGIVER_INVITATION_TTL_MS);
    await expect(acceptCaregiverInvitation(caregiver.actor, invitation.plaintextToken)).rejects.toMatchObject({ code: "CONFLICT" });
    const expired = await prisma.caregiverInvitation.findUniqueOrThrow({
      where: { id: invitation.invitationId }, select: { status: true, expiredAt: true, acceptedAt: true },
    });
    expect(expired).toEqual({ status: CaregiverInvitationStatus.EXPIRED, expiredAt: expect.any(Date), acceptedAt: null });
    expect(expired.expiredAt?.getTime()).toBeGreaterThanOrEqual(threshold.expiresAt.getTime());
    expect(await prisma.caregiverRelationship.count()).toBe(0);
    const audits = await prisma.auditEvent.findMany({
      where: { actorUserId: caregiver.userId }, select: { action: true, resourceId: true, metadata: true },
    });
    expect(audits).toEqual([{
      action: "caregiver_invitation.expired", resourceId: invitation.invitationId,
      metadata: { status: CaregiverInvitationStatus.EXPIRED },
    }]);
  });

  it("rejects source invitation pair mismatches in PostgreSQL and accepts the correct pair through the service", async () => {
    const patient = await createPatient();
    const otherPatient = await createPatient();
    const caregiver = await createActor({ roles: [], nationalId: validNationalId });
    const otherCaregiver = await createActor({ roles: [] });
    const credential = createCredential();
    const invite = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId }, { generateCredential: () => credential });
    for (const pair of [
      { patientProfileId: otherPatient.patientProfileId, caregiverUserId: caregiver.userId },
      { patientProfileId: patient.patientProfileId, caregiverUserId: otherCaregiver.userId },
    ]) {
      await expect(prisma.caregiverRelationship.create({ data: {
        ...pair, sourceInvitationId: invite.invitationId,
        status: CaregiverRelationshipStatus.ACTIVE, activatedAt: new Date(),
      } })).rejects.toMatchObject({ code: "P2003" });
    }
    expect(await prisma.caregiverRelationship.count()).toBe(0);
    const accepted = await acceptCaregiverInvitation(caregiver.actor, credential.plaintextToken);
    expect(await prisma.caregiverRelationship.findUniqueOrThrow({ where: { id: accepted.relationshipId } })).toMatchObject({
      patientProfileId: patient.patientProfileId, caregiverUserId: caregiver.userId, sourceInvitationId: invite.invitationId,
    });
  });

  it.each(["PENDING", "REJECTED", "REVOKED", "EXPIRED"] as const)(
    "creates no authority from %s through preview/management or unsuccessful acceptance",
    async (status) => {
      const patient = await createPatient();
      const caregiver = await createActor({ roles: [], nationalId: validNationalId });
      const credential = createCredential();
      const invite = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId }, { generateCredential: () => credential });
      if (status === "REJECTED") await rejectCaregiverInvitation(caregiver.actor, credential.plaintextToken);
      if (status === "REVOKED") await revokePendingCaregiverInvitation(patient.actor, invite.invitationId);
      if (status === "EXPIRED") {
        const issuedAt = new Date(Date.now() - 48 * 60 * 60 * 1000);
        await prisma.caregiverInvitation.update({ where: { id: invite.invitationId }, data: {
          issuedAt, expiresAt: new Date(issuedAt.getTime() + CAREGIVER_INVITATION_TTL_MS),
        } });
      }
      const preview = await previewCaregiverInvitation(caregiver.actor, credential.plaintextToken);
      expect(preview.status).toBe(status);
      await getFamilyManagementOverview(patient.actor);
      await getFamilyManagementOverview(caregiver.actor);
      expect(await prisma.caregiverRelationship.count()).toBe(0);
      if (status !== "PENDING") {
        await expect(acceptCaregiverInvitation(caregiver.actor, credential.plaintextToken)).rejects.toMatchObject({ code: "CONFLICT" });
        expect(await prisma.caregiverRelationship.count()).toBe(0);
      }
      expect(await prisma.auditEvent.count({ where: { action: "caregiver_relationship.activated" } })).toBe(0);
    },
  );

  it("projects only opposite-party names and lifecycle for many-to-many management", async () => {
    const patientA = await createPatient();
    const patientB = await createPatient();
    await prisma.person.update({ where: { id: patientB.personId }, data: { givenName: "สมชาย", familyName: "ใจดี" } });
    const caregiverA = await createActor({ roles: [], nationalId: validNationalId, givenName: "สมหญิง", familyName: "ใจดี" });
    const caregiverB = await createActor({ roles: [], nationalId: alternateNationalId, givenName: "สมศรี", familyName: "ใจดี" });
    for (const pair of [
      { patient: patientA, caregiver: caregiverA, nationalId: validNationalId },
      { patient: patientA, caregiver: caregiverB, nationalId: alternateNationalId },
      { patient: patientB, caregiver: caregiverA, nationalId: validNationalId },
    ]) {
      const credential = createCredential();
      await createCaregiverInvitation(pair.patient.actor, { nationalId: pair.nationalId }, { generateCredential: () => credential });
      const pending = await getFamilyManagementOverview(pair.patient.actor);
      expect(pending.patient?.invitations.some((item) => item.participant.givenName === (pair.caregiver === caregiverA ? "สมหญิง" : "สมศรี"))).toBe(true);
      await acceptCaregiverInvitation(pair.caregiver.actor, credential.plaintextToken);
    }
    const patientOverview = await getFamilyManagementOverview(patientA.actor);
    const caregiverOverview = await getFamilyManagementOverview(caregiverA.actor);
    expect(patientOverview.patient?.relationships.map((item) => item.participant.givenName).sort()).toEqual(["สมศรี", "สมหญิง"].sort());
    expect(caregiverOverview.caregiver.relationships.map((item) => item.participant.givenName).sort()).toEqual(["สมชาย", "ผู้ป่วยทดสอบ"].sort());
    for (const perspective of [patientOverview.patient, caregiverOverview.caregiver]) {
      expect(perspective).not.toBeNull();
      for (const item of perspective?.invitations ?? []) {
        expect(Object.keys(item).sort()).toEqual(["invitationId", "participant", "status", "issuedAt", "expiresAt"].sort());
        expect(Object.keys(item.participant).sort()).toEqual(["givenName", "familyName", "nameIsSelfAsserted"].sort());
      }
      for (const item of perspective?.relationships ?? []) {
        expect(Object.keys(item).sort()).toEqual(["relationshipId", "participant", "status", "activatedAt", "revokedAt", "withdrawnAt",
          "relationshipLabel", "relationshipLabelOther", "relationshipLabelVersion"].sort());
        expect(Object.keys(item.participant).sort()).toEqual(["givenName", "familyName", "nameIsSelfAsserted"].sort());
      }
      expect(JSON.stringify(perspective)).not.toMatch(/identityKeyHash|national.?id|hospitalNumber|phone|email|address|birth|emergencyContact|authSubject|roles|memberships|hospital|appointment|screening|goalPlan|followup|clinical/i);
    }
  });

  it("resolves an existing active account, stores only a token digest, and atomically accepts for the intended non-Patient account", async () => {
    const patient = await createPatient({ extraRoles: [Role.OSM] });
    const caregiver = await createActor({
      roles: [Role.OSM, Role.HOSPITAL],
      nationalId: validNationalId,
    });
    const unrelatedOsm = await createActor({ roles: [Role.OSM] });
    const unrelatedOverview = await getFamilyManagementOverview(unrelatedOsm.actor);
    expect(unrelatedOverview.patient).toBeNull();
    expect(unrelatedOverview.caregiver.invitations).toEqual([]);
    expect(unrelatedOverview.caregiver.relationships).toEqual([]);
    const credential = createCredential();
    const issued = await createCaregiverInvitation(
      patient.actor,
      { nationalId: validNationalId },
      { generateCredential: () => credential },
    );

    expect(issued.expiresAt.getTime() - issued.issuedAt.getTime()).toBe(CAREGIVER_INVITATION_TTL_MS);
    expect(issued.plaintextToken).toBe(credential.plaintextToken);
    const persisted = await prisma.caregiverInvitation.findUniqueOrThrow({
      where: { id: issued.invitationId },
      select: {
        patientProfileId: true,
        caregiverUserId: true,
        caregiverPersonId: true,
        issuedByUserId: true,
        tokenHash: true,
        status: true,
        acceptanceContractVersion: true,
        issuedAt: true,
        expiresAt: true,
      },
    });
    expect(persisted).toMatchObject({
      patientProfileId: patient.patientProfileId,
      caregiverUserId: caregiver.userId,
      caregiverPersonId: caregiver.personId,
      issuedByUserId: patient.userId,
      tokenHash: hashCaregiverInvitationToken(credential.plaintextToken),
      status: CaregiverInvitationStatus.PENDING,
      acceptanceContractVersion: null,
    });
    expect(JSON.stringify(persisted)).not.toContain(validNationalId);
    expect(JSON.stringify(persisted)).not.toContain(credential.plaintextToken);

    const auditAtIssue = await prisma.auditEvent.findMany({
      where: { action: "caregiver_invitation.created" },
      select: { actorUserId: true, resourceId: true, metadata: true },
    });
    expect(auditAtIssue).toHaveLength(1);
    expect(auditAtIssue[0]).toMatchObject({ actorUserId: patient.userId, resourceId: issued.invitationId });
    expect(JSON.stringify(auditAtIssue)).not.toContain(validNationalId);
    expect(JSON.stringify(auditAtIssue)).not.toContain(credential.plaintextToken);
    expect(JSON.stringify(auditAtIssue)).not.toContain(credential.tokenHash);

    await expect(
      acceptCaregiverInvitation(patient.actor, credential.plaintextToken),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const acceptanceResults = await Promise.allSettled([
      acceptCaregiverInvitation(caregiver.actor, credential.plaintextToken),
      acceptCaregiverInvitation(caregiver.actor, credential.plaintextToken),
    ]);
    expect(acceptanceResults.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(acceptanceResults.filter((result) => result.status === "rejected")).toHaveLength(1);
    const successfulAcceptance = acceptanceResults.find((result) => result.status === "fulfilled");
    if (!successfulAcceptance || successfulAcceptance.status !== "fulfilled") {
      throw new Error("Concurrent acceptance did not produce an accepted relationship");
    }
    const acceptance = successfulAcceptance.value;
    expect(acceptance).toMatchObject({
      invitationId: issued.invitationId,
      acceptanceContractVersion: "family-delegation-v1",
    });
    await expect(
      acceptCaregiverInvitation(caregiver.actor, credential.plaintextToken),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const relationship = await prisma.caregiverRelationship.findUniqueOrThrow({
      where: { sourceInvitationId: issued.invitationId },
      select: {
        patientProfileId: true,
        caregiverUserId: true,
        status: true,
        activatedAt: true,
      },
    });
    expect(relationship).toMatchObject({
      patientProfileId: patient.patientProfileId,
      caregiverUserId: caregiver.userId,
      status: CaregiverRelationshipStatus.ACTIVE,
      activatedAt: acceptance.acceptedAt,
    });
    await expect(resolveOwnPatientContext(caregiver.actor)).rejects.toMatchObject({ code: "FORBIDDEN" });

    const caregiverOverview = await getFamilyManagementOverview(caregiver.actor);
    expect(caregiverOverview.patient).toBeNull();
    expect(caregiverOverview.caregiver.relationships).toMatchObject([
      { relationshipId: expect.any(String), status: CaregiverRelationshipStatus.ACTIVE },
    ]);
    expect(JSON.stringify(caregiverOverview)).not.toMatch(/identityKeyHash|national.?id|hospitalNumber|authSubject|screening|goalPlan|followup/i);

    const auditEvents = await prisma.auditEvent.findMany({
      where: { action: { in: ["caregiver_invitation.accepted", "caregiver_relationship.activated"] } },
      select: { actorUserId: true, action: true, resourceId: true, metadata: true },
      orderBy: { action: "asc" },
    });
    expect(auditEvents).toHaveLength(2);
    expect(auditEvents.every((event) => event.actorUserId === caregiver.userId)).toBe(true);
    expect(auditEvents.map(({ action }) => action).sort()).toEqual([
      "caregiver_invitation.accepted",
      "caregiver_relationship.activated",
    ]);
    expect(JSON.stringify(auditEvents)).not.toContain(validNationalId);
    expect(JSON.stringify(auditEvents)).not.toContain(credential.plaintextToken);
    expect(JSON.stringify(auditEvents)).not.toContain(credential.tokenHash);

    await prisma.user.update({ where: { id: caregiver.userId }, data: { status: UserStatus.SUSPENDED } });
    await expect(
      withdrawOwnCaregiverRelationship(caregiver.actor, acceptance.relationshipId),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      prisma.caregiverRelationship.findUniqueOrThrow({
        where: { id: acceptance.relationshipId },
        select: { status: true },
      }),
    ).resolves.toEqual({ status: CaregiverRelationshipStatus.ACTIVE });
    await prisma.user.update({ where: { id: caregiver.userId }, data: { status: UserStatus.ACTIVE } });
    await withdrawOwnCaregiverRelationship(caregiver.actor, acceptance.relationshipId);
  });

  it("lets only the owning Patient revoke a pending invitation", async () => {
    const patient = await createPatient();
    const otherPatient = await createPatient();
    const caregiver = await createActor({ roles: [Role.OSM], nationalId: validNationalId });
    const credential = createCredential();
    const invitation = await createCaregiverInvitation(
      patient.actor,
      { nationalId: validNationalId },
      { generateCredential: () => credential },
    );

    await expect(
      revokePendingCaregiverInvitation(otherPatient.actor, invitation.invitationId),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await revokePendingCaregiverInvitation(patient.actor, invitation.invitationId);
    await expect(
      acceptCaregiverInvitation(caregiver.actor, credential.plaintextToken),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      prisma.caregiverInvitation.findUniqueOrThrow({
        where: { id: invitation.invitationId },
        select: { status: true, revokedByUserId: true },
      }),
    ).resolves.toEqual({ status: CaregiverInvitationStatus.REVOKED, revokedByUserId: patient.userId });
    await expect(
      prisma.auditEvent.count({
        where: { action: "caregiver_invitation.revoked", actorUserId: patient.userId },
      }),
    ).resolves.toBe(1);
  });

  it("serializes acceptance against Patient revocation without partial authority", async () => {
    const patient = await createPatient();
    const caregiver = await createActor({ roles: [Role.OSM], nationalId: validNationalId });
    const credential = createCredential();
    const invitation = await createCaregiverInvitation(
      patient.actor,
      { nationalId: validNationalId },
      { generateCredential: () => credential },
    );

    const outcomes = await Promise.allSettled([
      acceptCaregiverInvitation(caregiver.actor, credential.plaintextToken),
      revokePendingCaregiverInvitation(patient.actor, invitation.invitationId),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);

    const finalInvitation = await prisma.caregiverInvitation.findUniqueOrThrow({
      where: { id: invitation.invitationId },
      select: { status: true },
    });
    const relationships = await prisma.caregiverRelationship.findMany({
      where: { patientProfileId: patient.patientProfileId, caregiverUserId: caregiver.userId },
      select: { id: true, status: true },
    });
    const accepted = finalInvitation.status === CaregiverInvitationStatus.ACCEPTED;
    expect(finalInvitation.status).toMatch(/^(ACCEPTED|REVOKED)$/u);
    expect(relationships).toEqual(
      accepted ? [{ id: expect.any(String), status: CaregiverRelationshipStatus.ACTIVE }] : [],
    );
    const auditEvents = await prisma.auditEvent.findMany({
      where: {
        action: {
          in: ["caregiver_invitation.accepted", "caregiver_invitation.revoked", "caregiver_relationship.activated"],
        },
      },
      select: { action: true, resourceId: true },
    });
    expect(auditEvents.map(({ action }) => action).sort()).toEqual(
      accepted
        ? ["caregiver_invitation.accepted", "caregiver_relationship.activated"]
        : ["caregiver_invitation.revoked"],
    );
    expect(auditEvents.map(({ resourceId }) => resourceId)).toContain(invitation.invitationId);
    if (accepted) {
      const relationship = relationships[0];
      expect(relationship).toBeDefined();
      if (relationship) {
        expect(auditEvents.map(({ resourceId }) => resourceId)).toContain(relationship.id);
      }
    }
  });

  it("rolls back invitation consumption and relationship creation if the transactional audit write fails", async () => {
    const patient = await createPatient();
    const caregiver = await createActor({ roles: [Role.OSM], nationalId: validNationalId });
    const credential = createCredential();
    const invitation = await createCaregiverInvitation(
      patient.actor,
      { nationalId: validNationalId },
      { generateCredential: () => credential },
    );

    try {
      await prisma.$executeRaw`
        CREATE OR REPLACE FUNCTION "family_test_raise_on_activated_audit"()
        RETURNS trigger AS $function$
        BEGIN
          IF NEW."action" = 'caregiver_relationship.activated' THEN
            RAISE EXCEPTION 'family integration audit failure';
          END IF;
          RETURN NEW;
        END;
        $function$ LANGUAGE plpgsql
      `;
      await prisma.$executeRaw`
        CREATE TRIGGER "family_test_raise_on_activated_audit"
        BEFORE INSERT ON "AuditEvent"
        FOR EACH ROW EXECUTE FUNCTION "family_test_raise_on_activated_audit"()
      `;

      await expect(
        acceptCaregiverInvitation(caregiver.actor, credential.plaintextToken),
      ).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
      await expect(
        prisma.caregiverInvitation.findUniqueOrThrow({
          where: { id: invitation.invitationId },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: CaregiverInvitationStatus.PENDING });
      await expect(prisma.caregiverRelationship.count()).resolves.toBe(0);
      await expect(
        prisma.auditEvent.count({
          where: {
            action: { in: ["caregiver_invitation.accepted", "caregiver_relationship.activated"] },
          },
        }),
      ).resolves.toBe(0);
    } finally {
      await prisma.$executeRaw`
        DROP TRIGGER IF EXISTS "family_test_raise_on_activated_audit" ON "AuditEvent"
      `;
      await prisma.$executeRaw`
        DROP FUNCTION IF EXISTS "family_test_raise_on_activated_audit"()
      `;
    }
  });

  it("enforces one pending invitation per pair under concurrent issuance and reissues after expiry", async () => {
    const patient = await createPatient();
    const caregiver = await createActor({ roles: [Role.OSM], nationalId: validNationalId });
    const credentials = [createCredential(), createCredential()];
    const results = await Promise.allSettled(
      credentials.map((credential) =>
        createCaregiverInvitation(
          patient.actor,
          { nationalId: validNationalId },
          { generateCredential: () => credential },
        ),
      ),
    );

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    expect(
      await prisma.caregiverInvitation.count({
        where: {
          patientProfileId: patient.patientProfileId,
          caregiverUserId: caregiver.userId,
          status: CaregiverInvitationStatus.PENDING,
        },
      }),
    ).toBe(1);

    const first = results.find((result) => result.status === "fulfilled");
    if (!first || first.status !== "fulfilled") {
      throw new Error("Concurrent issuance did not produce an invitation");
    }
    const oldIssuedAt = new Date(Date.now() - 26 * 60 * 60 * 1000);
    await prisma.caregiverInvitation.update({
      where: { id: first.value.invitationId },
      data: {
        issuedAt: oldIssuedAt,
        expiresAt: new Date(oldIssuedAt.getTime() + 24 * 60 * 60 * 1000),
      },
    });

    const replacement = await createCaregiverInvitation(
      patient.actor,
      { nationalId: validNationalId },
      { generateCredential: createCredential },
    );
    expect(
      await prisma.caregiverInvitation.findUniqueOrThrow({
        where: { id: first.value.invitationId },
        select: { status: true, expiredAt: true },
      }),
    ).toMatchObject({ status: CaregiverInvitationStatus.EXPIRED, expiredAt: expect.any(Date) });
    expect(
      await prisma.caregiverInvitation.findUniqueOrThrow({
        where: { id: replacement.invitationId },
        select: { status: true },
      }),
    ).toEqual({ status: CaregiverInvitationStatus.PENDING });
    expect(
      await prisma.caregiverInvitation.count({
        where: {
          patientProfileId: patient.patientProfileId,
          caregiverUserId: caregiver.userId,
          status: CaregiverInvitationStatus.PENDING,
        },
      }),
    ).toBe(1);
  });

  it("expires at the database boundary, rejects the wrong account, and makes rejection terminal", async () => {
    const patient = await createPatient();
    const caregiver = await createActor({ roles: [Role.OSM], nationalId: validNationalId });
    const wrongCaregiver = await createActor({ roles: [], nationalId: alternateNationalId });
    const expiredCredential = createCredential();
    const expiredInvite = await createCaregiverInvitation(
      patient.actor,
      { nationalId: validNationalId },
      { generateCredential: () => expiredCredential },
    );
    const pastIssuedAt = new Date(Date.now() - 26 * 60 * 60 * 1000);
    await prisma.caregiverInvitation.update({
      where: { id: expiredInvite.invitationId },
      data: {
        issuedAt: pastIssuedAt,
        expiresAt: new Date(pastIssuedAt.getTime() + 24 * 60 * 60 * 1000),
      },
    });
    await expect(
      acceptCaregiverInvitation(caregiver.actor, expiredCredential.plaintextToken),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      prisma.caregiverInvitation.findUniqueOrThrow({
        where: { id: expiredInvite.invitationId },
        select: { status: true, expiredAt: true },
      }),
    ).resolves.toMatchObject({ status: CaregiverInvitationStatus.EXPIRED, expiredAt: expect.any(Date) });
    await expect(
      prisma.caregiverRelationship.count({ where: { patientProfileId: patient.patientProfileId } }),
    ).resolves.toBe(0);

    const rejectedCredential = createCredential();
    const rejectedInvite = await createCaregiverInvitation(
      patient.actor,
      { nationalId: validNationalId },
      { generateCredential: () => rejectedCredential },
    );
    await expect(
      rejectCaregiverInvitation(wrongCaregiver.actor, rejectedCredential.plaintextToken),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await rejectCaregiverInvitation(caregiver.actor, rejectedCredential.plaintextToken);
    await expect(
      acceptCaregiverInvitation(caregiver.actor, rejectedCredential.plaintextToken),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      prisma.caregiverInvitation.findUniqueOrThrow({
        where: { id: rejectedInvite.invitationId },
        select: { status: true, rejectedAt: true },
      }),
    ).resolves.toMatchObject({ status: CaregiverInvitationStatus.REJECTED, rejectedAt: expect.any(Date) });
    await expect(prisma.caregiverRelationship.count()).resolves.toBe(0);
    await expect(
      prisma.auditEvent.count({ where: { action: "caregiver_invitation.rejected", actorUserId: caregiver.userId } }),
    ).resolves.toBe(1);
  });

  it("enforces one active relationship per pair and allows terminal close followed by a new invitation lifecycle", async () => {
    const patient = await createPatient();
    const caregiver = await createActor({ roles: [Role.OSM], nationalId: validNationalId });
    const firstCredential = createCredential();
    const firstInvitation = await createCaregiverInvitation(
      patient.actor,
      { nationalId: validNationalId },
      { generateCredential: () => firstCredential },
    );
    const accepted = await acceptCaregiverInvitation(caregiver.actor, firstCredential.plaintextToken);

    await expect(
      createCaregiverInvitation(patient.actor, { nationalId: validNationalId }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const terminalInvitationId = randomUUID();
    const terminalNow = new Date();
    await prisma.caregiverInvitation.create({
      data: {
        id: terminalInvitationId,
        patientProfileId: patient.patientProfileId,
        caregiverUserId: caregiver.userId,
        caregiverPersonId: caregiver.personId,
        issuedByUserId: patient.userId,
        tokenHash: createCredential().tokenHash,
        status: CaregiverInvitationStatus.REJECTED,
        issuedAt: terminalNow,
        expiresAt: new Date(terminalNow.getTime() + 24 * 60 * 60 * 1000),
        rejectedAt: terminalNow,
      },
    });
    await expect(
      prisma.caregiverRelationship.create({
        data: {
          patientProfileId: patient.patientProfileId,
          caregiverUserId: caregiver.userId,
          sourceInvitationId: terminalInvitationId,
          status: CaregiverRelationshipStatus.ACTIVE,
          activatedAt: accepted.acceptedAt,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });

    const otherPatient = await createPatient();
    const otherCaregiver = await createActor({ roles: [] });
    await expect(
      revokeCaregiverRelationship(otherPatient.actor, accepted.relationshipId),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      withdrawOwnCaregiverRelationship(otherCaregiver.actor, accepted.relationshipId),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(
      prisma.caregiverRelationship.findUniqueOrThrow({
        where: { id: accepted.relationshipId },
        select: { status: true },
      }),
    ).resolves.toEqual({ status: CaregiverRelationshipStatus.ACTIVE });

    await withdrawOwnCaregiverRelationship(caregiver.actor, accepted.relationshipId);
    await expect(
      withdrawOwnCaregiverRelationship(caregiver.actor, accepted.relationshipId),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const secondCredential = createCredential();
    const secondInvitation = await createCaregiverInvitation(
      patient.actor,
      { nationalId: validNationalId },
      { generateCredential: () => secondCredential },
    );
    const secondAcceptance = await acceptCaregiverInvitation(
      caregiver.actor,
      secondCredential.plaintextToken,
    );
    await revokeCaregiverRelationship(patient.actor, secondAcceptance.relationshipId);
    await expect(
      revokeCaregiverRelationship(patient.actor, secondAcceptance.relationshipId),
    ).rejects.toMatchObject({ code: "CONFLICT" });

    const relationshipRows = await prisma.caregiverRelationship.findMany({
      where: { patientProfileId: patient.patientProfileId, caregiverUserId: caregiver.userId },
      select: { id: true, sourceInvitationId: true, status: true },
      orderBy: { createdAt: "asc" },
    });
    expect(relationshipRows).toHaveLength(2);
    expect(relationshipRows.map(({ status }) => status)).toEqual([
      CaregiverRelationshipStatus.WITHDRAWN,
      CaregiverRelationshipStatus.REVOKED,
    ]);
    expect(new Set(relationshipRows.map(({ sourceInvitationId }) => sourceInvitationId))).toEqual(
      new Set([firstInvitation.invitationId, secondInvitation.invitationId]),
    );
    expect(
      await prisma.auditEvent.count({
        where: {
          action: { in: ["caregiver_relationship.withdrawn", "caregiver_relationship.revoked"] },
          actorUserId: { in: [patient.userId, caregiver.userId] },
        },
      }),
    ).toBe(2);
  });

  it("serializes Patient revocation against caregiver withdrawal and requires a new lifecycle", async () => {
    const patient = await createPatient();
    const caregiver = await createActor({ roles: [Role.OSM], nationalId: validNationalId });
    const firstCredential = createCredential();
    await createCaregiverInvitation(
      patient.actor,
      { nationalId: validNationalId },
      { generateCredential: () => firstCredential },
    );
    const firstAcceptance = await acceptCaregiverInvitation(
      caregiver.actor,
      firstCredential.plaintextToken,
    );

    const outcomes = await Promise.allSettled([
      revokeCaregiverRelationship(patient.actor, firstAcceptance.relationshipId),
      withdrawOwnCaregiverRelationship(caregiver.actor, firstAcceptance.relationshipId),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
    const terminalRelationship = await prisma.caregiverRelationship.findUniqueOrThrow({
      where: { id: firstAcceptance.relationshipId },
      select: { status: true },
    });
    expect([CaregiverRelationshipStatus.REVOKED, CaregiverRelationshipStatus.WITHDRAWN]).toContain(
      terminalRelationship.status,
    );
    await expect(
      prisma.auditEvent.count({
        where: {
          action: { in: ["caregiver_relationship.revoked", "caregiver_relationship.withdrawn"] },
          resourceId: firstAcceptance.relationshipId,
        },
      }),
    ).resolves.toBe(1);

    const secondCredential = createCredential();
    await createCaregiverInvitation(
      patient.actor,
      { nationalId: validNationalId },
      { generateCredential: () => secondCredential },
    );
    await acceptCaregiverInvitation(caregiver.actor, secondCredential.plaintextToken);
    await expect(
      prisma.caregiverRelationship.count({
        where: {
          patientProfileId: patient.patientProfileId,
          caregiverUserId: caregiver.userId,
          status: CaregiverRelationshipStatus.ACTIVE,
        },
      }),
    ).resolves.toBe(1);
  });

  it("supports many caregivers per Patient and one caregiver across multiple Patients", async () => {
    const patientA = await createPatient();
    const patientB = await createPatient();
    const caregiverA = await createActor({ roles: [Role.OSM], nationalId: validNationalId });
    const caregiverB = await createActor({ roles: [], nationalId: alternateNationalId });
    const pairs = [
      { patient: patientA, caregiver: caregiverA, id: validNationalId },
      { patient: patientA, caregiver: caregiverB, id: alternateNationalId },
      { patient: patientB, caregiver: caregiverA, id: validNationalId },
    ];

    for (const pair of pairs) {
      const credential = createCredential();
      await createCaregiverInvitation(
        pair.patient.actor,
        { nationalId: pair.id },
        { generateCredential: () => credential },
      );
      await acceptCaregiverInvitation(pair.caregiver.actor, credential.plaintextToken);
    }

    await expect(prisma.caregiverRelationship.count({ where: { status: CaregiverRelationshipStatus.ACTIVE } })).resolves.toBe(3);
    await expect(
      prisma.caregiverRelationship.count({
        where: { patientProfileId: patientA.patientProfileId, status: CaregiverRelationshipStatus.ACTIVE },
      }),
    ).resolves.toBe(2);
    await expect(
      prisma.caregiverRelationship.count({
        where: { caregiverUserId: caregiverA.userId, status: CaregiverRelationshipStatus.ACTIVE },
      }),
    ).resolves.toBe(2);
  });

  it("hash-binds inactive recipients and rejects only self-delegation", async () => {
    const patient = await createPatient({ nationalId: validNationalId });
    const nonPatient = await createActor({ roles: [Role.OSM] });
    const unregisteredNationalId = "1200000000007";
    await prisma.person.create({
      data: {
        identityKeyHash: hashIdentityReference({
          namespace: THAI_NATIONAL_IDENTITY_NAMESPACE,
          value: unregisteredNationalId,
        }),
      },
    });
    await createActor({
      roles: [Role.OSM],
      status: UserStatus.SUSPENDED,
      nationalId: alternateNationalId,
    });
    const usersBeforeIssuance = await prisma.user.count();

    await expect(
      createCaregiverInvitation(nonPatient.actor, { nationalId: alternateNationalId }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      createCaregiverInvitation(patient.actor, { nationalId: validNationalId }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    const inactiveInvitation = await createCaregiverInvitation(patient.actor, { nationalId: alternateNationalId });
    const unregisteredInvitation = await createCaregiverInvitation(patient.actor, { nationalId: unregisteredNationalId });
    await expect(prisma.caregiverInvitation.count()).resolves.toBe(2);
    await expect(prisma.caregiverRelationship.count()).resolves.toBe(0);
    await expect(prisma.user.count()).resolves.toBe(usersBeforeIssuance);

    const storedInvitations = await prisma.caregiverInvitation.findMany({
      where: { id: { in: [inactiveInvitation.invitationId, unregisteredInvitation.invitationId] } },
      select: { caregiverUserId: true, caregiverPersonId: true, recipientIdentityKeyHash: true },
    });
    expect(storedInvitations).toEqual(expect.arrayContaining([
      { caregiverUserId: null, caregiverPersonId: null, recipientIdentityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: alternateNationalId }) },
      { caregiverUserId: null, caregiverPersonId: null, recipientIdentityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: unregisteredNationalId }) },
    ]));
  });
});

describe("LG-1 legal acceptance at caregiver account creation (ADR-0028)", () => {
  afterEach(async () => {
    await clearDatabase();
  });

  it("refuses a missing or stale acceptance before any provider call and records CAREGIVER_ACCOUNT", async () => {
    const patient = await createPatient();
    const invitation = await createCaregiverInvitation(patient.actor, { nationalId: validNationalId });
    const createProviderIdentity = vi.fn(async ({ userId }: { userId: string; password: string }) => ({
      authSubject: randomUUID(),
      providerLoginAlias: "caregiver-" + userId + "@test.invalid",
    }));
    const dependencies = accountClaimDependencies({ createProviderIdentity });
    const { acceptLegal: _accept, ...withoutAcceptance } = accountClaimInput(invitation.plaintextToken);
    void _accept;

    await expect(createCaregiverAccountFromInvitation(withoutAcceptance, { ipAddress: "203.0.113.90" }, dependencies))
      .rejects.toMatchObject({ name: "LegalAcceptanceRequiredError" });
    await publishNewerLegalVersion(prisma, "PRIVACY_POLICY", "caregiver-privacy-2");
    await expect(createCaregiverAccountFromInvitation(accountClaimInput(invitation.plaintextToken), { ipAddress: "203.0.113.91" }, dependencies))
      .rejects.toMatchObject({ name: "LegalVersionConflictError" });
    expect(createProviderIdentity).not.toHaveBeenCalled();
    expect(await prisma.user.count({ where: { roles: { some: { role: Role.CAREGIVER } } } })).toBe(0);

    const current = await accountCreationLegalFields(prisma);
    const accepted = await createCaregiverAccountFromInvitation(
      { ...accountClaimInput(invitation.plaintextToken), ...current },
      { ipAddress: "203.0.113.92" },
      dependencies,
    );
    expect(await prisma.legalAcceptance.findMany({ where: { userId: accepted.userId }, select: { termsVersionId: true, privacyVersionId: true, source: true, channel: true } }))
      .toEqual([{ ...current.acceptLegal, source: "CAREGIVER_ACCOUNT", channel: "WEB" }]);
    expect(await prisma.consentEvent.count()).toBe(0);
  });
});
