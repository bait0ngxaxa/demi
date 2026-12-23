import {
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  type Prisma,
  PrismaClient,
  Role,
  UserStatus,
} from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import {
  PasswordAuthProvisioningProviderRejectedError,
  PasswordAuthProvisioningReconciliationError,
} from "@/modules/auth/services/password-auth-provisioning-service";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import {
  completePatientActivation,
  issuePatientActivation,
  patientActivationInternals,
  PatientActivationReconciliationError,
} from "@/modules/patient-activation/services/patient-activation-service";
import {
  hashPatientActivationToken,
} from "@/modules/patient-activation/services/activation-token-service";
import {
  findPatientActivationCandidates,
  getPatientActivationCandidateForRelationship,
  type PatientActivationStatus,
} from "@/modules/patient-activation/services/patient-activation-query-service";
import { accountCreationLegalFields, clearLegalRecords, currentConsentVersionId, publishNewerLegalVersion } from "./support/legal";

const prisma = getPrisma();

let LEGAL: Awaited<ReturnType<typeof accountCreationLegalFields>>;
beforeAll(async () => {
  LEGAL = await accountCreationLegalFields(prisma);
});
const password = "patient-activation-password";

let sequence = 0;

async function clearDatabase(): Promise<void> {
  await clearLegalRecords(prisma);
  await prisma.auditEvent.deleteMany();
  await prisma.patientOsmAssignment.deleteMany();
  await prisma.patientActivation.deleteMany();
  await prisma.patientAccessRequest.deleteMany();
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
  await prisma.user.deleteMany();
  await prisma.hospital.deleteMany();
  await prisma.person.deleteMany();
}

async function createHospital(
  code: string,
  status: HospitalStatus = HospitalStatus.ACTIVE,
): Promise<{ id: string; status: HospitalStatus }> {
  return prisma.hospital.create({
    data: {
      hospitalCode: code,
      name: `โรงพยาบาลทดสอบ ${code}`,
      status,
    },
    select: { id: true, status: true },
  });
}

async function createHospitalActor(input: {
  hospitalId: string;
  hospitalStatus: HospitalStatus;
  userStatus?: UserStatus;
  membershipStatus?: MembershipStatus;
  membershipType?: MembershipType;
}): Promise<{ actor: ActorContext; userId: string }> {
  sequence += 1;
  const person = await prisma.person.create({
    data: { identityKeyHash: `patient-activation-actor-${sequence}` },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: {
      personId: person.id,
      authSubject: `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`,
      status: input.userStatus ?? UserStatus.ACTIVE,
    },
    select: { id: true },
  });
  const membershipStatus = input.membershipStatus ?? MembershipStatus.ACTIVE;
  const membershipType = input.membershipType ?? MembershipType.OWNER;

  await prisma.userRole.create({ data: { userId: user.id, role: Role.HOSPITAL } });
  await prisma.hospitalMembership.create({
    data: {
      userId: user.id,
      hospitalId: input.hospitalId,
      membershipType,
      status: membershipStatus,
    },
  });

  return {
    userId: user.id,
    actor: {
      userId: user.id,
      personId: person.id,
      roles: [Role.HOSPITAL],
      hospitalMemberships: [
        {
          hospitalId: input.hospitalId,
          membershipType,
          profession: null,
          status: membershipStatus,
          hospitalStatus: input.hospitalStatus,
        },
      ],
      osmHospitalRelationships: [],
    },
  };
}

async function createPatient(input: {
  hospitalId: string;
  status?: UserStatus;
  authSubject?: string | null;
  extraRoles?: Role[];
  identity?: { namespace: string; value: string };
  hospitalNumber?: string | null;
  givenName?: string;
  familyName?: string;
}): Promise<{
  userId: string;
  patientProfileId: string;
  relationshipId: string;
  personId: string;
}> {
  sequence += 1;
  const person = await prisma.person.create({
    data: {
      identityKeyHash: input.identity
        ? hashIdentityReference(input.identity)
        : `patient-activation-target-${sequence}`,
      givenName: input.givenName ?? "สมชาย",
      familyName: input.familyName ?? "ผู้ป่วย",
    },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: {
      personId: person.id,
      status: input.status ?? UserStatus.PROVISIONED,
      authSubject:
        input.authSubject === undefined
          ? input.status === UserStatus.ACTIVE
            ? "11111111-1111-4111-8111-111111111111"
            : null
          : input.authSubject,
    },
    select: { id: true },
  });

  await prisma.userRole.createMany({
    data: [Role.PATIENT, ...(input.extraRoles ?? [])].map((role) => ({
      userId: user.id,
      role,
    })),
  });
  const profile = await prisma.patientProfile.create({
    data: { personId: person.id },
    select: { id: true },
  });
  const relationship = await prisma.patientHospitalRelationship.create({
    data: {
      patientProfileId: profile.id,
      hospitalId: input.hospitalId,
      hospitalNumber: input.hospitalNumber ?? null,
    },
    select: { id: true },
  });

  return {
    userId: user.id,
    patientProfileId: profile.id,
    relationshipId: relationship.id,
    personId: person.id,
  };
}

function credentialGenerator(token: string) {
  return () => ({
    plaintextToken: token,
    tokenHash: hashPatientActivationToken(token),
  });
}

function createProvisioner(authSubject: string) {
  return vi.fn(async ({ userId, password: receivedPassword }: { userId: string; password: string }) => {
    expect(receivedPassword).toBe(password);
    await prisma.user.update({ where: { id: userId }, data: { authSubject } });
    return { userId, authSubject };
  });
}

function createDeferred(): { promise: Promise<void>; resolve: () => void } {
  let resolvePromise: (() => void) | null = null;
  const promise = new Promise<void>((resolve) => {
    resolvePromise = resolve;
  });

  return {
    promise,
    resolve: () => resolvePromise?.(),
  };
}

