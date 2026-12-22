import { randomInt, randomUUID } from "node:crypto";

import {
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  Role,
  UserStatus,
} from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { openPatientProgram } from "@/modules/patient-program/services/patient-program-service";

import type { ImportTestHospital } from "./patient-import-template-upload";
import { provisionPatientFixture } from "./patient-provisioning";
import { clearProgramRoundCompletions } from "./program-rounds";

/** ADR-0037 integration fixtures: synthetic national IDs, tracked rows and their cleanup. */

const db = getPrisma();
const hospitals: string[] = [];
const users: string[] = [];
const people: string[] = [];

/** A synthetic Thai national ID with a valid check digit, unique per run. */
export function thaiNationalId(): string {
  // 1xxxxxxxxxxx: a valid category digit.
  const digits = String(100_000_000_000 + randomInt(1, 99_999_999_999)).split("").map(Number);
  const sum = digits.reduce((total, digit, index) => total + digit * (13 - index), 0);
  return `${digits.join("")}${(11 - (sum % 11)) % 10}`;
}

export function identityHash(nationalId: string): string {
  return hashIdentityReference({ namespace: "thai-national-id", value: nationalId });
}

export function trackUser(userId: string): void {
  users.push(userId);
}

export function trackPerson(personId: string): void {
  if (!people.includes(personId)) people.push(personId);
}

export async function hospital(name: string, kind?: "PARENT" | "CHILD"): Promise<ImportTestHospital> {
  const row = await db.hospital.create({
    data: {
      hospitalCode: `NID-${randomUUID().slice(0, 20)}`,
      name,
      status: HospitalStatus.ACTIVE,
      ...(kind ? { serviceAreaEligibility: { create: { kind, verifiedAt: new Date() } } } : {}),
    },
    select: { id: true, hospitalCode: true, name: true },
  });
  hospitals.push(row.id);
  return row;
}

async function user(roles: Role[]): Promise<{ userId: string; personId: string }> {
  const person = await db.person.create({ data: { identityKeyHash: `nid-actor-${randomUUID()}`, givenName: "บุคลากร", familyName: "ทดสอบ" } });
  people.push(person.id);
  const created = await db.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE, authSubject: randomUUID(), roles: { create: roles.map((role) => ({ role })) } },
  });
  users.push(created.id);
  return { userId: created.id, personId: person.id };
}

export async function owner(hospitalId: string): Promise<ActorContext> {
  const { userId, personId } = await user([Role.HOSPITAL]);
  await db.hospitalMembership.create({
    data: { userId, hospitalId, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
  });
  return {
    userId,
    personId,
    roles: [Role.HOSPITAL],
    hospitalMemberships: [{
      hospitalId,
      membershipType: MembershipType.OWNER,
      profession: null,
      status: MembershipStatus.ACTIVE,
      hospitalStatus: HospitalStatus.ACTIVE,
    }],
    osmHospitalRelationships: [],
  };
}

export async function admin(): Promise<ActorContext> {
  const { userId, personId } = await user([Role.ADMIN]);
  return { userId, personId, roles: [Role.ADMIN], hospitalMemberships: [], osmHospitalRelationships: [] };
}

/** A Patient added through the roster import's row operation, with an open Program so the report has a row. */
export async function patient(actor: ActorContext, hospitalId: string, nationalId: string): Promise<string> {
  const provisioned = await provisionPatientFixture(actor, {
    identity: { namespace: "thai-national-id", value: nationalId },
    targetHospitalId: hospitalId,
    givenName: "ผู้ป่วย",
    familyName: `เลขบัตร ${nationalId.slice(-4)}`,
    hospitalNumber: `HN-${randomUUID().slice(0, 8)}`,
  });
  users.push(provisioned.userId);
  people.push(provisioned.personId);
  await openPatientProgram(actor, { patientHospitalRelationshipId: provisioned.relationshipId });
  return provisioned.personId;
}

export async function storedRow(personId: string): Promise<{
  ciphertext: Uint8Array<ArrayBuffer>;
  iv: Uint8Array<ArrayBuffer>;
  authTag: Uint8Array<ArrayBuffer>;
  keyVersion: number;
} | null> {
  return db.personNationalIdentity.findUnique({
    where: { personId },
    select: { ciphertext: true, iv: true, authTag: true, keyVersion: true },
  });
}

export async function personIdOf(nationalId: string): Promise<string> {
  const person = await db.person.findUniqueOrThrow({ where: { identityKeyHash: identityHash(nationalId) }, select: { id: true } });
  trackPerson(person.id);
  return person.id;
}

export async function cleanupNationalIdFixtures(): Promise<void> {
  if (hospitals.length === 0 && people.length === 0) return;
  const relationshipWhere = { hospitalId: { in: hospitals } };
  const programIds = (await db.patientProgram.findMany({ where: { patientHospitalRelationship: relationshipWhere }, select: { id: true } }))
    .map(({ id }) => id);
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL session_replication_role = replica`;
    await tx.hospitalServiceArea.deleteMany({ where: { parentHospitalId: { in: hospitals } } });
  });
  await clearProgramRoundCompletions(programIds);
  await db.patientProgram.deleteMany({ where: { id: { in: programIds } } });
  await db.patientHospitalProfile.deleteMany({ where: { relationship: relationshipWhere } });
  await db.patientOsmAssignment.deleteMany({ where: { patientHospitalRelationship: relationshipWhere } });
  await db.patientActivation.deleteMany({ where: { hospitalId: { in: hospitals } } });
  await db.workforceActivation.deleteMany({ where: { userId: { in: users } } });
  await db.auditEvent.deleteMany({ where: { actorUserId: { in: users } } });
  await db.patientHospitalHealthHistory.deleteMany({ where: { relationship: relationshipWhere } });
  await db.patientBaseline.deleteMany({ where: { patientHospitalRelationship: relationshipWhere } });
  await db.patientHospitalRelationship.deleteMany({ where: relationshipWhere });
  await db.patientClassificationHistory.deleteMany({ where: { patientProfile: { personId: { in: people } } } });
  await db.patientClassification.deleteMany({ where: { patientProfile: { personId: { in: people } } } });
  await db.patientProfile.deleteMany({ where: { personId: { in: people } } });
  await db.hospitalServiceAreaEligibility.deleteMany({ where: { hospitalId: { in: hospitals } } });
  await db.hospitalMembership.deleteMany({ where: { hospitalId: { in: hospitals } } });
  await db.osmHospitalRelationship.deleteMany({ where: { hospitalId: { in: hospitals } } });
  const peopleUsers = (await db.user.findMany({ where: { personId: { in: people } }, select: { id: true } })).map(({ id }) => id);
  const allUsers = [...new Set([...users, ...peopleUsers])];
  await db.workforceActivation.deleteMany({ where: { userId: { in: allUsers } } });
  await db.userRole.deleteMany({ where: { userId: { in: allUsers } } });
  await db.accountSession.deleteMany({ where: { userId: { in: allUsers } } });
  await db.user.deleteMany({ where: { id: { in: allUsers } } });
  await db.person.deleteMany({ where: { id: { in: people } } });
  await db.hospital.deleteMany({ where: { id: { in: hospitals } } });
  hospitals.length = 0;
  users.length = 0;
  people.length = 0;
}
