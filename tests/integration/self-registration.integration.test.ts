import {
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  PatientActivationPurpose,
  Role,
  UserStatus,
  WorkforceActivationMode,
  WorkforceActivationOperationState,
  WorkforceActivationPurpose,
} from "@prisma/client";
import type { Prisma, PrismaClient } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import type { SelfRegistrationOutcome } from "@/modules/self-registration/domain/self-registration-schemas";
import { evaluateSelfRegistrationByUserId } from "@/modules/self-registration/services/self-registration-eligibility";
import { hashPatientActivationToken } from "@/modules/patient-activation/services/activation-token-service";
import {
  completePatientSelfRegistration,
  PatientActivationReconciliationError,
} from "@/modules/patient-activation/services/patient-activation-service";
import { setHospitalSelfRegistrationEnabled } from "@/modules/hospital-settings/services/hospital-self-registration-settings-service";
import { findPatientDirectory } from "@/modules/patient-directory/services/patient-directory-query-service";
import {
  completePublicSelfRegistration,
  lookupPublicSelfRegistration,
  SelfRegistrationRateLimitedError,
} from "@/modules/self-registration/services/self-registration-service";
import {
  createPublicSelfRegistrationRateLimiter,
  PUBLIC_SELF_REGISTRATION_RATE_LIMITS,
  publicSelfRegistrationRateLimitInternals,
} from "@/modules/self-registration/services/public-self-registration-rate-limit";
import { getServerEnv } from "@/lib/env/server";
import { generateWorkforceActivationCredential, hashWorkforceActivationToken } from "@/modules/workforce/services/activation-token-service";
import { completeWorkforceActivation, listWorkforce } from "@/modules/workforce/services/workforce-service";
import { POST as postLookup } from "../../app/api/v1/self-registration/lookup/route";
import { accountCreationLegalFields, clearLegalRecords } from "./support/legal";
import { signedInActor } from "../support/signed-in-actor";

const prisma = getPrisma();

let LEGAL: Awaited<ReturnType<typeof accountCreationLegalFields>>;
beforeAll(async () => {
  LEGAL = await accountCreationLegalFields(prisma);
});
const PASSWORD = "self-registration-integration-password";
let sequence = 12_000;

function nationalIdFor(value: number): string {
  const firstTwelveDigits = `1${String(value).padStart(11, "0")}`;
  const weightedSum = Array.from(firstTwelveDigits, Number)
    .reduce((sum, digit, index) => sum + digit * (13 - index), 0);
  return `${firstTwelveDigits}${(11 - weightedSum % 11) % 10}`;
}

async function clearDatabase(): Promise<void> {
  await clearLegalRecords(prisma);
  await prisma.publicSelfRegistrationRateLimitBucket.deleteMany();
  await prisma.auditEvent.deleteMany();
  await prisma.patientActivation.deleteMany();
  await prisma.patientOsmAssignment.deleteMany();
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

async function getDatabaseNow(): Promise<Date> {
  const rows = await prisma.$queryRaw<Array<{ now: Date }>>`SELECT clock_timestamp() AS now`;
  const now = rows[0]?.now;
  if (!(now instanceof Date)) throw new Error("Database clock is unavailable");
  return now;
}

async function createHospital(input: { code?: string; selfRegistrationEnabled?: boolean } = {}) {
  return prisma.hospital.create({
    data: {
      hospitalCode: input.code ?? `SELF-${randomUUID().slice(0, 8)}`,
      name: "โรงพยาบาลทดสอบ",
      status: HospitalStatus.ACTIVE,
      selfRegistrationEnabled: input.selfRegistrationEnabled ?? true,
    },
    select: { id: true, name: true, status: true },
  });
}

async function createOwner(hospitalId: string): Promise<{ actor: ActorContext; userId: string; nationalId: string }> {
  sequence += 1;
  const nationalId = nationalIdFor(sequence);
  const person = await prisma.person.create({
    data: {
      identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: nationalId }),
      givenName: "ผู้ดูแล",
      familyName: "โรงพยาบาล",
    },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, authSubject: randomUUID(), status: UserStatus.ACTIVE },
    select: { id: true },
  });
  await prisma.userRole.create({ data: { userId: user.id, role: Role.HOSPITAL } });
  await prisma.hospitalMembership.create({
    data: { userId: user.id, hospitalId, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
  });

  return {
    userId: user.id,
    nationalId,
    actor: await signedInActor({
      userId: user.id,
      personId: person.id,
      roles: [Role.HOSPITAL],
      hospitalMemberships: [{ hospitalId, membershipType: MembershipType.OWNER, profession: null, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }],
      osmHospitalRelationships: [],
    }),
  };
}

type TargetKind = "MEMBER" | "OSM" | "PATIENT";
type TargetShape = {
  kinds: readonly TargetKind[];
  roles?: readonly Role[];
  membershipType?: MembershipType;
  membershipStatus?: MembershipStatus;
  osmStatus?: MembershipStatus;
  patientEndedAt?: Date | null;
  createdAt?: Date;
};

async function createTarget(hospitalId: string, shape: TargetShape): Promise<{
  userId: string;
  nationalId: string;
  membershipIds: string[];
  osmIds: string[];
  patientRelationshipIds: string[];
}> {
  sequence += 1;
  const relationshipCreatedAt = shape.createdAt ?? await getDatabaseNow();
  const nationalId = nationalIdFor(sequence);
  const person = await prisma.person.create({
    data: {
      identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: nationalId }),
      givenName: "สมชาย",
      familyName: "นามสกุลลับ",
    },
    select: { id: true },
  });
  const user = await prisma.user.create({ data: { personId: person.id, status: UserStatus.PROVISIONED }, select: { id: true } });
  const roles = new Set(shape.roles ?? []);
  if (shape.kinds.includes("MEMBER")) roles.add(Role.HOSPITAL);
  if (shape.kinds.includes("OSM")) roles.add(Role.OSM);
  if (shape.kinds.includes("PATIENT")) roles.add(Role.PATIENT);
  if (roles.size) {
    await prisma.userRole.createMany({ data: [...roles].map((role) => ({ userId: user.id, role })) });
  }

  const membershipIds: string[] = [];
  if (shape.kinds.includes("MEMBER")) {
    const membership = await prisma.hospitalMembership.create({
      data: {
        userId: user.id,
        hospitalId,
        membershipType: shape.membershipType ?? MembershipType.MEMBER,
        profession: MembershipType.MEMBER === (shape.membershipType ?? MembershipType.MEMBER) ? "NURSE" : null,
        status: shape.membershipStatus ?? MembershipStatus.PROVISIONED,
        createdAt: relationshipCreatedAt,
      },
      select: { id: true },
    });
    membershipIds.push(membership.id);
  }

  const osmIds: string[] = [];
  if (shape.kinds.includes("OSM")) {
    const relationship = await prisma.osmHospitalRelationship.create({
      data: { userId: user.id, hospitalId, status: shape.osmStatus ?? MembershipStatus.PROVISIONED, createdAt: relationshipCreatedAt },
      select: { id: true },
    });
    osmIds.push(relationship.id);
  }

  const patientRelationshipIds: string[] = [];
  if (shape.kinds.includes("PATIENT")) {
    const patientProfile = await prisma.patientProfile.create({ data: { personId: person.id }, select: { id: true } });
    const relationship = await prisma.patientHospitalRelationship.create({
      data: {
        patientProfileId: patientProfile.id,
        hospitalId,
        hospitalNumber: `HN-${sequence}`,
        endedAt: shape.patientEndedAt ?? null,
        ...(shape.patientEndedAt ? { endedByUserId: user.id, endReason: "integration fixture" } : {}),
        createdAt: relationshipCreatedAt,
      },
      select: { id: true },
    });
    patientRelationshipIds.push(relationship.id);
  }

  return { userId: user.id, nationalId, membershipIds, osmIds, patientRelationshipIds };
}

