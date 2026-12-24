import { randomBytes, randomUUID } from "node:crypto";

import { HospitalStatus, MembershipStatus, MembershipType, Prisma, PrismaClient, Profession, Role, UserStatus } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import { reconcileFirstActivation } from "@/modules/account-security/services/first-activation-reconciliation-service";
import { issueMediatedPasswordReset } from "@/modules/account-security/services/mediated-password-reset-service";
import { createActorContextStore } from "@/modules/auth/services/actor-context-service";
import type { AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import { revokeAllOtherMyAccountSessions, revokeMyAccountSession } from "@/modules/auth/services/account-session-management-service";
import { authorizeAccountSession, lockAccountSessionOwner } from "@/modules/auth/services/account-session-registry";
import { isAccountAccessAllowedInTransaction } from "@/modules/auth/services/credential-recovery-state";
import { assertRequiredActorSessionInTransaction, bindVerifiedAccountSession } from "@/modules/auth/services/verified-account-session";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { acceptAppointmentGrant, proposeAppointmentGrant, revokeAppointmentGrant } from "@/modules/family/services/appointment-grant-service";
import {
  acceptCaregiverInvitation, CAREGIVER_INVITATION_TTL_MS, createCaregiverInvitation, rejectCaregiverInvitation, reissueCaregiverInvitationLink,
  revokeCaregiverRelationship, revokePendingCaregiverInvitation, updateCaregiverRelationshipLabel, withdrawOwnCaregiverRelationship,
} from "@/modules/family/services/caregiver-relationship-service";
import { acceptResourceGrant, proposeResourceGrant, revokeResourceGrant } from "@/modules/family/services/caregiver-resource-grant-service";
import {
  applyHospitalBulkRegistration, createHospital, renameHospital, restoreHospital, restoreRetiredHospital, retireHospital, retireHospitals, suspendHospital,
} from "@/modules/hospital-governance/services/hospital-governance-service";
import { approveHospitalOnboarding, rejectHospitalOnboarding } from "@/modules/hospital-onboarding/services/hospital-onboarding-service";
import {
  cancelParentOwnerInvitation, changeParentOwnerInvitee, inviteParentOwner, issueParentOwnerLink, revokeParentOwnerLink,
} from "@/modules/hospital-onboarding/services/parent-owner-invitation-service";
import {
  acceptChildOwnerInvitation, cancelPendingChildFacility, changeChildOwnerInvitee, createChildFacility, declineChildOwnerInvitation,
  inviteReplacementChildOwner, issueChildOwnerLink, renameChildFacility, revokeChildOwnerLink,
} from "@/modules/hospital-service-areas/services/child-facility-service";
import {
  adminEndHospitalServiceArea, clearHospitalNetworkRole, setHospitalNetworkRole, transferHospitalServiceArea,
} from "@/modules/hospital-service-areas/services/hospital-network-governance-service";
import { attachHospitalServiceArea, endHospitalServiceArea } from "@/modules/hospital-service-areas/services/hospital-service-area-service";
import { setHospitalSelfRegistrationEnabled } from "@/modules/hospital-settings/services/hospital-self-registration-settings-service";
import { assignOsmToPatient, assignOsmToPatients, unassignOsmFromPatient } from "@/modules/patient-assignment/services/patient-osm-assignment-service";
import { correctPatientName, correctWorkforcePersonName } from "@/modules/patient-hospital-profile/services/patient-name-correction-service";
import { lockFirstCredentialOperation } from "@/modules/identity/services/first-credential-serialization";
import { deleteUnusedUserRecord } from "@/modules/user-management/services/user-record-deletion-service";
import { lockSuspectedTakeover } from "@/modules/user-management/services/user-takeover-service";
import {
  demoteHospitalOwner, issueWorkforceActivationSlips, promoteHospitalOwner, provisionHospitalMember, provisionOsm, provisionWorkforceBulk,
  regenerateWorkforceActivation, releaseWorkforceRelationship, restoreHospitalMembership, restoreOsmRelationship, revokeIssuedWorkforceActivation,
  revokeWorkforceActivation, suspendHospitalMembership, suspendOsmRelationship, updateHospitalMembershipProfession, updateWorkforceContactPhone,
} from "@/modules/workforce/services/workforce-service";

/**
 * ADR-0041: real PostgreSQL, independent connections. Every ordering is forced by a transaction that is held open and
 * observed through pg_blocking_pids; nothing depends on sleeps or on which promise starts first.
 */
const db = getPrisma();
const second = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const userAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36";
const newHash = (): AccountSessionHash => randomBytes(32).toString("hex") as AccountSessionHash;
const UNAUTHENTICATED = { code: "UNAUTHENTICATED" };
const phone = "0812345678";
let sequence = 77_000;
/** Fixture rows of this file; users that a service provisions are found through these hospitals. */
const userIds: string[] = [];
const hospitalIds: string[] = [];

type Database = PrismaClient;
type Session = { id: string; hash: AccountSessionHash };
type SignedIn = { actor: ActorContext; session: Session };

function nationalId(): string {
  const firstTwelve = `4${String(++sequence).padStart(11, "0")}`;
  const sum = Array.from(firstTwelve, Number).reduce((total, digit, index) => total + digit * (13 - index), 0);
  return `${firstTwelve}${(11 - (sum % 11)) % 10}`;
}

/** Registers one more device for the actor's account, as a login does. */
async function session(userId: string): Promise<Session> {
  const hash = newHash();
  expect(await authorizeAccountSession({ userId }, hash, "LOGIN", userAgent, new Date())).toBe("ALLOWED");
  return { hash, id: (await db.accountSession.findUniqueOrThrow({ where: { sessionHash: hash }, select: { id: true } })).id };
}

async function signIn(actor: ActorContext): Promise<SignedIn> {
  const signedIn = { ...actor };
  const current = await session(actor.userId);
  bindVerifiedAccountSession(signedIn, current.hash);
  return { actor: signedIn, session: current };
}

async function account(roles: Role[], status: UserStatus = UserStatus.ACTIVE): Promise<ActorContext> {
  const person = await db.person.create({ data: { identityKeyHash: randomBytes(32).toString("hex"), givenName: "ทดสอบ", familyName: "สิทธิ์" } });
  const user = await db.user.create({ data: { personId: person.id, status, authSubject: randomUUID(), roles: { create: roles.map(role => ({ role })) } } });
  userIds.push(user.id);
  return { userId: user.id, personId: person.id, roles, hospitalMemberships: [], osmHospitalRelationships: [] };
}

async function hospital(status: HospitalStatus = HospitalStatus.ACTIVE): Promise<{ id: string; updatedAt: Date }> {
  const created = await db.hospital.create({
    data: { hospitalCode: `SS${randomUUID().replaceAll("-", "").slice(0, 20).toUpperCase()}`, name: `โรงพยาบาล ${randomUUID().slice(0, 8)}`, status },
    select: { id: true, updatedAt: true },
  });
  hospitalIds.push(created.id);
  return created;
}

async function staff(hospitalId: string, membershipType: MembershipType): Promise<{ actor: ActorContext; membershipId: string; updatedAt: Date }> {
  const actor = await account([Role.HOSPITAL]);
  const membership = await db.hospitalMembership.create({
    data: { userId: actor.userId, hospitalId, membershipType, profession: Profession.NURSE, status: MembershipStatus.ACTIVE },
  });
  return {
    membershipId: membership.id, updatedAt: membership.updatedAt,
    actor: { ...actor, hospitalMemberships: [{
      hospitalId, membershipType, profession: Profession.NURSE, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE,
    }] },
  };
}

async function osm(hospitalId: string): Promise<{ userId: string; relationshipId: string; updatedAt: Date }> {
  const { userId } = await account([Role.OSM]);
  const relationship = await db.osmHospitalRelationship.create({ data: { userId, hospitalId, status: MembershipStatus.ACTIVE } });
  return { userId, relationshipId: relationship.id, updatedAt: relationship.updatedAt };
}

async function family(): Promise<{ patient: ActorContext; caregiver: ActorContext; relationshipId: string }> {
  const patient = await account([Role.PATIENT]);
  const caregiver = await account([Role.CAREGIVER]);
  const profile = await db.patientProfile.create({ data: { personId: patient.personId } });
  const now = new Date();
  const invitation = await db.caregiverInvitation.create({ data: {
    patientProfileId: profile.id, issuedByUserId: patient.userId, caregiverUserId: caregiver.userId, caregiverPersonId: caregiver.personId,
    tokenHash: randomBytes(32).toString("hex"), status: "ACCEPTED", acceptanceContractVersion: "family-delegation-v1", issuedAt: now, acceptedAt: now, expiresAt: new Date(now.getTime() + CAREGIVER_INVITATION_TTL_MS),
  } });
  const relationship = await db.caregiverRelationship.create({ data: {
    patientProfileId: profile.id, caregiverUserId: caregiver.userId, sourceInvitationId: invitation.id, status: "ACTIVE", activatedAt: now,
  } });
  return { patient, caregiver, relationshipId: relationship.id };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((settle, fail) => { resolve = settle; reject = fail; });
  return { promise, resolve, reject };
}

const backendPid = async (tx: Pick<PrismaClient, "$queryRaw">): Promise<number> =>
  (await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS "pid"`)[0].pid;

/** Resolves once another backend waits for `blockerPid`; the bound only limits a broken test. */
async function untilBlockedBy(blockerPid: number): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    const [{ waiting }] = await db.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS "waiting" FROM pg_stat_activity WHERE ${blockerPid}::int = ANY(pg_blocking_pids(pid))`;
    if (waiting > 0) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  throw new Error("No backend is blocked by the held transaction");
}

/** A client whose first transaction finishes all its statements, reports its backend, then waits before committing. */
function heldBeforeCommit(client: PrismaClient): { database: Database; reached: Promise<number>; release: () => void } {
  const reached = deferred<number>();
  const gate = deferred<void>();
  let held = false;
  const database = new Proxy(client, {
    get(target, property) {
      if (property !== "$transaction") return Reflect.get(target, property, target) as unknown;
      return (work: (tx: never) => Promise<unknown>, options?: object) => target.$transaction(async tx => {
        const result = await work(tx as never).catch((error: unknown) => { reached.reject(error); throw error; });
        if (!held) {
          held = true;
          reached.resolve(await backendPid(tx));
          await gate.promise;
        }
        return result;
      }, { ...options, timeout: 20_000 });
    },
  });
  return { database, reached: reached.promise, release: () => gate.resolve() };
}

/** Holds an uncommitted revocation of one session, exactly as revokeMyAccountSession orders its locks. */
async function holdRevocation(owner: { userId: string; sessionId: string }): Promise<{ pid: number; commit: () => Promise<void> }> {
  const reached = deferred<number>();
  const gate = deferred<void>();
  const transaction = second.$transaction(async tx => {
    await lockAccountSessionOwner(tx, owner.userId, "NO KEY UPDATE");
    await tx.accountSession.update({ where: { id: owner.sessionId }, data: { revokedAt: new Date(), revokeReason: "USER_REVOKED" } });
    reached.resolve(await backendPid(tx));
    await gate.promise;
  }, { timeout: 20_000 });
  return { pid: await reached.promise, commit: async () => { gate.resolve(); await transaction; } };
}

/** Domain audit events of the actor; the session lifecycle writes its own SESSION_* events. */
const auditsOf = (userId: string): Promise<number> => db.auditEvent.count({
  where: { actorUserId: userId, NOT: { action: { startsWith: "SESSION_" } } },
});

type FamilyCase = {
  actor: ActorContext;
  run: (actor: ActorContext, database: Database) => Promise<unknown>;
  /** The authority state the mutation changes. */
  state: () => Promise<unknown>;
};

const families: Record<string, () => Promise<FamilyCase>> = {
  "user management: record deletion": async () => {
    const { id } = await hospital();
    const owner = await staff(id, MembershipType.OWNER);
    const signedIn = await signIn(owner.actor);
    const created = await provisionHospitalMember(signedIn.actor, {
      nationalId: nationalId(), contactPhone: phone, givenName: "ผิด", familyName: "คน", targetHospitalId: id, profession: Profession.NURSE,
    });
    const row = await db.hospitalMembership.findUniqueOrThrow({ where: { id: created.relationshipId } });
    return {
      actor: owner.actor,
      run: (actor, database) => deleteUnusedUserRecord(actor, {
        kind: "staff", relationshipId: row.id, targetHospitalId: id, expectedUpdatedAt: row.updatedAt.toISOString(),
        confirmation: "ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน",
      }, database),
      state: () => db.user.count({ where: { id: created.userId } }),
    };
  },
  "workforce: person-name correction": async () => {
    const { id } = await hospital();
    const owner = await staff(id, MembershipType.OWNER);
    const target = await staff(id, MembershipType.MEMBER);
    return {
      actor: owner.actor,
      run: (actor, database) => correctWorkforcePersonName(actor, { kind: "staff", relationshipId: target.membershipId },
        { expectedVersion: 1, givenName: "ชื่อใหม่", familyName: "สกุลใหม่" }, database),
      state: () => db.person.findUniqueOrThrow({ where: { id: target.actor.personId }, select: { givenName: true, familyName: true } }),
    };
  },
  "membership: owner promotion": async () => {
    const { id } = await hospital();
    const owner = await staff(id, MembershipType.OWNER);
    const target = await staff(id, MembershipType.MEMBER);
    return {
      actor: owner.actor,
      run: (actor, database) => promoteHospitalOwner(actor, {
        relationshipId: target.membershipId, targetHospitalId: id, expectedUpdatedAt: target.updatedAt.toISOString(),
      }, { database }),
      state: () => db.hospitalMembership.findUniqueOrThrow({ where: { id: target.membershipId }, select: { membershipType: true } }),
    };
  },
  "OSM: suspension": async () => {
    const { id } = await hospital();
    const owner = await staff(id, MembershipType.OWNER);
    const target = await osm(id);
    return {
      actor: owner.actor,
      run: (actor, database) => suspendOsmRelationship(actor, {
        relationshipId: target.relationshipId, targetHospitalId: id, expectedUpdatedAt: target.updatedAt.toISOString(),
      }, { database }),
      state: () => db.osmHospitalRelationship.findUniqueOrThrow({ where: { id: target.relationshipId }, select: { status: true } }),
    };
  },
  "governance: hospital suspension": async () => {
    const target = await hospital();
    return {
      actor: await account([Role.ADMIN]),
      run: (actor, database) => suspendHospital(actor, { hospitalId: target.id, expectedUpdatedAt: target.updatedAt.toISOString() }, { database }),
      state: () => db.hospital.findUniqueOrThrow({ where: { id: target.id }, select: { status: true } }),
    };
  },
  "governance: onboarding rejection (READ COMMITTED)": async () => {
    const target = await hospital(HospitalStatus.PENDING_VERIFICATION);
    const applicant = await account([], UserStatus.PROVISIONED);
    const application = await db.hospitalOnboardingApplication.create({ data: { hospitalId: target.id, applicantUserId: applicant.userId, status: "PENDING" } });
    return {
      actor: await account([Role.ADMIN]),
      run: (actor, database) => rejectHospitalOnboarding(actor, { applicationId: application.id }, { database }),
      state: () => db.hospitalOnboardingApplication.findUniqueOrThrow({ where: { id: application.id }, select: { status: true, reviewedByUserId: true } }),
    };
  },
  "family: caregiver relationship revocation": async () => {
    const f = await family();
    return {
      actor: f.patient,
      run: (actor, database) => revokeCaregiverRelationship(actor, f.relationshipId, { database }),
      state: () => db.caregiverRelationship.findUniqueOrThrow({ where: { id: f.relationshipId }, select: { status: true } }),
    };
  },
  "family: resource grant proposal": async () => {
    const f = await family();
    return {
      actor: f.patient,
      run: (actor, database) => proposeResourceGrant(actor, { caregiverRelationshipId: f.relationshipId, resource: "MEDICATION" }, { database }),
      state: () => db.caregiverResourceGrant.count({ where: { caregiverRelationshipId: f.relationshipId } }),
    };
  },
};

afterAll(async () => {
  await second.$disconnect();
  const ofHospitals = { hospitalId: { in: hospitalIds } };
  const provisioned = [
    ...await db.hospitalMembership.findMany({ where: ofHospitals, select: { userId: true } }),
    ...await db.osmHospitalRelationship.findMany({ where: ofHospitals, select: { userId: true } }),
  ];
  const owners = [...new Set([...userIds, ...provisioned.map(({ userId }) => userId)])];
  const people = (await db.user.findMany({ where: { id: { in: owners } }, select: { personId: true } })).map(({ personId }) => personId);
  const ofUsers = { userId: { in: owners } };
  const ofPatients = { patientProfile: { personId: { in: people } } };
  await db.auditEvent.deleteMany({ where: { actorUserId: { in: owners } } });
  await db.linePasswordRecoveryCapability.deleteMany({ where: { targetUserId: { in: owners } } });
  await db.lineAccountBinding.deleteMany({ where: ofUsers });
  await db.accountRecovery.deleteMany({ where: { targetUserId: { in: owners } } });
  await db.caregiverResourceGrant.deleteMany({ where: { patientPersonId: { in: people } } });
  await db.caregiverRelationship.deleteMany({ where: ofPatients });
  await db.caregiverInvitation.deleteMany({ where: ofPatients });
  await db.patientHospitalRelationship.deleteMany({ where: ofPatients });
  await db.patientProfile.deleteMany({ where: { personId: { in: people } } });
  await db.workforceActivation.deleteMany({ where: ofUsers });
  await db.workforceBulkRowReceipt.deleteMany({ where: { actorUserId: { in: owners } } });
  await db.workforceBulkSubmission.deleteMany({ where: { actorUserId: { in: owners } } });
  await db.hospitalOnboardingApplication.deleteMany({ where: ofHospitals });
  await db.osmHospitalRelationship.deleteMany({ where: ofHospitals });
  await db.hospitalMembership.deleteMany({ where: ofHospitals });
  await db.accountSession.deleteMany({ where: ofUsers });
  await db.accountSessionBoundary.deleteMany({ where: ofUsers });
  await db.userRole.deleteMany({ where: ofUsers });
  await db.user.deleteMany({ where: { id: { in: owners } } });
  await db.hospital.deleteMany({ where: { id: { in: hospitalIds } } });
  await db.person.deleteMany({ where: { id: { in: people } } });
  expect(await db.user.count({ where: { id: { in: owners } } })).toBe(0);
});

describe("required session evidence", () => {
  const check = (actor: ActorContext) => db.$transaction(tx => assertRequiredActorSessionInTransaction(tx, actor));

  it("accepts the exact actor object that was authorized and nothing reconstructed from it", async () => {
    const { actor } = await signIn(await account([Role.HOSPITAL]));
    await expect(check(actor)).resolves.toBeUndefined();
    await expect(check({ ...actor })).rejects.toMatchObject(UNAUTHENTICATED);
    await expect(check(JSON.parse(JSON.stringify(actor)) as ActorContext)).rejects.toMatchObject(UNAUTHENTICATED);
    expect(JSON.stringify(actor)).not.toMatch(/session|hash/iu);
  });

  it("rejects missing evidence before any statement reaches the database", async () => {
    const actor = await account([Role.ADMIN]);
    const unusable = new Proxy({}, { get: () => { throw new Error("queried"); } }) as never;
    await expect(assertRequiredActorSessionInTransaction(unusable, actor)).rejects.toMatchObject(UNAUTHENTICATED);
  });

  it("rejects an unregistered digest, another owner's session, a revoked session and an unsupported hash version", async () => {
    const owner = await account([Role.HOSPITAL]);
    const other = await signIn(await account([Role.HOSPITAL]));
    const bound = (hash: AccountSessionHash): ActorContext => {
      const actor = { ...owner };
      bindVerifiedAccountSession(actor, hash);
      return actor;
    };
    await expect(check(bound(newHash()))).rejects.toMatchObject(UNAUTHENTICATED);
    await expect(check(bound(other.session.hash))).rejects.toMatchObject(UNAUTHENTICATED);

    const { actor, session: own } = await signIn(owner);
    await db.accountSession.update({ where: { id: own.id }, data: { revokedAt: new Date(), revokeReason: "USER_REVOKED" } });
    await expect(check(actor)).rejects.toMatchObject(UNAUTHENTICATED);

    // The table forbids other versions, so the row is only visible inside a transaction that drops the rule and rolls back.
    const versioned = await signIn(owner);
    await expect(db.$transaction(async tx => {
      const constraints = await tx.$queryRaw<{ name: string }[]>`
        SELECT conname AS "name" FROM pg_constraint WHERE conrelid = '"AccountSession"'::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%hashVersion%'`;
      for (const { name } of constraints) await tx.$executeRawUnsafe(`ALTER TABLE "AccountSession" DROP CONSTRAINT "${name}"`);
      await tx.accountSession.update({ where: { id: versioned.session.id }, data: { hashVersion: 2 } });
      await assertRequiredActorSessionInTransaction(tx, versioned.actor);
    })).rejects.toMatchObject(UNAUTHENTICATED);
    await expect(check(versioned.actor)).resolves.toBeUndefined();
  });

  it("fails closed when the registry cannot be read", async () => {
    const { actor } = await signIn(await account([Role.HOSPITAL]));
    const failure = new Error("connection lost");
    const broken = { $queryRaw: async () => { throw failure; } } as never;
    await expect(assertRequiredActorSessionInTransaction(broken, actor)).rejects.toBe(failure);

    // Through a service the same outage is an infrastructure error, never a sign-out or a success.
    const target = await hospital();
    const admin = await signIn(await account([Role.ADMIN]));
    const outage = { $transaction: (work: (tx: never) => Promise<unknown>) => work(broken) } as never;
    await expect(suspendHospital(admin.actor, { hospitalId: target.id, expectedUpdatedAt: target.updatedAt.toISOString() }, { database: outage }))
      .rejects.toMatchObject({ code: "INFRASTRUCTURE" });
  });

  it("applies exactly the account conditions of actor resolution, including every credential quarantine", async () => {
    const { actor, session: own } = await signIn(await account([Role.HOSPITAL]));
    const { userId } = actor;
    const { id: hospitalId } = await hospital();
    const agree = async (expected: boolean): Promise<void> => {
      const record = await createActorContextStore(db).findUserById(userId);
      expect(record?.status === UserStatus.ACTIVE).toBe(expected);
      expect(await db.$transaction(tx => isAccountAccessAllowedInTransaction(tx, userId, new Date()))).toBe(expected);
      if (expected) await expect(check(actor)).resolves.toBeUndefined();
      else await expect(check(actor)).rejects.toMatchObject({ code: "FORBIDDEN" });
    };
    await agree(true);

    await db.user.update({ where: { id: userId }, data: { status: UserStatus.SUSPENDED } });
    await agree(false);
    await db.user.update({ where: { id: userId }, data: { status: UserStatus.ACTIVE } });

    const operation = { passwordChangeOperationId: randomUUID(), passwordChangeStartedAt: new Date() };
    await db.user.update({ where: { id: userId }, data: operation });
    await agree(true); // a healthy change inside the settlement window
    await db.user.update({ where: { id: userId }, data: { passwordChangeReconciliationRequiredAt: new Date() } });
    await agree(false);
    await db.user.update({ where: { id: userId }, data: { passwordChangeReconciliationRequiredAt: null, passwordChangeStartedAt: new Date(Date.now() - 3 * 60_000) } });
    await agree(false);
    await db.user.update({ where: { id: userId }, data: { passwordChangeOperationId: null, passwordChangeStartedAt: null } });

    const reset = await db.workforceActivation.create({ data: {
      userId, hospitalId, createdByUserId: userId, tokenHash: randomBytes(32).toString("hex"), mode: "REMOTE", purpose: "RESET",
      relationshipId: randomUUID(), relationshipKind: "staff", verificationMethod: "NOT_RECORDED",
      expiresAt: new Date(Date.now() + 60_000),
    } });
    await agree(true);
    await db.workforceActivation.update({ where: { id: reset.id }, data: { claimedAt: new Date(), operationState: "CLAIMED" } });
    await agree(false);
    await db.workforceActivation.delete({ where: { id: reset.id } });

    const profile = await db.patientProfile.create({ data: { personId: actor.personId } });
    const care = await db.patientHospitalRelationship.create({ data: { patientProfileId: profile.id, hospitalId } });
    const recovery = await db.accountRecovery.create({ data: {
      targetUserId: userId, patientHospitalRelationshipId: care.id, hospitalId, issuedByUserId: userId, tokenHash: randomBytes(32).toString("hex"),
      deliveryChannel: "ONLINE", verificationMethod: "NOT_RECORDED", expiresAt: new Date(Date.now() + 60_000), claimedAt: new Date(),
    } });
    await agree(false);
    await db.accountRecovery.delete({ where: { id: recovery.id } });

    const binding = await db.lineAccountBinding.create({ data: {
      userId, lineUserId: `U${randomBytes(16).toString("hex")}`, lineSubjectFingerprint: randomBytes(32).toString("hex"), lineSubjectFingerprintKeyId: "test",
    } });
    const capability = await db.linePasswordRecoveryCapability.create({ data: {
      targetUserId: userId, lineAccountBindingId: binding.id, lineSubjectFingerprint: binding.lineSubjectFingerprint,
      expiresAt: new Date(Date.now() + 60_000), claimedAt: new Date(),
    } });
    await agree(false);
    await db.linePasswordRecoveryCapability.delete({ where: { id: capability.id } });
    await agree(true);
    expect((await db.accountSession.findUniqueOrThrow({ where: { id: own.id } })).revokedAt).toBeNull();
  });
});

describe("every Tier 2 entry point", () => {
  const id = randomUUID;
  const at = new Date().toISOString();
  const token = randomBytes(32).toString("base64url");
  const invitee = () => ({ nationalId: nationalId(), givenName: "ก", familyName: "ข", mode: "REMOTE" });
  type Call = (actor: ActorContext, hospitalId: string) => Promise<unknown>;
  const lifecycle = (hospitalId: string) => ({ relationshipId: id(), targetHospitalId: hospitalId, expectedUpdatedAt: at });
  const person = (hospitalId: string) => ({ nationalId: nationalId(), contactPhone: phone, givenName: "ก", familyName: "ข", targetHospitalId: hospitalId });

  const owner: Record<string, Call> = {
    deleteUnusedUserRecord: (a, h) => deleteUnusedUserRecord(a, { ...lifecycle(h), kind: "staff", confirmation: "ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน" }),
    lockSuspectedTakeover: (a, h) => lockSuspectedTakeover(a, { ...lifecycle(h), kind: "staff", confirmation: "สงสัยว่ามีผู้อื่นใช้บัญชีนี้" }),
    issueMediatedPasswordReset: (a, h) => issueMediatedPasswordReset(a, { targetKind: "staff", hospitalId: h, relationshipId: id(), mode: "IN_PERSON" }),
    correctPatientName: a => correctPatientName(a, id(), { expectedVersion: 1, givenName: "ก", familyName: "ข" }),
    correctWorkforcePersonName: a => correctWorkforcePersonName(a, { kind: "osm", relationshipId: id() }, { expectedVersion: 1, givenName: "ก", familyName: "ข" }),
    provisionHospitalMember: (a, h) => provisionHospitalMember(a, { ...person(h), profession: Profession.NURSE }),
    provisionOsm: (a, h) => provisionOsm(a, person(h)),
    provisionWorkforceBulk: (a, h) => provisionWorkforceBulk(a, { submissionId: `${Date.now()}.${randomUUID()}`, targetHospitalId: h, kind: "OSM", rows: [{}] }),
    promoteHospitalOwner: (a, h) => promoteHospitalOwner(a, lifecycle(h)),
    demoteHospitalOwner: (a, h) => demoteHospitalOwner(a, lifecycle(h)),
    updateWorkforceContactPhone: (a, h) => updateWorkforceContactPhone(a, { ...lifecycle(h), kind: "staff", contactPhone: phone }),
    updateHospitalMembershipProfession: (a, h) => updateHospitalMembershipProfession(a, { ...lifecycle(h), profession: Profession.NURSE }),
    suspendHospitalMembership: (a, h) => suspendHospitalMembership(a, lifecycle(h)),
    restoreHospitalMembership: (a, h) => restoreHospitalMembership(a, lifecycle(h)),
    suspendOsmRelationship: (a, h) => suspendOsmRelationship(a, lifecycle(h)),
    restoreOsmRelationship: (a, h) => restoreOsmRelationship(a, lifecycle(h)),
    releaseWorkforceRelationship: (a, h) => releaseWorkforceRelationship(a, { ...lifecycle(h), kind: "osm", confirmation: "นำออกจากโรงพยาบาลนี้อย่างถาวร" }),
    regenerateWorkforceActivation: (a, h) => regenerateWorkforceActivation(a, { userId: id(), targetHospitalId: h, kind: "OSM", mode: "REMOTE" }),
    revokeWorkforceActivation: (a, h) => revokeWorkforceActivation(a, { userId: id(), targetHospitalId: h, kind: "OSM" }),
    revokeIssuedWorkforceActivation: a => revokeIssuedWorkforceActivation(a, { activationId: id() }),
    issueWorkforceActivationSlips: (a, h) => issueWorkforceActivationSlips(a, { targetHospitalId: h, kind: "OSM", userIds: [id()] }),
    assignOsmToPatient: a => assignOsmToPatient(a, { patientHospitalRelationshipId: id(), osmUserId: id() }),
    assignOsmToPatients: (a, h) => assignOsmToPatients(a, { hospitalId: h, osmUserId: id(), patientHospitalRelationshipIds: [id()], submissionNonce: id() }),
    unassignOsmFromPatient: a => unassignOsmFromPatient(a, { patientHospitalRelationshipId: id() }),
    setHospitalSelfRegistrationEnabled: (a, h) => setHospitalSelfRegistrationEnabled(a, { hospitalId: h, enabled: true }),
    attachHospitalServiceArea: (a, h) => attachHospitalServiceArea(a, { parentHospitalId: h, childHospitalId: id() }),
    endHospitalServiceArea: (a, h) => endHospitalServiceArea(a, { parentHospitalId: h, areaId: id(), confirm: true, endReason: "ก" }),
    createChildFacility: (a, h) => createChildFacility(a, { parentHospitalId: h, name: "ก", ...invitee(), submissionNonce: id() }),
    issueChildOwnerLink: (a, h) => issueChildOwnerLink(a, { parentHospitalId: h, childHospitalId: id(), mode: "REMOTE" }),
    revokeChildOwnerLink: (a, h) => revokeChildOwnerLink(a, { parentHospitalId: h, childHospitalId: id() }),
    changeChildOwnerInvitee: (a, h) => changeChildOwnerInvitee(a, { parentHospitalId: h, childHospitalId: id(), ...invitee() }),
    inviteReplacementChildOwner: (a, h) => inviteReplacementChildOwner(a, { parentHospitalId: h, childHospitalId: id(), ...invitee() }),
    cancelPendingChildFacility: (a, h) => cancelPendingChildFacility(a, { parentHospitalId: h, childHospitalId: id(), confirm: true, reason: "ก" }),
    renameChildFacility: (a, h) => renameChildFacility(a, { parentHospitalId: h, childHospitalId: id(), name: "ก", expectedUpdatedAt: at }),
    acceptChildOwnerInvitation: a => acceptChildOwnerInvitation(a, { membershipId: id() }),
    declineChildOwnerInvitation: a => declineChildOwnerInvitation(a, { membershipId: id() }),
  };
  const governed = () => ({ hospitalId: id(), expectedUpdatedAt: at });
  const admin: Record<string, Call> = {
    reconcileFirstActivation: a => reconcileFirstActivation(a, { userId: id() }),
    suspendHospital: a => suspendHospital(a, governed()),
    restoreHospital: a => restoreHospital(a, governed()),
    createHospital: a => createHospital(a, { name: "ก", submissionNonce: id() }),
    renameHospital: a => renameHospital(a, { ...governed(), name: "ก" }),
    retireHospital: a => retireHospital(a, { ...governed(), reason: "ก" }),
    retireHospitals: a => retireHospitals(a, { hospitalIds: [id()], reason: "ก" }),
    restoreRetiredHospital: a => restoreRetiredHospital(a, { ...governed(), reason: "ก" }),
    applyHospitalBulkRegistration: a => applyHospitalBulkRegistration(a, { csvText: "name\nโรงพยาบาลทดสอบสิทธิ์\n", submissionNonce: id(), confirmedRowNumbers: [] }),
    setHospitalNetworkRole: a => setHospitalNetworkRole(a, { hospitalId: id(), kind: "PARENT" }),
    clearHospitalNetworkRole: a => clearHospitalNetworkRole(a, { hospitalId: id(), confirm: true }),
    adminEndHospitalServiceArea: a => adminEndHospitalServiceArea(a, { areaId: id(), confirm: true, endReason: "ก" }),
    transferHospitalServiceArea: a => transferHospitalServiceArea(a, { areaId: id(), toParentHospitalId: id(), confirm: true, reason: "ก" }),
    inviteParentOwner: a => inviteParentOwner(a, { hospitalId: id(), ...invitee(), submissionNonce: id() }),
    changeParentOwnerInvitee: a => changeParentOwnerInvitee(a, { hospitalId: id(), ...invitee(), submissionNonce: id() }),
    issueParentOwnerLink: a => issueParentOwnerLink(a, { hospitalId: id(), mode: "REMOTE" }),
    revokeParentOwnerLink: a => revokeParentOwnerLink(a, { hospitalId: id() }),
    cancelParentOwnerInvitation: a => cancelParentOwnerInvitation(a, { hospitalId: id(), membershipId: id() }),
    approveHospitalOnboarding: a => approveHospitalOnboarding(a, { applicationId: id() }),
    rejectHospitalOnboarding: a => rejectHospitalOnboarding(a, { applicationId: id() }),
  };
  const patient: Record<string, Call> = {
    createCaregiverInvitation: a => createCaregiverInvitation(a, { nationalId: nationalId() }),
    revokePendingCaregiverInvitation: a => revokePendingCaregiverInvitation(a, id()),
    reissueCaregiverInvitationLink: a => reissueCaregiverInvitationLink(a, id()),
    acceptCaregiverInvitation: a => acceptCaregiverInvitation(a, token),
    rejectCaregiverInvitation: a => rejectCaregiverInvitation(a, token),
    revokeCaregiverRelationship: a => revokeCaregiverRelationship(a, id()),
    withdrawOwnCaregiverRelationship: a => withdrawOwnCaregiverRelationship(a, id()),
    updateCaregiverRelationshipLabel: a => updateCaregiverRelationshipLabel(a, { relationshipId: id(), relationshipLabel: "CHILD", expectedVersion: 1 }),
    proposeResourceGrant: a => proposeResourceGrant(a, { caregiverRelationshipId: id(), resource: "MEDICATION" }),
    acceptResourceGrant: a => acceptResourceGrant(a, id()),
    revokeResourceGrant: a => revokeResourceGrant(a, id()),
    proposeAppointmentGrant: a => proposeAppointmentGrant(a, { caregiverRelationshipId: id(), patientHospitalRelationshipId: id() }),
    acceptAppointmentGrant: a => acceptAppointmentGrant(a, id()),
    revokeAppointmentGrant: a => revokeAppointmentGrant(a, id()),
  };

  async function actorFor(kind: string): Promise<{ actor: ActorContext; hospitalId: string }> {
    const { id: hospitalId } = await hospital();
    if (kind === "owner") return { actor: (await staff(hospitalId, MembershipType.OWNER)).actor, hospitalId };
    return { actor: await account([kind === "admin" ? Role.ADMIN : Role.PATIENT]), hospitalId };
  }

  it.each([["owner", owner], ["admin", admin], ["patient or caregiver", patient]] as const)(
    "refuses a fully authorized %s without session evidence and with a revoked session, writing nothing", async (kind, calls) => {
      const { actor, hospitalId } = await actorFor(kind);
      const revoked = await signIn(actor);
      await db.accountSession.update({ where: { id: revoked.session.id }, data: { revokedAt: new Date(), revokeReason: "USER_REVOKED" } });
      for (const [name, call] of Object.entries(calls)) {
        await expect(call(actor, hospitalId), `${name} without evidence`).rejects.toMatchObject(UNAUTHENTICATED);
        await expect(call(revoked.actor, hospitalId), `${name} with a revoked session`).rejects.toMatchObject(UNAUTHENTICATED);
      }
      expect(await auditsOf(actor.userId)).toBe(0);
      expect(await db.workforceBulkSubmission.count({ where: { actorUserId: actor.userId } })).toBe(0);
    });
});

describe("ordering against a revocation of the acting session", () => {
  it.each(Object.keys(families))("revocation first: %s waits, is denied and changes nothing", async name => {
    const scenario = await families[name]();
    const signedIn = await signIn(scenario.actor);
    const before = await scenario.state();
    const audits = await auditsOf(signedIn.actor.userId);

    const revocation = await holdRevocation({ userId: signedIn.actor.userId, sessionId: signedIn.session.id });
    const mutation = scenario.run(signedIn.actor, db).then(() => "COMMITTED", (error: { code?: string }) => error.code);
    await untilBlockedBy(revocation.pid);
    await revocation.commit();

    expect(await mutation).toBe("UNAUTHENTICATED");
    expect(await scenario.state()).toEqual(before);
    expect(await auditsOf(signedIn.actor.userId)).toBe(audits);
  });

  it.each(Object.keys(families))("mutation first: %s commits, the revocation waits for it, later calls are denied", async name => {
    const scenario = await families[name]();
    const signedIn = await signIn(scenario.actor);
    const otherDevice = await signIn(scenario.actor);
    const before = await scenario.state();
    const audits = await auditsOf(signedIn.actor.userId);

    const held = heldBeforeCommit(second);
    const mutation = scenario.run(signedIn.actor, held.database);
    const pid = await held.reached;
    let revoked = false;
    const revocation = revokeMyAccountSession(otherDevice.actor, { accountSessionId: signedIn.session.id, expectedCurrentSessionId: otherDevice.session.id }).then(result => { revoked = true; return result; });
    await untilBlockedBy(pid);
    expect(revoked).toBe(false);
    held.release();

    await mutation;
    await expect(revocation).resolves.toEqual({ status: "REVOKED" });
    const after = await scenario.state();
    expect(after).not.toEqual(before);
    const committedAudits = await auditsOf(signedIn.actor.userId);
    expect(committedAudits).toBeGreaterThan(audits);
    await expect(scenario.run(signedIn.actor, db)).rejects.toMatchObject(UNAUTHENTICATED);
    expect(await scenario.state()).toEqual(after);
    expect(await auditsOf(signedIn.actor.userId)).toBe(committedAudits);
  });

  it("revoke-all-others waits for a mutation of one of those devices and then ends it", async () => {
    const scenario = await families["membership: owner promotion"]();
    const signedIn = await signIn(scenario.actor);
    const keeper = await signIn(scenario.actor);
    const held = heldBeforeCommit(second);
    const mutation = scenario.run(signedIn.actor, held.database);
    const pid = await held.reached;
    const revocation = revokeAllOtherMyAccountSessions(keeper.actor, { expectedCurrentSessionId: keeper.session.id }, { liveSession: async () => ({
      userId: keeper.actor.userId, sessionId: randomUUID(), authSubject: randomUUID(), checkedAt: new Date(),
      sessionHash: keeper.session.hash, signOutProviderSessions: async () => "CONFIRMED" as const,
    }) });
    await untilBlockedBy(pid);
    held.release();
    await mutation;
    await expect(revocation).resolves.toMatchObject({ revokedCount: 1 });
    await expect(scenario.run(signedIn.actor, db)).rejects.toMatchObject(UNAUTHENTICATED);
    await expect(scenario.run(keeper.actor, db)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("an operation that never retries is refused as a conflict, and as signed out when it is repeated", async () => {
    const { id: hospitalId } = await hospital(HospitalStatus.PENDING_VERIFICATION);
    const admin = await signIn(await account([Role.ADMIN]));
    const revocation = await holdRevocation({ userId: admin.actor.userId, sessionId: admin.session.id });
    const mutation = setHospitalNetworkRole(admin.actor, { hospitalId, kind: "PARENT" }).then(() => "COMMITTED", (error: { code?: string }) => error.code);
    await untilBlockedBy(revocation.pid);
    await revocation.commit();
    expect(await mutation).toBe("CONFLICT");
    await expect(setHospitalNetworkRole(admin.actor, { hospitalId, kind: "PARENT" })).rejects.toMatchObject(UNAUTHENTICATED);
    expect(await db.hospitalServiceAreaEligibility.count({ where: { hospitalId } })).toBe(0);
  });

  it("another account's revocation never blocks the mutation", async () => {
    const scenario = await families["membership: owner promotion"]();
    const signedIn = await signIn(scenario.actor);
    const stranger = await signIn(await account([Role.HOSPITAL]));
    const revocation = await holdRevocation({ userId: stranger.actor.userId, sessionId: stranger.session.id });
    await scenario.run(signedIn.actor, db);
    await revocation.commit();
  });
});

describe("domain authority is still rechecked in the same transaction", () => {
  it("a demotion of the acting owner that commits first denies the mutation with a live session", async () => {
    const { id } = await hospital();
    const acting = await staff(id, MembershipType.OWNER);
    const governing = await signIn((await staff(id, MembershipType.OWNER)).actor);
    const target = await osm(id);
    const signedIn = await signIn(acting.actor);
    await demoteHospitalOwner(governing.actor, {
      relationshipId: acting.membershipId, targetHospitalId: id, expectedUpdatedAt: acting.updatedAt.toISOString(),
    });
    await expect(suspendOsmRelationship(signedIn.actor, { relationshipId: target.relationshipId, targetHospitalId: id, expectedUpdatedAt: target.updatedAt.toISOString() }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await db.osmHospitalRelationship.findUniqueOrThrow({ where: { id: target.relationshipId } })).status).toBe("ACTIVE");
  });

  it("an account suspension that commits while the mutation waits denies it", async () => {
    const scenario = await families["membership: owner promotion"]();
    const signedIn = await signIn(scenario.actor);
    const before = await scenario.state();
    const reached = deferred<number>();
    const gate = deferred<void>();
    const suspension = second.$transaction(async tx => {
      await tx.user.update({ where: { id: signedIn.actor.userId }, data: { status: UserStatus.SUSPENDED } });
      reached.resolve(await backendPid(tx));
      await gate.promise;
    }, { timeout: 20_000 });
    const pid = await reached.promise;
    const mutation = scenario.run(signedIn.actor, db).then(() => "COMMITTED", (error: { code?: string }) => error.code);
    await untilBlockedBy(pid);
    gate.resolve();
    await suspension;
    expect(await mutation).toBe("FORBIDDEN");
    expect(await scenario.state()).toEqual(before);
  });

  it("a live session gives no authority in another hospital", async () => {
    const own = await hospital();
    const foreign = await hospital();
    const owner = await signIn((await staff(own.id, MembershipType.OWNER)).actor);
    const target = await osm(foreign.id);
    await expect(suspendOsmRelationship(owner.actor, { relationshipId: target.relationshipId, targetHospitalId: foreign.id, expectedUpdatedAt: target.updatedAt.toISOString() }))
      .rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(suspendOsmRelationship(owner.actor, { relationshipId: target.relationshipId, targetHospitalId: own.id, expectedUpdatedAt: target.updatedAt.toISOString() }))
      .rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("overlapping governance changes", () => {
  it("two owners demoting each other neither deadlock nor leave the hospital without an owner", async () => {
    const { id } = await hospital();
    const [a, b] = [await staff(id, MembershipType.OWNER), await staff(id, MembershipType.OWNER)];
    const [signedA, signedB] = [await signIn(a.actor), await signIn(b.actor)];
    const demote = (actor: ActorContext, target: typeof a, database: Database) =>
      demoteHospitalOwner(actor, { relationshipId: target.membershipId, targetHospitalId: id, expectedUpdatedAt: target.updatedAt.toISOString() }, { database });

    // A has demoted B but not committed. The session locks do not conflict, so B runs until its own write or its own
    // commit; Serializable detection then ends one side, and a retry re-reads the lost authority.
    const held = heldBeforeCommit(second);
    const first = demote(signedA.actor, b, held.database);
    await held.reached;
    const other = demote(signedB.actor, a, db).then(() => "COMMITTED", (error: { code?: string }) => error.code);
    held.release();
    await first.catch((error: { code?: string }) => expect(error.code).toBe("CONFLICT"));
    expect(["COMMITTED", "FORBIDDEN", "CONFLICT"]).toContain(await other);
    expect(await db.hospitalMembership.count({ where: { hospitalId: id, membershipType: "OWNER", status: "ACTIVE" } })).toBe(1);
  });

  it("two administrators suspending the same hospital are serialized on it and only one succeeds", async () => {
    const target = await hospital();
    const [first, other] = [await signIn(await account([Role.ADMIN])), await signIn(await account([Role.ADMIN]))];
    const input = { hospitalId: target.id, expectedUpdatedAt: target.updatedAt.toISOString() };
    const held = heldBeforeCommit(second);
    const winner = suspendHospital(first.actor, input, { database: held.database });
    const pid = await held.reached;
    const loser = suspendHospital(other.actor, input).then(() => "COMMITTED", (error: { code?: string }) => error.code);
    await untilBlockedBy(pid);
    held.release();
    await winner;
    expect(await loser).toBe("CONFLICT");
    expect([await auditsOf(first.actor.userId), await auditsOf(other.actor.userId)]).toEqual([1, 0]);
  });

  it("a membership change that overlaps a committed hospital suspension is re-authorized and denied", async () => {
    const { id, updatedAt } = await hospital();
    const owner = await signIn((await staff(id, MembershipType.OWNER)).actor);
    const target = await staff(id, MembershipType.MEMBER);
    const admin = await signIn(await account([Role.ADMIN]));
    let transactions = 0;
    const database = new Proxy(db, {
      get(client, property) {
        if (property !== "$transaction") return Reflect.get(client, property, client) as unknown;
        return (work: (tx: never) => Promise<unknown>, options?: object) => client.$transaction(async tx => {
          transactions += 1;
          // The suspension commits after the caller's actor was resolved and before the mutation reads its authority.
          if (transactions === 1) await suspendHospital(admin.actor, { hospitalId: id, expectedUpdatedAt: updatedAt.toISOString() }, { database: second });
          return work(tx as never);
        }, options);
      },
    });
    await expect(promoteHospitalOwner(owner.actor, {
      relationshipId: target.membershipId, targetHospitalId: id, expectedUpdatedAt: target.updatedAt.toISOString(),
    }, { database })).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect((await db.hospitalMembership.findUniqueOrThrow({ where: { id: target.membershipId } })).membershipType).toBe("MEMBER");
  });

  it("a record deletion that waits for a credential activation re-reads the account and refuses", async () => {
    const { id } = await hospital();
    const owner = await signIn((await staff(id, MembershipType.OWNER)).actor);
    const created = await provisionHospitalMember(owner.actor, {
      nationalId: nationalId(), contactPhone: phone, givenName: "กำลัง", familyName: "เปิดใช้", targetHospitalId: id, profession: Profession.NURSE,
    });
    const row = await db.hospitalMembership.findUniqueOrThrow({ where: { id: created.relationshipId } });
    const reached = deferred<number>();
    const gate = deferred<void>();
    const activation = second.$transaction(async tx => {
      await lockFirstCredentialOperation(tx, created.userId);
      await tx.workforceActivation.updateMany({ where: { userId: created.userId }, data: { claimedAt: new Date(), operationState: "CLAIMED" } });
      reached.resolve(await backendPid(tx));
      await gate.promise;
    }, { timeout: 20_000 });
    const pid = await reached.promise;
    const deletion = deleteUnusedUserRecord(owner.actor, {
      kind: "staff", relationshipId: row.id, targetHospitalId: id, expectedUpdatedAt: row.updatedAt.toISOString(),
      confirmation: "ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน",
    }).then(() => "COMMITTED", (error: { code?: string }) => error.code);
    await untilBlockedBy(pid);
    gate.resolve();
    await activation;
    expect(await deletion).toBe("CONFLICT");
    expect(await db.user.count({ where: { id: created.userId } })).toBe(1);
  });

  it("a retried mutation runs the session check again and applies its effect once", async () => {
    const scenario = await families["OSM: suspension"]();
    const signedIn = await signIn(scenario.actor);
    const otherDevice = await signIn(scenario.actor);
    let attempts = 0;
    // The first attempt rolls back on a serialization failure after all its writes; the session is revoked before the retry.
    const database = new Proxy(db, {
      get(target, property) {
        if (property !== "$transaction") return Reflect.get(target, property, target) as unknown;
        return async (work: (tx: never) => Promise<unknown>, options?: object) => {
          attempts += 1;
          if (attempts > 1) return target.$transaction(tx => work(tx as never), options);
          const conflict = new Prisma.PrismaClientKnownRequestError("write conflict", { code: "P2034", clientVersion: "test" });
          await expect(target.$transaction(async tx => { await work(tx as never); throw conflict; }, options)).rejects.toBe(conflict);
          await revokeMyAccountSession(otherDevice.actor, { accountSessionId: signedIn.session.id, expectedCurrentSessionId: otherDevice.session.id });
          throw conflict;
        };
      },
    });
    const before = await scenario.state();
    await expect(scenario.run(signedIn.actor, database)).rejects.toMatchObject(UNAUTHENTICATED);
    expect(attempts).toBe(2);
    expect(await scenario.state()).toEqual(before);

    attempts = 0;
    const replacement = await signIn(scenario.actor);
    await scenario.run(replacement.actor, db);
    expect(await auditsOf(scenario.actor.userId)).toBe(1);
  });

  it("a bulk import stops at the first row after its session is revoked and records no outcome for it", async () => {
    const { id } = await hospital();
    const owner = (await staff(id, MembershipType.OWNER)).actor;
    const signedIn = await signIn(owner);
    const otherDevice = await signIn(owner);
    let transactions = 0;
    const database = new Proxy(db, {
      get(target, property) {
        if (property !== "$transaction") return Reflect.get(target, property, target) as unknown;
        return async (work: (tx: never) => Promise<unknown>, options?: object) => {
          transactions += 1;
          // 1 establishes the batch, 2 is the first row; the revocation commits before the second row.
          if (transactions === 3) await revokeMyAccountSession(otherDevice.actor, { accountSessionId: signedIn.session.id, expectedCurrentSessionId: otherDevice.session.id });
          return target.$transaction(tx => work(tx as never), options);
        };
      },
    });
    const row = () => ({ nationalId: nationalId(), contactPhone: phone, givenName: "แถว", familyName: "นำเข้า" });
    await expect(provisionWorkforceBulk(signedIn.actor, {
      submissionId: `${Date.now()}.${randomUUID()}`, targetHospitalId: id, kind: "OSM", rows: [row(), row(), row()],
    }, { database })).rejects.toMatchObject(UNAUTHENTICATED);
    expect(transactions).toBe(3);
    expect(await db.osmHospitalRelationship.count({ where: { hospitalId: id } })).toBe(1);
    expect(await db.workforceBulkRowReceipt.count({ where: { actorUserId: owner.userId } })).toBe(1);
  });

  it("a caregiver accepting a grant and the patient revoking it end in one serial outcome", async () => {
    const f = await family();
    const [patient, caregiver] = [await signIn(f.patient), await signIn(f.caregiver)];
    const { grantId } = await proposeResourceGrant(patient.actor, { caregiverRelationshipId: f.relationshipId, resource: "MEDICATION" });
    const held = heldBeforeCommit(second);
    const acceptance = acceptResourceGrant(caregiver.actor, grantId, { database: held.database });
    const pid = await held.reached;
    const revocation = revokeResourceGrant(patient.actor, grantId);
    await untilBlockedBy(pid);
    held.release();
    await acceptance;
    await revocation;
    expect((await db.caregiverResourceGrant.findUniqueOrThrow({ where: { id: grantId } })).status).toBe("REVOKED");
  });
});
