import {
  CaregiverAppointmentGrantStatus,
  CaregiverInvitationStatus,
  CaregiverResource,
  CaregiverResourceGrantStatus,
  CaregiverRelationshipStatus,
  HospitalStatus,
  IdentityAssurance,
  MembershipStatus,
  MembershipType,
  Role,
  UserStatus,
  UserTakeoverProviderState,
  WorkforceActivationMode,
  WorkforceActivationOperationState,
  WorkforceActivationPurpose,
  Prisma,
  type Hospital,
} from "@prisma/client";
import { AuthApiError } from "@supabase/supabase-js";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import { createActorContextStore, resolveActorAccessByAuthSubject } from "@/modules/auth/services/actor-context-service";
import { authenticateWithPassword } from "@/modules/auth/services/authentication-service";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import type { AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import { bindVerifiedAccountSession } from "@/modules/auth/services/verified-account-session";
import { createProviderResetLoginAlias } from "@/modules/auth/services/provider-login-alias";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import {
  CurrentPasswordRejectedError,
  PasswordChangeProviderNotStartedError,
  PasswordChangeProviderRejectedError,
  ProviderIdentityRejectedError,
} from "@/modules/account-security/adapters/supabase-account-security-provider";
import {
  completeMediatedPasswordReset,
  confirmLinePasswordRecoveryDelivery,
  getLinePasswordRecoveryAvailabilityByCapabilityId,
  getMediatedPasswordResetEligibility,
  getMediatedPasswordResetAvailability,
  issueMediatedPasswordReset,
  issueLinePasswordRecoveryCapability,
  listQuarantinedMediatedPasswordResets,
  reconcileMediatedPasswordReset,
  reconcilePlatformAdminBreakGlassPassword,
  recoverPlatformAdminPassword,
  searchMediatedPasswordResetHospitals,
  searchMediatedPasswordResetTargets,
} from "@/modules/account-security/services/mediated-password-reset-service";
import {
  changeAuthenticatedUserPassword,
  listUnresolvedPasswordChangeOperations,
  iterateUnresolvedPasswordChangeOperations,
  PASSWORD_CHANGE_RECONCILIATION_MIN_AGE_MS,
  PasswordChangeOutcomeUncertainError,
  PasswordChangeRecoveryPendingError,
  reconcileUnresolvedPasswordChange,
  type PasswordChangeSessionAuthority,
} from "@/modules/account-security/services/password-change-service";
import { createAuthAttemptThrottle } from "@/modules/auth/services/auth-attempt-throttle-service";
import { lockSuspectedTakeover } from "@/modules/user-management/services/user-takeover-service";
import { createLineSubjectFingerprint } from "@/modules/line/services/line-identity-fingerprint";
import type { LineFlexMessage, LinePushResult } from "@/modules/line/adapters/line-messaging-client";
import {
  completeLinePasswordRecoveryWithIdentityToken,
  LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE,
  LinePasswordRecoveryCompletionError,
  openLinePasswordRecovery,
  requestLinePasswordRecovery,
} from "@/modules/line/services/line-password-recovery-service";
import { LineFailure } from "@/modules/line/domain/line-errors";
import { consumePasswordResetNotice } from "@/modules/account-security/services/password-reset-notice-service";
import { provisionHospitalMember } from "@/modules/workforce/services/workforce-service";
import { ConflictError, ForbiddenError, InfrastructureError, NotFoundError, ValidationError } from "@/shared/errors/application-error";
import { signedInActor } from "../support/signed-in-actor";

const db = getPrisma();

/** One deterministic verified session per test User, registered like a real login (ADR-0040). */
function testSessionHash(userId: string): AccountSessionHash {
  return createHash("sha256").update("test-session:" + userId).digest("hex") as AccountSessionHash;
}

/** The exact-session authority for that session, with a provider logout that confirms (verified via SDK HTTP tests). */
function liveFor(userId: string, actor?: ActorContext): () => Promise<PasswordChangeSessionAuthority> {
  if (actor) bindVerifiedAccountSession(actor, testSessionHash(userId));
  return async () => {
    const sessionHash = testSessionHash(userId);
    await getPrisma().accountSession.createMany({ data: [{ userId, sessionHash }], skipDuplicates: true });
    return { userId, sessionHash, signOutProviderSessions: async () => "CONFIRMED" as const };
  };
}

const now = new Date("2026-10-22T03:00:00.000Z");
let sequence = 51_000;

function nationalIdFor(value: number): string {
  const firstTwelve = "3" + String(value).padStart(11, "0");
  const sum = Array.from(firstTwelve, Number).reduce((total, digit, index) => total + digit * (13 - index), 0);
  return firstTwelve + String((11 - (sum % 11)) % 10);
}

async function clearDatabase(): Promise<void> {
  await db.providerIdentityCleanup.deleteMany();
  await db.userTakeoverLock.deleteMany();
  await db.linePasswordRecoveryCapability.deleteMany();
  await db.lineAccountBinding.deleteMany();
  await db.auditEvent.deleteMany();
  await db.authenticationAttemptThrottleBucket.deleteMany();
  await db.accountRecovery.deleteMany();
  await db.caregiverAppointmentGrant.deleteMany();
  await db.caregiverResourceGrant.deleteMany();
  await db.caregiverRelationship.deleteMany();
  await db.caregiverInvitation.deleteMany();
  await db.patientHospitalHealthHistory.deleteMany();
  await db.patientHospitalRelationship.deleteMany();
  await db.patientProfile.deleteMany();
  await db.workforceActivation.deleteMany();
  await db.osmHospitalRelationship.deleteMany();
  await db.hospitalMembership.deleteMany();
  await db.userRole.deleteMany();
  await db.$transaction([
    db.$executeRaw`SELECT set_config('demi.service_area_purge', 'demo-reset', true)`,
    db.hospitalServiceArea.deleteMany(),
  ]);
  await db.hospitalServiceAreaEligibility.deleteMany();
  await db.accountSessionBoundary.deleteMany();
  await db.accountSession.deleteMany();
  await db.accountSession.deleteMany();
  await db.user.deleteMany();
  await db.hospital.deleteMany();
  await db.person.deleteMany();
}

async function createHospital(): Promise<Hospital> {
  sequence += 1;
  return db.hospital.create({
    data: { hospitalCode: "REC1-" + sequence, name: "โรงพยาบาล REC-1 " + sequence, status: HospitalStatus.ACTIVE },
  });
}

async function createIdentity(input: { nationalId?: string; role?: Role; name?: string }): Promise<{ userId: string; personId: string; authSubject: string; nationalId: string }> {
  const nationalId = input.nationalId ?? nationalIdFor(++sequence);
  const person = await db.person.create({
    data: {
      identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: nationalId }),
      givenName: input.name ?? "ผู้ใช้",
      familyName: "REC-" + sequence,
    },
    select: { id: true },
  });
  const authSubject = randomUUID();
  const user = await db.user.create({
    data: {
      personId: person.id,
      status: UserStatus.ACTIVE,
      authSubject,
      ...(input.role ? { roles: { create: [{ role: input.role }] } } : {}),
    },
    select: { id: true },
  });
  return { userId: user.id, personId: person.id, authSubject, nationalId };
}