async function publicLookup(nationalId: string, ipAddress: string) {
  return postLookup(new Request("http://localhost/api/v1/self-registration/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-real-ip": ipAddress },
    body: JSON.stringify({ nationalId }),
  }));
}

function provisioner() {
  return vi.fn(async ({ userId, password }: { userId: string; password: string }) => {
    expect(password).toBe(PASSWORD);
    const authSubject = randomUUID();
    await prisma.user.update({ where: { id: userId }, data: { authSubject } });
    return { userId, authSubject };
  });
}

type SelfRegistrationFoundLookup = Extract<SelfRegistrationOutcome, { outcome: "FOUND" }> & { now: Date };

async function lookupFound(nationalId: string, ipAddress: string): Promise<SelfRegistrationFoundLookup> {
  const now = await getDatabaseNow();
  const response = await lookupPublicSelfRegistration({ nationalId }, { ipAddress }, { now: () => now });
  if (response.outcome !== "FOUND") throw new Error(`Expected FOUND, received ${response.outcome}`);
  return { ...response, now };
}

describe("SR-1 public self-registration PostgreSQL flow", () => {
  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("activates MEMBER, OSM, Patient and mixed pending relationships through existing completion services", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const cases: readonly { label: string; kinds: readonly TargetKind[] }[] = [
      { label: "member", kinds: ["MEMBER"] },
      { label: "OSM", kinds: ["OSM"] },
      { label: "patient", kinds: ["PATIENT"] },
      { label: "mixed", kinds: ["MEMBER", "PATIENT"] },
    ];

    for (const [index, testCase] of cases.entries()) {
      const target = await createTarget(hospital.id, { kinds: testCase.kinds });
      const eligibility = await prisma.$transaction((transaction) => evaluateSelfRegistrationByUserId(transaction, target.userId));
      expect(eligibility).toMatchObject({ outcome: "ELIGIBLE" });
      const lookup = await lookupFound(target.nationalId, `198.51.100.${index + 1}`);
      // N-D1: full given name, family name as its first two graphemes.
      expect(lookup.maskedName).toBe("สมชาย นา***");
      expect(lookup.maskedName).not.toContain("นามสกุลลับ");
      expect(JSON.stringify(lookup)).not.toContain(target.nationalId);
      expect(JSON.stringify(lookup)).not.toContain(hospital.name);

      await completePublicSelfRegistration({
        token: lookup.capability,
        nationalId: target.nationalId,
        password: PASSWORD,
        passwordConfirmation: PASSWORD,
        nameConfirmed: true, ...LEGAL,
      }, { now: () => lookup.now, provisionIdentity: provisioner() });

      await expect(prisma.user.findUnique({ where: { id: target.userId }, select: { status: true, authSubject: true } }))
        .resolves.toMatchObject({ status: UserStatus.ACTIVE, authSubject: expect.any(String) });
      if (target.membershipIds.length) {
        const memberships = await prisma.hospitalMembership.findMany({ where: { id: { in: target.membershipIds } }, select: { status: true, selfRegisteredAt: true } });
        expect(memberships).toHaveLength(target.membershipIds.length);
        expect(memberships.every(({ status, selfRegisteredAt }) => status === MembershipStatus.ACTIVE && selfRegisteredAt instanceof Date)).toBe(true);
      }
      if (target.osmIds.length) {
        const relationships = await prisma.osmHospitalRelationship.findMany({ where: { id: { in: target.osmIds } }, select: { status: true, selfRegisteredAt: true } });
        expect(relationships.every(({ status, selfRegisteredAt }) => status === MembershipStatus.ACTIVE && selfRegisteredAt instanceof Date)).toBe(true);
      }
      if (target.patientRelationshipIds.length) {
        const relationships = await prisma.patientHospitalRelationship.findMany({ where: { id: { in: target.patientRelationshipIds } }, select: { selfRegisteredAt: true } });
        expect(relationships.every(({ selfRegisteredAt }) => selfRegisteredAt instanceof Date)).toBe(true);
      }
      const completionAudit = await prisma.auditEvent.findMany({ where: { action: "self_registration.completed", resourceId: hospital.id }, select: { actorUserId: true, metadata: true } });
      expect(completionAudit).not.toHaveLength(0);
      expect(JSON.stringify(completionAudit)).not.toContain(target.nationalId);
      expect(JSON.stringify(completionAudit)).not.toContain("นามสกุลลับ");
    }

    const memberTarget = await createTarget(hospital.id, { kinds: ["MEMBER"] });
    const memberLookup = await lookupFound(memberTarget.nationalId, "198.51.100.20");
    await completePublicSelfRegistration({ token: memberLookup.capability, nationalId: memberTarget.nationalId, password: PASSWORD, passwordConfirmation: PASSWORD, nameConfirmed: true, ...LEGAL }, { now: () => memberLookup.now, provisionIdentity: provisioner() });
    const workforce = await listWorkforce(owner.actor, { targetHospitalId: hospital.id, selfRegistration: "SELF_REGISTERED" });
    expect(workforce.rows.some(({ id }) => memberTarget.membershipIds.includes(id))).toBe(true);

    const patientTarget = await createTarget(hospital.id, { kinds: ["PATIENT"] });
    const patientLookup = await lookupFound(patientTarget.nationalId, "198.51.100.21");
    await completePublicSelfRegistration({ token: patientLookup.capability, nationalId: patientTarget.nationalId, password: PASSWORD, passwordConfirmation: PASSWORD, nameConfirmed: true, ...LEGAL }, { now: () => patientLookup.now, provisionIdentity: provisioner() });
    const patients = await findPatientDirectory(owner.actor, { targetHospitalId: hospital.id, lookupType: "NAME", value: "", page: "1", selfRegistration: "SELF_REGISTERED" });
    expect(patients.items.some(({ patientHospitalRelationshipId }) => patientTarget.patientRelationshipIds.includes(patientHospitalRelationshipId))).toBe(true);
  });

  it("completes for MEMBER, OSM and Patient records the Hospital added a year ago (ADR-0020 SR-D8: no eligibility window)", async () => {
    const hospital = await createHospital();
    const yearAgo = new Date((await getDatabaseNow()).getTime() - 365 * 24 * 60 * 60 * 1000);
    const kinds: readonly TargetKind[] = ["MEMBER", "OSM", "PATIENT"];

    for (const [index, kind] of kinds.entries()) {
      const target = await createTarget(hospital.id, { kinds: [kind], createdAt: yearAgo });
      const lookup = await lookupFound(target.nationalId, `198.51.100.${200 + index}`);
      await completePublicSelfRegistration({
        token: lookup.capability,
        nationalId: target.nationalId,
        password: PASSWORD,
        passwordConfirmation: PASSWORD,
        nameConfirmed: true, ...LEGAL,
      }, { now: () => lookup.now, provisionIdentity: provisioner() });

      await expect(prisma.user.findUnique({ where: { id: target.userId }, select: { status: true, authSubject: true } }))
        .resolves.toMatchObject({ status: UserStatus.ACTIVE, authSubject: expect.any(String) });
      const selfRegisteredAt = [
        ...(await prisma.hospitalMembership.findMany({ where: { id: { in: target.membershipIds } }, select: { selfRegisteredAt: true } })),
        ...(await prisma.osmHospitalRelationship.findMany({ where: { id: { in: target.osmIds } }, select: { selfRegisteredAt: true } })),
        ...(await prisma.patientHospitalRelationship.findMany({ where: { id: { in: target.patientRelationshipIds } }, select: { selfRegisteredAt: true } })),
      ];
      expect(selfRegisteredAt).toHaveLength(1);
      expect(selfRegisteredAt[0]?.selfRegisteredAt).toBeInstanceOf(Date);
    }
  });

  it("returns identical NOT_FOUND status and body for unknown and ineligible records", async () => {
    const activeHospital = await createHospital();
    const activeOwner = await createOwner(activeHospital.id);
    const disabledHospital = await createHospital({ selfRegistrationEnabled: false });
    const targets = [
      await createTarget(activeHospital.id, { kinds: ["MEMBER"], membershipType: MembershipType.OWNER }),
      await createTarget(activeHospital.id, { kinds: [], roles: [Role.ADMIN] }),
      await createTarget(activeHospital.id, { kinds: ["MEMBER"], membershipStatus: MembershipStatus.SUSPENDED }),
      await createTarget(activeHospital.id, { kinds: ["MEMBER"], membershipStatus: MembershipStatus.ENDED }),
      await createTarget(activeHospital.id, { kinds: ["PATIENT"], patientEndedAt: new Date() }),
      await createTarget(disabledHospital.id, { kinds: ["MEMBER"] }),
    ];
    const quarantined = await createTarget(activeHospital.id, { kinds: ["MEMBER"] });
    const relationshipId = quarantined.membershipIds[0];
    if (!relationshipId) throw new Error("Missing quarantined membership");
    const now = new Date();
    await prisma.workforceActivation.create({
      data: {
        userId: quarantined.userId,
        createdByUserId: quarantined.userId,
        tokenHash: hashWorkforceActivationToken(`quarantine-${randomUUID()}`),
        mode: WorkforceActivationMode.REMOTE,
        purpose: WorkforceActivationPurpose.ACTIVATION,
        hospitalId: activeHospital.id,
        relationshipId,
        relationshipKind: "HOSPITAL_MEMBER",
        expiresAt: new Date(now.getTime() + 60_000),
        claimedAt: now,
        operationState: WorkforceActivationOperationState.RECONCILIATION_REQUIRED,
        reconciliationRequiredAt: now,
      },
    });
    targets.push(quarantined);
    const unknownId = nationalIdFor(sequence + 1);
    const ids = [unknownId, activeOwner.nationalId, ...targets.map(({ nationalId }) => nationalId)];

    const responses = await Promise.all(ids.map(async (nationalId, index) => {
      const response = await publicLookup(nationalId, `203.0.113.${index + 1}`);
      return { status: response.status, body: await response.json() };
    }));

    expect(responses).toHaveLength(9);
    expect(new Set(responses.map(({ status }) => status))).toEqual(new Set([200]));
    expect(new Set(responses.map(({ body }) => JSON.stringify(body)))).toEqual(new Set([
      JSON.stringify({ outcome: "NOT_FOUND", message: "ไม่พบข้อมูลในระบบ กรุณาติดต่อโรงพยาบาลที่ดูแลคุณ" }),
    ]));
    expect(await prisma.workforceActivation.count({ where: { purpose: WorkforceActivationPurpose.SELF_REGISTRATION } })).toBe(0);
    expect(await prisma.patientActivation.count({ where: { purpose: PatientActivationPurpose.SELF_REGISTRATION } })).toBe(0);
  });

  it("returns ALREADY_ACTIVE with no capability for an existing credential", async () => {
    const hospital = await createHospital();
    const target = await createTarget(hospital.id, { kinds: [] });
    await prisma.user.update({ where: { id: target.userId }, data: { status: UserStatus.ACTIVE, authSubject: randomUUID() } });

    const response = await publicLookup(target.nationalId, "203.0.113.50");
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ outcome: "ALREADY_ACTIVE", message: "บัญชีนี้เปิดใช้งานแล้ว" });
    expect(await prisma.workforceActivation.count({ where: { userId: target.userId, purpose: WorkforceActivationPurpose.SELF_REGISTRATION } })).toBe(0);
    expect(await prisma.patientActivation.count({ where: { userId: target.userId, purpose: PatientActivationPurpose.SELF_REGISTRATION } })).toBe(0);
  });

  it("verifies the national ID again before a Patient password is provisioned", async () => {
    const hospital = await createHospital();
    const target = await createTarget(hospital.id, { kinds: ["PATIENT"] });
    const lookup = await lookupFound(target.nationalId, "198.51.100.29");
    const provider = provisioner();
    const input = {
      token: lookup.capability,
      nationalId: nationalIdFor(987_654_321),
      password: PASSWORD,
      passwordConfirmation: PASSWORD,
      nameConfirmed: true, ...LEGAL,
    };

    await expect(completePublicSelfRegistration(input, { now: () => lookup.now, provisionIdentity: provider }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(provider).not.toHaveBeenCalled();

    await expect(completePublicSelfRegistration({ ...input, nationalId: target.nationalId }, {
      now: () => lookup.now,
      provisionIdentity: provider,
    })).resolves.toMatchObject({ userId: target.userId });
    expect(provider).toHaveBeenCalledOnce();
  });

  it("fails when the capability expires or eligibility is lost, and consumes a successful capability once", async () => {
    const hospital = await createHospital();
    const expiredTarget = await createTarget(hospital.id, { kinds: ["MEMBER"] });
    const expiredLookup = await lookupFound(expiredTarget.nationalId, "198.51.100.30");
    const expiredProvider = provisioner();
    await expect(completePublicSelfRegistration({ token: expiredLookup.capability, nationalId: expiredTarget.nationalId, password: PASSWORD, passwordConfirmation: PASSWORD, nameConfirmed: true, ...LEGAL }, {
      now: () => new Date(expiredLookup.now.getTime() + 11 * 60 * 1000),
      provisionIdentity: expiredProvider,
    })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(expiredProvider).not.toHaveBeenCalled();

    const disabledTarget = await createTarget(hospital.id, { kinds: ["MEMBER"] });
    const disabledLookup = await lookupFound(disabledTarget.nationalId, "198.51.100.31");
    await prisma.hospital.update({ where: { id: hospital.id }, data: { selfRegistrationEnabled: false } });
    const disabledProvider = provisioner();
    await expect(completePublicSelfRegistration({ token: disabledLookup.capability, nationalId: disabledTarget.nationalId, password: PASSWORD, passwordConfirmation: PASSWORD, nameConfirmed: true, ...LEGAL }, { now: () => disabledLookup.now, provisionIdentity: disabledProvider }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(disabledProvider).not.toHaveBeenCalled();
    await prisma.hospital.update({ where: { id: hospital.id }, data: { selfRegistrationEnabled: true } });

    const suspendedTarget = await createTarget(hospital.id, { kinds: ["MEMBER"] });
    const suspendedLookup = await lookupFound(suspendedTarget.nationalId, "198.51.100.34");
    const suspendedMembershipId = suspendedTarget.membershipIds[0];
    if (!suspendedMembershipId) throw new Error("Missing provisioned membership");
    await prisma.hospitalMembership.update({
      where: { id: suspendedMembershipId },
      data: { status: MembershipStatus.SUSPENDED },
    });
    const suspendedProvider = provisioner();
    await expect(completePublicSelfRegistration({
      token: suspendedLookup.capability,
      nationalId: suspendedTarget.nationalId,
      password: PASSWORD,
      passwordConfirmation: PASSWORD,
      nameConfirmed: true, ...LEGAL,
    }, { now: () => suspendedLookup.now, provisionIdentity: suspendedProvider }))
      .rejects.toMatchObject({ code: "CONFLICT" });
    expect(suspendedProvider).not.toHaveBeenCalled();

    const target = await createTarget(hospital.id, { kinds: ["MEMBER"] });
    const lookup = await lookupFound(target.nationalId, "198.51.100.32");
    const provider = provisioner();
    const input = { token: lookup.capability, nationalId: target.nationalId, password: PASSWORD, passwordConfirmation: PASSWORD, nameConfirmed: true, ...LEGAL };
    await completePublicSelfRegistration(input, { now: () => lookup.now, provisionIdentity: provider });
    await expect(completePublicSelfRegistration(input, { now: () => lookup.now, provisionIdentity: provider })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(provider).toHaveBeenCalledOnce();
  });

  it("rejects self-registration after an invite completes for the same Person", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget(hospital.id, { kinds: ["MEMBER"] });
    const lookup = await lookupFound(target.nationalId, "198.51.100.33");
    const membershipId = target.membershipIds[0];
    if (!membershipId) throw new Error("Missing provisioned membership");

    const invite = generateWorkforceActivationCredential();
    await prisma.workforceActivation.create({
      data: {
        userId: target.userId,
        tokenHash: invite.tokenHash,
        mode: WorkforceActivationMode.REMOTE,
        purpose: WorkforceActivationPurpose.ACTIVATION,
        hospitalId: hospital.id,
        relationshipId: membershipId,
        relationshipKind: "HOSPITAL_MEMBER",
        expiresAt: new Date(lookup.now.getTime() + 60 * 60 * 1000),
        createdByUserId: owner.userId,
      },
    });

    const inviteProvider = provisioner();
    await completeWorkforceActivation(invite.plaintextToken, { ...LEGAL,
      nationalId: target.nationalId,
      password: PASSWORD,
      passwordConfirmation: PASSWORD,
    }, { provisionIdentity: inviteProvider });

    const selfRegistrationProvider = provisioner();
    await expect(completePublicSelfRegistration({
      token: lookup.capability,
      nationalId: target.nationalId,
      password: PASSWORD,
      passwordConfirmation: PASSWORD,
      nameConfirmed: true, ...LEGAL,
    }, { now: () => lookup.now, provisionIdentity: selfRegistrationProvider }))
      .rejects.toMatchObject({ code: "CONFLICT" });

    expect(inviteProvider).toHaveBeenCalledOnce();
    expect(selfRegistrationProvider).not.toHaveBeenCalled();
    await expect(prisma.user.findUnique({ where: { id: target.userId }, select: { status: true, authSubject: true } }))
      .resolves.toMatchObject({ status: UserStatus.ACTIVE, authSubject: expect.any(String) });
    await expect(prisma.hospitalMembership.findUnique({ where: { id: membershipId }, select: { status: true } }))
      .resolves.toEqual({ status: MembershipStatus.ACTIVE });
  });

  it("allows only one concurrent first-credential completion", async () => {
    const hospital = await createHospital();
    const target = await createTarget(hospital.id, { kinds: ["MEMBER"] });
    const lookup = await lookupFound(target.nationalId, "198.51.100.40");
    let releaseProvider: (() => void) | undefined;
    let providerStarted: (() => void) | undefined;
    const started = new Promise<void>((resolve) => { providerStarted = resolve; });
    const release = new Promise<void>((resolve) => { releaseProvider = resolve; });
    const authSubject = randomUUID();
    const provider = vi.fn(async ({ userId, password }: { userId: string; password: string }) => {
      expect(password).toBe(PASSWORD);
      providerStarted?.();
      await release;
      await prisma.user.update({ where: { id: userId }, data: { authSubject } });
      return { userId, authSubject };
    });
    const input = { token: lookup.capability, nationalId: target.nationalId, password: PASSWORD, passwordConfirmation: PASSWORD, nameConfirmed: true, ...LEGAL };
    const first = completePublicSelfRegistration(input, { now: () => lookup.now, provisionIdentity: provider });
    await started;
    await expect(completePublicSelfRegistration(input, { now: () => lookup.now, provisionIdentity: provider })).rejects.toMatchObject({ code: "CONFLICT" });
    releaseProvider?.();
    await expect(first).resolves.toMatchObject({ userId: target.userId });
    expect(provider).toHaveBeenCalledOnce();
    await expect(prisma.user.findUnique({ where: { id: target.userId }, select: { status: true, authSubject: true } }))
      .resolves.toEqual({ status: UserStatus.ACTIVE, authSubject });
  });

  it("allows only the direct active OWNER to change the setting and audits each change", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);

    await expect(setHospitalSelfRegistrationEnabled(owner.actor, { hospitalId: hospital.id, enabled: false }))
      .resolves.toEqual({ enabled: false, changed: true });
    const settingEvents = await prisma.auditEvent.findMany({ where: { action: { in: ["self_registration.setting_disabled", "self_registration.setting_enabled"] } }, select: { actorUserId: true, action: true, metadata: true } });
    expect(settingEvents).toEqual([{ actorUserId: owner.userId, action: "self_registration.setting_disabled", metadata: { enabled: false } }]);
    await expect(setHospitalSelfRegistrationEnabled({ ...owner.actor, roles: [Role.ADMIN, Role.HOSPITAL] }, { hospitalId: hospital.id, enabled: true }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it.each([MembershipStatus.ACTIVE, MembershipStatus.PROVISIONED, MembershipStatus.INVITED, MembershipStatus.SUSPENDED])("does not issue public self-registration for mixed workforce relationships: %s", async (status) => {
    const hospital = await createHospital();
    const target = await createTarget(hospital.id, { kinds: ["MEMBER", "OSM"], membershipStatus: status });
    expect(await lookupPublicSelfRegistration({ nationalId: target.nationalId }, { ipAddress: "198.51.100.80" })).toMatchObject({ outcome: "NOT_FOUND" });
    expect(await prisma.workforceActivation.count({ where: { userId: target.userId } })).toBe(0);
  });

  it("revalidates self-registration when opposite workforce is added after lookup", async () => {
    const hospital = await createHospital();
    const target = await createTarget(hospital.id, { kinds: ["OSM", "PATIENT"] });
    const lookup = await lookupFound(target.nationalId, "198.51.100.81");
    await prisma.hospitalMembership.create({ data: { userId: target.userId, hospitalId: hospital.id, membershipType: MembershipType.MEMBER, profession: "OTHER", status: MembershipStatus.SUSPENDED } });
    const provider = vi.fn();
    await expect(completePublicSelfRegistration({ token: lookup.capability, nationalId: target.nationalId, password: PASSWORD, passwordConfirmation: PASSWORD, nameConfirmed: true, ...LEGAL }, { now: () => lookup.now, provisionIdentity: provider })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(provider).not.toHaveBeenCalled();
    expect(await prisma.user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({ status: UserStatus.PROVISIONED, authSubject: null });
    expect(await prisma.auditEvent.count({ where: { action: "self_registration.completed" } })).toBe(0);
  });

  it("keeps sixty FOUND and ALREADY_ACTIVE lookups from one shared IP within the IP budget and rate limits the 61st", async () => {
    const hospital = await createHospital();
    await createOwner(hospital.id);
    const sharedIp = "198.51.100.120";
    const found: Awaited<ReturnType<typeof createTarget>>[] = [];
    const active: Awaited<ReturnType<typeof createTarget>>[] = [];
    for (let index = 0; index < 6; index += 1) {
      found.push(await createTarget(hospital.id, { kinds: ["MEMBER"] }));
      const target = await createTarget(hospital.id, { kinds: [] });
      await prisma.user.update({ where: { id: target.userId }, data: { status: UserStatus.ACTIVE, authSubject: randomUUID() } });
      active.push(target);
    }
    const next = await createTarget(hospital.id, { kinds: ["MEMBER"] });
    const now = await getDatabaseNow();

    const outcomes: string[] = [];
    for (const target of [...found, ...active]) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        outcomes.push((await lookupPublicSelfRegistration({ nationalId: target.nationalId }, { ipAddress: sharedIp }, { now: () => now })).outcome);
      }
    }
    expect(outcomes.filter((outcome) => outcome === "FOUND")).toHaveLength(30);
    expect(outcomes.filter((outcome) => outcome === "ALREADY_ACTIVE")).toHaveLength(30);
    expect(await prisma.publicSelfRegistrationRateLimitBucket.count({ where: { category: "IP_MISS" } })).toBe(0);

    await expect(lookupPublicSelfRegistration({ nationalId: next.nationalId }, { ipAddress: sharedIp }, { now: () => now }))
      .rejects.toBeInstanceOf(SelfRegistrationRateLimitedError);
  });

  it("rate limits an IP after ten NOT_FOUND answers before reading Person, leaving other IPs and its count unchanged", async () => {
    const hospital = await createHospital();
    await createOwner(hospital.id);
    const foundBeforeLimit = await createTarget(hospital.id, { kinds: ["MEMBER"] });
    const target = await createTarget(hospital.id, { kinds: ["MEMBER"] });
    const now = await getDatabaseNow();
    const missingIp = "198.51.100.130";
    const otherIp = "198.51.100.131";
    const unknownNationalId = () => nationalIdFor(++sequence);
    const missCounts = async () => (await prisma.publicSelfRegistrationRateLimitBucket.findMany({
      where: { category: "IP_MISS" },
      select: { hitCount: true },
      orderBy: { hitCount: "asc" },
    })).map(({ hitCount }) => hitCount);

    for (let attempt = 0; attempt < 9; attempt += 1) {
      await expect(lookupPublicSelfRegistration({ nationalId: unknownNationalId() }, { ipAddress: missingIp }, { now: () => now }))
        .resolves.toMatchObject({ outcome: "NOT_FOUND" });
    }
    await expect(lookupPublicSelfRegistration({ nationalId: foundBeforeLimit.nationalId }, { ipAddress: missingIp }, { now: () => now }))
      .resolves.toMatchObject({ outcome: "FOUND" });
    expect(await missCounts()).toEqual([9]);
    await expect(lookupPublicSelfRegistration({ nationalId: unknownNationalId() }, { ipAddress: missingIp }, { now: () => now }))
      .resolves.toMatchObject({ outcome: "NOT_FOUND" });
    expect(await missCounts()).toEqual([10]);

    const transaction = vi.fn((...args: Parameters<PrismaClient["$transaction"]>) => prisma.$transaction(...args));
    const watchedDatabase = { $transaction: transaction } as unknown as PrismaClient;
    await expect(lookupPublicSelfRegistration({ nationalId: target.nationalId }, { ipAddress: missingIp }, { now: () => now, database: watchedDatabase }))
      .rejects.toBeInstanceOf(SelfRegistrationRateLimitedError);
    expect(transaction).not.toHaveBeenCalled();
    expect(await prisma.workforceActivation.count({ where: { userId: target.userId, purpose: WorkforceActivationPurpose.SELF_REGISTRATION } })).toBe(0);

    await expect(lookupPublicSelfRegistration({ nationalId: unknownNationalId() }, { ipAddress: otherIp }, { now: () => now }))
      .resolves.toMatchObject({ outcome: "NOT_FOUND" });
    expect(await missCounts()).toEqual([1, 10]);

    const limiter = createPublicSelfRegistrationRateLimiter(prisma);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(limiter.isExhausted("IP_MISS", missingIp, now)).resolves.toBe(true);
      await expect(limiter.isExhausted("IP_MISS", otherIp, now)).resolves.toBe(false);
    }
    expect(await missCounts()).toEqual([1, 10]);
  });
  it("refuses an IP_MISS-exhausted lookup before counting its IP, national-ID or global budget", async () => {
    // Inside one UTC day, so moving to the next 15-minute window never rolls the 24-hour IDENTITY window.
    const dayMs = PUBLIC_SELF_REGISTRATION_RATE_LIMITS.IDENTITY.windowMs;
    const now = new Date(Math.floor((await getDatabaseNow()).getTime() / dayMs) * dayMs + 60 * 60 * 1000);
    const nextMissWindow = new Date(now.getTime() + PUBLIC_SELF_REGISTRATION_RATE_LIMITS.IP_MISS.windowMs);
    const hospital = await createHospital();
    await createOwner(hospital.id);
    const target = await createTarget(hospital.id, { kinds: ["MEMBER"], createdAt: new Date(now.getTime() - 60_000) });
    const missingIp = "198.51.100.150";
    const otherIp = "198.51.100.151";
    const budgetRows = () => prisma.publicSelfRegistrationRateLimitBucket.findMany({
      where: { category: { in: ["IP", "IDENTITY", "GLOBAL"] } },
      select: { category: true, keyHash: true, windowStart: true, hitCount: true },
      orderBy: [{ category: "asc" }, { keyHash: "asc" }, { windowStart: "asc" }],
    });
    const hitCount = async (category: "IP" | "IDENTITY", principal: string) => (await prisma.publicSelfRegistrationRateLimitBucket.findFirst({
      where: {
        category,
        keyHash: publicSelfRegistrationRateLimitInternals.hashRateLimitKey(category, principal, getServerEnv().DEMI_APP_SIGNING_SECRET),
      },
      select: { hitCount: true },
    }))?.hitCount;
    const targetIdentityHash = hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: target.nationalId });

    // Four of the person's five daily lookups are spent from another IP.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      await expect(lookupPublicSelfRegistration({ nationalId: target.nationalId }, { ipAddress: otherIp }, { now: () => now }))
        .resolves.toMatchObject({ outcome: "FOUND" });
    }
    for (let attempt = 0; attempt < 10; attempt += 1) {
      await expect(lookupPublicSelfRegistration({ nationalId: nationalIdFor(++sequence) }, { ipAddress: missingIp }, { now: () => now }))
        .resolves.toMatchObject({ outcome: "NOT_FOUND" });
    }
    const before = await budgetRows();
    expect(await hitCount("IP", missingIp)).toBe(10);
    expect(await hitCount("IDENTITY", targetIdentityHash)).toBe(4);

    await expect(lookupPublicSelfRegistration({ nationalId: target.nationalId }, { ipAddress: missingIp }, { now: () => now }))
      .rejects.toBeInstanceOf(SelfRegistrationRateLimitedError);
    expect(await budgetRows()).toEqual(before);

    // Next IP_MISS window, same day: the person still has their fifth lookup.
    await expect(lookupPublicSelfRegistration({ nationalId: target.nationalId }, { ipAddress: missingIp }, { now: () => nextMissWindow }))
      .resolves.toMatchObject({ outcome: "FOUND" });
    expect(await hitCount("IDENTITY", targetIdentityHash)).toBe(5);
  });
});

describe("LG-1 legal acceptance at self-registration (ADR-0028)", () => {
  afterEach(async () => {
    await clearDatabase();
  });

  it.each([
    ["PATIENT", ["PATIENT"]],
    ["workforce", ["MEMBER"]],
  ] as const)("refuses a missing acceptance and records SELF_REGISTRATION for a %s capability", async (_label, kinds) => {
    const hospital = await createHospital();
    const target = await createTarget(hospital.id, { kinds });
    const lookup = await lookupFound(target.nationalId, "198.51.100.90");
    const provider = vi.fn(provisioner());
    const base = { token: lookup.capability, nationalId: target.nationalId, password: PASSWORD, passwordConfirmation: PASSWORD, nameConfirmed: true };

    await expect(completePublicSelfRegistration({ ...base, channel: "WEB" }, { now: () => lookup.now, provisionIdentity: provider }))
      .rejects.toMatchObject({ name: "LegalAcceptanceRequiredError", code: "VALIDATION" });
    // ADR-0028: /register offers no consents, so the strict input refuses them.
    await expect(completePublicSelfRegistration({ ...base, ...LEGAL, consents: [] }, { now: () => lookup.now, provisionIdentity: provider }))
      .rejects.toMatchObject({ code: "VALIDATION" });
    expect(provider).not.toHaveBeenCalled();

    await completePublicSelfRegistration({ ...base, ...LEGAL, channel: "LIFF" }, { now: () => lookup.now, provisionIdentity: provider });
    expect(await prisma.legalAcceptance.findMany({ where: { userId: target.userId }, select: { source: true, channel: true } }))
      .toEqual([{ source: "SELF_REGISTRATION", channel: "LIFF" }]);
    expect(await prisma.consentEvent.count()).toBe(0);
  });
});

describe("Patient self-registration retry of its own outstanding claim", () => {
  const RECONCILIATION_ACTION = "patient_activation.reconciliation_required";
  const RELEASE_ACTION = "patient_activation.stale_claim_released";
  const minutes = (from: Date, count: number) => new Date(from.getTime() + count * 60_000);

  type Provider = ReturnType<typeof provisioner>;
  type Overrides = { token?: string; nationalId?: string; database?: PrismaClient };

  beforeAll(async () => {
    await prisma.$connect();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  /**
   * A capability issued by the real lookup and claimed at `claimedAt`. `duringLease` and `afterLease` are both inside
   * the ten-minute life of the capability itself.
   */
  async function claimedRegistration(state: Prisma.PatientActivationUncheckedUpdateInput = {}) {
    const hospital = await createHospital();
    const target = await createTarget(hospital.id, { kinds: ["PATIENT"] });
    const lookup = await lookupFound(target.nationalId, "198.51.100.60");
    const claimedAt = lookup.now;
    const claimExpiresAt = minutes(claimedAt, 5);
    const { id: activationId } = await prisma.patientActivation.update({
      where: { tokenHash: hashPatientActivationToken(lookup.capability) },
      data: { claimedAt, claimExpiresAt, ...state },
      select: { id: true },
    });
    return {
      ...target, hospitalId: hospital.id, activationId, claimedAt, claimExpiresAt,
      duringLease: minutes(claimedAt, 1), afterLease: minutes(claimedAt, 6), afterToken: minutes(claimedAt, 11),
      complete: (now: Date, provider: Provider, overrides: Overrides = {}) => completePatientSelfRegistration(
        overrides.token ?? lookup.capability,
        { ...LEGAL, nationalId: overrides.nationalId ?? target.nationalId, password: PASSWORD, passwordConfirmation: PASSWORD },
        { now: () => now, provisionIdentity: provider, ...(overrides.database ? { database: overrides.database } : {}) },
      ),
    };
  }

  const readState = async (userId: string) => ({
    user: await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { status: true, authSubject: true } }),
    activations: await prisma.patientActivation.findMany({ where: { userId }, orderBy: { id: "asc" } }),
    workforceActivations: await prisma.workforceActivation.findMany({ where: { userId } }),
    transitions: await prisma.auditEvent.findMany({
      where: { action: { in: [RECONCILIATION_ACTION, RELEASE_ACTION, "self_registration.completed"] } },
      select: { action: true, resourceId: true, metadata: true },
    }),
  });

  /** The attempt is refused with the safe conflict, reaches no provider and changes nothing. */
  async function expectRefusedUnchanged(
    registration: Awaited<ReturnType<typeof claimedRegistration>>, now: Date, overrides: Overrides = {},
  ): Promise<void> {
    const before = await readState(registration.userId);
    const provider = provisioner();
    await expect(registration.complete(now, provider, overrides)).rejects.toMatchObject({ code: "CONFLICT" });
    expect(provider).not.toHaveBeenCalled();
    expect(await readState(registration.userId)).toEqual(before);
  }

  async function expectReconciliation(
    registration: Awaited<ReturnType<typeof claimedRegistration>>, reason: string, authSubject: string | null,
  ): Promise<void> {
    const provider = provisioner();
    await expect(registration.complete(registration.afterLease, provider)).rejects.toBeInstanceOf(PatientActivationReconciliationError);
    // A later retry stays blocked and records nothing more.
    await expect(registration.complete(minutes(registration.afterLease, 1), provider)).rejects.toBeInstanceOf(PatientActivationReconciliationError);

    expect(provider).not.toHaveBeenCalled();
    const state = await readState(registration.userId);
    expect(state.user).toEqual({ status: UserStatus.PROVISIONED, authSubject });
    expect(state.activations).toMatchObject([{
      claimedAt: registration.claimedAt, claimExpiresAt: null, reconciliationRequiredAt: registration.afterLease, usedAt: null, revokedAt: null,
    }]);
    expect(state.transitions).toEqual([{
      action: RECONCILIATION_ACTION, resourceId: registration.activationId, metadata: { hospitalId: registration.hospitalId, reason },
    }]);
  }

  it("completes a fresh capability with one provider request", async () => {
    const registration = await claimedRegistration({ claimedAt: null, claimExpiresAt: null });
    const provider = provisioner();
    await expect(registration.complete(registration.duringLease, provider)).resolves.toMatchObject({ userId: registration.userId });

    expect(provider).toHaveBeenCalledOnce();
    const state = await readState(registration.userId);
    expect(state.user).toEqual({ status: UserStatus.ACTIVE, authSubject: expect.any(String) });
    expect(state.activations).toMatchObject([{ claimedAt: null, providerStartedAt: null, usedAt: registration.duringLease }]);
    expect(state.transitions.map(({ action }) => action)).toEqual(["self_registration.completed"]);
    expect(await prisma.legalAcceptance.count({ where: { userId: registration.userId, source: "SELF_REGISTRATION" } })).toBe(1);
  });

  it.each([
    ["before the provider request", false, false],
    ["during the provider request", true, false],
    ["after the provider mapping was written", true, true],
  ])("leaves an unexpired claim to its own attempt %s", async (_label, started, mapped) => {
    const registration = await claimedRegistration();
    if (started) {
      await prisma.patientActivation.update({ where: { id: registration.activationId }, data: { providerStartedAt: registration.claimedAt } });
    }
    if (mapped) await prisma.user.update({ where: { id: registration.userId }, data: { authSubject: randomUUID() } });
    await expectRefusedUnchanged(registration, registration.duringLease);
  });

  it("recovers an expired claim that never reached the provider and completes", async () => {
    const registration = await claimedRegistration();
    const provider = provisioner();
    await expect(registration.complete(registration.afterLease, provider)).resolves.toMatchObject({ userId: registration.userId });

    expect(provider).toHaveBeenCalledOnce();
    const state = await readState(registration.userId);
    expect(state.user).toEqual({ status: UserStatus.ACTIVE, authSubject: expect.any(String) });
    expect(state.activations).toMatchObject([{
      claimedAt: null, providerStartedAt: null, reconciliationRequiredAt: null, usedAt: registration.afterLease,
    }]);
    expect(state.transitions.filter(({ action }) => action === RELEASE_ACTION)).toEqual([{
      action: RELEASE_ACTION, resourceId: registration.activationId, metadata: { hospitalId: registration.hospitalId, reason: "expired_claim_lease" },
    }]);
    expect(state.transitions.filter(({ action }) => action === "self_registration.completed")).toHaveLength(1);
  });

  it("requires reconciliation for an expired claim whose provider request may have been sent", async () => {
    const registration = await claimedRegistration({ providerStartedAt: new Date() });
    await expectReconciliation(registration, "provider_ambiguous", null);
  });

  it("requires reconciliation, and keeps the identity, when the provider mapping already exists", async () => {
    const registration = await claimedRegistration({ providerStartedAt: new Date() });
    const authSubject = randomUUID();
    await prisma.user.update({ where: { id: registration.userId }, data: { authSubject } });
    await expectReconciliation(registration, "claim_has_local_auth_mapping", authSubject);
  });

  it("refuses a provider mapping that no claim of this activation explains", async () => {
    const registration = await claimedRegistration({ claimedAt: null, claimExpiresAt: null });
    await prisma.user.update({ where: { id: registration.userId }, data: { authSubject: randomUUID() } });
    await expectRefusedUnchanged(registration, registration.afterLease);
  });

  it("stays blocked by an existing reconciliation marker without another audit event", async () => {
    const registration = await claimedRegistration({ claimExpiresAt: null, reconciliationRequiredAt: new Date() });
    const before = await readState(registration.userId);
    const provider = provisioner();
    await expect(registration.complete(registration.afterLease, provider)).rejects.toBeInstanceOf(PatientActivationReconciliationError);
    expect(provider).not.toHaveBeenCalled();
    expect(await readState(registration.userId)).toEqual(before);
  });

  it.each(["claimed Patient activation", "Patient activation needing reconciliation", "workforce credential operation", "account recovery"])(
    "does not set aside another unresolved operation: %s",
    async (other) => {
      const registration = await claimedRegistration();
      const { userId, hospitalId, claimedAt } = registration;
      const common = { expiresAt: registration.afterToken, tokenHash: hashPatientActivationToken(randomUUID()) };
      if (other === "workforce credential operation") {
        await prisma.workforceActivation.create({ data: {
          ...common, userId, createdByUserId: userId, mode: WorkforceActivationMode.REMOTE,
          claimedAt, operationState: WorkforceActivationOperationState.PROVIDER_STARTED,
        } });
      } else if (other === "account recovery") {
        const relationshipId = registration.patientRelationshipIds[0];
        if (!relationshipId) throw new Error("Missing Patient relationship");
        await prisma.accountRecovery.create({ data: {
          ...common, targetUserId: userId, issuedByUserId: userId, hospitalId, patientHospitalRelationshipId: relationshipId, claimedAt,
          verificationMethod: "IN_PERSON_ID_CARD",
          operationState: WorkforceActivationOperationState.PROVIDER_STARTED,
        } });
      } else {
        await prisma.patientActivation.create({ data: {
          ...common, userId, createdByUserId: userId, hospitalId,
          ...(other === "claimed Patient activation" ? { claimedAt } : { reconciliationRequiredAt: claimedAt }),
        } });
      }
      await expectRefusedUnchanged(registration, registration.afterLease);
    },
  );

  // Without the refusal, these claims would be released, marked by the fence, or marked by the mapping.
  const resolvableClaims = [["clean", false, false], ["provider-started", true, false], ["mapped", true, true]] as const;

  async function resolvableClaim(started: boolean, mapped: boolean) {
    const registration = await claimedRegistration(started ? { providerStartedAt: new Date() } : {});
    if (mapped) await prisma.user.update({ where: { id: registration.userId }, data: { authSubject: randomUUID() } });
    return registration;
  }

  it.each(resolvableClaims)("does not resolve a %s expired claim for a wrong national ID", async (_label, started, mapped) => {
    const registration = await resolvableClaim(started, mapped);
    await expectRefusedUnchanged(registration, registration.afterLease, { nationalId: nationalIdFor(987_654_321) });
  });

  it.each(resolvableClaims)("does not revive an expired, unknown, used or revoked capability with a %s expired claim", async (_label, started, mapped) => {
    const registration = await resolvableClaim(started, mapped);
    await expectRefusedUnchanged(registration, registration.afterToken);
    await expectRefusedUnchanged(registration, registration.afterLease, { token: "unknown-self-registration-capability" });
    for (const field of ["usedAt", "revokedAt"] as const) {
      await prisma.patientActivation.update({ where: { id: registration.activationId }, data: { [field]: registration.duringLease } });
      await expectRefusedUnchanged(registration, registration.afterLease);
      await prisma.patientActivation.update({ where: { id: registration.activationId }, data: { [field]: null } });
    }
  });

  type Registration = Awaited<ReturnType<typeof claimedRegistration>>;
  const authorityChanges: [string, (registration: Registration) => Promise<unknown>][] = [
    ["the Hospital is suspended", ({ hospitalId }) =>
      prisma.hospital.update({ where: { id: hospitalId }, data: { status: HospitalStatus.SUSPENDED } })],
    ["the Hospital turned self-registration off", ({ hospitalId }) =>
      prisma.hospital.update({ where: { id: hospitalId }, data: { selfRegistrationEnabled: false } })],
    ["the care relationship ended", ({ userId, patientRelationshipIds }) =>
      prisma.patientHospitalRelationship.updateMany({
        where: { id: { in: patientRelationshipIds } }, data: { endedAt: new Date(), endedByUserId: userId, endReason: "integration fixture" },
      })],
    ["the User is suspended", ({ userId }) =>
      prisma.user.update({ where: { id: userId }, data: { status: UserStatus.SUSPENDED } })],
    ["the PATIENT role was removed", ({ userId }) =>
      prisma.userRole.deleteMany({ where: { userId, role: Role.PATIENT } })],
    ["the self-registration scope changed", async ({ userId, hospitalId }) => {
      await prisma.userRole.create({ data: { userId, role: Role.OSM } });
      await prisma.osmHospitalRelationship.create({ data: { userId, hospitalId, status: MembershipStatus.PROVISIONED } });
    }],
  ];

  it.each(authorityChanges)("does not resolve an expired claim after %s", async (_label, change) => {
    for (const [, started, mapped] of resolvableClaims) {
      const registration = await resolvableClaim(started, mapped);
      await change(registration);
      await expectRefusedUnchanged(registration, registration.afterLease);
    }
  });

  it("keeps the provider fence when the reconciliation audit cannot be written", async () => {
    const registration = await claimedRegistration({ providerStartedAt: new Date() });
    const before = await readState(registration.userId);
    const provider = provisioner();
    const failingAudit = new Proxy(prisma, {
      get(client, property) {
        if (property !== "$transaction") return Reflect.get(client, property);
        return (operation: (transaction: Prisma.TransactionClient) => Promise<unknown>, options?: object) =>
          client.$transaction((transaction) => operation(new Proxy(transaction, {
            get: (target, model) => model === "auditEvent"
              ? { create: async () => { throw new Error("audit storage unavailable"); } }
              : Reflect.get(target, model),
          })), options);
      },
    });

    await expect(registration.complete(registration.afterLease, provider, { database: failingAudit }))
      .rejects.toMatchObject({ code: "INFRASTRUCTURE" });
    expect(await readState(registration.userId)).toEqual(before);

    // The next attempt retries the whole transition; the provider is still never contacted.
    await expectReconciliation(registration, "provider_ambiguous", null);
    expect(provider).not.toHaveBeenCalled();
  });

  it("lets only one of two concurrent retries recover the same expired claim", async () => {
    const registration = await claimedRegistration();
    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => { release = resolve; });
    const provision = provisioner();
    const provider: Provider = vi.fn(async (input) => {
      await released;
      return provision(input);
    });
    const attempts = [registration.complete(registration.afterLease, provider), registration.complete(registration.afterLease, provider)];
    const settled = Promise.allSettled(attempts);

    try {
      // The winner is held inside the provider request, so the first attempt to settle is the loser.
      const loser = await Promise.race(attempts.map((attempt) => attempt.then(() => null, (error: unknown) => error)));
      expect(loser).toMatchObject({ code: "CONFLICT" });
    } finally {
      release();
      await settled;
    }

    expect((await settled).map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(provider).toHaveBeenCalledOnce();
    const state = await readState(registration.userId);
    expect(state.user.status).toBe(UserStatus.ACTIVE);
    expect(state.transitions.map(({ action }) => action).sort()).toEqual([RELEASE_ACTION, "self_registration.completed"].sort());
  });
});