describe("Phase 5B.2 patient activation PostgreSQL workflow", () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("allows an active direct Hospital actor to issue a hashed one-time activation", async () => {
    const hospital = await createHospital("INTEGRATION-PA");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const token = "patient-activation-issued-token";

    const result = await issuePatientActivation(
      actor,
      {
        userId: patient.userId,
        targetHospitalId: hospital.id,
        reissue: false,
      },
      { generateCredential: credentialGenerator(token) },
    );

    expect(result).toMatchObject({
      outcome: "ISSUED",
      userId: patient.userId,
      hospitalId: hospital.id,
      activationToken: token,
    });
    const activation = await prisma.patientActivation.findFirst({
      where: { userId: patient.userId },
      select: { tokenHash: true, usedAt: true, revokedAt: true, hospitalId: true },
    });
    expect(activation).toEqual({
      tokenHash: hashPatientActivationToken(token),
      usedAt: null,
      revokedAt: null,
      hospitalId: hospital.id,
    });
    const audit = await prisma.auditEvent.findMany({
      where: { action: "patient_activation.issued" },
      select: { metadata: true },
    });
    expect(JSON.stringify(audit)).not.toContain(token);
    expect(JSON.stringify(audit)).not.toContain(hashPatientActivationToken(token));
  });

  it.each([
    ["unrelated Hospital", "unrelated"],
    ["inactive actor", "inactive-actor"],
    ["inactive membership", "inactive-membership"],
    ["inactive Hospital", "inactive-hospital"],
  ])("denies issuance for an %s", async (_label, scenario) => {
    const targetHospital = await createHospital(
      "INTEGRATION-PA-TARGET",
      scenario === "inactive-hospital" ? HospitalStatus.SUSPENDED : HospitalStatus.ACTIVE,
    );
    const otherHospital = await createHospital(
      "INTEGRATION-PA-OTHER",
      scenario === "inactive-hospital" ? HospitalStatus.SUSPENDED : HospitalStatus.ACTIVE,
    );
    const actorHospitalId = scenario === "unrelated" ? otherHospital.id : targetHospital.id;
    const actor = await createHospitalActor({
      hospitalId: actorHospitalId,
      hospitalStatus:
        scenario === "inactive-hospital" ? targetHospital.status : otherHospital.status,
      userStatus: scenario === "inactive-actor" ? UserStatus.SUSPENDED : UserStatus.ACTIVE,
      membershipStatus:
        scenario === "inactive-membership" ? MembershipStatus.SUSPENDED : MembershipStatus.ACTIVE,
    });
    const patient = await createPatient({ hospitalId: targetHospital.id });

    await expect(
      issuePatientActivation(actor.actor, {
        userId: patient.userId,
        targetHospitalId: targetHospital.id,
        reissue: false,
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(prisma.patientActivation.count()).resolves.toBe(0);
  });

  it("denies a Patient without a relationship to the issuing Hospital", async () => {
    const hospital = await createHospital("INTEGRATION-PA-ACTOR");
    const otherHospital = await createHospital("INTEGRATION-PA-PATIENT");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: otherHospital.id });

    await expect(
      issuePatientActivation(actor, {
        userId: patient.userId,
        targetHospitalId: hospital.id,
        reissue: false,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("returns activation-not-required for an ACTIVE mapped Patient without creating a credential", async () => {
    const hospital = await createHospital("INTEGRATION-PA-ACTIVE");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({
      hospitalId: hospital.id,
      status: UserStatus.ACTIVE,
      authSubject: "22222222-2222-4222-8222-222222222222",
      extraRoles: [Role.OSM],
    });

    await expect(
      issuePatientActivation(actor, {
        userId: patient.userId,
        targetHospitalId: hospital.id,
        reissue: true,
      }),
    ).resolves.toMatchObject({ outcome: "ALREADY_ACTIVE", activationToken: null });
    await expect(prisma.patientActivation.count()).resolves.toBe(0);
    await expect(
      prisma.userRole.findMany({ where: { userId: patient.userId }, select: { role: true } }),
    ).resolves.toEqual(expect.arrayContaining([{ role: Role.OSM }, { role: Role.PATIENT }]));
  });

  it("fails closed for a PROVISIONED User with a provider mapping", async () => {
    const hospital = await createHospital("INTEGRATION-PA-CONFLICT");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({
      hospitalId: hospital.id,
      status: UserStatus.PROVISIONED,
      authSubject: "33333333-3333-4333-8333-333333333333",
    });

    await expect(
      issuePatientActivation(actor, {
        userId: patient.userId,
        targetHospitalId: hospital.id,
        reissue: false,
      }),
    ).resolves.toMatchObject({ outcome: "RECONCILIATION_REQUIRED", activationToken: null });
    await expect(prisma.patientActivation.count()).resolves.toBe(0);
  });

  it("fails closed for an invalid PROVISIONED auth mapping", async () => {
    const hospital = await createHospital("INTEGRATION-PA-CONFLICT-INVALID");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({
      hospitalId: hospital.id,
      status: UserStatus.PROVISIONED,
      authSubject: "",
    });

    await expect(
      issuePatientActivation(actor, {
        userId: patient.userId,
        targetHospitalId: hospital.id,
        reissue: false,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("reissue revokes the old token and only the new token can complete", async () => {
    const hospital = await createHospital("INTEGRATION-PA-REISSUE");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const oldToken = "patient-activation-old-token";
    const newToken = "patient-activation-new-token";

    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(oldToken) },
    );
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: true },
      { generateCredential: credentialGenerator(newToken) },
    );

    await expect(
      completePatientActivation(oldToken, { ...LEGAL,
        password,
        passwordConfirmation: password,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      prisma.patientActivation.findFirst({
        where: { tokenHash: hashPatientActivationToken(oldToken) },
        select: { revokedAt: true },
      }),
    ).resolves.toMatchObject({ revokedAt: expect.any(Date) });

    const provisioner = createProvisioner("44444444-4444-4444-8444-444444444444");
    await expect(
      completePatientActivation(
        newToken,
        { ...LEGAL, password, passwordConfirmation: password },
        { provisionIdentity: provisioner },
      ),
    ).resolves.toEqual({ userId: patient.userId, hospitalId: hospital.id });
    expect(provisioner).toHaveBeenCalledOnce();
  });

  it.each([
    ["expired", { expiresAt: new Date("2020-01-01T00:00:00.000Z") }],
    ["revoked", { revokedAt: new Date("2026-08-15T00:00:00.000Z") }],
    ["used", { usedAt: new Date("2026-08-15T00:00:00.000Z") }],
  ])("denies a %s activation and an unknown token", async (_label, update) => {
    const hospital = await createHospital("INTEGRATION-PA-INVALID");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const token = "patient-activation-invalid-token";

    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    await prisma.patientActivation.updateMany({
      where: { userId: patient.userId },
      data: update,
    });

    await expect(
      completePatientActivation(token, { ...LEGAL,
        password,
        passwordConfirmation: password,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    await expect(
      completePatientActivation("patient-activation-unknown-token", { ...LEGAL,
        password,
        passwordConfirmation: password,
      }),
    ).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("completes activation without changing PatientProfile, relationship, or roles", async () => {
    const hospital = await createHospital("INTEGRATION-PA-COMPLETE");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id, extraRoles: [Role.OSM] });
    const token = "patient-activation-complete-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    const beforeProfile = await prisma.patientProfile.findUniqueOrThrow({
      where: { id: patient.patientProfileId },
      select: { personId: true, createdAt: true, updatedAt: true },
    });
    const beforeRelationship = await prisma.patientHospitalRelationship.findUniqueOrThrow({
      where: { id: patient.relationshipId },
      select: { patientProfileId: true, hospitalId: true, hospitalNumber: true, createdAt: true, updatedAt: true },
    });
    const provisioner = createProvisioner("66666666-6666-4666-8666-666666666666");

    await completePatientActivation(
      token,
      { ...LEGAL, password, passwordConfirmation: password },
      { provisionIdentity: provisioner },
    );

    await expect(
      prisma.user.findUnique({
        where: { id: patient.userId },
        select: { status: true, authSubject: true, roles: { select: { role: true } } },
      }),
    ).resolves.toEqual({
      status: UserStatus.ACTIVE,
      authSubject: "66666666-6666-4666-8666-666666666666",
      roles: expect.arrayContaining([{ role: Role.OSM }, { role: Role.PATIENT }]),
    });
    await expect(
      prisma.patientProfile.findUnique({
        where: { id: patient.patientProfileId },
        select: { personId: true, createdAt: true, updatedAt: true },
      }),
    ).resolves.toEqual(beforeProfile);
    await expect(
      prisma.patientHospitalRelationship.findUnique({
        where: { id: patient.relationshipId },
        select: { patientProfileId: true, hospitalId: true, hospitalNumber: true, createdAt: true, updatedAt: true },
      }),
    ).resolves.toEqual(beforeRelationship);
    await expect(
      prisma.patientActivation.findFirst({
        where: { userId: patient.userId },
        select: { usedAt: true, revokedAt: true },
      }),
    ).resolves.toMatchObject({ usedAt: expect.any(Date), revokedAt: null });
    await expect(prisma.auditEvent.count({ where: { action: "patient_activation.completed" } })).resolves.toBe(1);
    const localState = await Promise.all([
      prisma.user.findUnique({ where: { id: patient.userId }, select: { status: true, authSubject: true } }),
      prisma.person.findUnique({ where: { id: patient.personId }, select: { givenName: true, familyName: true } }),
      prisma.auditEvent.findMany({ where: { action: "patient_activation.completed" }, select: { metadata: true } }),
    ]);
    expect(JSON.stringify(localState)).not.toContain(password);
  });

  it("completes a legacy linked activation without changing its retired access-request history", async () => {
    const hospital = await createHospital("INTEGRATION-PA-RETIRED-REQUEST");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const token = "patient-activation-retired-request-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    const request = await prisma.patientAccessRequest.create({
      data: {
        hospitalId: hospital.id,
        identityKeyHash: "retired-patient-access-request",
        status: "ACTIVATION_ISSUED",
        resolvedUserId: patient.userId,
      },
      select: { id: true },
    });
    await prisma.patientActivation.update({
      where: { tokenHash: hashPatientActivationToken(token) },
      data: { patientAccessRequestId: request.id },
    });

    await completePatientActivation(
      token,
      { ...LEGAL, password, passwordConfirmation: password },
      { provisionIdentity: createProvisioner("77777777-7777-4777-8777-777777777777") },
    );

    await expect(prisma.user.findUniqueOrThrow({ where: { id: patient.userId }, select: { status: true } }))
      .resolves.toEqual({ status: UserStatus.ACTIVE });
    await expect(prisma.patientActivation.findUniqueOrThrow({
      where: { tokenHash: hashPatientActivationToken(token) },
      select: { usedAt: true, patientAccessRequestId: true },
    })).resolves.toMatchObject({ usedAt: expect.any(Date), patientAccessRequestId: request.id });
    await expect(prisma.patientAccessRequest.findUniqueOrThrow({
      where: { id: request.id },
      select: { status: true, completedAt: true },
    })).resolves.toEqual({ status: "ACTIVATION_ISSUED", completedAt: null });
  });

  it("releases the claim when provider creation fails so a retry remains safe", async () => {
    const hospital = await createHospital("INTEGRATION-PA-PROVIDER-FAIL");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const token = "patient-activation-provider-fail-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    const provisioner = vi.fn(async () => {
      throw new PasswordAuthProvisioningProviderRejectedError();
    });

    await expect(
      completePatientActivation(
        token,
        { ...LEGAL, password, passwordConfirmation: password },
        { provisionIdentity: provisioner },
      ),
    ).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
    await expect(
      prisma.user.findUnique({ where: { id: patient.userId }, select: { status: true, authSubject: true } }),
    ).resolves.toEqual({ status: UserStatus.PROVISIONED, authSubject: null });
    await expect(
        prisma.patientActivation.findFirst({
          where: { userId: patient.userId },
          select: { claimedAt: true, claimExpiresAt: true, reconciliationRequiredAt: true, usedAt: true },
        }),
    ).resolves.toEqual({
      claimedAt: null,
      claimExpiresAt: null,
      reconciliationRequiredAt: null,
      usedAt: null,
    });
  });

  it("refuses a password with the Patient's own HN or birthdate before the provider and keeps the link usable (ADR-0030)", async () => {
    const hospital = await createHospital("INTEGRATION-PA-PERSONAL");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id, hospitalNumber: "HN-778899" });
    await prisma.patientProfile.update({
      where: { id: patient.patientProfileId },
      data: { dateOfBirth: new Date("1975-08-09T00:00:00.000Z") },
    });
    const token = "patient-activation-personal-info-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    const authSubject = "33333333-3333-4333-8333-333333333333";
    const provisioner = vi.fn(async ({ userId }: { userId: string; password: string }) => {
      await prisma.user.update({ where: { id: userId }, data: { authSubject } });
      return { userId, authSubject };
    });

    for (const personalPassword of ["hn778899home", "born09082518"]) {
      await expect(
        completePatientActivation(
          token,
          { ...LEGAL, password: personalPassword, passwordConfirmation: personalPassword },
          { provisionIdentity: provisioner },
        ),
      ).rejects.toMatchObject({ name: "PasswordPolicyRejectedError", reason: "PASSWORD_PERSONAL_INFO" });
    }
    expect(provisioner).not.toHaveBeenCalled();
    await expect(
      prisma.patientActivation.findFirst({
        where: { userId: patient.userId },
        select: { claimedAt: true, reconciliationRequiredAt: true, usedAt: true },
      }),
    ).resolves.toEqual({ claimedAt: null, reconciliationRequiredAt: null, usedAt: null });

    // An 8-character letters-only password is accepted on the same link.
    await completePatientActivation(
      token,
      { ...LEGAL, password: "lanternf", passwordConfirmation: "lanternf" },
      { provisionIdentity: provisioner },
    );
    expect(provisioner).toHaveBeenCalledWith({ userId: patient.userId, password: "lanternf" });
  });

  it("compensates provider success when local finalization fails", async () => {
    const hospital = await createHospital("INTEGRATION-PA-COMPENSATE");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const token = "patient-activation-compensate-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    const providerSubject = "77777777-7777-4777-8777-777777777777";
    const provisioner = vi.fn(async ({ userId, password: receivedPassword }: { userId: string; password: string }) => {
      expect(receivedPassword).toBe(password);
      await prisma.user.update({ where: { id: userId }, data: { authSubject: providerSubject } });
      await prisma.patientHospitalRelationship.delete({ where: { id: patient.relationshipId } });
      return { userId, authSubject: providerSubject };
    });
    const deleteProviderIdentity = vi.fn().mockResolvedValue(undefined);

    await expect(
      completePatientActivation(
        token,
        { ...LEGAL, password, passwordConfirmation: password },
        { provisionIdentity: provisioner, deleteProviderIdentity },
      ),
    ).rejects.toMatchObject({ code: "CONFLICT" });
    expect(deleteProviderIdentity).toHaveBeenCalledWith(providerSubject);
    await expect(
      prisma.user.findUnique({ where: { id: patient.userId }, select: { status: true, authSubject: true } }),
    ).resolves.toEqual({ status: UserStatus.PROVISIONED, authSubject: null });
    await expect(
      prisma.patientActivation.findFirst({ where: { userId: patient.userId }, select: { claimedAt: true, usedAt: true } }),
    ).resolves.toEqual({ claimedAt: null, usedAt: null });
  });

  it("keeps a bounded claim lease while provider provisioning is in progress", async () => {
    const hospital = await createHospital("INTEGRATION-PA-LEASE");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const token = "patient-activation-lease-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );

    const started = createDeferred();
    const release = createDeferred();
    const provisioner = vi.fn(async ({ userId }: { userId: string }) => {
      started.resolve();
      await release.promise;
      await prisma.user.update({
        where: { id: userId },
        data: { authSubject: "99999999-9999-4999-8999-999999999999" },
      });
      return { userId, authSubject: "99999999-9999-4999-8999-999999999999" };
    });

    const completion = completePatientActivation(
      token,
      { ...LEGAL, password, passwordConfirmation: password },
      { provisionIdentity: provisioner },
    );
    await started.promise;

    const claimed = await prisma.patientActivation.findFirstOrThrow({
      where: { userId: patient.userId },
      select: { claimedAt: true, claimExpiresAt: true, usedAt: true },
    });
    expect(claimed.claimedAt).toEqual(expect.any(Date));
    expect(claimed.claimExpiresAt).toEqual(expect.any(Date));
    expect(claimed.claimExpiresAt!.getTime()).toBeGreaterThan(claimed.claimedAt!.getTime());
    expect(claimed.usedAt).toBeNull();

    release.resolve();
    await expect(completion).resolves.toEqual({ userId: patient.userId, hospitalId: hospital.id });
  });

  it("recovers a stale clean claim and lets the Patient retry", async () => {
    const hospital = await createHospital("INTEGRATION-PA-STALE-CLEAN");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const token = "patient-activation-stale-clean-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    const claimedAt = new Date("2026-08-15T10:00:00.000Z");
    await prisma.patientActivation.updateMany({
      where: { userId: patient.userId },
      data: {
        claimedAt,
        claimExpiresAt: new Date("2026-08-15T10:05:00.000Z"),
      },
    });

    await expect(
      completePatientActivation(
        token,
        { ...LEGAL, password, passwordConfirmation: password },
        {
          now: () => new Date("2026-08-15T10:10:00.000Z"),
          provisionIdentity: createProvisioner("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"),
        },
      ),
    ).resolves.toEqual({ userId: patient.userId, hospitalId: hospital.id });
    await expect(
      prisma.auditEvent.count({ where: { action: "patient_activation.stale_claim_released" } }),
    ).resolves.toBe(1);
  });

  it("allows Hospital reissue after a stale clean claim", async () => {
    const hospital = await createHospital("INTEGRATION-PA-STALE-REISSUE");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const oldToken = "patient-activation-stale-old-token";
    const newToken = "patient-activation-stale-new-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(oldToken) },
    );
    await prisma.patientActivation.updateMany({
      where: { userId: patient.userId },
      data: {
        claimedAt: new Date("2026-08-15T10:00:00.000Z"),
        claimExpiresAt: new Date("2026-08-15T10:05:00.000Z"),
      },
    });

    await expect(
      issuePatientActivation(
        actor,
        { userId: patient.userId, targetHospitalId: hospital.id, reissue: true },
        {
          now: () => new Date("2026-08-15T10:10:00.000Z"),
          generateCredential: credentialGenerator(newToken),
        },
      ),
    ).resolves.toMatchObject({ outcome: "ISSUED", activationToken: newToken });
    await expect(
      prisma.patientActivation.findFirst({
        where: { tokenHash: hashPatientActivationToken(oldToken) },
        select: { revokedAt: true },
      }),
    ).resolves.toMatchObject({ revokedAt: expect.any(Date) });
    await expect(
      prisma.patientActivation.count({
        where: { userId: patient.userId, usedAt: null, revokedAt: null },
      }),
    ).resolves.toBe(1);
  });

  it("marks a stale claim with a local authSubject as reconciliation-required", async () => {
    const hospital = await createHospital("INTEGRATION-PA-STALE-UNSAFE");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const token = "patient-activation-stale-unsafe-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    await prisma.patientActivation.updateMany({
      where: { userId: patient.userId },
      data: {
        claimedAt: new Date("2026-08-15T10:00:00.000Z"),
        claimExpiresAt: new Date("2026-08-15T10:05:00.000Z"),
      },
    });
    await prisma.user.update({
      where: { id: patient.userId },
      data: { authSubject: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
    });

    await expect(
      issuePatientActivation(
        actor,
        { userId: patient.userId, targetHospitalId: hospital.id, reissue: true },
        { now: () => new Date("2026-08-15T10:10:00.000Z") },
      ),
    ).resolves.toMatchObject({ outcome: "RECONCILIATION_REQUIRED", activationToken: null });
    await expect(
      prisma.patientActivation.findFirst({
        where: { userId: patient.userId },
        select: { reconciliationRequiredAt: true, claimExpiresAt: true },
      }),
    ).resolves.toMatchObject({
      reconciliationRequiredAt: expect.any(Date),
      claimExpiresAt: null,
    });
    await expect(
      completePatientActivation(token, { ...LEGAL, password, passwordConfirmation: password }),
    ).rejects.toBeInstanceOf(PatientActivationReconciliationError);
  });

  it("keeps an ambiguous provider outcome reserved and blocks normal reissue", async () => {
    const hospital = await createHospital("INTEGRATION-PA-PROV-AMBIG");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const token = "patient-activation-provider-ambiguous-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    const provisioner = vi.fn(async () => {
      throw new PasswordAuthProvisioningReconciliationError();
    });

    await expect(
      completePatientActivation(
        token,
        { ...LEGAL, password, passwordConfirmation: password },
        { provisionIdentity: provisioner },
      ),
    ).rejects.toBeInstanceOf(PatientActivationReconciliationError);
    await expect(
      prisma.patientActivation.findFirst({
        where: { userId: patient.userId },
        select: { claimedAt: true, claimExpiresAt: true, reconciliationRequiredAt: true, usedAt: true },
      }),
    ).resolves.toMatchObject({
      claimedAt: expect.any(Date),
      claimExpiresAt: null,
      reconciliationRequiredAt: expect.any(Date),
      usedAt: null,
    });
    await expect(
      issuePatientActivation(actor, {
        userId: patient.userId,
        targetHospitalId: hospital.id,
        reissue: true,
      }),
    ).resolves.toMatchObject({ outcome: "RECONCILIATION_REQUIRED", activationToken: null });
  });

  it("marks ambiguous compensation as reconciliation-required", async () => {
    const hospital = await createHospital("INTEGRATION-PA-COMP-AMBIG");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const token = "patient-activation-compensate-ambiguous-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    const providerSubject = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
    const provisioner = vi.fn(async ({ userId }: { userId: string }) => {
      await prisma.user.update({ where: { id: userId }, data: { authSubject: providerSubject } });
      await prisma.patientHospitalRelationship.delete({ where: { id: patient.relationshipId } });
      return { userId, authSubject: providerSubject };
    });
    const deleteProviderIdentity = vi.fn(async () => {
      throw new PatientActivationReconciliationError();
    });

    await expect(
      completePatientActivation(
        token,
        { ...LEGAL, password, passwordConfirmation: password },
        { provisionIdentity: provisioner, deleteProviderIdentity },
      ),
    ).rejects.toBeInstanceOf(PatientActivationReconciliationError);
    await expect(
      prisma.patientActivation.findFirst({
        where: { userId: patient.userId },
        select: { reconciliationRequiredAt: true, usedAt: true },
      }),
    ).resolves.toMatchObject({ reconciliationRequiredAt: expect.any(Date), usedAt: null });
  });

  it("uses a narrow Hospital-scoped activation lookup without exposing identity data", async () => {
    const hospital = await createHospital("INTEGRATION-PA-LOOKUP");
    const unrelatedHospital = await createHospital("INTEGRATION-PA-LOOKUP-OTHER");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const nationalId = "1000000000009";
    const byNationalId = await createPatient({
      hospitalId: hospital.id,
      identity: { namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: nationalId },
      hospitalNumber: "LOOKUP-001",
      givenName: "สมหญิง",
      familyName: "ใจดี",
    });
    const sameNameInOtherHospital = await createPatient({
      hospitalId: unrelatedHospital.id,
      givenName: "สมหญิง",
      familyName: "ใจดี",
      hospitalNumber: "OTHER-001",
    });
    await createPatient({ hospitalId: hospital.id, hospitalNumber: "LOOKUP-DUP" });
    await createPatient({ hospitalId: hospital.id, hospitalNumber: "LOOKUP-DUP" });

    const firstNameResults = await findPatientActivationCandidates(actor, {
      targetHospitalId: hospital.id,
      lookupType: "NAME",
      value: "สมหญิง",
    });
    expect(firstNameResults).toHaveLength(1);
    expect(firstNameResults[0]?.userId).toBe(byNationalId.userId);

    const surnameResults = await findPatientActivationCandidates(actor, {
      targetHospitalId: hospital.id,
      lookupType: "NAME",
      value: "ใจดี",
    });
    expect(surnameResults).toHaveLength(1);
    expect(surnameResults[0]?.userId).toBe(byNationalId.userId);

    const multipleTermResults = await findPatientActivationCandidates(actor, {
      targetHospitalId: hospital.id,
      lookupType: "NAME",
      value: "สมหญิง ใจดี",
    });
    expect(multipleTermResults).toHaveLength(1);
    expect(multipleTermResults[0]?.userId).toBe(byNationalId.userId);

    const noNameResults = await findPatientActivationCandidates(actor, {
      targetHospitalId: hospital.id,
      lookupType: "NAME",
      value: "ไม่มีผู้ป่วยชื่อนี้",
    });
    expect(noNameResults).toEqual([]);
    expect(sameNameInOtherHospital.userId).not.toBe(byNationalId.userId);

    const nationalIdResults = await findPatientActivationCandidates(actor, {
      targetHospitalId: hospital.id,
      lookupType: "NATIONAL_ID",
      value: nationalId,
    });
    expect(nationalIdResults).toHaveLength(1);
    expect(nationalIdResults[0]).toMatchObject({
      userId: byNationalId.userId,
      patientProfileId: byNationalId.patientProfileId,
      hospitalNumber: "LOOKUP-001",
      activationStatus: "NOT_ISSUED",
      activationMayBeIssued: true,
    });
    expect(JSON.stringify(nationalIdResults)).not.toContain(nationalId);
    expect(JSON.stringify(nationalIdResults)).not.toContain("identityKeyHash");

    const hnResults = await findPatientActivationCandidates(actor, {
      targetHospitalId: hospital.id,
      lookupType: "HOSPITAL_NUMBER",
      value: "LOOKUP-DUP",
    });
    expect(hnResults).toHaveLength(2);
    expect(hnResults.every((candidate) => candidate.hospitalNumber === "LOOKUP-DUP")).toBe(true);

    const { actor: unrelatedActor } = await createHospitalActor({
      hospitalId: unrelatedHospital.id,
      hospitalStatus: unrelatedHospital.status,
    });
    await expect(
      findPatientActivationCandidates(unrelatedActor, {
        targetHospitalId: hospital.id,
        lookupType: "HOSPITAL_NUMBER",
        value: "LOOKUP-001",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    const { actor: inactiveMembershipActor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
      membershipStatus: MembershipStatus.SUSPENDED,
    });
    await expect(
      findPatientActivationCandidates(inactiveMembershipActor, {
        targetHospitalId: hospital.id,
        lookupType: "HOSPITAL_NUMBER",
        value: "LOOKUP-001",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("allows only one concurrent claim and calls the provider once", async () => {
    const hospital = await createHospital("INTEGRATION-PA-CONCURRENT");
    const { actor } = await createHospitalActor({
      hospitalId: hospital.id,
      hospitalStatus: hospital.status,
    });
    const patient = await createPatient({ hospitalId: hospital.id });
    const token = "patient-activation-concurrent-token";
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    const started = createDeferred();
    const release = createDeferred();
    const provisioner = vi.fn(async ({ userId, password: receivedPassword }: { userId: string; password: string }) => {
      expect(receivedPassword).toBe(password);
      started.resolve();
      await release.promise;
      await prisma.user.update({
        where: { id: userId },
        data: { authSubject: "88888888-8888-4888-8888-888888888888" },
      });
      return { userId, authSubject: "88888888-8888-4888-8888-888888888888" };
    });

    const first = completePatientActivation(
      token,
      { ...LEGAL, password, passwordConfirmation: password },
      { provisionIdentity: provisioner },
    );
    await started.promise;
    const claimed = await prisma.patientActivation.findFirstOrThrow({
      where: { userId: patient.userId },
      select: { claimedAt: true, claimExpiresAt: true },
    });
    expect(claimed.claimedAt).toEqual(expect.any(Date));
    expect(claimed.claimExpiresAt).toEqual(expect.any(Date));
    const second = completePatientActivation(
      token,
      { ...LEGAL, password, passwordConfirmation: password },
      { provisionIdentity: provisioner },
    );
    await expect(second).rejects.toMatchObject({ code: "CONFLICT" });
    release.resolve();
    await expect(first).resolves.toEqual({ userId: patient.userId, hospitalId: hospital.id });
    expect(provisioner).toHaveBeenCalledOnce();
  });
  it("projects workforce-gated PROVISIONED candidates as RECONCILIATION_REQUIRED with one batched gate query", async () => {
    const hospital = await createHospital("INTEGRATION-PA-GATED-LOOKUP");
    const { actor } = await createHospitalActor({ hospitalId: hospital.id, hospitalStatus: hospital.status });
    const lookup = { targetHospitalId: hospital.id, lookupType: "NAME" as const, value: "คัดกรองรวม" };
    const common = { hospitalId: hospital.id, familyName: "คัดกรองรวม" };
    const plain = await createPatient({ ...common, givenName: "ปกติ" });
    const withOsm = await createPatient({ ...common, givenName: "มีโอเอสเอ็ม", extraRoles: [Role.OSM] });
    await prisma.osmHospitalRelationship.create({ data: { userId: withOsm.userId, hospitalId: hospital.id, status: MembershipStatus.PROVISIONED } });
    const withStaff = await createPatient({ ...common, givenName: "มีบุคลากร", extraRoles: [Role.HOSPITAL] });
    await prisma.hospitalMembership.create({ data: { userId: withStaff.userId, hospitalId: hospital.id, membershipType: MembershipType.MEMBER, profession: "NURSE", status: MembershipStatus.PROVISIONED } });
    const withOperation = await createPatient({ ...common, givenName: "มีงานค้าง" });
    await prisma.workforceActivation.create({ data: {
      userId: withOperation.userId, tokenHash: `legacy-${withOperation.userId}`.padEnd(64, "0").slice(0, 64), mode: "REMOTE",
      expiresAt: new Date(Date.now() + 3_600_000), createdByUserId: actor.userId, operationState: "PROVIDER_STARTED", claimedAt: new Date(),
    } });
    const activeMulti = await createPatient({ ...common, givenName: "ใช้งานแล้ว", status: UserStatus.ACTIVE, extraRoles: [Role.OSM] });
    await prisma.osmHospitalRelationship.create({ data: { userId: activeMulti.userId, hospitalId: hospital.id, status: MembershipStatus.ACTIVE } });

    let gateQueries = 0;
    const database = new Proxy(prisma, {
      get(target, key) {
        if (key !== "user") return Reflect.get(target, key);
        return new Proxy(target.user, {
          get(delegate, method) {
            if (method !== "findMany") return Reflect.get(delegate, method);
            return (...args: Parameters<typeof delegate.findMany>) => { gateQueries += 1; return delegate.findMany(...args); };
          },
        });
      },
    });
    const candidates = await findPatientActivationCandidates(actor, lookup, { database });
    const byUser = new Map(candidates.map((candidate) => [candidate.userId, candidate]));

    expect(candidates).toHaveLength(5);
    expect(gateQueries).toBe(1);
    expect(byUser.get(plain.userId)).toMatchObject({ activationStatus: "NOT_ISSUED", activationMayBeIssued: true });
    for (const gated of [withOsm, withStaff, withOperation]) {
      expect(byUser.get(gated.userId)).toMatchObject({ activationStatus: "RECONCILIATION_REQUIRED", activationMayBeIssued: false });
      // The service rejects exactly what the lookup stopped offering.
      await expect(issuePatientActivation(actor, { userId: gated.userId, targetHospitalId: hospital.id, reissue: false }))
        .rejects.toMatchObject({ code: "CONFLICT" });
    }
    expect(byUser.get(activeMulti.userId)).toMatchObject({ activationStatus: "ACTIVE", activationMayBeIssued: false });
    expect(await prisma.patientActivation.count()).toBe(0);
  });
});

describe("patient activation reconciliation atomicity and claim ownership", () => {
  const token = "patient-activation-reconciliation-token";
  const RECONCILIATION_ACTION = "patient_activation.reconciliation_required";
  const claimedAt = new Date("2026-08-15T10:00:00.000Z");
  const claimExpiresAt = new Date("2026-08-15T10:05:00.000Z");
  const issuedAt = new Date("2026-08-15T09:00:00.000Z");
  const afterLease = new Date("2026-08-15T10:10:00.000Z");
  const providerSubject = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const credentials = () => ({ ...LEGAL, password, passwordConfirmation: password });
  const { markPatientActivationReconciliationRequired: markReconciliation } = patientActivationInternals;

  type Overrides = Record<string, Record<string, (args: never) => Promise<unknown>>>;

  /** Replaces single model methods on a real client; everything else still runs on PostgreSQL. */
  function override<T extends object>(client: T, overrides: Overrides): T {
    return new Proxy(client, {
      get(target, property) {
        const model = overrides[String(property)];
        const value: unknown = Reflect.get(target, property);
        return model && typeof value === "object" && value
          ? new Proxy(value, { get: (delegate, method) => model[String(method)] ?? Reflect.get(delegate, method) })
          : value;
      },
    });
  }

  type TransactionClient = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

  function databaseWith(
    transactionOverrides: (transaction: TransactionClient) => Overrides,
    rootOverrides: Overrides = {},
    client: PrismaClient = prisma,
  ): PrismaClient {
    const root = override(client, rootOverrides);
    return new Proxy(root, {
      get(target, property) {
        if (property !== "$transaction") return Reflect.get(target, property);
        return (operation: (transaction: TransactionClient) => Promise<unknown>, options?: object) =>
          client.$transaction((transaction) => operation(override(transaction, transactionOverrides(transaction))), options);
      },
    });
  }

  const failingReconciliationAudit = () => databaseWith((transaction) => ({
    auditEvent: {
      create: (async (args: Parameters<typeof transaction.auditEvent.create>[0]) => {
        if (args.data.action === RECONCILIATION_ACTION) throw new Error("audit storage unavailable");
        return transaction.auditEvent.create(args);
      }) as (args: never) => Promise<unknown>,
    },
  }));

  async function issueActivation() {
    sequence += 1;
    const hospital = await createHospital(`INTEGRATION-PA-REC-${sequence}`);
    const { actor } = await createHospitalActor({ hospitalId: hospital.id, hospitalStatus: hospital.status });
    const patient = await createPatient({ hospitalId: hospital.id });
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { now: () => issuedAt, generateCredential: credentialGenerator(token) },
    );
    const { id: activationId } = await prisma.patientActivation.findFirstOrThrow({ where: { userId: patient.userId } });
    return {
      actor, activationId, userId: patient.userId, hospitalId: hospital.id,
      claim: { activationId, userId: patient.userId, hospitalId: hospital.id, claimedAt, claimExpiresAt },
      reissue: (now: Date) => issuePatientActivation(
        actor, { userId: patient.userId, targetHospitalId: hospital.id, reissue: true }, { now: () => now },
      ),
    };
  }

  const readActivation = (id: string) => prisma.patientActivation.findUniqueOrThrow({
    where: { id },
    select: { claimedAt: true, claimExpiresAt: true, providerStartedAt: true, reconciliationRequiredAt: true, usedAt: true, revokedAt: true },
  });
  const readReconciliationAudits = async () => (await prisma.auditEvent.findMany({
    where: { action: RECONCILIATION_ACTION }, select: { actorUserId: true, resourceType: true, resourceId: true, metadata: true },
  }));
  const ambiguousProvider = () => vi.fn(async () => { throw new PasswordAuthProvisioningReconciliationError(); });

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  it("commits the marker and exactly one bounded audit event for an ambiguous provider outcome", async () => {
    const target = await issueActivation();
    await expect(completePatientActivation(token, credentials(), { now: () => claimedAt, provisionIdentity: ambiguousProvider() }))
      .rejects.toBeInstanceOf(PatientActivationReconciliationError);

    expect(await readActivation(target.activationId)).toEqual({
      claimedAt, claimExpiresAt: null, providerStartedAt: claimedAt, reconciliationRequiredAt: claimedAt, usedAt: null, revokedAt: null,
    });
    expect(await readReconciliationAudits()).toEqual([{
      actorUserId: null, resourceType: "PatientActivation", resourceId: target.activationId,
      metadata: { hospitalId: target.hospitalId, reason: "provider_ambiguous" },
    }]);
  });

  it("rolls the marker back with a failed audit and stays closed after the claim lease expires", async () => {
    const target = await issueActivation();
    const provisionIdentity = ambiguousProvider();
    await expect(completePatientActivation(token, credentials(), {
      now: () => claimedAt, provisionIdentity, database: failingReconciliationAudit(),
    })).rejects.toBeInstanceOf(PatientActivationReconciliationError);

    const unresolved = {
      claimedAt, claimExpiresAt, providerStartedAt: claimedAt, reconciliationRequiredAt: null, usedAt: null, revokedAt: null,
    };
    expect(await readActivation(target.activationId)).toEqual(unresolved);
    expect(await readReconciliationAudits()).toEqual([]);

    // Inside the lease, then after it while the audit still cannot be written: nothing reaches the provider again.
    await expect(completePatientActivation(token, credentials(), { now: () => claimedAt, provisionIdentity }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    await expect(completePatientActivation(token, credentials(), {
      now: () => afterLease, provisionIdentity, database: failingReconciliationAudit(),
    })).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
    expect(await readActivation(target.activationId)).toEqual(unresolved);

    // Once the audit works, the same transition is committed whole, and no new credential is ever issued.
    await expect(target.reissue(afterLease)).resolves.toMatchObject({ outcome: "RECONCILIATION_REQUIRED", activationToken: null });
    await expect(completePatientActivation(token, credentials(), { now: () => afterLease, provisionIdentity }))
      .rejects.toBeInstanceOf(PatientActivationReconciliationError);
    expect(provisionIdentity).toHaveBeenCalledOnce();
    expect(await readActivation(target.activationId)).toMatchObject({ claimExpiresAt: null, reconciliationRequiredAt: afterLease });
    expect((await readReconciliationAudits()).map(({ metadata }) => metadata))
      .toEqual([{ hospitalId: target.hospitalId, reason: "provider_ambiguous" }]);
    expect(await prisma.auditEvent.count({ where: { action: "patient_activation.stale_claim_released" } })).toBe(0);
    expect(await prisma.patientActivation.count({ where: { userId: target.userId } })).toBe(1);
  });

  it("does not reuse a claim whose process stopped during the provider request", async () => {
    const target = await issueActivation();
    await prisma.patientActivation.update({
      where: { id: target.activationId }, data: { claimedAt, claimExpiresAt, providerStartedAt: claimedAt },
    });
    const provisionIdentity = vi.fn();
    await expect(completePatientActivation(token, credentials(), { now: () => afterLease, provisionIdentity }))
      .rejects.toBeInstanceOf(PatientActivationReconciliationError);
    expect(provisionIdentity).not.toHaveBeenCalled();
    expect(await readReconciliationAudits()).toHaveLength(1);
  });

  it.each(["lease expired", "fence not persisted"])("never contacts the provider and releases the claim when the %s", async (scenario) => {
    const target = await issueActivation();
    const provisionIdentity = vi.fn();
    const expired = scenario === "lease expired";
    let reads = 0;
    const database = expired ? prisma : databaseWith(() => ({}), {
      patientActivation: {
        updateMany: (async (args: Parameters<typeof prisma.patientActivation.updateMany>[0]) => {
          if (args.data.providerStartedAt) throw new Error("database unavailable");
          return prisma.patientActivation.updateMany(args);
        }) as (args: never) => Promise<unknown>,
      },
    });

    await expect(completePatientActivation(token, credentials(), {
      database, provisionIdentity, now: () => expired && reads++ > 0 ? afterLease : claimedAt,
    })).rejects.toMatchObject({ code: expired ? "CONFLICT" : "INFRASTRUCTURE" });

    expect(provisionIdentity).not.toHaveBeenCalled();
    expect(await readActivation(target.activationId)).toMatchObject({
      claimedAt: null, claimExpiresAt: null, providerStartedAt: null, reconciliationRequiredAt: null,
    });
  });

  it("is idempotent for repeated and concurrent attempts", async () => {
    const target = await issueActivation();
    await prisma.patientActivation.update({
      where: { id: target.activationId }, data: { claimedAt, claimExpiresAt, providerStartedAt: claimedAt },
    });
    const otherConnection = new PrismaClient();
    const signals = { held: createDeferred(), released: createDeferred() };
    const holding = databaseWith((transaction) => ({
      auditEvent: {
        create: (async (args: Parameters<typeof transaction.auditEvent.create>[0]) => {
          signals.held.resolve();
          await signals.released.promise;
          return transaction.auditEvent.create(args);
        }) as (args: never) => Promise<unknown>,
      },
    }));

    try {
      const first = markReconciliation(target.claim, { database: holding, now: () => claimedAt }, "provider_ambiguous");
      await signals.held.promise;
      const second = markReconciliation(target.claim, { database: otherConnection, now: () => afterLease }, "local_finalize_ambiguous");
      // The second attempt is blocked on the row the first one already changed but has not committed.
      await vi.waitFor(async () => {
        const waiting = await prisma.$queryRaw<{ count: number }[]>`
          SELECT count(*)::int AS "count" FROM pg_locks WHERE NOT granted`;
        expect(waiting[0]?.count).toBeGreaterThan(0);
      });
      signals.released.resolve();
      await expect(Promise.all([first, second])).resolves.toEqual([undefined, undefined]);
      await markReconciliation(target.claim, { database: prisma, now: () => afterLease }, "claim_release_conflict");
    } finally {
      signals.released.resolve();
      await otherConnection.$disconnect();
    }

    expect((await readActivation(target.activationId)).reconciliationRequiredAt).toEqual(claimedAt);
    expect((await readReconciliationAudits()).map(({ metadata }) => metadata))
      .toEqual([{ hospitalId: target.hospitalId, reason: "provider_ambiguous" }]);
  });

  it.each([
    ["an already used activation", { usedAt: afterLease }],
    ["an already revoked activation", { revokedAt: afterLease }],
    ["a newer attempt's claim", { claimedAt: afterLease, claimExpiresAt: new Date("2026-08-15T10:15:00.000Z") }],
  ])("does not touch %s", async (_label, state) => {
    const target = await issueActivation();
    await prisma.patientActivation.update({ where: { id: target.activationId }, data: state });
    const before = await readActivation(target.activationId);

    await expect(markReconciliation(target.claim, { database: prisma, now: () => afterLease }, "provider_ambiguous"))
      .rejects.toBeInstanceOf(PatientActivationReconciliationError);

    expect(await readActivation(target.activationId)).toEqual(before);
    expect(await readReconciliationAudits()).toEqual([]);
  });

  it("fails closed when the existing marker cannot be verified", async () => {
    const target = await issueActivation();
    await prisma.patientActivation.update({ where: { id: target.activationId }, data: { usedAt: afterLease } });
    const database = databaseWith(() => ({
      patientActivation: { findUnique: async () => { throw new Error("database unavailable"); } },
    }));
    await expect(markReconciliation(target.claim, { database }, "provider_ambiguous"))
      .rejects.toBeInstanceOf(PatientActivationReconciliationError);
    expect(await readReconciliationAudits()).toEqual([]);
  });

  it.each(["claim_release_conflict", "claim_release_failure"])("records %s once and keeps the activation closed", async (reason) => {
    const target = await issueActivation();
    const provisionIdentity = vi.fn(async ({ userId }: { userId: string }) => {
      await prisma.user.update({ where: { id: userId }, data: { authSubject: providerSubject } });
      // Makes the local finalization fail after the provider succeeded.
      await prisma.hospital.update({ where: { id: target.hospitalId }, data: { status: HospitalStatus.SUSPENDED } });
      return { userId, authSubject: providerSubject };
    });
    const deleteProviderIdentity = vi.fn(async () => {
      if (reason === "claim_release_conflict") {
        await prisma.patientActivation.update({
          where: { id: target.activationId }, data: { claimedAt: null, claimExpiresAt: null },
        });
      }
    });
    const database = reason === "claim_release_conflict" ? prisma : databaseWith(() => ({}), {
      patientActivation: {
        updateMany: (async (args: Parameters<typeof prisma.patientActivation.updateMany>[0]) => {
          if (args.data.claimedAt === null) throw new Error("database unavailable");
          return prisma.patientActivation.updateMany(args);
        }) as (args: never) => Promise<unknown>,
      },
    });

    await expect(completePatientActivation(token, credentials(), {
      database, now: () => claimedAt, provisionIdentity, deleteProviderIdentity,
    })).rejects.toBeInstanceOf(PatientActivationReconciliationError);

    expect(deleteProviderIdentity).toHaveBeenCalledExactlyOnceWith(providerSubject);
    expect((await readActivation(target.activationId)).reconciliationRequiredAt).toEqual(claimedAt);
    expect((await readReconciliationAudits()).map(({ metadata }) => metadata)).toEqual([{ hospitalId: target.hospitalId, reason }]);
  });
});

describe("patient activation status agrees with the issue service", () => {
  const issuedAt = new Date("2026-08-15T09:00:00.000Z");
  const now = new Date("2026-08-15T10:10:00.000Z");
  const later = new Date("2026-08-16T09:00:00.000Z");
  const tokenExpired = { expiresAt: new Date("2026-08-15T10:06:00.000Z") };
  const activeClaim = { claimedAt: new Date("2026-08-15T10:08:00.000Z"), claimExpiresAt: new Date("2026-08-15T10:13:00.000Z") };
  const expiredClaim = { claimedAt: new Date("2026-08-15T10:00:00.000Z"), claimExpiresAt: new Date("2026-08-15T10:05:00.000Z") };
  const providerStartedAt = new Date("2026-08-15T10:00:01.000Z");
  const authSubject = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";

  type Case = {
    label: string;
    activation?: Prisma.PatientActivationUncheckedUpdateInput;
    user?: Prisma.UserUncheckedUpdateInput;
    status: PatientActivationStatus;
    mayBeIssued?: boolean;
    /** Defaults to the activation's own expiry. */
    expiresAt?: null;
    /** What a reissue of the same row does: an outcome, or CONFLICT when the service refuses. */
    issue: "ISSUED" | "ALREADY_ACTIVE" | "RECONCILIATION_REQUIRED" | "CONFLICT";
  };

  const cases: Case[] = [
    { label: "fresh link", status: "ISSUED", mayBeIssued: true, issue: "ISSUED" },
    { label: "active claim before the provider request", activation: activeClaim, status: "IN_PROGRESS", issue: "CONFLICT" },
    { label: "active claim during the provider request", activation: { ...activeClaim, providerStartedAt }, status: "IN_PROGRESS", issue: "CONFLICT" },
    { label: "active claim on a link that has expired", activation: { ...activeClaim, ...tokenExpired }, status: "IN_PROGRESS", issue: "CONFLICT" },
    { label: "expired claim that never reached the provider", activation: expiredClaim, status: "ISSUED", mayBeIssued: true, issue: "ISSUED" },
    { label: "expired claim that may have reached the provider", activation: { ...expiredClaim, providerStartedAt }, status: "RECONCILIATION_REQUIRED", issue: "RECONCILIATION_REQUIRED" },
    { label: "expired link that may have reached the provider", activation: { ...expiredClaim, ...tokenExpired, providerStartedAt }, status: "RECONCILIATION_REQUIRED", issue: "RECONCILIATION_REQUIRED" },
    { label: "existing reconciliation marker", activation: { claimedAt: expiredClaim.claimedAt, reconciliationRequiredAt: now }, status: "RECONCILIATION_REQUIRED", issue: "RECONCILIATION_REQUIRED" },
    { label: "provider mapping with an expired claim", activation: { ...expiredClaim, providerStartedAt }, user: { authSubject }, status: "RECONCILIATION_REQUIRED", expiresAt: null, issue: "RECONCILIATION_REQUIRED" },
    { label: "expired link", activation: tokenExpired, status: "EXPIRED", mayBeIssued: true, issue: "ISSUED" },
    { label: "expired link with an expired clean claim", activation: { ...expiredClaim, ...tokenExpired }, status: "EXPIRED", mayBeIssued: true, issue: "ISSUED" },
    { label: "used link", activation: { usedAt: now }, status: "NOT_ISSUED", mayBeIssued: true, issue: "ISSUED" },
    { label: "revoked link", activation: { revokedAt: now }, status: "NOT_ISSUED", mayBeIssued: true, issue: "ISSUED" },
    { label: "active account", activation: { usedAt: now }, user: { authSubject, status: UserStatus.ACTIVE }, status: "ACTIVE", expiresAt: null, issue: "ALREADY_ACTIVE" },
    { label: "suspended account", user: { status: UserStatus.SUSPENDED }, status: "RECONCILIATION_REQUIRED", expiresAt: null, issue: "CONFLICT" },
  ];

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  async function fixture(input: Pick<Case, "activation" | "user">) {
    sequence += 1;
    const hospital = await createHospital(`INTEGRATION-PA-STATUS-${sequence}`);
    const { actor } = await createHospitalActor({ hospitalId: hospital.id, hospitalStatus: hospital.status });
    const patient = await createPatient({ hospitalId: hospital.id, familyName: "สถานะลิงก์" });
    await issuePatientActivation(actor, { userId: patient.userId, targetHospitalId: hospital.id, reissue: false }, { now: () => issuedAt });
    await prisma.patientActivation.updateMany({ where: { userId: patient.userId }, data: { expiresAt: later, ...input.activation } });
    if (input.user) await prisma.user.update({ where: { id: patient.userId }, data: input.user });
    const lookups = (reader: ActorContext) => [
      async () => (await findPatientActivationCandidates(
        reader, { targetHospitalId: hospital.id, lookupType: "NAME", value: "สถานะลิงก์" }, { now: () => now },
      ))[0],
      async () => getPatientActivationCandidateForRelationship(
        reader, { targetHospitalId: hospital.id, patientHospitalRelationshipId: patient.relationshipId }, { now: () => now },
      ),
    ];
    return { hospital, actor, patient, lookups };
  }

  const persisted = async (userId: string) => ({
    user: await prisma.user.findUniqueOrThrow({ where: { id: userId } }),
    activations: await prisma.patientActivation.findMany({ where: { userId } }),
    audits: await prisma.auditEvent.count(),
  });

  it.each(cases)("$label: $status", async ({ activation, user, status, mayBeIssued = false, expiresAt, issue }) => {
    const { hospital, actor, patient, lookups } = await fixture({ activation, user });
    const before = await persisted(patient.userId);

    for (const lookup of lookups(actor)) {
      // The exact object: provider state, claims and the auth subject never leave the query service.
      expect(await lookup()).toEqual({
        userId: patient.userId,
        patientProfileId: patient.patientProfileId,
        hospitalId: hospital.id,
        displayName: "สมชาย สถานะลิงก์",
        hospitalNumber: null,
        accountStatus: before.user.status,
        activationStatus: status,
        activationExpiresAt: expiresAt === null ? null : before.activations[0]?.expiresAt,
        activationMayBeIssued: mayBeIssued,
      });
    }
    // Reading writes no marker and no audit event.
    expect(await persisted(patient.userId)).toEqual(before);

    const reissue = issuePatientActivation(
      actor, { userId: patient.userId, targetHospitalId: hospital.id, reissue: true }, { now: () => now },
    );
    if (issue === "CONFLICT") {
      await expect(reissue).rejects.toMatchObject({ code: "CONFLICT" });
    } else {
      await expect(reissue).resolves.toMatchObject({ outcome: issue });
    }
    expect(mayBeIssued).toBe(issue === "ISSUED");
  });

  it("keeps the Hospital scope for an unresolved provider outcome", async () => {
    const { lookups } = await fixture({ activation: { ...expiredClaim, providerStartedAt } });
    const other = await createHospital("INTEGRATION-PA-STATUS-OTHER");
    const { actor: outsider } = await createHospitalActor({ hospitalId: other.id, hospitalStatus: other.status });
    for (const lookup of lookups(outsider)) await expect(lookup()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("LG-1 legal acceptance at patient activation (ADR-0028)", () => {
  afterEach(async () => {
    vi.unstubAllEnvs();
    await clearDatabase();
  });

  async function issuedPatient(code: string, token: string): Promise<{ userId: string }> {
    const hospital = await createHospital(code);
    const { actor } = await createHospitalActor({ hospitalId: hospital.id, hospitalStatus: hospital.status });
    const patient = await createPatient({ hospitalId: hospital.id });
    await issuePatientActivation(
      actor,
      { userId: patient.userId, targetHospitalId: hospital.id, reissue: false },
      { generateCredential: credentialGenerator(token) },
    );
    return { userId: patient.userId };
  }

  it("rejects a missing privacy acknowledgement and forged grant without consuming the link", async () => {
    vi.stubEnv("FEATURE_MARKETING_CONSENT", undefined);
    const token = "patient-activation-lg-forged";
    const patient = await issuedPatient("INTEGRATION-PA-LG-FORGED", token);
    const provisionIdentity = createProvisioner("44444444-4444-4444-8444-444444444445");
    const input = { ...LEGAL, password, passwordConfirmation: password };
    const documentVersionId = await currentConsentVersionId(prisma, "MARKETING_CONSENT");
    await expect(completePatientActivation(token, {
      ...input, acceptLegal: { termsVersionId: LEGAL.acceptLegal.termsVersionId },
    } as never, { provisionIdentity })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(completePatientActivation(token, {
      ...input, consents: [{ kind: "MARKETING_CONSENT", documentVersionId }],
    }, { provisionIdentity })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(provisionIdentity).not.toHaveBeenCalled();
    expect(await prisma.patientActivation.findFirstOrThrow({ where: { userId: patient.userId } }))
      .toMatchObject({ usedAt: null, revokedAt: null, claimedAt: null });
    vi.stubEnv("FEATURE_MARKETING_CONSENT", "true");
    await completePatientActivation(token, input, { provisionIdentity });
    expect(await prisma.consentEvent.count({ where: { userId: patient.userId } })).toBe(0);
  });

  it("refuses without an acceptance and creates nothing", async () => {
    const patient = await issuedPatient("INTEGRATION-PA-LG-MISSING", "patient-activation-lg-missing");
    const provisioner = createProvisioner("44444444-4444-4444-8444-444444444441");

    await expect(completePatientActivation(
      "patient-activation-lg-missing",
      { password, passwordConfirmation: password, channel: "WEB" } as never,
      { provisionIdentity: provisioner },
    )).rejects.toMatchObject({ code: "VALIDATION" });

    expect(provisioner).not.toHaveBeenCalled();
    expect(await prisma.user.findUniqueOrThrow({ where: { id: patient.userId }, select: { status: true } })).toEqual({ status: UserStatus.PROVISIONED });
    expect(await prisma.legalAcceptance.count()).toBe(0);
  });

  it("refuses a stale Terms version with a conflict and creates nothing", async () => {
    const patient = await issuedPatient("INTEGRATION-PA-LG-STALE", "patient-activation-lg-stale");
    const stale = LEGAL;
    await publishNewerLegalVersion(prisma, "TERMS", "pa-stale-2");
    const provisioner = createProvisioner("44444444-4444-4444-8444-444444444442");

    await expect(completePatientActivation(
      "patient-activation-lg-stale",
      { ...stale, password, passwordConfirmation: password },
      { provisionIdentity: provisioner },
    )).rejects.toMatchObject({ name: "LegalVersionConflictError", code: "CONFLICT" });

    expect(provisioner).not.toHaveBeenCalled();
    expect(await prisma.user.findUniqueOrThrow({ where: { id: patient.userId }, select: { status: true } })).toEqual({ status: UserStatus.PROVISIONED });
    expect(await prisma.legalAcceptance.count()).toBe(0);
    // The link is still usable once the person accepts the new version.
    expect(await prisma.patientActivation.findFirstOrThrow({ where: { userId: patient.userId }, select: { usedAt: true, revokedAt: true } }))
      .toEqual({ usedAt: null, revokedAt: null });
  });

  it("records the acceptance with source PATIENT_ACTIVATION and writes only the chosen consent", async () => {
    const patient = await issuedPatient("INTEGRATION-PA-LG-OK", "patient-activation-lg-ok");
    const healthVersionId = await currentConsentVersionId(prisma, "HEALTH_DATA_DISCLOSURE_CONSENT");

    await completePatientActivation(
      "patient-activation-lg-ok",
      { ...LEGAL, password, passwordConfirmation: password, consents: [{ kind: "HEALTH_DATA_DISCLOSURE_CONSENT", documentVersionId: healthVersionId }] },
      { provisionIdentity: createProvisioner("44444444-4444-4444-8444-444444444443") },
    );

    expect(await prisma.legalAcceptance.findMany({ where: { userId: patient.userId }, select: { termsVersionId: true, privacyVersionId: true, source: true, channel: true } }))
      .toEqual([{ ...LEGAL.acceptLegal, source: "PATIENT_ACTIVATION", channel: "WEB" }]);
    expect(await prisma.consentEvent.findMany({ where: { userId: patient.userId }, select: { kind: true, decision: true, documentVersionId: true, channel: true } }))
      .toEqual([{ kind: "HEALTH_DATA_DISCLOSURE_CONSENT", decision: "GIVEN", documentVersionId: healthVersionId, channel: "WEB" }]);
    expect(await prisma.auditEvent.count({ where: { action: "legal.terms_accepted", resourceId: patient.userId } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "legal.consent_given", resourceId: patient.userId } })).toBe(1);
  });

  it("writes no consent when none is chosen", async () => {
    const patient = await issuedPatient("INTEGRATION-PA-LG-NONE", "patient-activation-lg-none");

    await completePatientActivation(
      "patient-activation-lg-none",
      { ...LEGAL, password, passwordConfirmation: password },
      { provisionIdentity: createProvisioner("44444444-4444-4444-8444-444444444444") },
    );

    expect(await prisma.legalAcceptance.count({ where: { userId: patient.userId } })).toBe(1);
    expect(await prisma.consentEvent.count({ where: { userId: patient.userId } })).toBe(0);
  });
});