async function createOwner(hospitalId: string): Promise<ActorContext> {
  const identity = await createIdentity({ role: Role.HOSPITAL, name: "เจ้าของ" });
  await db.hospitalMembership.create({
    data: { userId: identity.userId, hospitalId, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
  });
  return await signedInActor({
    userId: identity.userId,
    personId: identity.personId,
    roles: [Role.HOSPITAL],
    hospitalMemberships: [{ hospitalId, membershipType: MembershipType.OWNER, profession: null, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }],
    osmHospitalRelationships: [],
  });
}

async function createAdmin(): Promise<ActorContext> {
  const identity = await createIdentity({ role: Role.ADMIN, name: "ผู้ดูแลระบบ" });
  return await signedInActor({ userId: identity.userId, personId: identity.personId, roles: [Role.ADMIN], hospitalMemberships: [], osmHospitalRelationships: [] });
}

async function createTarget(kind: "staff" | "osm" | "patient", hospitalId: string): Promise<{
  userId: string; personId: string; authSubject: string; nationalId: string; relationshipId: string; patientProfileId: string | null;
}> {
  const identity = await createIdentity({ role: kind === "staff" ? Role.HOSPITAL : kind === "osm" ? Role.OSM : Role.PATIENT });
  if (kind === "staff") {
    const relationship = await db.hospitalMembership.create({ data: { userId: identity.userId, hospitalId, membershipType: MembershipType.MEMBER, status: MembershipStatus.ACTIVE } });
    return { ...identity, relationshipId: relationship.id, patientProfileId: null };
  }
  if (kind === "osm") {
    const relationship = await db.osmHospitalRelationship.create({ data: { userId: identity.userId, hospitalId, status: MembershipStatus.ACTIVE } });
    return { ...identity, relationshipId: relationship.id, patientProfileId: null };
  }
  const profile = await db.patientProfile.create({ data: { personId: identity.personId } });
  const relationship = await db.patientHospitalRelationship.create({ data: { patientProfileId: profile.id, hospitalId, hospitalNumber: "HN-" + sequence } });
  return { ...identity, relationshipId: relationship.id, patientProfileId: profile.id };
}

function fakeProvider() {
  const replacementSubject = randomUUID();
  const createReplacementIdentity = vi.fn(async ({ userId, resetId }: { userId: string; resetId: string }) => ({
    authSubject: replacementSubject,
    providerLoginAlias: createProviderResetLoginAlias(userId, resetId),
  }));
  const deleteProviderIdentity = vi.fn(async () => undefined);
  const sendLineMessage = vi.fn(async () => ({ kind: "ACCEPTED" }));
  return { replacementSubject, createReplacementIdentity, deleteProviderIdentity, sendLineMessage };
}

function issueInput(kind: "staff" | "osm" | "patient", hospitalId: string, relationshipId: string, mode: "IN_PERSON" | "ONLINE" = "IN_PERSON") {
  return { targetKind: kind, hospitalId, relationshipId, mode };
}

async function createCaregiverTarget(hospitalIds: string[]): Promise<{ userId: string; personId: string; authSubject: string; nationalId: string }> {
  const caregiver = await createIdentity({ role: Role.CAREGIVER, name: "ผู้ดูแล REC-2A" });
  for (const hospitalId of hospitalIds) {
    const patient = await createTarget("patient", hospitalId);
    const patientProfileId = patient.patientProfileId;
    if (!patientProfileId) throw new Error("Expected a patient profile for caregiver evidence");
    const invitation = await db.caregiverInvitation.create({
      data: {
        patientProfileId,
        caregiverUserId: caregiver.userId,
        caregiverPersonId: caregiver.personId,
        issuedByUserId: patient.userId,
        tokenHash: randomUUID().replace(/-/gu, "").padEnd(64, "1"),
        issuedAt: now,
        expiresAt: new Date(now.getTime() + 24 * 60 * 60_000),
        status: CaregiverInvitationStatus.ACCEPTED,
        acceptedAt: now,
      },
    });
    const relationship = await db.caregiverRelationship.create({
      data: {
        patientProfileId,
        caregiverUserId: caregiver.userId,
        sourceInvitationId: invitation.id,
        status: CaregiverRelationshipStatus.REVOKED,
        activatedAt: now,
        revokedAt: now,
        revokedByUserId: patient.userId,
      },
    });
    const grant = {
      caregiverRelationshipId: relationship.id,
      patientProfileId,
      patientPersonId: patient.personId,
      caregiverUserId: caregiver.userId,
      caregiverPersonId: caregiver.personId,
      proposedByUserId: patient.userId,
      proposedAt: now,
      acceptedByUserId: caregiver.userId,
      acceptedAt: now,
      revokedAt: now,
      revokedByUserId: patient.userId,
    };
    await db.caregiverAppointmentGrant.create({
      data: {
        ...grant,
        patientHospitalRelationshipId: patient.relationshipId,
        contractVersion: "REC-2A-test",
        status: CaregiverAppointmentGrantStatus.REVOKED,
      },
    });
    await db.caregiverResourceGrant.create({
      data: {
        ...grant,
        resource: CaregiverResource.PROFILE_SUMMARY,
        contractVersion: "REC-2A-test",
        status: CaregiverResourceGrantStatus.REVOKED,
      },
    });
  }
  return caregiver;
}

async function createLineRecoveryTarget(role?: Role): Promise<{
  userId: string;
  personId: string;
  authSubject: string;
  nationalId: string;
  lineUserId: string;
  bindingId: string;
}> {
  const identity = await createIdentity({ ...(role ? { role } : {}) });
  const lineUserId = `U${randomUUID().replaceAll("-", "").slice(0, 32)}`;
  const fingerprint = createLineSubjectFingerprint(lineUserId);
  const binding = await db.lineAccountBinding.create({
    data: {
      userId: identity.userId,
      lineUserId,
      lineSubjectFingerprint: fingerprint.fingerprint,
      lineSubjectFingerprintKeyId: fingerprint.keyId,
    },
    select: { id: true },
  });
  return { ...identity, lineUserId, bindingId: binding.id };
}

function lineRecoveryDependencies(lineUserId: string) {
  const provider = fakeProvider();
  const sendPush = vi.fn(async (lineUserId: string, message: string, retryKey: string): Promise<LinePushResult> => {
    void lineUserId;
    void message;
    void retryKey;
    return { kind: "ACCEPTED" };
  });
  const attemptThrottle = {
    isBlocked: vi.fn(async () => false),
    recordFailure: vi.fn(async () => undefined),
  };
  const verifyIdentity = vi.fn(async (idToken: string) => {
    if (idToken === "wrong-audience-line-token" || idToken === "expired-line-token") throw new LineFailure("LINE_TOKEN_INVALID_OR_EXPIRED");
    return {
      subject: idToken === "other-line-account-token" ? `U${"f".repeat(32)}` : lineUserId,
      verifiedAt: now,
      expiresAt: new Date(now.getTime() + 60_000),
    };
  });
  return {
    ...provider,
    lineLiffId: "1234567890-AbCdEf",
    database: db,
    now: () => now,
    attemptThrottle,
    verifyIdentity,
    sendPush,
    flexMessages: false,
  };
}

function latestLineCapabilityId(dependencies: ReturnType<typeof lineRecoveryDependencies>): string {
  const message = dependencies.sendPush.mock.calls[dependencies.sendPush.mock.calls.length - 1]?.[1];
  const match = typeof message === "string" ? /[?&]capability=([0-9a-f-]{36})/u.exec(message) : null;
  if (!match?.[1]) throw new Error("Recovery push did not include a capability locator");
  return match[1];
}

function lineRecoveryToken(sequence: number, lineUserId: string): string {
  return createHash("sha256").update(`${lineUserId}:${sequence}`, "utf8").digest("base64url");
}

describe("REC-1 owner/admin-mediated password reset PostgreSQL workflows", () => {
  it("traverses every unresolved operation across batches when earlier fences are released", async () => {
    const people = Array.from({ length: 205 }, () => ({ id: randomUUID(), identityKeyHash: randomUUID() }));
    await db.person.createMany({ data: people });
    const users = people.map((person) => ({
      id: randomUUID(), personId: person.id, status: UserStatus.ACTIVE,
      passwordChangeOperationId: randomUUID(), passwordChangeStartedAt: now,
    }));
    await db.user.createMany({ data: users });
    const seen: string[] = [];
    const operationIds: string[] = [];
    for await (const operation of iterateUnresolvedPasswordChangeOperations({ database: db })) {
      seen.push(operation.userId);
      operationIds.push(operation.operationId);
      if (seen.length % 100 === 0) {
        // Another worker releases fences on the already-read page. Offset pagination would skip the next page.
        await db.user.updateMany({ where: { id: { in: seen } }, data: { passwordChangeOperationId: null, passwordChangeStartedAt: null } });
      }
    }
    expect(seen).toEqual(users.map(({ id }) => id).sort());
    expect(new Set(seen).size).toBe(205);
    expect(operationIds.sort()).toEqual(users.map(({ passwordChangeOperationId }) => passwordChangeOperationId).sort());
    await db.user.updateMany({ where: { id: { in: seen } }, data: { passwordChangeOperationId: null, passwordChangeStartedAt: null } });
    const empty = [];
    for await (const operation of iterateUnresolvedPasswordChangeOperations({ database: db })) empty.push(operation);
    expect(empty).toEqual([]);
  });

  beforeAll(async () => {
    await db.$connect();
    await clearDatabase();
  });
  // Pin plain-text LINE messages so a developer .env cannot switch these workflows to Flex cards; Flex delivery is
  // covered explicitly below.
  beforeEach(() => {
    vi.stubEnv("DEMI_LINE_FLEX_MESSAGES_ENABLED", "false");
  });
  afterEach(() => vi.unstubAllEnvs());
  afterEach(clearDatabase);
  afterAll(async () => { await db.$disconnect(); });

  it.each([
    ["staff", "IN_PERSON"], ["staff", "ONLINE"],
    ["osm", "IN_PERSON"], ["osm", "ONLINE"],
    ["patient", "IN_PERSON"], ["patient", "ONLINE"],
  ] as const)("OWNER resets an eligible %s account in %s mode and replaces the canonical provider identity", async (kind, mode) => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget(kind, hospital.id);
    const provider = fakeProvider();
    const issued = await issueMediatedPasswordReset(owner, issueInput(kind, hospital.id, target.relationshipId, mode), {
      database: db,
      now: () => now,
    });

    expect(issued.expiresAt.getTime()).toBe(now.getTime() + (mode === "IN_PERSON" ? 15 * 60_000 : 24 * 60 * 60_000));
    const storedMethods = [
      ...await db.workforceActivation.findMany({ where: { id: issued.resetId }, select: { verificationMethod: true } }),
      ...await db.accountRecovery.findMany({ where: { id: issued.resetId }, select: { verificationMethod: true } }),
    ];
    expect(storedMethods).toEqual([{ verificationMethod: "NOT_RECORDED" }]);
    const issuedAudit = await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_reset.issued", resourceId: target.userId } });
    expect(issuedAudit.metadata).toMatchObject({ mode, verificationMethod: "NOT_RECORDED", outcome: "ISSUED" });
    await completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, ...provider });

    expect(await db.user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({
      authSubject: provider.replacementSubject,
      providerLoginAlias: target.userId + "." + issued.resetId + "@auth.demi.internal",
      status: UserStatus.ACTIVE,
    });
    expect(provider.createReplacementIdentity).toHaveBeenCalledOnce();
    expect(provider.createReplacementIdentity).toHaveBeenCalledWith({
      userId: target.userId,
      resetId: issued.resetId,
      authSubject: target.authSubject,
      newPassword: "new-password-for-rec1",
    });
    expect(provider.deleteProviderIdentity).toHaveBeenCalledWith(target.authSubject);
    expect(await db.workforceActivation.count({ where: { userId: target.userId, purpose: "RESET", usedAt: { not: null } } }) +
      await db.accountRecovery.count({ where: { targetUserId: target.userId, completedAt: { not: null } } })).toBe(1);
    const audit = await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_reset.completed", resourceId: target.userId } });
    expect(audit).toMatchObject({ actorUserId: null, metadata: { issuerUserId: owner.userId, mode, verificationMethod: "NOT_RECORDED", outcome: "COMPLETED" } });
    expect(await db.providerIdentityCleanup.findUniqueOrThrow({ where: { authSubject: target.authSubject } })).toMatchObject({ completedAt: now });
    expect(JSON.stringify(audit.metadata)).not.toContain(target.nationalId);
  });

  it("requires ADMIN for self, OWNER, ADMIN, multi-hospital, and caregiver targets; ADMIN may reset out-of-scope accounts but never self", async () => {
    const hospital = await createHospital();
    const otherHospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const ownerTarget = await createIdentity({ role: Role.HOSPITAL });
    const ownerMembership = await db.hospitalMembership.create({ data: { userId: ownerTarget.userId, hospitalId: hospital.id, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE } });
    const adminTarget = await createTarget("staff", hospital.id);
    await db.userRole.create({ data: { userId: adminTarget.userId, role: Role.ADMIN } });
    const multiHospitalTarget = await createTarget("staff", hospital.id);
    await db.hospitalMembership.create({ data: { userId: multiHospitalTarget.userId, hospitalId: otherHospital.id, membershipType: MembershipType.MEMBER, status: MembershipStatus.ENDED } });
    const caregiverTarget = await createTarget("patient", hospital.id);
    const caregiverPatientProfileId = caregiverTarget.patientProfileId;
    if (!caregiverPatientProfileId) throw new Error("Expected patient profile");
    const caregiverPatient = await createTarget("patient", hospital.id);
    await db.user.update({ where: { id: caregiverPatient.userId }, data: { identityAssurance: IdentityAssurance.CAREGIVER_INVITATION } });
    const caregiver = { userId: caregiverPatient.userId, personId: caregiverPatient.personId };
    const caregiverInvitation = await db.caregiverInvitation.create({
      data: {
        patientProfileId: caregiverPatientProfileId,
        caregiverUserId: caregiver.userId,
        caregiverPersonId: caregiver.personId,
        issuedByUserId: owner.userId,
        tokenHash: randomUUID().replace(/-/gu, "").padEnd(64, "1"),
        issuedAt: now,
        expiresAt: new Date(now.getTime() + 24 * 60 * 60_000),
        status: CaregiverInvitationStatus.ACCEPTED,
        acceptedAt: now,
        createdAt: now,
        updatedAt: now,
      },
    });
    const caregiverRelationship = await db.caregiverRelationship.create({
      data: {
        patientProfileId: caregiverPatientProfileId,
        caregiverUserId: caregiver.userId,
        sourceInvitationId: caregiverInvitation.id,
        status: CaregiverRelationshipStatus.ACTIVE,
        activatedAt: now,
      },
    });
    await db.caregiverAppointmentGrant.create({
      data: {
        caregiverRelationshipId: caregiverRelationship.id,
        patientProfileId: caregiverPatientProfileId,
        patientPersonId: caregiverTarget.personId,
        caregiverUserId: caregiver.userId,
        caregiverPersonId: caregiver.personId,
        patientHospitalRelationshipId: caregiverTarget.relationshipId,
        contractVersion: "REC-1-test",
        status: CaregiverAppointmentGrantStatus.ACTIVE,
        proposedByUserId: caregiverTarget.userId,
        proposedAt: now,
        acceptedByUserId: caregiver.userId,
        acceptedAt: now,
      },
    });
    const selfMembership = await db.hospitalMembership.findFirstOrThrow({ where: { userId: owner.userId, hospitalId: hospital.id } });
    const admin = await createAdmin();
    const adminTargetCandidates = await searchMediatedPasswordResetTargets(admin, { nationalId: adminTarget.nationalId }, db);
    expect(adminTargetCandidates).toEqual([
      expect.objectContaining({ userId: adminTarget.userId, targetKind: "platform_admin", hospitalId: null, relationshipId: null }),
    ]);
    const invalidTargets = [
      issueInput("staff", hospital.id, selfMembership.id),
      issueInput("staff", hospital.id, adminTarget.relationshipId),
      issueInput("staff", hospital.id, multiHospitalTarget.relationshipId),
      issueInput("patient", hospital.id, caregiverPatient.relationshipId),
    ];
    for (const input of invalidTargets) {
      await expect(issueMediatedPasswordReset(owner, input, { database: db, now: () => now })).rejects.toBeInstanceOf(ForbiddenError);
    }
    await expect(issueMediatedPasswordReset(owner, { ...invalidTargets[0], verificationMethod: "IN_PERSON_ID_CARD" }, { database: db, now: () => now })).rejects.toBeInstanceOf(ValidationError);

    // A single-Hospital patient who HAS caregivers stays OWNER-eligible; only acting as a caregiver requires ADMIN.
    const patientWithCaregiverProvider = fakeProvider();
    const patientWithCaregiverReset = await issueMediatedPasswordReset(owner, issueInput("patient", hospital.id, caregiverTarget.relationshipId), { database: db, now: () => now });
    await completeMediatedPasswordReset({
      token: patientWithCaregiverReset.token,
      nationalId: caregiverTarget.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, ...patientWithCaregiverProvider });
    expect(await db.user.findUniqueOrThrow({ where: { id: caregiverTarget.userId } })).toMatchObject({ authSubject: patientWithCaregiverProvider.replacementSubject });

    const adminIssued = await issueMediatedPasswordReset(admin, issueInput("staff", hospital.id, multiHospitalTarget.relationshipId, "ONLINE"), { database: db, now: () => now });
    await expect(issueMediatedPasswordReset(admin, issueInput("staff", hospital.id, ownerMembership.id), { database: db, now: () => now })).resolves.toMatchObject({ mode: "IN_PERSON" });
    await expect(issueMediatedPasswordReset(admin, issueInput("staff", hospital.id, adminTarget.relationshipId), { database: db, now: () => now })).rejects.toBeInstanceOf(ForbiddenError);
    const adminSelfMembership = await db.hospitalMembership.create({ data: { userId: admin.userId, hospitalId: hospital.id, membershipType: MembershipType.MEMBER, status: MembershipStatus.ACTIVE } });
    await expect(issueMediatedPasswordReset(admin, issueInput("staff", hospital.id, adminSelfMembership.id), { database: db, now: () => now })).rejects.toBeInstanceOf(ForbiddenError);

    const platformAdminTarget = await createIdentity({ role: Role.ADMIN, name: "บัญชีผู้ดูแลที่ไม่มีความสัมพันธ์โรงพยาบาล" });
    const platformAdminProvider = fakeProvider();
    const platformAdminReset = await issueMediatedPasswordReset(admin, {
      targetKind: "platform_admin",
      targetUserId: platformAdminTarget.userId,
      hospitalId: null,
      relationshipId: null,
      mode: "ONLINE",
    }, { database: db, now: () => now });
    await completeMediatedPasswordReset({
      token: platformAdminReset.token,
      nationalId: platformAdminTarget.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, ...platformAdminProvider });
    expect(await db.user.findUniqueOrThrow({ where: { id: platformAdminTarget.userId } })).toMatchObject({ authSubject: platformAdminProvider.replacementSubject, status: UserStatus.ACTIVE });

    const caregiverPatientRelationship = await db.patientHospitalRelationship.findUniqueOrThrow({
      where: { id: caregiverPatient.relationshipId }, select: { updatedAt: true },
    });
    await lockSuspectedTakeover(owner, {
      kind: "patient",
      relationshipId: caregiverPatient.relationshipId,
      targetHospitalId: hospital.id,
      expectedUpdatedAt: caregiverPatientRelationship.updatedAt.toISOString(),
      confirmation: "สงสัยว่ามีผู้อื่นใช้บัญชีนี้",
    }, { database: db, now: () => now, revokeProviderSessions: async () => "CONFIRMED" });
    const caregiverResetProvider = fakeProvider();
    const previousCaregiverSubject = caregiverPatient.authSubject;
    const caregiverReset = await issueMediatedPasswordReset(admin, issueInput("patient", hospital.id, caregiverPatient.relationshipId), { database: db, now: () => now });
    await completeMediatedPasswordReset({
      token: caregiverReset.token,
      nationalId: caregiverPatient.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, ...caregiverResetProvider });
    expect(await db.user.findUniqueOrThrow({ where: { id: caregiverPatient.userId } })).toMatchObject({
      status: UserStatus.ACTIVE,
      identityAssurance: IdentityAssurance.HOSPITAL_PROOFED,
      authSubject: caregiverResetProvider.replacementSubject,
    });
    expect(caregiverResetProvider.deleteProviderIdentity).toHaveBeenCalledWith(previousCaregiverSubject);
    expect(await createActorContextStore(db).findUserByAuthSubject(previousCaregiverSubject)).toBeNull();
    expect(await createActorContextStore(db).findUserByAuthSubject(caregiverResetProvider.replacementSubject)).not.toBeNull();
    const replacementLoginProvider = {
      signInWithPassword: vi.fn(async ({ password }: { email: string; password: string }) => password === "new-password-for-rec1"
        ? { data: { user: { id: caregiverResetProvider.replacementSubject } }, error: null }
        : { data: { user: null }, error: new AuthApiError("Invalid login credentials", 400, "invalid_credentials") }),
      getUser: vi.fn(async () => ({ data: { user: { id: caregiverResetProvider.replacementSubject } }, error: null, authorizeSession: async () => "ALLOWED" as const })),
      signOut: vi.fn(async () => ({ error: null })),
    };
    await expect(authenticateWithPassword({ nationalId: caregiverPatient.nationalId, password: "new-password-for-rec1" }, {
      provider: replacementLoginProvider,
      actorStore: createActorContextStore(db),
    })).resolves.toMatchObject({ status: "AUTHORIZED", actor: { userId: caregiverPatient.userId } });
    await expect(authenticateWithPassword({ nationalId: caregiverPatient.nationalId, password: "caregiver-test-password-2026" }, {
      provider: replacementLoginProvider,
      actorStore: createActorContextStore(db),
    })).resolves.toEqual({ status: "INVALID_CREDENTIALS" });
    expect(await db.caregiverRelationship.findUniqueOrThrow({ where: { id: caregiverRelationship.id }, select: { status: true } }))
      .toEqual({ status: CaregiverRelationshipStatus.ACTIVE });
    expect(await db.caregiverAppointmentGrant.findFirstOrThrow({ where: { caregiverUserId: caregiverPatient.userId }, select: { status: true } }))
      .toEqual({ status: CaregiverAppointmentGrantStatus.ACTIVE });
    expect(adminIssued.mode).toBe("ONLINE");
  });

  it("revokes the online link after five wrong national IDs", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget("patient", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("patient", hospital.id, target.relationshipId, "ONLINE"), { database: db, now: () => now });
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await expect(completeMediatedPasswordReset({
        token: issued.token,
        nationalId: nationalIdFor(90_000 + attempt),
        newPassword: "new-password-for-rec1",
        passwordConfirmation: "new-password-for-rec1",
      }, { database: db, now: () => now })).rejects.toBeInstanceOf(ForbiddenError);
    }
    const record = await db.accountRecovery.findUniqueOrThrow({ where: { id: issued.resetId } });
    expect(record).toMatchObject({ failedVerificationCount: 5, claimedAt: null });
    expect(record.revokedAt).toEqual(now);
    const identityChecks = await db.auditEvent.findMany({ where: { action: "account.password_reset.identity_check", resourceId: target.userId } });
    expect(identityChecks).toHaveLength(5);
    for (const event of identityChecks) {
      expect(event).toMatchObject({ actorUserId: null, metadata: { issuerUserId: owner.userId } });
    }
  });

  it("binds the patient scope and expires online links at 24 hours", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget("patient", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("patient", hospital.id, target.relationshipId, "ONLINE"), { database: db, now: () => now });
    expect(await db.accountRecovery.findUniqueOrThrow({ where: { id: issued.resetId } })).toMatchObject({ hospitalId: hospital.id });
    expect(await getMediatedPasswordResetAvailability(issued.token, { database: db, now: () => now })).toMatchObject({ mode: "ONLINE", expiresAt: issued.expiresAt });
    await expect(getMediatedPasswordResetAvailability(issued.token, {
      database: db,
      now: () => new Date(now.getTime() + 24 * 60 * 60_000),
    })).rejects.toBeInstanceOf(NotFoundError);
  });

  it("searches by the HMAC National ID index and audits without persisting the ID or hash", async () => {
    const hospital = await createHospital();
    const admin = await createAdmin();
    const target = await createTarget("staff", hospital.id);
    const candidates = await searchMediatedPasswordResetTargets(admin, { nationalId: target.nationalId }, db);
    expect(candidates).toContainEqual(expect.objectContaining({ userId: target.userId, relationshipId: target.relationshipId, hospitalId: hospital.id }));
    const audit = await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_reset.admin_search", actorUserId: admin.userId } });
    expect(audit.metadata).toMatchObject({ outcome: "MATCH", candidateCount: 1 });
    expect(JSON.stringify(audit.metadata)).not.toContain(target.nationalId);
    expect(JSON.stringify(audit.metadata)).not.toContain(hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: target.nationalId }));
    const owner = await createOwner(hospital.id);
    await expect(searchMediatedPasswordResetTargets(owner, { nationalId: target.nationalId }, db)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("recovers a peer ADMIN by its custom login identifier without treating that identifier as identity proof", async () => {
    const hospital = await createHospital();
    await createHospital();
    const issuer = await createAdmin();
    const customIdentifier = "demi-admin.custom-01";
    const peer = await createIdentity({ nationalId: customIdentifier, role: Role.ADMIN, name: "ผู้ดูแลระบบตัวระบุพิเศษ" });

    const candidates = await searchMediatedPasswordResetTargets(issuer, { nationalId: customIdentifier }, db);
    expect(candidates).toHaveLength(1);
    expect(candidates[0]).toMatchObject({ userId: peer.userId, targetKind: "platform_admin", hospitalId: null, hospitalName: null });

    const selfReset = issueMediatedPasswordReset(issuer, {
      targetKind: "platform_admin",
      targetUserId: issuer.userId,
      hospitalId: null,
      relationshipId: null,
      mode: "ONLINE",
    }, { database: db, now: () => now });
    await expect(selfReset).rejects.toBeInstanceOf(ForbiddenError);

    const owner = await createOwner(hospital.id);
    await expect(searchMediatedPasswordResetTargets(owner, { nationalId: customIdentifier }, db, { hospitalId: hospital.id }))
      .rejects.toBeInstanceOf(ValidationError);
    await expect(searchMediatedPasswordResetTargets(owner, { nationalId: customIdentifier }, db))
      .rejects.toBeInstanceOf(ForbiddenError);

    const reset = await issueMediatedPasswordReset(issuer, {
      targetKind: "platform_admin",
      targetUserId: peer.userId,
      hospitalId: null,
      relationshipId: null,
      mode: "ONLINE",
    }, { database: db, now: () => now });
    await expect(getMediatedPasswordResetAvailability(reset.token, { database: db, now: () => now }))
      .resolves.toMatchObject({ confirmationKind: "PLATFORM_ADMIN_IDENTIFIER" });

    const provider = fakeProvider();
    const completion = {
      token: reset.token,
      platformAdminIdentifier: customIdentifier,
      newPassword: "new-password-for-custom-admin",
      passwordConfirmation: "new-password-for-custom-admin",
    };
    const attemptThrottle = {
      isBlocked: vi.fn(async () => false),
      recordFailure: vi.fn(async () => undefined),
    };
    await expect(completeMediatedPasswordReset({ ...completion, platformAdminIdentifier: "demi-admin.wrong" }, {
      database: db,
      now: () => now,
      attemptThrottle,
      ...provider,
    })).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: reset.resetId } }))
      .toMatchObject({ failedVerificationCount: 1, claimedAt: null });
    expect(attemptThrottle.recordFailure).toHaveBeenCalledWith(expect.objectContaining({ scope: "RECOVERY_IDENTITY" }));
    expect(JSON.stringify(attemptThrottle.recordFailure.mock.calls)).not.toContain("demi-admin.wrong");
    expect(provider.createReplacementIdentity).not.toHaveBeenCalled();

    await completeMediatedPasswordReset(completion, { database: db, now: () => now, ...provider });
    expect(await db.user.findUniqueOrThrow({ where: { id: peer.userId } }))
      .toMatchObject({ authSubject: provider.replacementSubject, status: UserStatus.ACTIVE });
    expect(provider.deleteProviderIdentity).toHaveBeenCalledWith(peer.authSubject);

    const identityHash = hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: customIdentifier });
    const relatedAudits = await db.auditEvent.findMany({
      where: { OR: [{ actorUserId: issuer.userId }, { resourceId: peer.userId }] },
      select: { metadata: true },
    });
    expect(JSON.stringify(relatedAudits)).not.toContain(customIdentifier);
    expect(JSON.stringify(relatedAudits)).not.toContain(identityHash);
  });

  it("keeps bounded custom identifiers from resolving ordinary users through the Platform ADMIN search", async () => {
    const hospital = await createHospital();
    const admin = await createAdmin();
    const ordinary = await createIdentity({ nationalId: "ordinary.login.custom-01", role: Role.HOSPITAL, name: "บัญชีทั่วไป" });
    await db.hospitalMembership.create({
      data: { userId: ordinary.userId, hospitalId: hospital.id, membershipType: MembershipType.MEMBER, status: MembershipStatus.ACTIVE },
    });

    await expect(searchMediatedPasswordResetTargets(admin, { nationalId: "ordinary.login.custom-01" }, db)).resolves.toEqual([]);

    const audit = await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_reset.admin_search", actorUserId: admin.userId } });
    expect(audit.metadata).toMatchObject({ outcome: "NO_MATCH", candidateCount: 0 });
    expect(JSON.stringify(audit.metadata)).not.toContain("ordinary.login.custom-01");
  });

  it("does not offer self-reset or a suspended account without a takeover lock in the ADMIN search", async () => {
    const adminIdentity = await createIdentity({ role: Role.ADMIN, name: "ผู้ดูแลระบบ" });
    const admin: ActorContext = {
      userId: adminIdentity.userId,
      personId: adminIdentity.personId,
      roles: [Role.ADMIN],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    };
    const hospital = await createHospital();
    const suspendedTarget = await createTarget("staff", hospital.id);
    await db.user.update({ where: { id: suspendedTarget.userId }, data: { status: UserStatus.SUSPENDED } });

    await expect(searchMediatedPasswordResetTargets(admin, { nationalId: adminIdentity.nationalId }, db)).resolves.toEqual([]);
    await expect(searchMediatedPasswordResetTargets(admin, { nationalId: suspendedTarget.nationalId }, db)).resolves.toEqual([]);
  });

  it("rechecks the owner's full historical Hospital scope when an online reset is completed", async () => {
    const hospital = await createHospital();
    const otherHospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget("patient", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("patient", hospital.id, target.relationshipId, "ONLINE"), { database: db, now: () => now });
    const patientProfileId = target.patientProfileId;
    if (!patientProfileId) throw new Error("Expected patient profile");
    await db.patientHospitalRelationship.create({ data: { patientProfileId, hospitalId: otherHospital.id, hospitalNumber: "HN-" + sequence + "-OTHER" } });
    const provider = fakeProvider();
    await expect(completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, ...provider })).rejects.toBeInstanceOf(ForbiddenError);
    expect(provider.createReplacementIdentity).not.toHaveBeenCalled();
    expect(await db.accountRecovery.findUniqueOrThrow({ where: { id: issued.resetId } })).toMatchObject({ claimedAt: null });
  });

  it("allows only one of two concurrent completion attempts to create a credential", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget("staff", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, target.relationshipId, "ONLINE"), { database: db, now: () => now });
    const provider = fakeProvider();
    const input = { token: issued.token, nationalId: target.nationalId, newPassword: "new-password-for-rec1", passwordConfirmation: "new-password-for-rec1" };
    const results = await Promise.allSettled([
      completeMediatedPasswordReset(input, { database: db, now: () => now, ...provider }),
      completeMediatedPasswordReset(input, { database: db, now: () => now, ...provider }),
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(provider.createReplacementIdentity).toHaveBeenCalledOnce();
    expect(provider.deleteProviderIdentity).toHaveBeenCalledOnce();
  });

  it("keeps an ambiguous provider response quarantined", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget("staff", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, target.relationshipId), { database: db, now: () => now });
    const createReplacementIdentity = vi.fn(async () => { throw new Error("provider outcome unknown"); });
    await expect(completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, createReplacementIdentity })).rejects.toBeInstanceOf(InfrastructureError);
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: issued.resetId } })).toMatchObject({
      operationState: WorkforceActivationOperationState.RECONCILIATION_REQUIRED,
      reconciliationRequiredAt: now,
    });
    expect(await createActorContextStore(db).findUserById(target.userId)).toBeNull();
  });

  it("lists and reconciles a quarantined Platform ADMIN reset with no Hospital context", async () => {
    const issuer = await createAdmin();
    const target = await createIdentity({ role: Role.ADMIN, name: "ผู้ดูแลที่รอตรวจสอบ" });
    const issued = await issueMediatedPasswordReset(issuer, {
      targetKind: "platform_admin",
      targetUserId: target.userId,
      hospitalId: null,
      relationshipId: null,
      mode: "ONLINE",
    }, { database: db, now: () => now });
    await expect(completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "new-password-for-rec3",
      passwordConfirmation: "new-password-for-rec3",
    }, {
      database: db,
      now: () => now,
      createReplacementIdentity: async () => { throw new Error("provider outcome unknown"); },
    })).rejects.toBeInstanceOf(InfrastructureError);

    await expect(listQuarantinedMediatedPasswordResets(issuer, db)).resolves.toContainEqual(expect.objectContaining({
      resetId: issued.resetId,
      userId: target.userId,
      hospitalId: null,
      hospitalName: null,
      verificationMethod: "NOT_RECORDED",
    }));
    await expect(reconcileMediatedPasswordReset(issuer, { resetId: issued.resetId }, {
      database: db,
      now: () => now,
      findProviderIdentityByLoginAlias: async () => null,
      providerIdentityExists: async (authSubject) => authSubject === target.authSubject,
    })).resolves.toEqual({ outcome: "ROLLED_BACK" });
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: issued.resetId } })).toMatchObject({
      hospitalId: null,
      relationshipId: null,
      relationshipKind: "platform_admin",
      revokedAt: now,
      operationState: WorkforceActivationOperationState.NOT_STARTED,
    });
  });

  it("keeps claimed NOT_RECORDED Hospital resets visible for ADMIN reconciliation", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const admin = await createAdmin();
    const staff = await createTarget("staff", hospital.id);
    const patient = await createTarget("patient", hospital.id);
    const unknownProviderOutcome = {
      database: db,
      now: () => now,
      createReplacementIdentity: async (): Promise<never> => { throw new Error("provider outcome unknown"); },
    };
    const staffReset = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, staff.relationshipId, "ONLINE"), { database: db, now: () => now });
    const patientReset = await issueMediatedPasswordReset(owner, issueInput("patient", hospital.id, patient.relationshipId, "ONLINE"), { database: db, now: () => now });
    for (const [reset, target] of [[staffReset, staff], [patientReset, patient]] as const) {
      await expect(completeMediatedPasswordReset({
        token: reset.token,
        nationalId: target.nationalId,
        newPassword: "new-password-for-not-recorded",
        passwordConfirmation: "new-password-for-not-recorded",
      }, unknownProviderOutcome)).rejects.toBeInstanceOf(InfrastructureError);
    }

    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: staffReset.resetId } })).toMatchObject({
      verificationMethod: "NOT_RECORDED",
      operationState: WorkforceActivationOperationState.RECONCILIATION_REQUIRED,
    });
    expect(await db.accountRecovery.findUniqueOrThrow({ where: { id: patientReset.resetId } })).toMatchObject({
      verificationMethod: "NOT_RECORDED",
      claimedAt: now,
    });
    const quarantined = await listQuarantinedMediatedPasswordResets(admin, db);
    expect(quarantined).toEqual(expect.arrayContaining([
      expect.objectContaining({ resetId: staffReset.resetId, userId: staff.userId, hospitalId: hospital.id, verificationMethod: "NOT_RECORDED" }),
      expect.objectContaining({ resetId: patientReset.resetId, userId: patient.userId, hospitalId: hospital.id, verificationMethod: "NOT_RECORDED" }),
    ]));
  });

  it("finalizes the reset when deleting the old provider identity fails and retries the cleanup later", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget("staff", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, target.relationshipId), { database: db, now: () => now });
    const provider = fakeProvider();
    provider.deleteProviderIdentity.mockRejectedValueOnce(new Error("provider delete response lost"));

    await completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, ...provider });
    expect(await db.user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({ authSubject: provider.replacementSubject, status: UserStatus.ACTIVE });
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: issued.resetId } })).toMatchObject({
      operationState: WorkforceActivationOperationState.FINALIZED,
      usedAt: now,
      reconciliationRequiredAt: null,
    });
    expect(await createActorContextStore(db).findUserByAuthSubject(provider.replacementSubject)).not.toBeNull();
    expect(await createActorContextStore(db).findUserByAuthSubject(target.authSubject)).toBeNull();
    expect(await db.providerIdentityCleanup.findUniqueOrThrow({ where: { authSubject: target.authSubject } })).toMatchObject({
      userId: target.userId, reason: "PREVIOUS_IDENTITY", completedAt: null, attemptCount: 1,
    });
    expect(await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_reset.previous_identity_cleanup_pending", resourceId: target.userId } })).toMatchObject({
      actorUserId: null,
      metadata: { issuerUserId: owner.userId },
    });

    const later = new Date(now.getTime() + 60_000);
    const retry = fakeProvider();
    await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, target.relationshipId), {
      database: db, now: () => later, deleteProviderIdentity: retry.deleteProviderIdentity,
    });
    expect(retry.deleteProviderIdentity).toHaveBeenCalledWith(target.authSubject);
    expect(await db.providerIdentityCleanup.findUniqueOrThrow({ where: { authSubject: target.authSubject } })).toMatchObject({ completedAt: later, attemptCount: 2 });
  });

  it("rolls a definite provider password-policy rejection back so the same link can be retried", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget("patient", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("patient", hospital.id, target.relationshipId, "ONLINE"), { database: db, now: () => now });
    await expect(completeMediatedPasswordReset({
      token: issued.token,
      nationalId: nationalIdFor(91_000),
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now })).rejects.toBeInstanceOf(ForbiddenError);
    const createReplacementIdentity = vi.fn(async () => { throw new ProviderIdentityRejectedError("PASSWORD_POLICY"); });

    await expect(completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "rejected-by-provider-policy",
      passwordConfirmation: "rejected-by-provider-policy",
    }, { database: db, now: () => now, createReplacementIdentity })).rejects.toBeInstanceOf(ProviderIdentityRejectedError);

    expect(await db.accountRecovery.findUniqueOrThrow({ where: { id: issued.resetId } })).toMatchObject({
      claimedAt: null,
      completedAt: null,
      revokedAt: null,
      operationState: WorkforceActivationOperationState.NOT_STARTED,
      reconciliationRequiredAt: null,
      previousAuthSubject: null,
      failedVerificationCount: 1,
    });
    expect(await db.user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({ authSubject: target.authSubject });
    expect(await createActorContextStore(db).findUserById(target.userId)).not.toBeNull();
    expect(await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_reset.claim_rolled_back", resourceId: target.userId } })).toMatchObject({
      actorUserId: null,
      metadata: { issuerUserId: owner.userId, outcome: "PASSWORD_POLICY" },
    });

    const provider = fakeProvider();
    await expect(getMediatedPasswordResetAvailability(issued.token, { database: db, now: () => now })).resolves.toMatchObject({ mode: "ONLINE" });
    await completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "a-stronger-new-password-1!",
      passwordConfirmation: "a-stronger-new-password-1!",
    }, { database: db, now: () => now, ...provider });
    expect(await db.user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({ authSubject: provider.replacementSubject });
  });

  it("refuses a password containing the target's own National ID before any provider call and keeps the link (ADR-0030)", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget("patient", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("patient", hospital.id, target.relationshipId, "ONLINE"), { database: db, now: () => now });
    const provider = fakeProvider();
    const personalPassword = `id${target.nationalId}`;

    await expect(completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: personalPassword,
      passwordConfirmation: personalPassword,
    }, { database: db, now: () => now, ...provider })).rejects.toMatchObject({ name: "PasswordPolicyRejectedError", reason: "PASSWORD_PERSONAL_INFO" });

    expect(provider.createReplacementIdentity).not.toHaveBeenCalled();
    expect(await db.accountRecovery.findUniqueOrThrow({ where: { id: issued.resetId } })).toMatchObject({
      claimedAt: null,
      completedAt: null,
      revokedAt: null,
      operationState: WorkforceActivationOperationState.NOT_STARTED,
      reconciliationRequiredAt: null,
    });
    expect(await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_reset.claim_rolled_back", resourceId: target.userId } })).toMatchObject({
      metadata: { issuerUserId: owner.userId, outcome: "PASSWORD_PERSONAL_INFO" },
    });

    await completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "lanternf",
      passwordConfirmation: "lanternf",
    }, { database: db, now: () => now, ...provider });
    expect(await db.user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({ authSubject: provider.replacementSubject });
  });

  it("revokes the reset and deletes the replacement when authorization is lost between claim and switch", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget("staff", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, target.relationshipId, "ONLINE"), { database: db, now: () => now });
    const provider = fakeProvider();
    provider.createReplacementIdentity.mockImplementationOnce(async ({ userId, resetId }) => {
      await db.hospitalMembership.updateMany({ where: { userId: owner.userId, hospitalId: hospital.id }, data: { status: MembershipStatus.SUSPENDED } });
      return { authSubject: provider.replacementSubject, providerLoginAlias: createProviderResetLoginAlias(userId, resetId) };
    });

    await expect(completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, ...provider })).rejects.toBeInstanceOf(ForbiddenError);

    expect(provider.deleteProviderIdentity).toHaveBeenCalledWith(provider.replacementSubject);
    expect(provider.deleteProviderIdentity).not.toHaveBeenCalledWith(target.authSubject);
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: issued.resetId } })).toMatchObject({
      claimedAt: null, usedAt: null, revokedAt: now, reconciliationRequiredAt: null,
    });
    expect(await db.user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({ authSubject: target.authSubject });
    expect(await createActorContextStore(db).findUserById(target.userId)).not.toBeNull();
    expect(await db.providerIdentityCleanup.findUniqueOrThrow({ where: { authSubject: provider.replacementSubject } })).toMatchObject({
      reason: "ORPHAN_REPLACEMENT", completedAt: now,
    });
  });

  it("lets an ADMIN reconcile an ambiguous reset by rolling back an orphan replacement", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const admin = await createAdmin();
    const target = await createTarget("staff", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, target.relationshipId), { database: db, now: () => now });
    const orphanSubject = randomUUID();
    await expect(completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, createReplacementIdentity: async () => { throw new Error("provider outcome unknown"); } })).rejects.toBeInstanceOf(InfrastructureError);
    expect(await listQuarantinedMediatedPasswordResets(admin, db)).toEqual([
      expect.objectContaining({ resetId: issued.resetId, userId: target.userId, hospitalId: hospital.id }),
    ]);
    await expect(listQuarantinedMediatedPasswordResets(owner, db)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(reconcileMediatedPasswordReset(owner, { resetId: issued.resetId }, { database: db, now: () => now })).rejects.toBeInstanceOf(ForbiddenError);

    // An unconfirmed provider probe never clears quarantine.
    await expect(reconcileMediatedPasswordReset(admin, { resetId: issued.resetId }, {
      database: db,
      now: () => now,
      findProviderIdentityByLoginAlias: async () => { throw new InfrastructureError("probe failed"); },
      providerIdentityExists: async () => true,
      deleteProviderIdentity: vi.fn(async () => undefined),
    })).rejects.toBeInstanceOf(InfrastructureError);
    expect(await createActorContextStore(db).findUserById(target.userId)).toBeNull();

    const findProviderIdentityByLoginAlias = vi.fn(async () => ({ authSubject: orphanSubject }));
    const deleteProviderIdentity = vi.fn(async () => undefined);
    await expect(reconcileMediatedPasswordReset(admin, { resetId: issued.resetId }, {
      database: db,
      now: () => now,
      findProviderIdentityByLoginAlias,
      providerIdentityExists: async (subject: string) => subject === target.authSubject,
      deleteProviderIdentity,
    })).resolves.toEqual({ outcome: "ROLLED_BACK" });

    expect(findProviderIdentityByLoginAlias).toHaveBeenCalledWith(createProviderResetLoginAlias(target.userId, issued.resetId));
    expect(deleteProviderIdentity).toHaveBeenCalledWith(orphanSubject);
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: issued.resetId } })).toMatchObject({ claimedAt: null, revokedAt: now, usedAt: null });
    expect(await db.user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({ authSubject: target.authSubject });
    expect(await createActorContextStore(db).findUserById(target.userId)).not.toBeNull();
    const reconcileAudits = await db.auditEvent.findMany({ where: { action: "account.password_reset.reconciled", resourceId: target.userId }, orderBy: { createdAt: "asc" } });
    expect(reconcileAudits.map(({ actorUserId, metadata }) => ({ actorUserId, metadata }))).toEqual([
      { actorUserId: admin.userId, metadata: expect.objectContaining({ outcome: "PROVIDER_UNCONFIRMED", issuerUserId: owner.userId }) },
      { actorUserId: admin.userId, metadata: expect.objectContaining({ outcome: "ROLLED_BACK", issuerUserId: owner.userId }) },
    ]);
    expect(await listQuarantinedMediatedPasswordResets(admin, db)).toEqual([]);
    await expect(issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, target.relationshipId), { database: db, now: () => now })).resolves.toMatchObject({ mode: "IN_PERSON" });
  });

  it("lets an ADMIN reconcile a quarantined reset whose identity switch already committed", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const admin = await createAdmin();
    const target = await createTarget("staff", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, target.relationshipId), { database: db, now: () => now });
    const replacementSubject = randomUUID();
    await db.workforceActivation.update({
      where: { id: issued.resetId },
      data: {
        claimedAt: now,
        operationState: WorkforceActivationOperationState.RECONCILIATION_REQUIRED,
        reconciliationRequiredAt: now,
        previousAuthSubject: target.authSubject,
        replacementAuthSubject: replacementSubject,
      },
    });
    await db.user.update({ where: { id: target.userId }, data: { authSubject: replacementSubject, providerLoginAlias: createProviderResetLoginAlias(target.userId, issued.resetId) } });
    expect(await createActorContextStore(db).findUserById(target.userId)).toBeNull();

    const deleteProviderIdentity = vi.fn(async () => undefined);
    await expect(reconcileMediatedPasswordReset(admin, { resetId: issued.resetId }, {
      database: db,
      now: () => now,
      findProviderIdentityByLoginAlias: async () => ({ authSubject: replacementSubject }),
      providerIdentityExists: async () => true,
      deleteProviderIdentity,
    })).resolves.toEqual({ outcome: "COMPLETED" });

    expect(deleteProviderIdentity).toHaveBeenCalledWith(target.authSubject);
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: issued.resetId } })).toMatchObject({
      usedAt: now, operationState: WorkforceActivationOperationState.FINALIZED, reconciliationRequiredAt: null,
    });
    expect(await createActorContextStore(db).findUserById(target.userId)).not.toBeNull();
  });

  it("keeps quarantine when the provider state matches neither recovery direction", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const admin = await createAdmin();
    const target = await createTarget("staff", hospital.id);
    const issued = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, target.relationshipId), { database: db, now: () => now });
    await expect(completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, createReplacementIdentity: async () => { throw new Error("unknown"); } })).rejects.toBeInstanceOf(InfrastructureError);
    const deleteProviderIdentity = vi.fn(async () => undefined);
    await expect(reconcileMediatedPasswordReset(admin, { resetId: issued.resetId }, {
      database: db,
      now: () => now,
      findProviderIdentityByLoginAlias: async () => null,
      providerIdentityExists: async () => false,
      deleteProviderIdentity,
    })).rejects.toBeInstanceOf(ConflictError);
    expect(deleteProviderIdentity).not.toHaveBeenCalled();
    expect(await createActorContextStore(db).findUserById(target.userId)).toBeNull();
  });

  it("restores the exact UM-1 relationship snapshot and leaves bindings created after the lock unlinked", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget("osm", hospital.id);
    const relationBeforeLock = await db.osmHospitalRelationship.findUniqueOrThrow({ where: { id: target.relationshipId } });
    await lockSuspectedTakeover(owner, {
      kind: "osm",
      relationshipId: target.relationshipId,
      targetHospitalId: hospital.id,
      expectedUpdatedAt: relationBeforeLock.updatedAt.toISOString(),
      confirmation: "สงสัยว่ามีผู้อื่นใช้บัญชีนี้",
    }, { database: db, now: () => now, revokeProviderSessions: async () => "CONFIRMED" });

    const postLockLineId = "U" + randomUUID().replace(/-/gu, "");
    const postLockBinding = await db.lineAccountBinding.create({
      data: {
        userId: target.userId,
        lineUserId: postLockLineId,
        lineSubjectFingerprint: randomUUID().replace(/-/gu, "").padStart(64, "0"),
        lineSubjectFingerprintKeyId: "rec1-test",
        linkedAt: new Date(now.getTime() + 1_000),
        lastLinkedAt: new Date(now.getTime() + 1_000),
      },
    });
    const issued = await issueMediatedPasswordReset(owner, issueInput("osm", hospital.id, target.relationshipId), { database: db, now: () => now });
    const provider = fakeProvider();
    await completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, ...provider });

    expect(await db.user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({ status: UserStatus.ACTIVE, authSubject: provider.replacementSubject });
    expect(await db.osmHospitalRelationship.findUniqueOrThrow({ where: { id: target.relationshipId } })).toMatchObject({ status: MembershipStatus.ACTIVE });
    expect(await db.userTakeoverLock.findUniqueOrThrow({ where: { userId: target.userId } })).toMatchObject({
      hospitalId: hospital.id,
      providerState: UserTakeoverProviderState.RESOLVED,
      suspendedMembershipIds: [],
      suspendedOsmRelationshipIds: [target.relationshipId],
    });
    expect(await db.lineAccountBinding.findUniqueOrThrow({ where: { id: postLockBinding.id } })).toMatchObject({ unlinkedAt: now });
    expect(await db.auditEvent.count({ where: { action: "user.takeover_locked", resourceId: target.userId } })).toBe(1);
    expect(await db.auditEvent.findFirstOrThrow({ where: { action: "user.takeover_lock_resolved", resourceId: target.userId } })).toMatchObject({ actorUserId: null, metadata: { issuerUserId: owner.userId } });
  });

  it("records workforce granted at other Hospitals on an existing caregiver lock and restores it after the reset", async () => {
    const [first, second, third] = [await createHospital(), await createHospital(), await createHospital()];
    const [firstOwner, secondOwner, thirdOwner] = [await createOwner(first.id), await createOwner(second.id), await createOwner(third.id)];
    const admin = await createAdmin();
    const caregiver = await createIdentity({ role: Role.CAREGIVER });
    await db.user.update({ where: { id: caregiver.userId }, data: { identityAssurance: IdentityAssurance.CAREGIVER_INVITATION } });
    const person = { nationalId: caregiver.nationalId, givenName: "ผู้ดูแล", familyName: "หลายโรงพยาบาล" };
    const revokeProviderSessions = vi.fn(async () => "CONFIRMED" as const);

    const firstGrant = await provisionHospitalMember(firstOwner, { contactPhone: "0812345678", ...person, targetHospitalId: first.id, profession: "NURSE" }, { revokeProviderSessions });
    const secondGrant = await provisionHospitalMember(secondOwner, { contactPhone: "0812345678", ...person, targetHospitalId: second.id, profession: "NURSE" }, { revokeProviderSessions });
    const thirdGrant = await provisionHospitalMember(thirdOwner, { contactPhone: "0812345678", ...person, targetHospitalId: third.id, profession: "NURSE" }, { revokeProviderSessions });

    // The lock is already CONFIRMED after the first grant: later grants are recorded without another provider revocation.
    expect(revokeProviderSessions).toHaveBeenCalledOnce();
    for (const grant of [firstGrant, secondGrant, thirdGrant]) {
      expect(grant).toMatchObject({ userId: caregiver.userId, accountStatus: UserStatus.SUSPENDED, relationshipStatus: MembershipStatus.SUSPENDED, activationToken: null });
    }
    expect(await db.userTakeoverLock.findUniqueOrThrow({ where: { userId: caregiver.userId } })).toMatchObject({
      hospitalId: first.id,
      providerState: UserTakeoverProviderState.CONFIRMED,
      suspendedMembershipIds: [firstGrant.relationshipId, secondGrant.relationshipId, thirdGrant.relationshipId],
      suspendedOsmRelationshipIds: [],
    });
    expect(await db.auditEvent.count({ where: { action: "user.takeover_lock_extended", resourceId: caregiver.userId } })).toBe(2);
    expect(await db.workforceActivation.count({ where: { userId: caregiver.userId } })).toBe(0);

    // The identity now spans Hospitals, so only a platform ADMIN may reset it.
    await expect(issueMediatedPasswordReset(secondOwner, issueInput("staff", second.id, secondGrant.relationshipId), { database: db, now: () => now }))
      .rejects.toBeInstanceOf(ForbiddenError);
    const issued = await issueMediatedPasswordReset(admin, issueInput("staff", second.id, secondGrant.relationshipId), { database: db, now: () => now });
    const provider = fakeProvider();
    await completeMediatedPasswordReset({
      token: issued.token,
      nationalId: caregiver.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, ...provider });

    expect(await db.user.findUniqueOrThrow({ where: { id: caregiver.userId } })).toMatchObject({
      status: UserStatus.ACTIVE,
      identityAssurance: IdentityAssurance.HOSPITAL_PROOFED,
      authSubject: provider.replacementSubject,
    });
    for (const relationshipId of [firstGrant.relationshipId, secondGrant.relationshipId, thirdGrant.relationshipId]) {
      expect(await db.hospitalMembership.findUniqueOrThrow({ where: { id: relationshipId } })).toMatchObject({ status: MembershipStatus.ACTIVE });
    }
    expect(await db.auditEvent.findFirstOrThrow({ where: { action: "user.takeover_lock_resolved", resourceId: caregiver.userId } }))
      .toMatchObject({ metadata: { membershipsRestored: 3, osmRelationshipsRestored: 0 } });
    const access = await resolveActorAccessByAuthSubject(provider.replacementSubject, createActorContextStore(db));
    expect(access).toMatchObject({ status: "AUTHORIZED", actor: { userId: caregiver.userId } });
    expect(access.status === "AUTHORIZED" ? access.actor.hospitalMemberships : []).toEqual(expect.arrayContaining([
      expect.objectContaining({ hospitalId: second.id, status: MembershipStatus.ACTIVE, profession: "NURSE" }),
    ]));
  });

  it("sends the approved password-change warning to an active LINE binding", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const target = await createTarget("staff", hospital.id);
    const lineUserId = "U" + randomUUID().replace(/-/gu, "");
    await db.lineAccountBinding.create({
      data: {
        userId: target.userId,
        lineUserId,
        lineSubjectFingerprint: randomUUID().replace(/-/gu, "").padStart(64, "0"),
        lineSubjectFingerprintKeyId: "rec1-test",
      },
    });
    const provider = fakeProvider();
    const issued = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, target.relationshipId), { database: db, now: () => now });
    await completeMediatedPasswordReset({
      token: issued.token,
      nationalId: target.nationalId,
      newPassword: "new-password-for-rec1",
      passwordConfirmation: "new-password-for-rec1",
    }, { database: db, now: () => now, ...provider });
    expect(provider.sendLineMessage).toHaveBeenCalledWith(
      lineUserId,
      expect.stringMatching(/^รหัสผ่านบัญชี DEMI ของคุณถูกเปลี่ยนเมื่อ .+ หากไม่ใช่คุณ ติดต่อโรงพยาบาล$/u),
      expect.any(String),
    );
  });

  it("allows a same-Hospital co-OWNER, denies self-reset and sends cross-Hospital OWNER history to ADMIN", async () => {
    const hospital = await createHospital();
    const otherHospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const coOwner = await createIdentity({ role: Role.HOSPITAL, name: "เจ้าของร่วม" });
    const coOwnerMembership = await db.hospitalMembership.create({
      data: { userId: coOwner.userId, hospitalId: hospital.id, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
    });
    const coOwnerInput = issueInput("staff", hospital.id, coOwnerMembership.id);

    await expect(getMediatedPasswordResetEligibility(owner, coOwnerInput, db)).resolves.toBe("OWNER_ELIGIBLE");
    const issued = await issueMediatedPasswordReset(owner, coOwnerInput, { database: db, now: () => now });
    const provider = fakeProvider();
    await completeMediatedPasswordReset({
      token: issued.token,
      nationalId: coOwner.nationalId,
      newPassword: "new-password-for-rec2a",
      passwordConfirmation: "new-password-for-rec2a",
    }, { database: db, now: () => now, ...provider });
    expect(await db.user.findUniqueOrThrow({ where: { id: coOwner.userId } })).toMatchObject({ authSubject: provider.replacementSubject });

    const ownMembership = await db.hospitalMembership.findFirstOrThrow({ where: { userId: owner.userId, hospitalId: hospital.id } });
    await expect(getMediatedPasswordResetEligibility(owner, issueInput("staff", hospital.id, ownMembership.id), db)).resolves.toBe("ADMIN_REQUIRED");

    const admin = await createAdmin();
    const lockedCoOwner = await createIdentity({ role: Role.HOSPITAL, name: "เจ้าของร่วมที่ถูกกัก" });
    const lockedCoOwnerMembership = await db.hospitalMembership.create({
      data: { userId: lockedCoOwner.userId, hospitalId: hospital.id, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
    });
    await db.user.update({ where: { id: lockedCoOwner.userId }, data: { status: UserStatus.SUSPENDED } });
    await db.userTakeoverLock.create({
      data: {
        userId: lockedCoOwner.userId,
        hospitalId: hospital.id,
        lockedByUserId: owner.userId,
        lockedAt: now,
        providerState: UserTakeoverProviderState.RECONCILIATION_REQUIRED,
        providerCheckedAt: now,
      },
    });
    const lockedCoOwnerInput = issueInput("staff", hospital.id, lockedCoOwnerMembership.id);
    await expect(getMediatedPasswordResetEligibility(owner, lockedCoOwnerInput, db)).resolves.toBe("ADMIN_REQUIRED");
    await expect(getMediatedPasswordResetEligibility(admin, lockedCoOwnerInput, db)).resolves.toBe("ADMIN_ALLOWED");

    const ownerWithOsmHistory = await createIdentity({ role: Role.HOSPITAL, name: "เจ้าของร่วมที่เคยเป็น อสม." });
    const ownerWithOsmMembership = await db.hospitalMembership.create({
      data: { userId: ownerWithOsmHistory.userId, hospitalId: hospital.id, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
    });
    await db.userRole.create({ data: { userId: ownerWithOsmHistory.userId, role: Role.OSM } });
    await db.osmHospitalRelationship.create({ data: { userId: ownerWithOsmHistory.userId, hospitalId: otherHospital.id, status: MembershipStatus.ENDED } });
    await expect(getMediatedPasswordResetEligibility(owner, issueInput("staff", hospital.id, ownerWithOsmMembership.id), db)).resolves.toBe("ADMIN_REQUIRED");

    const ownerWithPatientHistory = await createIdentity({ role: Role.HOSPITAL, name: "เจ้าของร่วมที่เคยเป็นผู้ป่วย" });
    const ownerWithPatientMembership = await db.hospitalMembership.create({
      data: { userId: ownerWithPatientHistory.userId, hospitalId: hospital.id, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
    });
    const historicalPatientProfile = await db.patientProfile.create({ data: { personId: ownerWithPatientHistory.personId } });
    await db.patientHospitalRelationship.create({
      data: {
        patientProfileId: historicalPatientProfile.id,
        hospitalId: otherHospital.id,
        hospitalNumber: "REC2A-OWNER-HISTORY",
        endedAt: now,
        endedByUserId: owner.userId,
        endReason: "ทดสอบประวัติความสัมพันธ์ที่สิ้นสุดแล้ว",
      },
    });
    await expect(getMediatedPasswordResetEligibility(owner, issueInput("staff", hospital.id, ownerWithPatientMembership.id), db)).resolves.toBe("ADMIN_REQUIRED");

    const sharedOwner = await createIdentity({ role: Role.HOSPITAL, name: "เจ้าของหลายโรงพยาบาล" });
    const localOwner = await db.hospitalMembership.create({
      data: { userId: sharedOwner.userId, hospitalId: hospital.id, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
    });
    await db.hospitalMembership.create({
      data: { userId: sharedOwner.userId, hospitalId: otherHospital.id, membershipType: MembershipType.MEMBER, status: MembershipStatus.ENDED },
    });
    const sharedInput = issueInput("staff", hospital.id, localOwner.id);
    await expect(getMediatedPasswordResetEligibility(owner, sharedInput, db)).resolves.toBe("ADMIN_REQUIRED");
    await expect(issueMediatedPasswordReset(owner, sharedInput, { database: db, now: () => now })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getMediatedPasswordResetEligibility(admin, sharedInput, db)).resolves.toBe("ADMIN_ALLOWED");
  });

  it("answers a platform ADMIN one Hospital-free caregiver candidate and a bounded ACTIVE Hospital search to record the reset against", async () => {
    const hospital = await createHospital();
    const admin = await createAdmin();
    const caregiver = await createCaregiverTarget([hospital.id]);
    const extraHospitals = [];
    for (let index = 0; index < 11; index += 1) extraHospitals.push(await createHospital());

    // One candidate, not one per ACTIVE Hospital.
    expect(await searchMediatedPasswordResetTargets(admin, { nationalId: caregiver.nationalId }, db)).toEqual([{
      userId: caregiver.userId, displayName: expect.any(String), targetKind: "caregiver",
      hospitalId: null, hospitalName: null, relationshipId: null, relationshipStatus: "CAREGIVER",
    }]);

    const target = extraHospitals[10]!;
    expect(await searchMediatedPasswordResetHospitals(admin, { value: ` ${target.name} ` }, db))
      .toEqual([{ id: target.id, name: target.name, createdAt: target.createdAt }]);
    // Name search only: a Hospital code finds nothing.
    expect(await searchMediatedPasswordResetHospitals(admin, { value: target.hospitalCode }, db)).toEqual([]);
    const broad = await searchMediatedPasswordResetHospitals(admin, { value: "REC-1" }, db);
    expect(broad).toHaveLength(10);
    expect(broad.map(({ name }) => name)).toEqual([...broad.map(({ name }) => name)].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)));
    await db.hospital.update({ where: { id: target.id }, data: { status: HospitalStatus.SUSPENDED } });
    expect(await searchMediatedPasswordResetHospitals(admin, { value: target.name }, db)).toEqual([]);
    await expect(searchMediatedPasswordResetHospitals(admin, { value: " " }, db)).rejects.toBeInstanceOf(ValidationError);
    await expect(searchMediatedPasswordResetHospitals(await createOwner(hospital.id), { value: "REC-1" }, db)).rejects.toBeInstanceOf(ForbiddenError);

    // The reset is recorded against the Hospital the ADMIN chose, as before.
    const chosen = extraHospitals[0]!;
    const reset = await issueMediatedPasswordReset(admin, {
      targetKind: "caregiver", targetUserId: caregiver.userId, hospitalId: chosen.id, relationshipId: null,
      mode: "IN_PERSON",
    }, { database: db, now: () => now });
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: reset.resetId } }))
      .toMatchObject({ hospitalId: chosen.id, userId: caregiver.userId, relationshipKind: "caregiver" });
  });

  it("limits caregiver-only reset to single-Hospital patients and keeps mixed, takeover-locked and quarantined users ADMIN-only", async () => {
    const hospital = await createHospital();
    const otherHospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const admin = await createAdmin();
    const directInput = (userId: string) => ({
      targetKind: "caregiver" as const,
      targetUserId: userId,
      hospitalId: hospital.id,
      relationshipId: null,
      mode: "IN_PERSON" as const,
    });

    const singleHospitalCaregiver = await createCaregiverTarget([hospital.id]);
    const singleInput = directInput(singleHospitalCaregiver.userId);
    await expect(getMediatedPasswordResetEligibility(owner, singleInput, db)).resolves.toBe("OWNER_ELIGIBLE");
    await expect(searchMediatedPasswordResetTargets(owner, { nationalId: singleHospitalCaregiver.nationalId }, db, { hospitalId: hospital.id }))
      .resolves.toEqual([expect.objectContaining({ userId: singleHospitalCaregiver.userId, targetKind: "caregiver", relationshipId: null })]);
    const caregiverReset = await issueMediatedPasswordReset(owner, singleInput, { database: db, now: () => now });
    const caregiverProvider = fakeProvider();
    await completeMediatedPasswordReset({
      token: caregiverReset.token,
      nationalId: singleHospitalCaregiver.nationalId,
      newPassword: "new-password-for-rec2a",
      passwordConfirmation: "new-password-for-rec2a",
    }, { database: db, now: () => now, ...caregiverProvider });
    expect(await db.user.findUniqueOrThrow({ where: { id: singleHospitalCaregiver.userId } })).toMatchObject({ authSubject: caregiverProvider.replacementSubject });
    const historicalMultiHospital = await createCaregiverTarget([hospital.id]);
    const historicRelationship = await db.caregiverRelationship.findFirstOrThrow({
      where: { caregiverUserId: historicalMultiHospital.userId },
      select: { patientProfileId: true },
    });
    await db.patientHospitalRelationship.create({
      data: {
        patientProfileId: historicRelationship.patientProfileId,
        hospitalId: otherHospital.id,
        hospitalNumber: "REC2A-HISTORY",
        endedAt: now,
        endedByUserId: owner.userId,
        endReason: "ทดสอบประวัติความสัมพันธ์ที่สิ้นสุดแล้ว",
      },
    });
    await expect(getMediatedPasswordResetEligibility(owner, directInput(historicalMultiHospital.userId), db)).resolves.toBe("ADMIN_REQUIRED");
    const multiPatientCaregiver = await createCaregiverTarget([hospital.id, otherHospital.id]);
    await expect(getMediatedPasswordResetEligibility(owner, directInput(multiPatientCaregiver.userId), db)).resolves.toBe("ADMIN_REQUIRED");

    const mixedRoleCaregiver = await createCaregiverTarget([hospital.id]);
    await db.userRole.create({ data: { userId: mixedRoleCaregiver.userId, role: Role.PATIENT } });
    await expect(getMediatedPasswordResetEligibility(owner, directInput(mixedRoleCaregiver.userId), db)).resolves.toBe("ADMIN_REQUIRED");

    const lockedCaregiver = await createCaregiverTarget([hospital.id]);
    await db.user.update({ where: { id: lockedCaregiver.userId }, data: { status: UserStatus.SUSPENDED } });
    await db.userTakeoverLock.create({
      data: {
        userId: lockedCaregiver.userId,
        hospitalId: hospital.id,
        lockedByUserId: owner.userId,
        lockedAt: now,
        providerState: UserTakeoverProviderState.CONFIRMED,
        providerCheckedAt: now,
      },
    });
    await expect(getMediatedPasswordResetEligibility(owner, directInput(lockedCaregiver.userId), db)).resolves.toBe("ADMIN_REQUIRED");
    await expect(getMediatedPasswordResetEligibility(admin, directInput(lockedCaregiver.userId), db)).resolves.toBe("ADMIN_ALLOWED");

    const quarantinedCaregiver = await createCaregiverTarget([hospital.id]);
    await db.workforceActivation.create({
      data: {
        userId: quarantinedCaregiver.userId,
        hospitalId: hospital.id,
        relationshipKind: "caregiver",
        createdByUserId: owner.userId,
        tokenHash: randomUUID().replace(/-/gu, "").padEnd(64, "2"),
        mode: WorkforceActivationMode.ASSISTED,
        purpose: WorkforceActivationPurpose.RESET,
        verificationMethod: "IN_PERSON_ID_CARD",
        expiresAt: new Date(now.getTime() + 60_000),
        claimedAt: now,
        operationState: WorkforceActivationOperationState.RECONCILIATION_REQUIRED,
        reconciliationRequiredAt: now,
        previousAuthSubject: quarantinedCaregiver.authSubject,
      },
    });
    await expect(getMediatedPasswordResetEligibility(owner, directInput(quarantinedCaregiver.userId), db)).resolves.toBe("ADMIN_REQUIRED");
    await expect(getMediatedPasswordResetEligibility(admin, directInput(quarantinedCaregiver.userId), db)).resolves.toBe("ADMIN_ALLOWED");
  });

  it("rechecks co-OWNER authority at claim and switch and revokes a reset when authority changes", async () => {
    const hospital = await createHospital();
    const otherHospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const claimTarget = await createIdentity({ role: Role.HOSPITAL });
    const claimMembership = await db.hospitalMembership.create({
      data: { userId: claimTarget.userId, hospitalId: hospital.id, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
    });
    const claimIssued = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, claimMembership.id), { database: db, now: () => now });
    const issuerMembership = await db.hospitalMembership.findFirstOrThrow({ where: { userId: owner.userId, hospitalId: hospital.id } });
    await db.hospitalMembership.update({ where: { id: issuerMembership.id }, data: { status: MembershipStatus.ENDED } });
    await expect(completeMediatedPasswordReset({
      token: claimIssued.token,
      nationalId: claimTarget.nationalId,
      newPassword: "new-password-for-rec2a",
      passwordConfirmation: "new-password-for-rec2a",
    }, { database: db, now: () => now })).rejects.toBeInstanceOf(ForbiddenError);
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: claimIssued.resetId } })).toMatchObject({ claimedAt: null, usedAt: null });

    const switchOwner = await createOwner(hospital.id);
    const switchTarget = await createIdentity({ role: Role.HOSPITAL });
    const switchMembership = await db.hospitalMembership.create({
      data: { userId: switchTarget.userId, hospitalId: hospital.id, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
    });
    const switchIssued = await issueMediatedPasswordReset(switchOwner, issueInput("staff", hospital.id, switchMembership.id), { database: db, now: () => now });
    const replacementSubject = randomUUID();
    const deleteProviderIdentity = vi.fn(async () => undefined);
    await expect(completeMediatedPasswordReset({
      token: switchIssued.token,
      nationalId: switchTarget.nationalId,
      newPassword: "new-password-for-rec2a",
      passwordConfirmation: "new-password-for-rec2a",
    }, {
      database: db,
      now: () => now,
      createReplacementIdentity: async ({ userId, resetId }) => {
        await db.hospitalMembership.create({
          data: { userId, hospitalId: otherHospital.id, membershipType: MembershipType.MEMBER, status: MembershipStatus.ENDED },
        });
        return { authSubject: replacementSubject, providerLoginAlias: createProviderResetLoginAlias(userId, resetId) };
      },
      deleteProviderIdentity,
    })).rejects.toBeInstanceOf(ForbiddenError);
    expect(deleteProviderIdentity).toHaveBeenCalledWith(replacementSubject);
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: switchIssued.resetId } })).toMatchObject({ claimedAt: null, revokedAt: now });
    expect(await db.user.findUniqueOrThrow({ where: { id: switchTarget.userId } })).toMatchObject({ authSubject: switchTarget.authSubject });
  });

  it("allows ADMIN peer reset, denies ADMIN self-reset, and uses the REC-1 switch for break-glass", async () => {
    const admin = await createAdmin();
    const peer = await createIdentity({ role: Role.ADMIN, name: "ผู้ดูแลอีกบัญชี" });
    const peerInput = {
      targetKind: "platform_admin" as const,
      targetUserId: peer.userId,
      hospitalId: null,
      relationshipId: null,
      mode: "ONLINE" as const,
    };
    await expect(getMediatedPasswordResetEligibility(admin, peerInput, db)).resolves.toBe("ADMIN_ALLOWED");
    await expect(getMediatedPasswordResetEligibility({
      userId: peer.userId,
      personId: peer.personId,
      roles: [Role.ADMIN],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    }, peerInput, db)).resolves.toBe("ADMIN_REQUIRED");
    const peerReset = await issueMediatedPasswordReset(admin, peerInput, { database: db, now: () => now });
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: peerReset.resetId } })).toMatchObject({
      hospitalId: null,
      relationshipId: null,
      relationshipKind: "platform_admin",
      verificationMethod: "NOT_RECORDED",
    });
    const peerProvider = fakeProvider();
    await completeMediatedPasswordReset({
      token: peerReset.token,
      nationalId: peer.nationalId,
      newPassword: "new-password-for-rec2a",
      passwordConfirmation: "new-password-for-rec2a",
    }, { database: db, now: () => now, ...peerProvider });
    expect(await db.user.findUniqueOrThrow({ where: { id: peer.userId } })).toMatchObject({ authSubject: peerProvider.replacementSubject });

    const breakGlassTarget = await createIdentity({ role: Role.ADMIN, name: "ผู้ดูแลฉุกเฉิน" });
    const incidentNote = "INC-REC2A-2026: normal ADMIN recovery unavailable";
    const secretPassword = "break-glass-secret-password";
    await expect(recoverPlatformAdminPassword({
      loginIdentifier: breakGlassTarget.nationalId,
      newPassword: secretPassword,
      passwordConfirmation: secretPassword,
      operatorNote: `INC-REC2A-2026: ${breakGlassTarget.nationalId}`,
      allowActivePeer: true,
    }, { database: db, now: () => now })).rejects.toBeInstanceOf(ValidationError);
    await expect(recoverPlatformAdminPassword({
      loginIdentifier: breakGlassTarget.nationalId,
      newPassword: secretPassword,
      passwordConfirmation: secretPassword,
      operatorNote: incidentNote,
      allowActivePeer: false,
    }, { database: db, now: () => now })).rejects.toBeInstanceOf(ConflictError);
    expect(await db.workforceActivation.count({ where: { userId: breakGlassTarget.userId, purpose: WorkforceActivationPurpose.RESET } })).toBe(0);

    const replacementSubject = randomUUID();
    const deleteProviderIdentity = vi.fn(async () => undefined);
    const result = await recoverPlatformAdminPassword({
      loginIdentifier: breakGlassTarget.nationalId,
      newPassword: secretPassword,
      passwordConfirmation: secretPassword,
      operatorNote: incidentNote,
      allowActivePeer: true,
    }, {
      database: db,
      now: () => now,
      createReplacementIdentity: async ({ userId, resetId }) => ({
        authSubject: replacementSubject,
        providerLoginAlias: createProviderResetLoginAlias(userId, resetId),
      }),
      deleteProviderIdentity,
    });
    expect(result).toBeUndefined();
    expect(deleteProviderIdentity).toHaveBeenCalledWith(breakGlassTarget.authSubject);
    expect(await db.user.findUniqueOrThrow({ where: { id: breakGlassTarget.userId } })).toMatchObject({ authSubject: replacementSubject });
    const breakGlassAudit = await db.auditEvent.findFirstOrThrow({
      where: { action: "account.password_reset.break_glass", resourceId: breakGlassTarget.userId },
    });
    expect(breakGlassAudit.metadata).toMatchObject({ operatorNote: incidentNote, activePeerOverride: true, outcome: "STARTED" });
    expect(JSON.stringify(breakGlassAudit.metadata)).not.toContain(secretPassword);
    expect(JSON.stringify({ result })).not.toContain(secretPassword);
    expect(await db.auditEvent.findFirstOrThrow({
      where: { action: "account.password_reset.completed", resourceId: breakGlassTarget.userId },
    })).toMatchObject({ metadata: { verificationMethod: "BREAK_GLASS_CLI", outcome: "COMPLETED" } });
    expect(await db.workforceActivation.findFirstOrThrow({
      where: { userId: breakGlassTarget.userId, verificationMethod: "BREAK_GLASS_CLI" },
    })).toMatchObject({ usedAt: now, operationState: WorkforceActivationOperationState.FINALIZED });
  });

  it("keeps a previously issued Hospital-scoped Platform ADMIN reset capability usable", async () => {
    const hospital = await createHospital();
    const issuer = await createAdmin();
    const target = await createIdentity({ role: Role.ADMIN, name: "ผู้ดูแลจากลิงก์เดิม" });
    const token = "R".repeat(43);
    const reset = await db.workforceActivation.create({
      data: {
        userId: target.userId,
        createdByUserId: issuer.userId,
        tokenHash: createHash("sha256").update(token, "utf8").digest("hex"),
        hospitalId: hospital.id,
        relationshipId: null,
        relationshipKind: "platform_admin",
        purpose: WorkforceActivationPurpose.RESET,
        mode: WorkforceActivationMode.REMOTE,
        verificationMethod: "VIDEO_CALL_FACE_AND_ID_CARD",
        expiresAt: new Date(now.getTime() + 60_000),
      },
    });
    const provider = fakeProvider();

    await completeMediatedPasswordReset({
      token,
      nationalId: target.nationalId,
      newPassword: "new-password-for-rec3-legacy",
      passwordConfirmation: "new-password-for-rec3-legacy",
    }, { database: db, now: () => now, ...provider });

    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: reset.id } })).toMatchObject({
      hospitalId: hospital.id,
      relationshipKind: "platform_admin",
      usedAt: now,
      operationState: WorkforceActivationOperationState.FINALIZED,
    });
    expect(await db.user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({ authSubject: provider.replacementSubject });
  });

  it("enforces reset contexts in PostgreSQL with a NULL-safe check that rejects every null-context reset", async () => {
    const issuer = await createAdmin();
    const hospital = await createHospital();
    let tokenSequence = 0;
    const nextTokenHash = (): string => createHash("sha256").update(`context-check-${tokenSequence++}`, "utf8").digest("hex");
    const activation = async (data: Omit<Prisma.WorkforceActivationUncheckedCreateInput, "userId" | "createdByUserId" | "tokenHash" | "expiresAt">) => {
      const target = await createIdentity({ role: Role.HOSPITAL, name: "ผู้ใช้ทดสอบ context" });
      return db.workforceActivation.create({
        data: {
          userId: target.userId,
          createdByUserId: issuer.userId,
          tokenHash: nextTokenHash(),
          mode: WorkforceActivationMode.REMOTE,
          expiresAt: new Date(now.getTime() + 60_000),
          ...data,
        },
      });
    };
    const nullContext = { hospitalId: null, relationshipId: null, relationshipKind: null } as const;
    const platformContext = { hospitalId: null, relationshipId: null, relationshipKind: "platform_admin" } as const;

    for (const verificationMethod of ["NOT_RECORDED", "BREAK_GLASS_CLI", null] as const) {
      await expect(activation({ ...nullContext, purpose: WorkforceActivationPurpose.RESET, verificationMethod }))
        .rejects.toThrow("WorkforceActivation_context_check");
    }
    await expect(activation({ ...platformContext, relationshipKind: "staff", purpose: WorkforceActivationPurpose.RESET, verificationMethod: "IN_PERSON_ID_CARD" }))
      .rejects.toThrow("WorkforceActivation_context_check");

    const staff = await createTarget("staff", hospital.id);
    const accepted = [
      { ...platformContext, purpose: WorkforceActivationPurpose.RESET, verificationMethod: "NOT_RECORDED" },
      { ...platformContext, purpose: WorkforceActivationPurpose.RESET, verificationMethod: "BREAK_GLASS_CLI" },
      { hospitalId: hospital.id, relationshipId: staff.relationshipId, relationshipKind: "staff", purpose: WorkforceActivationPurpose.RESET, verificationMethod: "NOT_RECORDED" },
      { ...nullContext, purpose: WorkforceActivationPurpose.SELF_REGISTRATION, verificationMethod: null, selfRegistrationRelationships: [{ kind: "HOSPITAL_MEMBER", hospitalId: hospital.id }] },
      { hospitalId: hospital.id, relationshipId: staff.relationshipId, relationshipKind: "HOSPITAL_MEMBER", purpose: WorkforceActivationPurpose.ACTIVATION, verificationMethod: null },
      { hospitalId: hospital.id, relationshipId: staff.relationshipId, relationshipKind: "CHILD_OWNER", purpose: WorkforceActivationPurpose.CHILD_OWNER_ONBOARDING, verificationMethod: null },
      { hospitalId: hospital.id, relationshipId: staff.relationshipId, relationshipKind: "PARENT_OWNER", purpose: WorkforceActivationPurpose.PARENT_OWNER_ONBOARDING, verificationMethod: null },
    ] as const satisfies readonly Omit<Prisma.WorkforceActivationUncheckedCreateInput, "userId" | "createdByUserId" | "tokenHash" | "expiresAt">[];
    for (const data of accepted) {
      await expect(activation(data)).resolves.toMatchObject({
        purpose: data.purpose,
        hospitalId: data.hospitalId,
        relationshipKind: data.relationshipKind,
        verificationMethod: data.verificationMethod,
      });
    }
  });

  it("requires every AccountRecovery row to be a mediated Hospital reset with a UI verification method", async () => {
    const hospital = await createHospital();
    const issuer = await createOwner(hospital.id);
    let tokenSequence = 0;
    const recovery = async (data: Pick<Prisma.AccountRecoveryUncheckedCreateInput, "hospitalId" | "verificationMethod">) => {
      const target = await createTarget("patient", hospital.id);
      return db.accountRecovery.create({
        data: {
          targetUserId: target.userId,
          patientHospitalRelationshipId: target.relationshipId,
          issuedByUserId: issuer.userId,
          tokenHash: createHash("sha256").update(`account-recovery-context-${tokenSequence++}`, "utf8").digest("hex"),
          expiresAt: new Date(now.getTime() + 60_000),
          ...data,
        },
      });
    };

    for (const data of [
      { hospitalId: hospital.id, verificationMethod: null },
      { hospitalId: null, verificationMethod: "NOT_RECORDED" },
      { hospitalId: hospital.id, verificationMethod: "BREAK_GLASS_CLI" },
    ] as const) {
      await expect(recovery(data)).rejects.toThrow("AccountRecovery_mediated_context_check");
    }
    await expect(recovery({ hospitalId: hospital.id, verificationMethod: "NOT_RECORDED" }))
      .resolves.toMatchObject({ hospitalId: hospital.id, verificationMethod: "NOT_RECORDED" });

    const patient = await createTarget("patient", hospital.id);
    const issued = await issueMediatedPasswordReset(issuer, issueInput("patient", hospital.id, patient.relationshipId), { database: db, now: () => now });
    expect(await db.accountRecovery.findUniqueOrThrow({ where: { id: issued.resetId } }))
      .toMatchObject({ hospitalId: hospital.id, verificationMethod: "NOT_RECORDED" });
  });

  it("reconciles a quarantined last-ADMIN break-glass reset through REC-1 and audits the operator note", async () => {
    const admin = await createIdentity({ role: Role.ADMIN, name: "ผู้ดูแลฉุกเฉิน" });
    const operatorNote = "INC-REC2A-RECON: provider outcome checked";
    const newPassword = "break-glass-secret-password";
    await expect(recoverPlatformAdminPassword({
      loginIdentifier: admin.nationalId,
      newPassword,
      passwordConfirmation: newPassword,
      operatorNote,
      allowActivePeer: false,
    }, {
      database: db,
      now: () => now,
      createReplacementIdentity: async () => { throw new Error("provider outcome unknown"); },
    })).rejects.toBeInstanceOf(InfrastructureError);

    const quarantined = await db.workforceActivation.findFirstOrThrow({
      where: { userId: admin.userId, verificationMethod: "BREAK_GLASS_CLI" },
    });
    expect(quarantined.reconciliationRequiredAt).toEqual(now);
    const result = await reconcilePlatformAdminBreakGlassPassword({ loginIdentifier: admin.nationalId, operatorNote }, {
      database: db,
      now: () => now,
      findProviderIdentityByLoginAlias: async () => null,
      providerIdentityExists: async (authSubject) => authSubject === admin.authSubject,
    });

    expect(result).toEqual({ outcome: "ROLLED_BACK" });
    expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: quarantined.id } })).toMatchObject({
      usedAt: null,
      claimedAt: null,
      revokedAt: now,
      operationState: WorkforceActivationOperationState.NOT_STARTED,
    });
    const reconciliationAudit = await db.auditEvent.findFirstOrThrow({
      where: { action: "account.password_reset.reconciled", resourceId: admin.userId },
    });
    expect(reconciliationAudit).toMatchObject({
      actorUserId: null,
      metadata: { outcome: "ROLLED_BACK", operatorNote },
    });
    expect(JSON.stringify(reconciliationAudit)).not.toContain(newPassword);
  });

  it("throttles by identity and IP, emits audits without identifiers and clears buckets after the window", async () => {
    const throttle = createAuthAttemptThrottle({ database: db, secret: "rec2a-test-throttle-secret" });
    const identityInput = { scope: "PASSWORD_LOGIN" as const, identityHash: "a".repeat(64), clientIp: null, now };

    for (let attempt = 0; attempt < 4; attempt += 1) await throttle.recordFailure(identityInput);
    await expect(throttle.isBlocked(identityInput)).resolves.toBe(false);
    await throttle.recordFailure(identityInput);
    await expect(throttle.isBlocked(identityInput)).resolves.toBe(true);
    const identityBlockAudit = await db.auditEvent.findFirstOrThrow({ where: { action: "auth.password_login.throttled" } });
    expect(identityBlockAudit).toMatchObject({ actorUserId: null, metadata: { dimension: "IDENTITY", outcome: "BLOCKED" } });
    expect(JSON.stringify(identityBlockAudit)).not.toContain(identityInput.identityHash);
    expect(await throttle.isBlocked({ ...identityInput, now: new Date(now.getTime() + 15 * 60_000) })).toBe(false);
    await throttle.recordFailure({ ...identityInput, now: new Date(now.getTime() + 15 * 60_000) });
    await expect(throttle.isBlocked({ ...identityInput, now: new Date(now.getTime() + 15 * 60_000) })).resolves.toBe(false);

    const identityBlockAudits = await db.auditEvent.findMany({ where: { action: "auth.password_login.throttled" } });
    expect(identityBlockAudits).toHaveLength(1);

    // A shared network: one failure each for many identities. The IP key blocks on its 30th failure, not the 5th.
    const sharedIp = "192.0.2.77";
    const sharedIpFailure = (attempt: number, at: Date = now) => ({
      scope: "RECOVERY_IDENTITY" as const,
      identityHash: createHash("sha256").update(`shared-ip-identity-${attempt}`).digest("hex"),
      clientIp: sharedIp,
      now: at,
    });
    const sharedIpBlocked = (at: Date = now) => throttle.isBlocked({
      scope: "RECOVERY_IDENTITY",
      identityHash: "f".repeat(64),
      clientIp: sharedIp,
      now: at,
    });
    const recoveryBlockEvents = () => db.auditEvent.findMany({
      where: { action: "auth.recovery_identity.throttled" },
      select: { metadata: true },
    });
    for (let attempt = 0; attempt < 29; attempt += 1) await throttle.recordFailure(sharedIpFailure(attempt));
    await expect(sharedIpBlocked()).resolves.toBe(false);
    expect(await recoveryBlockEvents()).toEqual([]);
    await throttle.recordFailure(sharedIpFailure(29));
    await expect(sharedIpBlocked()).resolves.toBe(true);
    await expect(throttle.isBlocked({
      scope: "RECOVERY_IDENTITY",
      identityHash: "e".repeat(64),
      clientIp: null,
      now,
    })).resolves.toBe(false);

    // Failures during the block neither extend it nor audit again.
    const duringBlock = new Date(now.getTime() + 60_000);
    await throttle.recordFailure(sharedIpFailure(30, duringBlock));
    await expect(sharedIpBlocked(new Date(now.getTime() + 15 * 60_000))).resolves.toBe(false);
    const blockEvents = await recoveryBlockEvents();
    expect(blockEvents).toEqual([{ metadata: { dimension: "IP", outcome: "BLOCKED" } }]);
    expect(JSON.stringify(blockEvents)).not.toContain(sharedIp);
  });

  it("does not let failures from other identities on a shared IP lock out a 30th identity's correct sign-in", async () => {
    const throttle = createAuthAttemptThrottle({ database: db, secret: "shared-network-login-throttle-secret" });
    const sharedIp = "192.0.2.91";
    const target = nationalIdFor(++sequence);
    const authSubject = randomUUID();
    const provider = {
      signInWithPassword: vi.fn(async ({ password }: { email: string; password: string }) => password === "correct-password"
        ? { data: { user: { id: authSubject } }, error: null }
        : { data: { user: null }, error: new AuthApiError("Invalid login credentials", 400, "invalid_credentials") }),
      getUser: vi.fn(async () => ({ data: { user: { id: authSubject } }, error: null, authorizeSession: async () => "ALLOWED" as const })),
      signOut: vi.fn(async () => ({ error: null })),
    };
    const dependencies = (clientIpAddress: string) => ({
      provider,
      attemptThrottle: throttle,
      clientIpAddress,
      now: () => now,
      resolveLoginIdentity: async (nationalId: string) => nationalId === target
        ? { authSubject, providerLoginAlias: `${authSubject}@auth.demi.internal` }
        : null,
      actorStore: {
        findUserByAuthSubject: async () => ({
          id: randomUUID(),
          personId: randomUUID(),
          status: UserStatus.ACTIVE,
          roles: [],
          hospitalMemberships: [],
          osmHospitalRelationships: [],
        }),
      },
    });

    for (let attempt = 0; attempt < 29; attempt += 1) {
      await expect(authenticateWithPassword({ nationalId: nationalIdFor(++sequence), password: "wrong-password" }, dependencies(sharedIp)))
        .resolves.toEqual({ status: "INVALID_CREDENTIALS" });
    }
    await expect(authenticateWithPassword({ nationalId: target, password: "correct-password" }, dependencies(sharedIp)))
      .resolves.toMatchObject({ status: "AUTHORIZED" });

    // The 30th failure from the shared IP blocks it.
    await authenticateWithPassword({ nationalId: nationalIdFor(++sequence), password: "wrong-password" }, dependencies(sharedIp));
    provider.signInWithPassword.mockClear();
    await expect(authenticateWithPassword({ nationalId: target, password: "correct-password" }, dependencies(sharedIp)))
      .resolves.toEqual({ status: "THROTTLED" });
    expect(provider.signInWithPassword).not.toHaveBeenCalled();

    // One identity still locks after its 5th failure, from any IP.
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await authenticateWithPassword({ nationalId: target, password: "wrong-password" }, dependencies(`198.51.100.${attempt + 1}`));
    }
    provider.signInWithPassword.mockClear();
    await expect(authenticateWithPassword({ nationalId: target, password: "correct-password" }, dependencies("198.51.100.99")))
      .resolves.toEqual({ status: "THROTTLED" });
    expect(provider.signInWithPassword).not.toHaveBeenCalled();
  });

  describe("login block after a password reset", () => {
    const newPassword = "password-after-the-reset-2026";
    const personalIp = "198.51.100.21";
    beforeEach(() => {
      vi.stubEnv("IDENTITY_HASH_SECRET", "login-block-test-identity-hash-secret-32");
      vi.stubEnv("DEMI_APP_SIGNING_SECRET", "login-block-test-app-signing-secret-32c");
      vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
      vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
    });
    afterEach(() => vi.unstubAllEnvs());

    type ClearLoginBlock = NonNullable<Parameters<typeof completeMediatedPasswordReset>[1]>["clearLoginBlock"];
    type Reset = {
      target: { userId: string; authSubject: string; nationalId: string };
      provider: ReturnType<typeof fakeProvider>;
      complete: (password?: string, clearLoginBlock?: ClearLoginBlock) => Promise<void>;
      reconciliationRequiredAt: () => Promise<Date | null | undefined>;
    };

    async function lineReset(): Promise<Reset> {
      const target = await createLineRecoveryTarget(Role.PATIENT);
      const provider = lineRecoveryDependencies(target.lineUserId);
      await requestLinePasswordRecovery({ nationalId: target.nationalId }, provider);
      const capabilityId = latestLineCapabilityId(provider);
      return {
        target, provider,
        complete: (password = newPassword, clearLoginBlock) => completeLinePasswordRecoveryWithIdentityToken({
          capabilityId, idToken: "fresh-line-id-token-for-recovery", newPassword: password, passwordConfirmation: password,
        }, { ...provider, clearLoginBlock }),
        reconciliationRequiredAt: async () => (await db.linePasswordRecoveryCapability.findUnique({ where: { id: capabilityId } }))?.reconciliationRequiredAt,
      };
    }

    async function hospitalReset(): Promise<Reset> {
      const hospital = await createHospital();
      const owner = await createOwner(hospital.id);
      const target = await createTarget("staff", hospital.id);
      const issued = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, target.relationshipId, "ONLINE"), { database: db, now: () => now });
      const provider = fakeProvider();
      return {
        target, provider,
        complete: (password = newPassword, clearLoginBlock) => completeMediatedPasswordReset({
          token: issued.token, nationalId: target.nationalId, newPassword: password, passwordConfirmation: password,
        }, { database: db, now: () => now, ...provider, clearLoginBlock }),
        reconciliationRequiredAt: async () => (await db.workforceActivation.findUnique({ where: { id: issued.resetId } }))?.reconciliationRequiredAt,
      };
    }

    async function breakGlassReset(): Promise<Reset> {
      const target = await createIdentity({ role: Role.ADMIN });
      const provider = fakeProvider();
      return {
        target, provider,
        complete: (password = newPassword, clearLoginBlock) => recoverPlatformAdminPassword({
          loginIdentifier: target.nationalId, newPassword: password, passwordConfirmation: password,
          operatorNote: "INC-LOGIN-BLOCK-2026: synthetic break-glass test", allowActivePeer: true,
        }, { database: db, now: () => now, ...provider, clearLoginBlock }),
        reconciliationRequiredAt: async () => (await db.workforceActivation.findFirst({ where: { userId: target.userId } }))?.reconciliationRequiredAt,
      };
    }

    const resets = [["LINE self-service", lineReset], ["Hospital", hospitalReset], ["break-glass", breakGlassReset]] as const;
    const identityHash = (nationalId: string): string => hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: nationalId });

    function signIn(nationalId: string, password: string, subject: string = randomUUID(), clientIpAddress = personalIp) {
      const signInWithPassword = vi.fn(async (credentials: { email: string; password: string }) => credentials.password === newPassword
        ? { data: { user: { id: subject } }, error: null }
        : { data: { user: null }, error: new AuthApiError("Invalid login credentials", 400, "invalid_credentials") });
      const result = authenticateWithPassword({ nationalId, password }, {
        provider: {
          signInWithPassword,
          getUser: async () => ({ data: { user: { id: subject } }, error: null, authorizeSession: async () => "ALLOWED" as const }),
          signOut: async () => ({ error: null }),
        },
        actorStore: createActorContextStore(db),
        attemptThrottle: createAuthAttemptThrottle({ database: db }),
        clientIpAddress,
        now: () => now,
      });
      return { result, signInWithPassword };
    }

    async function block(nationalId: string): Promise<void> {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await expect(signIn(nationalId, "wrong-password").result).resolves.toEqual({ status: "INVALID_CREDENTIALS" });
      }
      const blocked = signIn(nationalId, newPassword);
      await expect(blocked.result).resolves.toEqual({ status: "THROTTLED" });
      expect(blocked.signInWithPassword).not.toHaveBeenCalled();
    }

    it("blocks a national ID with and without an account after the same failures and with the same answer", async () => {
      const known = await createTarget("staff", (await createHospital()).id);
      await block(known.nationalId);
      await block(nationalIdFor(++sequence));
    });

    it.each(resets)("lets the person sign in at once after a %s reset, and nobody else", async (_label, prepare) => {
      const { target, provider, complete } = await prepare();
      const other = nationalIdFor(++sequence);
      await block(target.nationalId);
      await block(other);
      const throttle = createAuthAttemptThrottle({ database: db });
      const otherScope = { scope: "PASSWORD_CHANGE" as const, identityHash: identityHash(target.nationalId), clientIp: null, now };
      for (let attempt = 0; attempt < 5; attempt += 1) await throttle.recordFailure(otherScope);

      await complete();

      await expect(signIn(target.nationalId, newPassword, provider.replacementSubject).result)
        .resolves.toMatchObject({ status: "AUTHORIZED", actor: { userId: target.userId } });
      await expect(signIn(other, newPassword).result).resolves.toEqual({ status: "THROTTLED" });
      await expect(throttle.isBlocked(otherScope)).resolves.toBe(true);
    });

    it("keeps a blocked network blocked after the reset", async () => {
      const { target, provider, complete } = await lineReset();
      const sharedIp = "192.0.2.77";
      const throttle = createAuthAttemptThrottle({ database: db });
      for (let attempt = 0; attempt < 30; attempt += 1) {
        await throttle.recordFailure({ scope: "PASSWORD_LOGIN", identityHash: identityHash(nationalIdFor(++sequence)), clientIp: sharedIp, now });
      }
      await complete();
      await expect(signIn(target.nationalId, newPassword, provider.replacementSubject, sharedIp).result).resolves.toEqual({ status: "THROTTLED" });
      await expect(signIn(target.nationalId, newPassword, provider.replacementSubject).result).resolves.toMatchObject({ status: "AUTHORIZED" });
    });

    it.each(resets)("clears once after the %s switch, before the provider clean-up", async (_label, prepare) => {
      const { target, provider, complete } = await prepare();
      const clear = vi.fn(async () => {
        expect((await db.user.findUniqueOrThrow({ where: { id: target.userId } })).authSubject).toBe(provider.replacementSubject);
        expect(provider.deleteProviderIdentity).not.toHaveBeenCalled();
        expect(provider.sendLineMessage).not.toHaveBeenCalled();
      });
      await complete(newPassword, clear);
      expect(clear.mock.calls).toEqual([[{ scope: "PASSWORD_LOGIN", identityHash: identityHash(target.nationalId) }, { database: db }]]);
      await expect(clear.mock.results[0]?.value).resolves.toBeUndefined();
      expect(provider.deleteProviderIdentity).toHaveBeenCalledWith(target.authSubject);
    });

    it.each(resets)("completes the %s reset when clearing fails, and reports it without personal data", async (_label, prepare) => {
      const { target, provider, complete, reconciliationRequiredAt } = await prepare();
      const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        await complete(newPassword, async () => { throw new Error(`throttle unavailable for ${target.nationalId}`); });
        const logged = JSON.stringify(log.mock.calls);
        expect(logged).toContain("account-security.clearOwnLoginBlock");
        expect(logged).not.toContain(target.nationalId);
        expect(logged).not.toContain(identityHash(target.nationalId));
      } finally {
        log.mockRestore();
      }
      expect((await db.user.findUniqueOrThrow({ where: { id: target.userId } })).authSubject).toBe(provider.replacementSubject);
      await expect(reconciliationRequiredAt()).resolves.toBeNull();
      expect(provider.deleteProviderIdentity).toHaveBeenCalledWith(target.authSubject);
    });

    it.each([
      ["a password with personal information", (reset: Reset, clear: ClearLoginBlock) => reset.complete(`id${reset.target.nationalId}`, clear)],
      ["a provider rejection", (reset: Reset, clear: ClearLoginBlock) => {
        reset.provider.createReplacementIdentity.mockRejectedValueOnce(new ProviderIdentityRejectedError("PASSWORD_POLICY"));
        return reset.complete(newPassword, clear);
      }],
      ["lost authorization", (reset: Reset, clear: ClearLoginBlock) => {
        reset.provider.createReplacementIdentity.mockImplementationOnce(async ({ userId, resetId }) => {
          await db.hospitalMembership.updateMany({ where: { membershipType: MembershipType.OWNER }, data: { status: MembershipStatus.SUSPENDED } });
          return { authSubject: reset.provider.replacementSubject, providerLoginAlias: createProviderResetLoginAlias(userId, resetId) };
        });
        return reset.complete(newPassword, clear);
      }],
      ["quarantine", (reset: Reset, clear: ClearLoginBlock) => {
        reset.provider.createReplacementIdentity.mockRejectedValueOnce(new Error("provider outcome unknown"));
        return reset.complete(newPassword, clear);
      }],
    ])("never clears after %s", async (_label, attempt) => {
      const reset = await hospitalReset();
      const clear = vi.fn(async () => undefined);
      await expect(attempt(reset, clear)).rejects.toBeInstanceOf(Error);
      expect(clear).not.toHaveBeenCalled();
      expect((await db.user.findUniqueOrThrow({ where: { id: reset.target.userId } })).authSubject).toBe(reset.target.authSubject);
    });
  });

  describe("REC-2B LINE password recovery", () => {
    beforeEach(() => {
      vi.stubEnv("IDENTITY_HASH_SECRET", "rec2b-test-identity-hash-secret-32-chars");
      vi.stubEnv("DEMI_APP_SIGNING_SECRET", "rec2b-test-app-signing-secret-32-chars");
      vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
      vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
    });
    afterEach(() => vi.unstubAllEnvs());

    it("invalidates all unclaimed reset stores atomically after a confirmed password change and allows a later LINE link", async () => {
      const target = await createLineRecoveryTarget(Role.PATIENT);
      const hospital = await createHospital();
      const owner = await createOwner(hospital.id);
      const profile = await db.patientProfile.create({ data: { personId: target.personId } });
      const relationship = await db.patientHospitalRelationship.create({
        data: { patientProfileId: profile.id, hospitalId: hospital.id, hospitalNumber: `PW-${sequence}` },
      });
      const workforceReset = await db.workforceActivation.create({
        data: {
          userId: target.userId,
          hospitalId: hospital.id,
          relationshipId: relationship.id,
          relationshipKind: "patient",
          tokenHash: randomUUID().replaceAll("-", "").padEnd(64, "1"),
          purpose: WorkforceActivationPurpose.RESET,
          verificationMethod: "IN_PERSON_ID_CARD",
          expiresAt: new Date(now.getTime() + 60 * 60_000),
          createdByUserId: owner.userId,
          createdAt: now,
        },
      });
      const patientReset = await db.accountRecovery.create({
        data: {
          targetUserId: target.userId,
          patientHospitalRelationshipId: relationship.id,
          hospitalId: hospital.id,
          verificationMethod: "NOT_RECORDED",
          issuedByUserId: owner.userId,
          tokenHash: randomUUID().replaceAll("-", "").padEnd(64, "2"),
          expiresAt: new Date(now.getTime() + 60 * 60_000),
          createdAt: now,
        },
      });
      const lineReset = await db.linePasswordRecoveryCapability.create({
        data: {
          targetUserId: target.userId,
          lineAccountBindingId: target.bindingId,
          lineSubjectFingerprint: createLineSubjectFingerprint(target.lineUserId).fingerprint,
          expiresAt: new Date(now.getTime() + 15 * 60_000),
          deliveredAt: now,
          createdAt: now,
        },
      });
      const actor: ActorContext = {
        userId: target.userId,
        personId: target.personId,
        roles: [Role.PATIENT],
        hospitalMemberships: [],
        osmHospitalRelationships: [],
      };
      const lineNotice = vi.fn(async () => ({ kind: "ACCEPTED" }));
      await changeAuthenticatedUserPassword(actor, {
        currentPassword: "old-credential-password-123",
        newPassword: "new-credential-password-123",
        passwordConfirmation: "new-credential-password-123",
      }, {
        liveSession: liveFor(actor.userId, actor), database: db,
        provider: vi.fn(async () => undefined),
        attemptThrottle: { isBlocked: async () => false, recordFailure: async () => undefined },
        now: () => now,
        sendLineMessage: lineNotice,
      });

      expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: workforceReset.id } })).toMatchObject({ revokedAt: now, claimedAt: null, usedAt: null });
      expect(await db.accountRecovery.findUniqueOrThrow({ where: { id: patientReset.id } })).toMatchObject({ revokedAt: now, claimedAt: null, completedAt: null });
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: lineReset.id } })).toMatchObject({ revokedAt: now, claimedAt: null, completedAt: null });

      const identity = await db.person.findUniqueOrThrow({ where: { id: target.personId }, select: { identityKeyHash: true } });
      const laterCapability = await issueLinePasswordRecoveryCapability({ userId: target.userId, identityKeyHash: identity.identityKeyHash }, { database: db, now: () => now });
      expect(laterCapability).not.toBeNull();
      if (!laterCapability) throw new Error("Expected a later recovery capability");
      await confirmLinePasswordRecoveryDelivery(laterCapability.resetId, { database: db, now: () => now });
      await expect(getLinePasswordRecoveryAvailabilityByCapabilityId(
        laterCapability.resetId,
        createLineSubjectFingerprint(target.lineUserId).fingerprint,
        { database: db, now: () => now },
      )).resolves.toBe("READY");
      expect(lineNotice).toHaveBeenCalledOnce();
    });

    it("preserves links after a definite password rejection and serializes both password-change/reset races", async () => {
      const failedTarget = await createLineRecoveryTarget(Role.PATIENT);
      const failedCapability = await issueLinePasswordRecoveryCapability({
        userId: failedTarget.userId,
        identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: failedTarget.nationalId }),
      }, { database: db, now: () => now });
      if (!failedCapability) throw new Error("Expected a pending LINE recovery capability");
      await confirmLinePasswordRecoveryDelivery(failedCapability.resetId, { database: db, now: () => now });
      const failedActor: ActorContext = {
        userId: failedTarget.userId,
        personId: failedTarget.personId,
        roles: [Role.PATIENT],
        hospitalMemberships: [],
        osmHospitalRelationships: [],
      };
      await expect(changeAuthenticatedUserPassword(failedActor, {
        currentPassword: "incorrect-current-password",
        newPassword: "new-credential-password-123",
        passwordConfirmation: "new-credential-password-123",
      }, {
        liveSession: liveFor(failedActor.userId, failedActor), database: db,
        provider: vi.fn(async () => { throw new CurrentPasswordRejectedError(); }),
        attemptThrottle: { isBlocked: async () => false, recordFailure: async () => undefined },
        now: () => now,
      })).rejects.toBeInstanceOf(CurrentPasswordRejectedError);
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: failedCapability.resetId } })).toMatchObject({ revokedAt: null, claimedAt: null });
      await expect(getLinePasswordRecoveryAvailabilityByCapabilityId(
        failedCapability.resetId,
        createLineSubjectFingerprint(failedTarget.lineUserId).fingerprint,
        { database: db, now: () => now },
      )).resolves.toBe("READY");

      const passwordFirst = await createLineRecoveryTarget(Role.PATIENT);
      const passwordFirstCapability = await issueLinePasswordRecoveryCapability({
        userId: passwordFirst.userId,
        identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: passwordFirst.nationalId }),
      }, { database: db, now: () => now });
      if (!passwordFirstCapability) throw new Error("Expected a pending LINE recovery capability");
      await confirmLinePasswordRecoveryDelivery(passwordFirstCapability.resetId, { database: db, now: () => now });
      const passwordFirstActor: ActorContext = {
        userId: passwordFirst.userId,
        personId: passwordFirst.personId,
        roles: [Role.PATIENT],
        hospitalMemberships: [],
        osmHospitalRelationships: [],
      };
      let signalPasswordProviderStarted: (() => void) | undefined;
      let finishPasswordProvider: (() => void) | undefined;
      const passwordProviderStarted = new Promise<void>((resolve) => { signalPasswordProviderStarted = resolve; });
      const passwordProviderCanFinish = new Promise<void>((resolve) => { finishPasswordProvider = resolve; });
      const passwordChange = changeAuthenticatedUserPassword(passwordFirstActor, {
        currentPassword: "old-credential-password-123",
        newPassword: "new-credential-password-123",
        passwordConfirmation: "new-credential-password-123",
      }, {
        liveSession: liveFor(passwordFirstActor.userId, passwordFirstActor), database: db,
        provider: vi.fn(async () => {
          signalPasswordProviderStarted?.();
          await passwordProviderCanFinish;
          return undefined;
        }),
        attemptThrottle: { isBlocked: async () => false, recordFailure: async () => undefined },
        now: () => now,
        sendLineMessage: async () => ({ kind: "ACCEPTED" }),
      });
      await passwordProviderStarted;
      const completion = {
        capabilityId: passwordFirstCapability.resetId,
        idToken: "fresh-line-id-token-for-recovery",
        newPassword: "line-recovery-password-123",
        passwordConfirmation: "line-recovery-password-123",
      };
      const passwordFirstLineDependencies = lineRecoveryDependencies(passwordFirst.lineUserId);
      await expect(completeLinePasswordRecoveryWithIdentityToken(completion, passwordFirstLineDependencies)).rejects.toMatchObject({ code: "LINK_UNAVAILABLE" });
      expect(passwordFirstLineDependencies.createReplacementIdentity).not.toHaveBeenCalled();
      finishPasswordProvider?.();
      await passwordChange;
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: passwordFirstCapability.resetId } })).toMatchObject({ revokedAt: now, claimedAt: null });

      const resetFirst = await createLineRecoveryTarget(Role.PATIENT);
      const resetFirstCapability = await issueLinePasswordRecoveryCapability({
        userId: resetFirst.userId,
        identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: resetFirst.nationalId }),
      }, { database: db, now: () => now });
      if (!resetFirstCapability) throw new Error("Expected a pending LINE recovery capability");
      await confirmLinePasswordRecoveryDelivery(resetFirstCapability.resetId, { database: db, now: () => now });
      let signalResetProviderStarted: (() => void) | undefined;
      let finishResetProvider: (() => void) | undefined;
      const resetProviderStarted = new Promise<void>((resolve) => { signalResetProviderStarted = resolve; });
      const resetProviderCanFinish = new Promise<void>((resolve) => { finishResetProvider = resolve; });
      const resetDependencies = lineRecoveryDependencies(resetFirst.lineUserId);
      resetDependencies.createReplacementIdentity = vi.fn(async ({ userId, resetId }: { userId: string; resetId: string }) => {
        signalResetProviderStarted?.();
        await resetProviderCanFinish;
        return { authSubject: randomUUID(), providerLoginAlias: createProviderResetLoginAlias(userId, resetId) };
      });
      const resetCompletion = completeLinePasswordRecoveryWithIdentityToken({
        capabilityId: resetFirstCapability.resetId,
        idToken: "fresh-line-id-token-for-recovery",
        newPassword: "line-recovery-password-123",
        passwordConfirmation: "line-recovery-password-123",
      }, resetDependencies);
      await resetProviderStarted;
      const resetFirstActor: ActorContext = {
        userId: resetFirst.userId,
        personId: resetFirst.personId,
        roles: [Role.PATIENT],
        hospitalMemberships: [],
        osmHospitalRelationships: [],
      };
      const competingPasswordProvider = vi.fn();
      await expect(changeAuthenticatedUserPassword(resetFirstActor, {
        currentPassword: "old-credential-password-123",
        newPassword: "new-credential-password-123",
        passwordConfirmation: "new-credential-password-123",
      }, {
        liveSession: liveFor(resetFirstActor.userId, resetFirstActor), database: db,
        provider: competingPasswordProvider,
        attemptThrottle: { isBlocked: async () => false, recordFailure: async () => undefined },
        now: () => now,
      })).rejects.toBeInstanceOf(PasswordChangeRecoveryPendingError);
      expect(competingPasswordProvider).not.toHaveBeenCalled();
      finishResetProvider?.();
      await expect(resetCompletion).resolves.toBeUndefined();
    });

    it("returns identical copy and sends only for active non-ADMIN users with one eligible binding", async () => {
      const eligible = await createLineRecoveryTarget(Role.PATIENT);
      const noBinding = await createIdentity({ role: Role.CAREGIVER });
      const admin = await createLineRecoveryTarget(Role.ADMIN);
      const suspended = await createLineRecoveryTarget(Role.PATIENT);
      await db.user.update({ where: { id: suspended.userId }, data: { status: UserStatus.SUSPENDED } });

      const hospital = await createHospital();
      const lockActor = await createAdmin();
      const locked = await createLineRecoveryTarget(Role.PATIENT);
      await db.userTakeoverLock.create({
        data: {
          userId: locked.userId,
          hospitalId: hospital.id,
          lockedByUserId: lockActor.userId,
          lockedAt: now,
          providerState: UserTakeoverProviderState.RECONCILIATION_REQUIRED,
          providerCheckedAt: now,
        },
      });

      const quarantined = await createLineRecoveryTarget(Role.PATIENT);
      await db.linePasswordRecoveryCapability.create({
        data: {
          targetUserId: quarantined.userId,
          lineAccountBindingId: quarantined.bindingId,
          lineSubjectFingerprint: createLineSubjectFingerprint(quarantined.lineUserId).fingerprint,
          tokenHash: randomUUID().replaceAll("-", "").padEnd(64, "1"),
          expiresAt: new Date(now.getTime() + 15 * 60_000),
          claimedAt: now,
          reconciliationRequiredAt: now,
          operationState: WorkforceActivationOperationState.RECONCILIATION_REQUIRED,
        },
      });

      const dependencies = lineRecoveryDependencies(eligible.lineUserId);
      const identities = [eligible.nationalId, nationalIdFor(++sequence), noBinding.nationalId, admin.nationalId, suspended.nationalId, locked.nationalId, quarantined.nationalId];
      const messages: string[] = [];
      for (const nationalId of identities) {
        messages.push((await requestLinePasswordRecovery({ nationalId }, dependencies)).message);
      }

      expect(new Set(messages)).toEqual(new Set([LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE]));
      expect(dependencies.sendPush).toHaveBeenCalledOnce();
      expect(dependencies.sendPush).toHaveBeenCalledWith(eligible.lineUserId, expect.stringContaining("https://liff.line.me/1234567890-AbCdEf/recover?capability="), expect.any(String));
      expect(JSON.stringify(dependencies.sendPush.mock.calls)).not.toContain("#");
      expect((await db.linePasswordRecoveryCapability.findFirstOrThrow({ where: { targetUserId: eligible.userId } })).tokenHash).toBeNull();
      expect(JSON.stringify(dependencies.sendPush.mock.calls)).not.toContain(noBinding.nationalId);
      expect(JSON.stringify(dependencies.sendPush.mock.calls)).not.toContain(admin.nationalId);
    });

    it("ADR-0033: with Flex enabled, sends the recovery card keyed by the reset ID with the URL only in the button", async () => {
      const target = await createLineRecoveryTarget(Role.PATIENT);
      const dependencies = lineRecoveryDependencies(target.lineUserId);
      const sendFlexPush = vi.fn<(lineUserId: string, message: LineFlexMessage, retryKey: string) => Promise<LinePushResult>>(async () => ({ kind: "ACCEPTED" }));
      const response = await requestLinePasswordRecovery({ nationalId: target.nationalId }, { ...dependencies, flexMessages: true, sendFlexPush });

      expect(response.message).toBe(LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE);
      expect(dependencies.sendPush).not.toHaveBeenCalled();
      expect(sendFlexPush).toHaveBeenCalledOnce();
      const [lineUserId, message, retryKey] = sendFlexPush.mock.calls[0] ?? [];
      const capability = await db.linePasswordRecoveryCapability.findFirstOrThrow({ where: { targetUserId: target.userId }, select: { id: true } });
      expect(lineUserId).toBe(target.lineUserId);
      expect(retryKey).toBe(capability.id);
      expect(message?.contents.footer?.contents[0]).toMatchObject({
        type: "button",
        action: { type: "uri", uri: `https://liff.line.me/1234567890-AbCdEf/recover?capability=${capability.id}` },
      });
      expect(message?.altText).not.toContain(capability.id);
      expect(JSON.stringify(message).split(capability.id)).toHaveLength(2);
      expect(JSON.stringify(message)).not.toContain(target.nationalId);
    });

    it("sends the recovery capability as a Flex card when Flex messages are enabled", async () => {
      const target = await createLineRecoveryTarget(Role.PATIENT);
      const sendFlexPush = vi.fn(async (lineUserId: string, message: LineFlexMessage, retryKey: string): Promise<LinePushResult> => {
        void lineUserId;
        void message;
        void retryKey;
        return { kind: "ACCEPTED" };
      });
      const dependencies = { ...lineRecoveryDependencies(target.lineUserId), flexMessages: true, sendFlexPush };

      await expect(requestLinePasswordRecovery({ nationalId: target.nationalId }, dependencies))
        .resolves.toEqual({ message: LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE });

      const capability = await db.linePasswordRecoveryCapability.findFirstOrThrow({ where: { targetUserId: target.userId } });
      expect(dependencies.sendPush).not.toHaveBeenCalled();
      expect(sendFlexPush).toHaveBeenCalledOnce();
      expect(sendFlexPush).toHaveBeenCalledWith(target.lineUserId, expect.objectContaining({ type: "flex" }), capability.id);
      expect(JSON.stringify(sendFlexPush.mock.calls[0]?.[1])).toContain(`?capability=${capability.id}`);
      await expect(openLinePasswordRecovery({ capabilityId: capability.id, idToken: "fresh-line-id-token-for-recovery" }, dependencies))
        .resolves.toEqual({ status: "READY" });
    });

    it("verifies the bound LINE subject, replaces the canonical credential once, records the audit and consumes the next-sign-in notice", async () => {
      const target = await createLineRecoveryTarget(Role.PATIENT);
      const dependencies = lineRecoveryDependencies(target.lineUserId);
      const response = await requestLinePasswordRecovery({ nationalId: target.nationalId }, dependencies);
      const capabilityId = latestLineCapabilityId(dependencies);

      expect(response.message).toBe(LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE);
      expect(dependencies.sendPush).toHaveBeenCalledOnce();
      expect(dependencies.sendPush.mock.calls[0]?.[1]).toContain(`?capability=${capabilityId}`);
      const availabilityInput = { capabilityId, idToken: "fresh-line-id-token-for-recovery" };
      await expect(openLinePasswordRecovery(availabilityInput, dependencies)).resolves.toEqual({ status: "READY" });
      await expect(openLinePasswordRecovery({ ...availabilityInput, idToken: "other-line-account-token" }, dependencies)).resolves.toEqual({ status: "OTHER_LINE" });
      await expect(openLinePasswordRecovery({ ...availabilityInput, idToken: "wrong-audience-line-token" }, dependencies)).resolves.toEqual({ status: "EXPIRED" });
      await expect(openLinePasswordRecovery({ ...availabilityInput, idToken: "expired-line-token" }, dependencies)).resolves.toEqual({ status: "EXPIRED" });
      await expect(completeLinePasswordRecoveryWithIdentityToken({
        capabilityId,
        idToken: "other-line-account-token",
        newPassword: "line-recovery-password-123",
        passwordConfirmation: "line-recovery-password-123",
      }, dependencies)).rejects.toMatchObject({ code: "LINE_PROOF_INVALID" });
      await expect(completeLinePasswordRecoveryWithIdentityToken({
        capabilityId,
        idToken: "wrong-audience-line-token",
        newPassword: "line-recovery-password-123",
        passwordConfirmation: "line-recovery-password-123",
      }, dependencies)).rejects.toMatchObject({ code: "LINE_PROOF_INVALID" });
      expect(dependencies.createReplacementIdentity).not.toHaveBeenCalled();

      await completeLinePasswordRecoveryWithIdentityToken({
        capabilityId,
        idToken: "fresh-line-id-token-for-recovery",
        newPassword: "line-recovery-password-123",
        passwordConfirmation: "line-recovery-password-123",
      }, dependencies);

      const user = await db.user.findUniqueOrThrow({ where: { id: target.userId } });
      expect(user.authSubject).toBe(dependencies.replacementSubject);
      expect(user.passwordResetNoticePendingAt).toEqual(now);
      expect(await resolveActorAccessByAuthSubject(target.authSubject, createActorContextStore(db))).toMatchObject({ status: "UNMAPPED" });
      expect(dependencies.createReplacementIdentity).toHaveBeenCalledOnce();
      expect(dependencies.deleteProviderIdentity).toHaveBeenCalledWith(target.authSubject);
      expect(dependencies.sendLineMessage).toHaveBeenCalledWith(target.lineUserId, expect.stringContaining("รหัสผ่านบัญชี DEMI ของคุณถูกเปลี่ยนเมื่อ"), expect.any(String));
      await expect(openLinePasswordRecovery(availabilityInput, dependencies)).resolves.toEqual({ status: "EXPIRED" });

      const selfServiceAudit = await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_reset.self_service", resourceId: target.userId } });
      expect(selfServiceAudit).toMatchObject({
        actorUserId: target.userId,
        resourceType: "User",
        metadata: { bindingId: target.bindingId, method: "LINE_ID_TOKEN", path: "LINE", outcome: "COMPLETED" },
      });
      expect(JSON.stringify(selfServiceAudit)).not.toContain(target.nationalId);
      expect(JSON.stringify(selfServiceAudit)).not.toContain(target.lineUserId);
      expect(JSON.stringify(selfServiceAudit)).not.toContain(capabilityId);
      const capability = await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: capabilityId } });
      expect(capability).toMatchObject({ completedAt: now, deliveredAt: now, revokedAt: null });
      await expect(consumePasswordResetNotice(target.userId, db)).resolves.toEqual(now);
      await expect(consumePasswordResetNotice(target.userId, db)).resolves.toBeNull();
      expect(await db.user.findUniqueOrThrow({ where: { id: target.userId } })).toMatchObject({ passwordResetNoticePendingAt: null });
    });

    it("keeps legacy fragment links, releases a definite policy rejection for retry, and quarantines ambiguous completion", async () => {
      const legacyTarget = await createLineRecoveryTarget(Role.PATIENT);
      const legacyDependencies = lineRecoveryDependencies(legacyTarget.lineUserId);
      const legacyToken = lineRecoveryToken(1, legacyTarget.lineUserId);
      await db.linePasswordRecoveryCapability.create({
        data: {
          targetUserId: legacyTarget.userId,
          lineAccountBindingId: legacyTarget.bindingId,
          lineSubjectFingerprint: createLineSubjectFingerprint(legacyTarget.lineUserId).fingerprint,
          tokenHash: createHash("sha256").update(legacyToken, "utf8").digest("hex"),
          deliveredAt: now,
          expiresAt: new Date(now.getTime() + 15 * 60_000),
        },
      });
      await expect(openLinePasswordRecovery({ token: legacyToken, idToken: "fresh-line-id-token-for-recovery" }, legacyDependencies)).resolves.toEqual({ status: "READY" });

      const retryTarget = await createLineRecoveryTarget(Role.PATIENT);
      const retryDependencies = lineRecoveryDependencies(retryTarget.lineUserId);
      await requestLinePasswordRecovery({ nationalId: retryTarget.nationalId }, retryDependencies);
      const retryCapabilityId = latestLineCapabilityId(retryDependencies);
      retryDependencies.createReplacementIdentity.mockRejectedValueOnce(new ProviderIdentityRejectedError("PASSWORD_POLICY"));
      const completion = {
        capabilityId: retryCapabilityId,
        idToken: "fresh-line-id-token-for-recovery",
        newPassword: "line-recovery-password-123",
        passwordConfirmation: "line-recovery-password-123",
      };
      await expect(completeLinePasswordRecoveryWithIdentityToken(completion, retryDependencies)).rejects.toMatchObject({
        code: "PASSWORD_POLICY_REJECTED",
      } satisfies Partial<LinePasswordRecoveryCompletionError>);
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: retryCapabilityId } })).toMatchObject({
        claimedAt: null,
        revokedAt: null,
        reconciliationRequiredAt: null,
      });
      await expect(completeLinePasswordRecoveryWithIdentityToken(completion, retryDependencies)).resolves.toBeUndefined();

      const uncertainTarget = await createLineRecoveryTarget(Role.PATIENT);
      const uncertainDependencies = lineRecoveryDependencies(uncertainTarget.lineUserId);
      await requestLinePasswordRecovery({ nationalId: uncertainTarget.nationalId }, uncertainDependencies);
      const uncertainCapabilityId = latestLineCapabilityId(uncertainDependencies);
      uncertainDependencies.createReplacementIdentity.mockRejectedValueOnce(new Error("provider timeout"));
      await expect(completeLinePasswordRecoveryWithIdentityToken({ ...completion, capabilityId: uncertainCapabilityId }, uncertainDependencies)).rejects.toMatchObject({
        code: "RECONCILIATION_REQUIRED",
      } satisfies Partial<LinePasswordRecoveryCompletionError>);
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: uncertainCapabilityId } })).toMatchObject({
        claimedAt: now,
        reconciliationRequiredAt: now,
        revokedAt: null,
      });
      expect(await db.user.findUniqueOrThrow({ where: { id: uncertainTarget.userId } })).toMatchObject({ authSubject: uncertainTarget.authSubject });
    });

    it("expires at 15 minutes, supersedes prior links, enforces three links per hour and revokes a failed push", async () => {
      const target = await createLineRecoveryTarget(Role.CAREGIVER);
      const dependencies = lineRecoveryDependencies(target.lineUserId);
      await requestLinePasswordRecovery({ nationalId: target.nationalId }, dependencies);
      const firstCapabilityId = latestLineCapabilityId(dependencies);
      await requestLinePasswordRecovery({ nationalId: target.nationalId }, dependencies);
      const secondCapabilityId = latestLineCapabilityId(dependencies);
      await expect(openLinePasswordRecovery({ capabilityId: firstCapabilityId, idToken: "fresh-line-id-token-for-recovery" }, dependencies)).resolves.toEqual({ status: "EXPIRED" });
      await expect(openLinePasswordRecovery({ capabilityId: secondCapabilityId, idToken: "fresh-line-id-token-for-recovery" }, dependencies)).resolves.toEqual({ status: "READY" });
      await requestLinePasswordRecovery({ nationalId: target.nationalId }, dependencies);
      const beforeFourthRequest = dependencies.sendPush.mock.calls.length;
      await requestLinePasswordRecovery({ nationalId: target.nationalId }, dependencies);
      expect(dependencies.sendPush).toHaveBeenCalledTimes(beforeFourthRequest);

      const expiring = await createLineRecoveryTarget(Role.PATIENT);
      const expiringDependencies = lineRecoveryDependencies(expiring.lineUserId);
      await requestLinePasswordRecovery({ nationalId: expiring.nationalId }, expiringDependencies);
      const expiringCapabilityId = latestLineCapabilityId(expiringDependencies);
      const expiredAt = new Date(now.getTime() + 15 * 60_000);
      const expiryDependencies = {
        ...expiringDependencies,
        now: () => expiredAt,
        verifyIdentity: async () => ({ subject: expiring.lineUserId, verifiedAt: expiredAt, expiresAt: new Date(expiredAt.getTime() + 60_000) }),
      };
      await expect(openLinePasswordRecovery({ capabilityId: expiringCapabilityId, idToken: "fresh-line-id-token-for-recovery" }, expiryDependencies)).resolves.toEqual({ status: "EXPIRED" });

      const pushFailure = await createLineRecoveryTarget(Role.PATIENT);
      const failedDependencies = lineRecoveryDependencies(pushFailure.lineUserId);
      failedDependencies.sendPush.mockResolvedValueOnce({ kind: "PERMANENT_FAILURE" });
      const sameMessage = (await requestLinePasswordRecovery({ nationalId: pushFailure.nationalId }, failedDependencies)).message;
      const failedCapabilityId = latestLineCapabilityId(failedDependencies);
      expect(sameMessage).toBe((await requestLinePasswordRecovery({ nationalId: nationalIdFor(++sequence) }, failedDependencies)).message);
      const failedCapability = await db.linePasswordRecoveryCapability.findFirstOrThrow({ where: { targetUserId: pushFailure.userId } });
      expect(failedCapability).toMatchObject({ deliveredAt: null, revokedAt: now });
      await expect(openLinePasswordRecovery({ capabilityId: failedCapabilityId, idToken: "fresh-line-id-token-for-recovery" }, failedDependencies)).resolves.toEqual({ status: "EXPIRED" });
      const failedDeliveryAudit = await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_reset.self_service.delivery", resourceId: pushFailure.userId } });
      expect(JSON.stringify(failedDeliveryAudit)).not.toContain(pushFailure.nationalId);
      expect(JSON.stringify(failedDeliveryAudit)).not.toContain(pushFailure.lineUserId);
    });

    it("allows at most one concurrent completion and keeps the old credential when eligibility is lost before switch", async () => {
      const target = await createLineRecoveryTarget(Role.PATIENT);
      const dependencies = lineRecoveryDependencies(target.lineUserId);
      await requestLinePasswordRecovery({ nationalId: target.nationalId }, dependencies);
      const capabilityId = latestLineCapabilityId(dependencies);
      const completion = {
        capabilityId,
        idToken: "fresh-line-id-token-for-recovery",
        newPassword: "line-recovery-password-123",
        passwordConfirmation: "line-recovery-password-123",
      };
      const results = await Promise.allSettled([
        completeLinePasswordRecoveryWithIdentityToken(completion, dependencies),
        completeLinePasswordRecoveryWithIdentityToken(completion, dependencies),
      ]);
      expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
      expect(dependencies.createReplacementIdentity).toHaveBeenCalledOnce();
      expect((await db.user.findUniqueOrThrow({ where: { id: target.userId } })).authSubject).toBe(dependencies.replacementSubject);

      const lost = await createLineRecoveryTarget(Role.PATIENT);
      const lostDependencies = lineRecoveryDependencies(lost.lineUserId);
      const replacementSubject = randomUUID();
      const createReplacementIdentity = vi.fn(async ({ userId, resetId }: { userId: string; resetId: string }) => {
        await db.lineAccountBinding.update({ where: { id: lost.bindingId }, data: { unlinkedAt: now, lineUserId: null } });
        return { authSubject: replacementSubject, providerLoginAlias: createProviderResetLoginAlias(userId, resetId) };
      });
      lostDependencies.createReplacementIdentity = createReplacementIdentity;
      await requestLinePasswordRecovery({ nationalId: lost.nationalId }, lostDependencies);
      await expect(completeLinePasswordRecoveryWithIdentityToken({ ...completion, capabilityId: latestLineCapabilityId(lostDependencies) }, lostDependencies)).rejects.toMatchObject({ code: "LINK_UNAVAILABLE" });
      expect(await db.user.findUniqueOrThrow({ where: { id: lost.userId } })).toMatchObject({ authSubject: lost.authSubject, passwordResetNoticePendingAt: null });
      expect(lostDependencies.deleteProviderIdentity).toHaveBeenCalledWith(replacementSubject);
      expect(lostDependencies.deleteProviderIdentity).not.toHaveBeenCalledWith(lost.authSubject);
      expect(await db.linePasswordRecoveryCapability.findFirstOrThrow({ where: { targetUserId: lost.userId } })).toMatchObject({ claimedAt: null, revokedAt: now });
      const oldCredentialProvider = {
        signInWithPassword: vi.fn(async ({ password }: { email: string; password: string }) => password === "old-password-before-reset"
          ? { data: { user: { id: lost.authSubject } }, error: null }
          : { data: { user: null }, error: new AuthApiError("Invalid login credentials", 400, "invalid_credentials") }),
        getUser: vi.fn(async () => ({ data: { user: { id: lost.authSubject } }, error: null, authorizeSession: async () => "ALLOWED" as const })),
        signOut: vi.fn(async () => ({ error: null })),
      };
      await expect(authenticateWithPassword({ nationalId: lost.nationalId, password: "old-password-before-reset" }, {
        provider: oldCredentialProvider,
        actorStore: createActorContextStore(db),
        attemptThrottle: { isBlocked: async () => false, recordFailure: async () => undefined },
      })).resolves.toMatchObject({ status: "AUTHORIZED", actor: { userId: lost.userId } });
    });

    it("applies national-ID and client-IP recovery throttles without changing the generic response", async () => {
      const throttle = createAuthAttemptThrottle({ database: db, secret: "rec2b-test-throttle-secret" });
      const identity = nationalIdFor(++sequence);
      const identityDependencies = {
        ...lineRecoveryDependencies(`U${"a".repeat(32)}`),
        attemptThrottle: throttle,
      };
      const identityMessages: string[] = [];
      for (let attempt = 0; attempt < 6; attempt += 1) {
        identityMessages.push((await requestLinePasswordRecovery({ nationalId: identity }, identityDependencies)).message);
      }
      expect(new Set(identityMessages).size).toBe(1);
      expect(identityDependencies.sendPush).not.toHaveBeenCalled();
      expect(await throttle.isBlocked({ scope: "RECOVERY_IDENTITY", identityHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: identity }), clientIp: null, now })).toBe(true);

      const sharedIp = "192.0.2.83";
      const ipMessages: string[] = [];
      const ipBlocked = () => throttle.isBlocked({ scope: "RECOVERY_IDENTITY", identityHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: nationalIdFor(sequence + 1) }), clientIp: sharedIp, now });
      for (let attempt = 0; attempt < 31; attempt += 1) {
        if (attempt === 29) expect(await ipBlocked()).toBe(false);
        const dependencies = {
          ...lineRecoveryDependencies(`U${attempt.toString(16).padStart(32, "0")}`),
          attemptThrottle: throttle,
          clientIpAddress: sharedIp,
        };
        ipMessages.push((await requestLinePasswordRecovery({ nationalId: nationalIdFor(++sequence) }, dependencies)).message);
      }
      expect(new Set(ipMessages).size).toBe(1);
      expect(await throttle.isBlocked({ scope: "RECOVERY_IDENTITY", identityHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: nationalIdFor(sequence + 1) }), clientIp: sharedIp, now })).toBe(true);
      const blockAudits = await db.auditEvent.findMany({ where: { action: "auth.recovery_identity.throttled" } });
      expect(JSON.stringify(blockAudits)).not.toContain(identity);
      expect(JSON.stringify(blockAudits)).not.toContain(sharedIp);
    });
  });

  describe("REC-2 authenticated password change reconciliation", () => {
    const later = new Date(now.getTime() + PASSWORD_CHANGE_RECONCILIATION_MIN_AGE_MS + 60_000);
    const operatorNote = "INC-2042: password change outcome unconfirmed";
    const throttle = { isBlocked: async () => false, recordFailure: async () => undefined };
    const changeInput = {
      currentPassword: "old-credential-password-123",
      newPassword: "new-credential-password-123",
      passwordConfirmation: "new-credential-password-123",
    };

    beforeEach(() => {
      vi.stubEnv("IDENTITY_HASH_SECRET", "rec2b-test-identity-hash-secret-32-chars");
      vi.stubEnv("DEMI_APP_SIGNING_SECRET", "rec2b-test-app-signing-secret-32-chars");
      vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
      vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
    });
    afterEach(() => vi.unstubAllEnvs());

    /** As getProtectedApplicationActor returns it: bound to the verified session that authorized the request. */
    function actorFor(target: { userId: string; personId: string }, role: Role): ActorContext {
      const actor: ActorContext = { userId: target.userId, personId: target.personId, roles: [role], hospitalMemberships: [], osmHospitalRelationships: [] };
      bindVerifiedAccountSession(actor, testSessionHash(target.userId));
      return actor;
    }

    /** Fails the nth serializable transaction to model a database outage after the provider answered. */
    function databaseFailingTransaction(failingCall: number): typeof db {
      let calls = 0;
      return new Proxy(db, {
        get(target, property) {
          if (property !== "$transaction") return Reflect.get(target, property);
          return (...args: Parameters<typeof db.$transaction>) => {
            calls += 1;
            if (calls === failingCall) return Promise.reject(new Error("database connection lost"));
            return target.$transaction(...args);
          };
        },
      });
    }

    async function fenceOperationId(userId: string): Promise<string> {
      const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
      if (!user.passwordChangeOperationId) throw new Error("Expected an unresolved password change fence");
      return user.passwordChangeOperationId;
    }

    async function fenceByProviderTimeout(actor: ActorContext): Promise<string> {
      await expect(changeAuthenticatedUserPassword(actor, changeInput, {
        liveSession: liveFor(actor.userId), database: db,
        provider: vi.fn(async () => { throw new Error("provider request timed out"); }),
        attemptThrottle: throttle,
        now: () => now,
      })).rejects.toBeInstanceOf(PasswordChangeOutcomeUncertainError);
      return fenceOperationId(actor.userId);
    }

    async function issueLineCapability(target: { userId: string; nationalId: string }): Promise<string> {
      const capability = await issueLinePasswordRecoveryCapability({
        userId: target.userId,
        identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: target.nationalId }),
      }, { database: db, now: () => now });
      if (!capability) throw new Error("Expected a pending LINE recovery capability");
      await confirmLinePasswordRecoveryDelivery(capability.resetId, { database: db, now: () => now });
      return capability.resetId;
    }

    function lineAvailability(target: { lineUserId: string }, capabilityId: string) {
      return getLinePasswordRecoveryAvailabilityByCapabilityId(
        capabilityId,
        createLineSubjectFingerprint(target.lineUserId).fingerprint,
        { database: db, now: () => now },
      );
    }

    function reconcile(userId: string, operationId: string, at: Date = later) {
      return reconcileUnresolvedPasswordChange({ userId, operationId, operatorNote }, { database: db, now: () => at });
    }

    describe("LINE recovery availability under database errors (F-07)", () => {
      const serializationFailures = [
        ["P2034", () => new Prisma.PrismaClientKnownRequestError("write conflict", { code: "P2034", clientVersion: "test" })],
        ["P2010 with SQLSTATE 40001", () => new Prisma.PrismaClientKnownRequestError("raw query failed", {
          code: "P2010", clientVersion: "test", meta: { code: "40001" },
        })],
      ] as const;

      /** Real transactions; only the credential-fence read can be made to fail. `onCheck` receives the attempt number. */
      function availabilityWithCheck(
        target: { lineUserId: string }, capabilityId: string, onCheck: (attempt: number) => Promise<void>,
      ) {
        let attempts = 0;
        const check = vi.fn(async () => {
          attempts += 1;
          await onCheck(attempts);
        });
        const database = new Proxy(db, {
          get(root, property) {
            if (property !== "$transaction") return Reflect.get(root, property);
            return (operation: (transaction: Prisma.TransactionClient) => Promise<unknown>, options?: object) =>
              root.$transaction((transaction) => operation(new Proxy(transaction, {
                get(client, model) {
                  if (model !== "user") return Reflect.get(client, model);
                  return new Proxy(client.user, {
                    get(delegate, method) {
                      if (method !== "findUnique") return Reflect.get(delegate, method);
                      return async (args: Prisma.UserFindUniqueArgs) => {
                        if (args.select?.passwordChangeOperationId) await check();
                        return delegate.findUnique(args);
                      };
                    },
                  });
                },
              })), options);
          },
        });
        const result = getLinePasswordRecoveryAvailabilityByCapabilityId(
          capabilityId, createLineSubjectFingerprint(target.lineUserId).fingerprint, { database, now: () => now },
        );
        return { result, check };
      }

      it.each(serializationFailures)("retries %s and evaluates the credential again", async (_label, failure) => {
        const line = await createLineRecoveryTarget(Role.PATIENT);
        const capabilityId = await issueLineCapability(line);

        const recovered = availabilityWithCheck(line, capabilityId, async (attempt) => {
          if (attempt === 1) throw failure();
        });
        await expect(recovered.result).resolves.toBe("READY");
        expect(recovered.check).toHaveBeenCalledTimes(2);

        // The credential is fenced between the attempts: the retry reports the new state, not the first one.
        const fenced = availabilityWithCheck(line, capabilityId, async (attempt) => {
          if (attempt > 1) return;
          await db.user.update({ where: { id: line.userId }, data: { passwordChangeOperationId: randomUUID(), passwordChangeStartedAt: now } });
          throw failure();
        });
        await expect(fenced.result).resolves.toBe("EXPIRED");
        expect(fenced.check).toHaveBeenCalledTimes(2);
      });

      it.each([
        ["exhausted retries", serializationFailures[0][1], 3],
        ["a lost connection", () => new Prisma.PrismaClientInitializationError("cannot reach database at private-host", "test"), 1],
        ["an unexpected error", () => new TypeError("private detail"), 1],
      ] as const)("reports %s as a safe infrastructure error, never as EXPIRED", async (_label, failure, attempts) => {
        const line = await createLineRecoveryTarget(Role.PATIENT);
        const capabilityId = await issueLineCapability(line);
        const failed = availabilityWithCheck(line, capabilityId, async () => { throw failure(); });

        const error: unknown = await failed.result.then(() => null, (reason: unknown) => reason);
        expect(error).toMatchObject({ code: "INFRASTRUCTURE", message: "Mediated password reset could not be completed" });
        expect(failed.check).toHaveBeenCalledTimes(attempts);
        expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: capabilityId } }))
          .toMatchObject({ revokedAt: null, claimedAt: null });
      });

      it("keeps answering a wrong LINE identity before the credential state is read", async () => {
        const line = await createLineRecoveryTarget(Role.PATIENT);
        const capabilityId = await issueLineCapability(line);
        await db.user.update({ where: { id: line.userId }, data: { passwordChangeOperationId: randomUUID(), passwordChangeStartedAt: now } });
        const other = availabilityWithCheck({ lineUserId: `U${"f".repeat(32)}` }, capabilityId, async () => undefined);
        await expect(other.result).resolves.toBe("OTHER_LINE");
        expect(other.check).not.toHaveBeenCalled();
        await expect(availabilityWithCheck(line, randomUUID(), async () => undefined).result).resolves.toBe("EXPIRED");
      });
    });

    it("revokes earlier unclaimed Workforce, Patient and LINE capabilities before releasing each unresolved fence", async () => {
      const hospital = await createHospital();
      const owner = await createOwner(hospital.id);
      const staff = await createTarget("staff", hospital.id);
      const patient = await createTarget("patient", hospital.id);
      const line = await createLineRecoveryTarget(Role.PATIENT);
      const staffReset = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, staff.relationshipId, "ONLINE"), { database: db, now: () => now });
      const patientReset = await issueMediatedPasswordReset(owner, issueInput("patient", hospital.id, patient.relationshipId, "ONLINE"), { database: db, now: () => now });
      const lineCapabilityId = await issueLineCapability(line);
      expect(await db.workforceActivation.count({ where: { id: staffReset.resetId } })).toBe(1);
      expect(await db.accountRecovery.count({ where: { id: patientReset.resetId } })).toBe(1);

      // Confirmed provider success, then the finalizing transaction fails: the capability revocation never committed.
      const confirmedProvider = vi.fn(async () => undefined);
      await expect(changeAuthenticatedUserPassword(actorFor(staff, Role.HOSPITAL), changeInput, {
        // 1: process lease, 2: fence reservation, 3: finalization.
        liveSession: liveFor(staff.userId), database: databaseFailingTransaction(3),
        provider: confirmedProvider,
        attemptThrottle: throttle,
        now: () => now,
      })).rejects.toBeInstanceOf(PasswordChangeOutcomeUncertainError);
      expect(confirmedProvider).toHaveBeenCalledOnce();
      const staffOperation = await fenceOperationId(staff.userId);
      // Provider timeout: the password may or may not have changed.
      const patientOperation = await fenceByProviderTimeout(actorFor(patient, Role.PATIENT));
      // Process terminated during the provider request: only the reserved fence survives.
      const lineOperation = randomUUID();
      await db.user.update({ where: { id: line.userId }, data: { passwordChangeOperationId: lineOperation, passwordChangeStartedAt: now } });

      expect(await db.user.findUniqueOrThrow({ where: { id: staff.userId } })).toMatchObject({ passwordChangeReconciliationRequiredAt: now });
      expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: staffReset.resetId } })).toMatchObject({ revokedAt: null });
      await expect(getMediatedPasswordResetAvailability(staffReset.token, { database: db, now: () => now })).rejects.toBeInstanceOf(ConflictError);
      await expect(getMediatedPasswordResetAvailability(patientReset.token, { database: db, now: () => now })).rejects.toBeInstanceOf(ConflictError);
      await expect(lineAvailability(line, lineCapabilityId)).resolves.toBe("EXPIRED");
      expect((await listUnresolvedPasswordChangeOperations({ database: db })).map(({ operationId }) => operationId).sort())
        .toEqual([staffOperation, patientOperation, lineOperation].sort());

      // Review F-09: the release also revokes every registered session and leaves a pending boundary, atomically.
      await expect(reconcile(staff.userId, staffOperation)).resolves.toEqual({
        outcome: "RELEASED", revoked: { workforce: 1, patient: 0, line: 0 }, sessions: { revokedCount: 1, generation: 1 },
      });
      await expect(reconcile(patient.userId, patientOperation)).resolves.toEqual({
        outcome: "RELEASED", revoked: { workforce: 0, patient: 1, line: 0 }, sessions: { revokedCount: 1, generation: 1 },
      });
      await expect(reconcile(line.userId, lineOperation)).resolves.toEqual({
        outcome: "RELEASED", revoked: { workforce: 0, patient: 0, line: 1 }, sessions: { revokedCount: 0, generation: 1 },
      });
      for (const userId of [staff.userId, patient.userId, line.userId]) {
        expect(await db.accountSession.count({ where: { userId, revokedAt: null } })).toBe(0);
        expect(await db.accountSessionBoundary.findMany({ where: { userId }, select: { generation: true, providerConfirmedAt: true }, take: 2 }))
          .toEqual([{ generation: 1, providerConfirmedAt: null }]);
      }

      expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: staffReset.resetId } })).toMatchObject({ revokedAt: later, claimedAt: null });
      expect(await db.accountRecovery.findUniqueOrThrow({ where: { id: patientReset.resetId } })).toMatchObject({ revokedAt: later, claimedAt: null });
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: lineCapabilityId } })).toMatchObject({ revokedAt: later, claimedAt: null });
      await expect(getMediatedPasswordResetAvailability(staffReset.token, { database: db, now: () => now })).rejects.toBeInstanceOf(NotFoundError);
      await expect(getMediatedPasswordResetAvailability(patientReset.token, { database: db, now: () => now })).rejects.toBeInstanceOf(NotFoundError);
      await expect(lineAvailability(line, lineCapabilityId)).resolves.toBe("EXPIRED");
      await expect(listUnresolvedPasswordChangeOperations({ database: db })).resolves.toEqual([]);
      for (const userId of [staff.userId, patient.userId, line.userId]) {
        expect(await db.user.findUniqueOrThrow({ where: { id: userId } })).toMatchObject({
          passwordChangeOperationId: null, passwordChangeStartedAt: null, passwordChangeReconciliationRequiredAt: null,
        });
      }

      const audits = await db.auditEvent.findMany({ where: { action: "account.password_change.reconciled" } });
      expect(audits).toHaveLength(3);
      const auditFor = (userId: string) => audits.find(({ resourceId }) => resourceId === userId);
      expect(auditFor(staff.userId)).toMatchObject({
        actorUserId: null,
        resourceType: "User",
        metadata: {
          operationId: staffOperation,
          operationStartedAt: now.toISOString(),
          reconciliationRequiredAt: now.toISOString(),
          fenceReason: "OUTCOME_UNCERTAIN",
          providerOutcome: "UNVERIFIED",
          procedure: "REVOKE_UNCLAIMED_AND_SESSIONS_AND_RELEASE",
          operatorNote,
          outcome: "RELEASED",
          revokedWorkforceResets: 1,
          revokedPatientRecoveries: 0,
          revokedLineCapabilities: 0,
          revokedAccountSessions: 1,
          sessionGeneration: 1,
        },
      });
      expect(auditFor(line.userId)).toMatchObject({ metadata: { operationId: lineOperation, reconciliationRequiredAt: null, fenceReason: "PROCESS_INTERRUPTED", revokedLineCapabilities: 1 } });
      const serializedAudits = JSON.stringify(audits);
      for (const secret of [staff.nationalId, patient.nationalId, line.nationalId, line.lineUserId, changeInput.currentPassword, changeInput.newPassword, staffReset.token, staff.authSubject]) {
        expect(serializedAudits).not.toContain(secret);
      }

      // Released accounts resume permitted credential operations.
      await expect(changeAuthenticatedUserPassword(actorFor(staff, Role.HOSPITAL), changeInput, {
        liveSession: liveFor(staff.userId), database: db,
        provider: vi.fn(async () => undefined),
        attemptThrottle: throttle,
        now: () => later,
      })).resolves.toEqual({ otherSessionsRevoked: true });
      await expect(issueLinePasswordRecoveryCapability({
        userId: line.userId,
        identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: line.nationalId }),
      }, { database: db, now: () => later })).resolves.not.toBeNull();
    });

    it("keeps valid links after a definite rejection or a never-started update, leaving nothing to reconcile", async () => {
      const line = await createLineRecoveryTarget(Role.PATIENT);
      const capabilityId = await issueLineCapability(line);

      for (const error of [new PasswordChangeProviderRejectedError(), new PasswordChangeProviderNotStartedError()]) {
        await expect(changeAuthenticatedUserPassword(actorFor(line, Role.PATIENT), changeInput, {
          liveSession: liveFor(line.userId), database: db,
          provider: vi.fn(async () => { throw error; }),
          attemptThrottle: throttle,
          now: () => now,
        })).rejects.toBe(error);
        expect(await db.user.findUniqueOrThrow({ where: { id: line.userId } })).toMatchObject({ passwordChangeOperationId: null });
        await expect(lineAvailability(line, capabilityId)).resolves.toBe("READY");
      }
      await expect(reconcile(line.userId, randomUUID())).rejects.toBeInstanceOf(NotFoundError);
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: capabilityId } })).toMatchObject({ revokedAt: null });
      expect(await db.auditEvent.count({ where: { action: { startsWith: "account.password_change." } } })).toBe(0);
    });

    it("retains the fence for a recent operation, a stale operation ID and an unresolved claimed reset", async () => {
      const line = await createLineRecoveryTarget(Role.PATIENT);
      const capabilityId = await issueLineCapability(line);
      const operationId = await fenceByProviderTimeout(actorFor(line, Role.PATIENT));

      await expect(reconcile(line.userId, operationId, new Date(now.getTime() + 5 * 60_000)))
        .resolves.toEqual({ outcome: "RETAINED", reason: "OPERATION_TOO_RECENT" });
      await expect(reconcile(line.userId, randomUUID())).rejects.toBeInstanceOf(NotFoundError);
      expect(await fenceOperationId(line.userId)).toBe(operationId);
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: capabilityId } })).toMatchObject({ revokedAt: null });
      expect(await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_change.reconciliation_retained", resourceId: line.userId } }))
        .toMatchObject({ metadata: { operationId, outcome: "RETAINED", retainedReason: "OPERATION_TOO_RECENT", operatorNote } });

      const hospital = await createHospital();
      const owner = await createOwner(hospital.id);
      const staff = await createTarget("staff", hospital.id);
      const reset = await issueMediatedPasswordReset(owner, issueInput("staff", hospital.id, staff.relationshipId, "ONLINE"), { database: db, now: () => now });
      const staffOperation = await fenceByProviderTimeout(actorFor(staff, Role.HOSPITAL));
      for (const unresolved of [
        { claimedAt: now, operationState: WorkforceActivationOperationState.CLAIMED, reconciliationRequiredAt: null },
        { claimedAt: now, operationState: WorkforceActivationOperationState.RECONCILIATION_REQUIRED, reconciliationRequiredAt: now },
      ]) {
        await db.workforceActivation.update({ where: { id: reset.resetId }, data: unresolved });
        await expect(reconcile(staff.userId, staffOperation)).resolves.toEqual({ outcome: "RETAINED", reason: "RECOVERY_UNRESOLVED" });
        expect(await db.workforceActivation.findUniqueOrThrow({ where: { id: reset.resetId } })).toMatchObject({ ...unresolved, revokedAt: null, usedAt: null });
        expect(await fenceOperationId(staff.userId)).toBe(staffOperation);
      }
      expect(await db.auditEvent.count({ where: { action: "account.password_change.reconciled" } })).toBe(0);
    });

    it("retains the fence while the original provider request is still open past the minimum age", async () => {
      const line = await createLineRecoveryTarget(Role.PATIENT);
      const capabilityId = await issueLineCapability(line);
      let signalProviderStarted: (() => void) | undefined;
      let finishProvider: ((result: "SUCCESS" | "TIMEOUT") => void) | undefined;
      const providerStarted = new Promise<void>((resolve) => { signalProviderStarted = resolve; });
      const providerOutcome = new Promise<"SUCCESS" | "TIMEOUT">((resolve) => { finishProvider = resolve; });
      const provider = vi.fn(async (input: { deadline: number; signal: AbortSignal }) => {
        expect(input.deadline).toBeGreaterThan(Date.now());
        expect(input.signal.aborted).toBe(false);
        signalProviderStarted?.();
        if (await providerOutcome === "TIMEOUT") throw new Error("provider request timed out");
      });
      const change = changeAuthenticatedUserPassword(actorFor(line, Role.PATIENT), changeInput, {
        liveSession: liveFor(line.userId), database: db, provider, attemptThrottle: throttle, now: () => now, sendLineMessage: async () => ({ kind: "ACCEPTED" }),
      });
      await providerStarted;
      const operationId = await fenceOperationId(line.userId);

      // Well past the minimum age, but the owning process still holds its lease: nothing may be released.
      const stuck = new Date(now.getTime() + 2 * PASSWORD_CHANGE_RECONCILIATION_MIN_AGE_MS);
      await expect(reconcile(line.userId, operationId, stuck)).resolves.toEqual({ outcome: "RETAINED", reason: "OPERATION_IN_FLIGHT" });
      expect(await fenceOperationId(line.userId)).toBe(operationId);
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: capabilityId } })).toMatchObject({ revokedAt: null });
      await expect(issueLinePasswordRecoveryCapability({
        userId: line.userId,
        identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: line.nationalId }),
      }, { database: db, now: () => stuck })).rejects.toBeInstanceOf(ConflictError);
      await expect(changeAuthenticatedUserPassword(actorFor(line, Role.PATIENT), changeInput, {
        liveSession: liveFor(line.userId), database: db, provider: vi.fn(), attemptThrottle: throttle, now: () => stuck,
      })).rejects.toBeInstanceOf(PasswordChangeRecoveryPendingError);
      expect(await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_change.reconciliation_retained", resourceId: line.userId } }))
        .toMatchObject({ metadata: { operationId, retainedReason: "OPERATION_IN_FLIGHT", providerDeadlineMs: 60_000 } });

      // The late provider success is finalized by its own process, which revokes the earlier link.
      finishProvider?.("SUCCESS");
      await expect(change).resolves.toEqual({ otherSessionsRevoked: true });
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: capabilityId } })).toMatchObject({ revokedAt: now });
      await expect(reconcile(line.userId, operationId, stuck)).rejects.toBeInstanceOf(NotFoundError);

      // Once the process has ended with an uncertain outcome its lease is free and reconciliation may release.
      const second = await createLineRecoveryTarget(Role.PATIENT);
      let signalSecondStarted: (() => void) | undefined;
      let finishSecond: (() => void) | undefined;
      const secondStarted = new Promise<void>((resolve) => { signalSecondStarted = resolve; });
      const secondCanFinish = new Promise<void>((resolve) => { finishSecond = resolve; });
      const secondChange = changeAuthenticatedUserPassword(actorFor(second, Role.PATIENT), changeInput, {
        liveSession: liveFor(second.userId), database: db,
        provider: vi.fn(async () => { signalSecondStarted?.(); await secondCanFinish; throw new Error("provider request timed out"); }),
        attemptThrottle: throttle,
        now: () => now,
      });
      await secondStarted;
      const secondOperation = await fenceOperationId(second.userId);
      await expect(reconcile(second.userId, secondOperation, stuck)).resolves.toEqual({ outcome: "RETAINED", reason: "OPERATION_IN_FLIGHT" });
      finishSecond?.();
      await expect(secondChange).rejects.toBeInstanceOf(PasswordChangeOutcomeUncertainError);
      await expect(reconcile(second.userId, secondOperation, stuck)).resolves.toMatchObject({ outcome: "RELEASED" });
      expect(await db.auditEvent.findFirstOrThrow({ where: { action: "account.password_change.reconciled", resourceId: second.userId } }))
        .toMatchObject({ metadata: { processLeaseFree: true, providerDeadlineMs: 60_000 } });
    });

    it("lets exactly one concurrent reconciliation release the fence and answers repeats idempotently", async () => {
      const line = await createLineRecoveryTarget(Role.PATIENT);
      const capabilityId = await issueLineCapability(line);
      const operationId = await fenceByProviderTimeout(actorFor(line, Role.PATIENT));

      const outcomes = await Promise.all([reconcile(line.userId, operationId), reconcile(line.userId, operationId)]);
      expect(outcomes.map(({ outcome }) => outcome).sort()).toEqual(["ALREADY_RELEASED", "RELEASED"]);
      await expect(reconcile(line.userId, operationId)).resolves.toEqual({ outcome: "ALREADY_RELEASED" });
      expect(await db.auditEvent.count({ where: { action: "account.password_change.reconciled", resourceId: line.userId } })).toBe(1);
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: capabilityId } })).toMatchObject({ revokedAt: later });

      // A newer operation is not touched by a repeat with the reconciled ID.
      const newerOperation = await fenceByProviderTimeout(actorFor(line, Role.PATIENT));
      await expect(reconcile(line.userId, operationId)).resolves.toEqual({ outcome: "ALREADY_RELEASED" });
      expect(await fenceOperationId(line.userId)).toBe(newerOperation);
    });

    it("never lets recovery issuance or claim racing a reconciliation reuse a pre-change capability", async () => {
      const issuing = await createLineRecoveryTarget(Role.PATIENT);
      const issuingCapabilityId = await issueLineCapability(issuing);
      const issuingOperation = await fenceByProviderTimeout(actorFor(issuing, Role.PATIENT));
      const [reconciled, issued] = await Promise.allSettled([
        reconcile(issuing.userId, issuingOperation),
        issueLinePasswordRecoveryCapability({
          userId: issuing.userId,
          identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: issuing.nationalId }),
        }, { database: db, now: () => later }),
      ]);
      expect(reconciled).toMatchObject({ status: "fulfilled", value: { outcome: "RELEASED" } });
      if (issued.status === "rejected") expect(issued.reason).toBeInstanceOf(ConflictError);
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: issuingCapabilityId } })).toMatchObject({ revokedAt: later });
      const usable = await db.linePasswordRecoveryCapability.findMany({ where: { targetUserId: issuing.userId, revokedAt: null } });
      expect(usable.map(({ id }) => id)).toEqual(issued.status === "fulfilled" && issued.value ? [issued.value.resetId] : []);

      const claiming = await createLineRecoveryTarget(Role.PATIENT);
      const claimingCapabilityId = await issueLineCapability(claiming);
      const claimingOperation = await fenceByProviderTimeout(actorFor(claiming, Role.PATIENT));
      const claimDependencies = lineRecoveryDependencies(claiming.lineUserId);
      const [claimReconciled, claim] = await Promise.allSettled([
        reconcile(claiming.userId, claimingOperation),
        completeLinePasswordRecoveryWithIdentityToken({
          capabilityId: claimingCapabilityId,
          idToken: "fresh-line-id-token-for-recovery",
          newPassword: "line-recovery-password-123",
          passwordConfirmation: "line-recovery-password-123",
        }, claimDependencies),
      ]);
      expect(claimReconciled).toMatchObject({ status: "fulfilled", value: { outcome: "RELEASED" } });
      expect(claim).toMatchObject({ status: "rejected", reason: { code: "LINK_UNAVAILABLE" } });
      expect(claimDependencies.createReplacementIdentity).not.toHaveBeenCalled();
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: claimingCapabilityId } })).toMatchObject({ revokedAt: later, claimedAt: null });
    });

    it("rolls back a failed reconciliation transaction and keeps the fence and links unchanged", async () => {
      const line = await createLineRecoveryTarget(Role.PATIENT);
      const capabilityId = await issueLineCapability(line);
      const operationId = await fenceByProviderTimeout(actorFor(line, Role.PATIENT));
      const failingAudit = new Proxy(db, {
        get(target, property) {
          if (property !== "$transaction") return Reflect.get(target, property);
          return (operation: (transaction: Prisma.TransactionClient) => Promise<unknown>, options?: Parameters<typeof db.$transaction>[1]) =>
            target.$transaction((transaction) => operation(new Proxy(transaction, {
              get(client, name) {
                if (name !== "auditEvent") return Reflect.get(client, name);
                return { findFirst: client.auditEvent.findFirst.bind(client.auditEvent), create: async () => { throw new Error("audit store unavailable"); } };
              },
            })), options);
        },
      });

      await expect(reconcileUnresolvedPasswordChange({ userId: line.userId, operationId, operatorNote }, { database: failingAudit, now: () => later }))
        .rejects.toBeInstanceOf(InfrastructureError);
      expect(await fenceOperationId(line.userId)).toBe(operationId);
      expect(await db.linePasswordRecoveryCapability.findUniqueOrThrow({ where: { id: capabilityId } })).toMatchObject({ revokedAt: null });
      expect(await db.auditEvent.count({ where: { action: { startsWith: "account.password_change." } } })).toBe(0);

      await expect(reconcileUnresolvedPasswordChange({ userId: line.userId, operationId, operatorNote: `INC-2042 ${line.nationalId}` }, { database: db, now: () => later }))
        .rejects.toBeInstanceOf(ValidationError);
      expect(await fenceOperationId(line.userId)).toBe(operationId);
      await expect(reconcile(line.userId, operationId)).resolves.toMatchObject({ outcome: "RELEASED" });
    });
  });

  it("requires explicit reconciliation before recovery can restore a legacy mixed workforce account", async () => {
    const hospital = await createHospital();
    const owner = await createOwner(hospital.id);
    const admin = await createAdmin();
    const target = await createTarget("osm", hospital.id);
    const staff = await db.hospitalMembership.create({ data: { userId: target.userId, hospitalId: hospital.id, membershipType: MembershipType.MEMBER, status: MembershipStatus.ACTIVE } });
    const relationship = await db.osmHospitalRelationship.findUniqueOrThrow({ where: { id: target.relationshipId } });
    await lockSuspectedTakeover(owner, { kind: "osm", relationshipId: relationship.id, targetHospitalId: hospital.id, expectedUpdatedAt: relationship.updatedAt.toISOString(), confirmation: "สงสัยว่ามีผู้อื่นใช้บัญชีนี้" }, { database: db, now: () => now, revokeProviderSessions: async () => "CONFIRMED" });
    const before = await db.user.findUniqueOrThrow({ where: { id: target.userId } });
    const audits = await db.auditEvent.count();
    await expect(issueMediatedPasswordReset(admin, issueInput("osm", hospital.id, target.relationshipId), { database: db, now: () => now })).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await db.user.findUniqueOrThrow({ where: { id: target.userId } })).toEqual(before);
    expect(await db.hospitalMembership.findUniqueOrThrow({ where: { id: staff.id } })).toMatchObject({ status: MembershipStatus.SUSPENDED });
    expect(await db.osmHospitalRelationship.findUniqueOrThrow({ where: { id: relationship.id } })).toMatchObject({ status: MembershipStatus.SUSPENDED });
    expect(await db.auditEvent.count()).toBe(audits);
    expect(await db.workforceActivation.count({ where: { userId: target.userId } })).toBe(0);
  });

});
