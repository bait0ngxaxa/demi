import {
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  PatientProgramStatus,
  Prisma,
  Role,
  UserStatus,
} from "@prisma/client";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import {
  getPatientOsmAssignmentManagementView,
  countCurrentAssignmentsForOsmInHospital,
  listPatientOsmCandidates,
} from "@/modules/patient-assignment/services/patient-osm-assignment-query-service";
import {
  assignOsmToPatient,
  unassignOsmFromPatient,
} from "@/modules/patient-assignment/services/patient-osm-assignment-service";
import {
  findAssignedPatientDirectory,
  findPatientsAssignedToOsmInHospital,
  getPatientDirectoryDetail,
  getPatientResponsibleOsm,
} from "@/modules/patient-directory/services/patient-directory-query-service";
import { endPatientHospitalRelationship } from "@/modules/patient-hospital-relationship/services/patient-hospital-relationship-end-service";
import { provisionPatientFixture as provisionPatient } from "./support/patient-provisioning";
import { clearProgramRoundCompletions } from "./support/program-rounds";
import { ForbiddenError, NotFoundError } from "@/shared/errors/application-error";
import { signedInActor } from "../support/signed-in-actor";

const prisma = getPrisma();
let actorSequence = 0;

async function clearDatabase(): Promise<void> {
  await prisma.auditEvent.deleteMany();
  await prisma.appointmentLineNotification.deleteMany();
  await prisma.patientOsmAssignment.deleteMany();
  await prisma.patientActivation.deleteMany();
  await clearProgramRoundCompletions();
  await prisma.patientProgram.deleteMany();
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

async function createHospital(
  code: string,
  status: HospitalStatus = HospitalStatus.ACTIVE,
): Promise<{ id: string; status: HospitalStatus }> {
  return prisma.hospital.create({
    data: {
      hospitalCode: code,
      name: `โรงพยาบาล ${code}`,
      status,
    },
    select: { id: true, status: true },
  });
}

async function createHospitalActor(input: {
  hospitalId: string;
  membershipType?: MembershipType;
  membershipStatus?: MembershipStatus;
  userStatus?: UserStatus;
  hospitalStatus?: HospitalStatus;
}): Promise<{ actor: ActorContext; userId: string }> {
  actorSequence += 1;
  const hospital = await prisma.hospital.findUniqueOrThrow({
    where: { id: input.hospitalId },
    select: { status: true },
  });
  const person = await prisma.person.create({
    data: { identityKeyHash: `assignment-hospital-${actorSequence}` },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: input.userStatus ?? UserStatus.ACTIVE },
    select: { id: true },
  });
  const membershipType = input.membershipType ?? MembershipType.OWNER;
  const membershipStatus = input.membershipStatus ?? MembershipStatus.ACTIVE;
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
    actor: await signedInActor({
      userId: user.id,
      personId: person.id,
      roles: [Role.HOSPITAL],
      hospitalMemberships: [
        {
          hospitalId: input.hospitalId,
          membershipType,
          profession: null,
          status: membershipStatus,
          hospitalStatus: input.hospitalStatus ?? hospital.status,
        },
      ],
      osmHospitalRelationships: [],
    }),
  };
}

async function createOsmActor(input: {
  hospitalId: string;
  userStatus?: UserStatus;
  relationshipStatus?: MembershipStatus;
}): Promise<{ actor: ActorContext; userId: string }> {
  actorSequence += 1;
  const hospital = await prisma.hospital.findUniqueOrThrow({
    where: { id: input.hospitalId },
    select: { status: true },
  });
  const person = await prisma.person.create({
    data: { identityKeyHash: `assignment-osm-${actorSequence}` },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: input.userStatus ?? UserStatus.ACTIVE },
    select: { id: true },
  });
  const relationshipStatus = input.relationshipStatus ?? MembershipStatus.ACTIVE;
  await prisma.userRole.create({ data: { userId: user.id, role: Role.OSM } });
  await prisma.osmHospitalRelationship.create({
    data: {
      userId: user.id,
      hospitalId: input.hospitalId,
      status: relationshipStatus,
    },
  });

  return {
    userId: user.id,
    actor: {
      userId: user.id,
      personId: person.id,
      roles: [Role.OSM],
      hospitalMemberships: [],
      osmHospitalRelationships: [
        {
          hospitalId: input.hospitalId,
          status: relationshipStatus,
          hospitalStatus: hospital.status,
        },
      ],
    },
  };
}

async function createPlainUser(): Promise<string> {
  actorSequence += 1;
  const person = await prisma.person.create({
    data: { identityKeyHash: `assignment-plain-${actorSequence}` },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE },
    select: { id: true },
  });

  return user.id;
}

async function createPatient(
  actor: ActorContext,
  hospitalId: string,
  input: { identity: string; givenName: string; familyName: string; hospitalNumber?: string },
) {
  return provisionPatient(actor, {
    identity: { namespace: "integration-assignment", value: input.identity },
    targetHospitalId: hospitalId,
    givenName: input.givenName,
    familyName: input.familyName,
    hospitalNumber: input.hospitalNumber,
  });
}

describe("Phase 6B.2 Patient ↔ OSM assignment PostgreSQL workflow", () => {
  beforeAll(async () => {
    await prisma.$connect();
    await clearDatabase();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("preserves assignment history across assign, repeat, reassign, and unassign", async () => {
    const hospital = await createHospital("ASSIGN-LIFECYCLE");
    const owner = await createHospitalActor({ hospitalId: hospital.id });
    const member = await createHospitalActor({
      hospitalId: hospital.id,
      membershipType: MembershipType.MEMBER,
    });
    const osmA = await createOsmActor({ hospitalId: hospital.id });
    const osmB = await createOsmActor({ hospitalId: hospital.id });
    const patient = await createPatient(owner.actor, hospital.id, {
      identity: "lifecycle-patient",
      givenName: "สมชาย",
      familyName: "มอบหมาย",
      hospitalNumber: "HN-LIFECYCLE",
    });

    await expect(
      assignOsmToPatient(owner.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
        osmUserId: osmA.userId,
      }),
    ).resolves.toMatchObject({ operation: "ASSIGNED" });
    await expect(
      assignOsmToPatient(owner.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
        osmUserId: osmA.userId,
      }),
    ).resolves.toMatchObject({ operation: "NOOP" });
    await expect(
      assignOsmToPatient(owner.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
        osmUserId: osmB.userId,
      }),
    ).resolves.toMatchObject({ operation: "REASSIGNED" });
    await expect(getPatientResponsibleOsm(owner.actor, {
      hospitalId: hospital.id,
      patientHospitalRelationshipId: patient.relationshipId,
    })).resolves.toMatchObject({ status: "ASSIGNED" });
    await expect(getPatientResponsibleOsm(member.actor, {
      hospitalId: hospital.id,
      patientHospitalRelationshipId: patient.relationshipId,
    })).resolves.toMatchObject({ status: "ASSIGNED" });
    await prisma.hospitalMembership.updateMany({
      where: { userId: member.userId, hospitalId: hospital.id },
      data: { status: MembershipStatus.SUSPENDED },
    });
    await expect(getPatientResponsibleOsm(member.actor, {
      hospitalId: hospital.id,
      patientHospitalRelationshipId: patient.relationshipId,
    })).rejects.toBeInstanceOf(NotFoundError);
    await prisma.hospitalMembership.updateMany({
      where: { userId: member.userId, hospitalId: hospital.id },
      data: { status: MembershipStatus.ACTIVE },
    });
    // ADR-0026: a MEMBER manages the assignment like the OWNER.
    await expect(getPatientOsmAssignmentManagementView(member.actor, patient.relationshipId)).resolves.toMatchObject({
      patient: expect.anything(),
    });
    await expect(
      unassignOsmFromPatient(owner.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
      }),
    ).resolves.toMatchObject({ operation: "UNASSIGNED" });

    const history = await prisma.patientOsmAssignment.findMany({
      where: { patientHospitalRelationshipId: patient.relationshipId },
      orderBy: { createdAt: "asc" },
    });
    expect(history).toHaveLength(2);
    expect(history.filter((row) => row.endedAt === null)).toHaveLength(0);
    expect(history.map((row) => row.osmUserId)).toEqual([osmA.userId, osmB.userId]);

    const auditEvents = await prisma.auditEvent.findMany({
      where: {
        resourceType: "PatientOsmAssignment",
        actorUserId: owner.userId,
      },
      orderBy: { createdAt: "asc" },
    });
    expect(auditEvents.map((event) => event.action)).toEqual([
      "patient.osm_assigned",
      "patient.osm_reassigned",
      "patient.osm_unassigned",
    ]);
    expect(JSON.stringify(auditEvents)).not.toContain("HN-LIFECYCLE");
    expect(JSON.stringify(auditEvents)).not.toContain("สมชาย");

    // ADR-0026: a MEMBER assigns like the OWNER, recorded as the assigner.
    await expect(
      assignOsmToPatient(member.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
        osmUserId: osmA.userId,
      }),
    ).resolves.toMatchObject({ operation: "ASSIGNED" });
    expect(await prisma.patientOsmAssignment.findFirstOrThrow({ where: { patientHospitalRelationshipId: patient.relationshipId, endedAt: null } }))
      .toMatchObject({ osmUserId: osmA.userId, assignedByUserId: member.userId });
  });

  it("keeps the OSM workforce roster independent of Patient account status and bounded by care scope", async () => {
    const hospitalA = await createHospital("ASSIGN-ROSTER-A");
    const hospitalB = await createHospital("ASSIGN-ROSTER-B");
    const ownerA = await createHospitalActor({ hospitalId: hospitalA.id });
    const ownerB = await createHospitalActor({ hospitalId: hospitalB.id });
    const osm = await createOsmActor({ hospitalId: hospitalA.id });
    await prisma.osmHospitalRelationship.create({
      data: { userId: osm.userId, hospitalId: hospitalB.id, status: MembershipStatus.ACTIVE },
    });

    const accountStates = [
      UserStatus.PROVISIONED,
      UserStatus.INVITED,
      UserStatus.ACTIVE,
      UserStatus.SUSPENDED,
    ];
    const patients: Array<{ relationshipId: string; status: UserStatus }> = [];
    for (const [index, status] of accountStates.entries()) {
      const patient = await createPatient(ownerA.actor, hospitalA.id, {
        identity: `account-state-${status}`,
        givenName: "ผู้ป่วย",
        familyName: `สถานะ ${status}`,
        hospitalNumber: `HN-STATE-${index + 1}`,
      });
      await prisma.user.update({ where: { id: patient.userId }, data: { status } });
      await assignOsmToPatient(ownerA.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
        osmUserId: osm.userId,
      });
      patients.push({ relationshipId: patient.relationshipId, status });
    }

    const patientInHospitalB = await createPatient(ownerB.actor, hospitalB.id, {
      identity: "multi-hospital-osm",
      givenName: "ผู้ป่วย",
      familyName: "โรงพยาบาลบี",
      hospitalNumber: "HN-B",
    });
    await assignOsmToPatient(ownerB.actor, {
      patientHospitalRelationshipId: patientInHospitalB.relationshipId,
      osmUserId: osm.userId,
    });

    const rosterA = () => findPatientsAssignedToOsmInHospital(ownerA.actor, {
      hospitalId: hospitalA.id,
      osmUserId: osm.userId,
      page: 1,
    });
    const initialRoster = await rosterA();
    expect(initialRoster.total).toBe(accountStates.length);
    expect(initialRoster.items.map(({ patientHospitalRelationshipId }) => patientHospitalRelationshipId).sort())
      .toEqual(patients.map(({ relationshipId }) => relationshipId).sort());
    await expect(countCurrentAssignmentsForOsmInHospital(prisma, {
      osmUserId: osm.userId,
      hospitalId: hospitalA.id,
    })).resolves.toBe(accountStates.length);

    const invitedPatient = patients.find(({ status }) => status === UserStatus.INVITED);
    const activePatient = patients.find(({ status }) => status === UserStatus.ACTIVE);
    if (!invitedPatient || !activePatient) throw new Error("Patient lifecycle fixtures were not created");
    await unassignOsmFromPatient(ownerA.actor, {
      patientHospitalRelationshipId: invitedPatient.relationshipId,
    });
    await endPatientHospitalRelationship(ownerA.actor, {
      relationshipId: activePatient.relationshipId,
      endReason: "ทดสอบสิ้นสุดความสัมพันธ์",
      confirmRetention: true,
    });
    const afterCareLifecycleChanges = await rosterA();
    expect(afterCareLifecycleChanges.total).toBe(2);
    expect(afterCareLifecycleChanges.items.map(({ patientHospitalRelationshipId }) => patientHospitalRelationshipId).sort())
      .toEqual(patients.filter(({ status }) => status === UserStatus.PROVISIONED || status === UserStatus.SUSPENDED)
        .map(({ relationshipId }) => relationshipId).sort());
    await expect(countCurrentAssignmentsForOsmInHospital(prisma, {
      osmUserId: osm.userId,
      hospitalId: hospitalA.id,
    })).resolves.toBe(2);

    await prisma.osmHospitalRelationship.updateMany({
      where: { userId: osm.userId, hospitalId: hospitalA.id },
      data: { status: MembershipStatus.SUSPENDED },
    });
    await expect(rosterA()).resolves.toMatchObject({ total: 0, items: [] });
    await expect(countCurrentAssignmentsForOsmInHospital(prisma, {
      osmUserId: osm.userId,
      hospitalId: hospitalA.id,
    })).resolves.toBe(2);

    await prisma.osmHospitalRelationship.updateMany({
      where: { userId: osm.userId, hospitalId: hospitalA.id },
      data: { status: MembershipStatus.ACTIVE },
    });
    await prisma.user.update({ where: { id: osm.userId }, data: { status: UserStatus.SUSPENDED } });
    await expect(rosterA()).resolves.toMatchObject({ total: 0, items: [] });
    await expect(findPatientsAssignedToOsmInHospital(ownerB.actor, {
      hospitalId: hospitalB.id,
      osmUserId: osm.userId,
      page: 1,
    })).resolves.toMatchObject({ total: 0, items: [] });
    await expect(countCurrentAssignmentsForOsmInHospital(prisma, {
      osmUserId: osm.userId,
      hospitalId: hospitalA.id,
    })).resolves.toBe(2);
  });

  it("enforces same-Hospital OWNER authority and target OSM validation", async () => {
    const parent = await createHospital("ASSIGN-PARENT");
    const child = await createHospital("ASSIGN-CHILD", HospitalStatus.ACTIVE);
    const unrelated = await createHospital("ASSIGN-OTHER");
    const parentOwner = await createHospitalActor({ hospitalId: parent.id });
    const childOwner = await createHospitalActor({ hospitalId: child.id });
    const childPatient = await createPatient(childOwner.actor, child.id, {
      identity: "child-patient",
      givenName: "ผู้ป่วย",
      familyName: "โรงพยาบาลลูก",
    });
    const parentPatient = await createPatient(parentOwner.actor, parent.id, {
      identity: "parent-patient",
      givenName: "ผู้ป่วย",
      familyName: "โรงพยาบาลแม่",
    });
    const unrelatedOsm = await createOsmActor({ hospitalId: unrelated.id });
    const inactiveOsm = await createOsmActor({
      hospitalId: parent.id,
      userStatus: UserStatus.SUSPENDED,
    });
    const relationshipSuspendedOsm = await createOsmActor({
      hospitalId: parent.id,
      relationshipStatus: MembershipStatus.SUSPENDED,
    });
    const plainUserId = await createPlainUser();
    const adminPerson = await prisma.person.create({
      data: { identityKeyHash: "assignment-admin" },
      select: { id: true },
    });
    const adminUser = await prisma.user.create({
      data: { personId: adminPerson.id, status: UserStatus.ACTIVE },
      select: { id: true },
    });
    await prisma.userRole.create({ data: { userId: adminUser.id, role: Role.ADMIN } });
    const admin: ActorContext = await signedInActor({
      userId: adminUser.id,
      personId: adminPerson.id,
      roles: [Role.ADMIN],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    });
    const inactiveOwner = await createHospitalActor({
      hospitalId: parent.id,
      membershipStatus: MembershipStatus.SUSPENDED,
    });
    const inactiveHospital = await createHospital("ASSIGN-SUSPENDED", HospitalStatus.SUSPENDED);
    const suspendedHospitalOwner = await createHospitalActor({
      hospitalId: inactiveHospital.id,
      hospitalStatus: HospitalStatus.SUSPENDED,
    });

    await expect(
      assignOsmToPatient(parentOwner.actor, {
        patientHospitalRelationshipId: childPatient.relationshipId,
        osmUserId: unrelatedOsm.userId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignOsmToPatient(childOwner.actor, {
        patientHospitalRelationshipId: parentPatient.relationshipId,
        osmUserId: unrelatedOsm.userId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignOsmToPatient(parentOwner.actor, {
        patientHospitalRelationshipId: parentPatient.relationshipId,
        osmUserId: unrelatedOsm.userId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignOsmToPatient(parentOwner.actor, {
        patientHospitalRelationshipId: parentPatient.relationshipId,
        osmUserId: inactiveOsm.userId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignOsmToPatient(parentOwner.actor, {
        patientHospitalRelationshipId: parentPatient.relationshipId,
        osmUserId: relationshipSuspendedOsm.userId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignOsmToPatient(parentOwner.actor, {
        patientHospitalRelationshipId: parentPatient.relationshipId,
        osmUserId: plainUserId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignOsmToPatient(admin, {
        patientHospitalRelationshipId: parentPatient.relationshipId,
        osmUserId: unrelatedOsm.userId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignOsmToPatient(inactiveOwner.actor, {
        patientHospitalRelationshipId: parentPatient.relationshipId,
        osmUserId: unrelatedOsm.userId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignOsmToPatient(suspendedHospitalOwner.actor, {
        patientHospitalRelationshipId: parentPatient.relationshipId,
        osmUserId: unrelatedOsm.userId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      assignOsmToPatient(parentOwner.actor, {
        patientHospitalRelationshipId: parentPatient.relationshipId,
        osmUserId: parentOwner.userId,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("exposes OSM candidates only within the owner Hospital and keeps assignment optional", async () => {
    const hospital = await createHospital("ASSIGN-CANDIDATES");
    const otherHospital = await createHospital("ASSIGN-CANDIDATE-OTHER");
    const owner = await createHospitalActor({ hospitalId: hospital.id });
    const otherOwner = await createHospitalActor({ hospitalId: otherHospital.id });
    const candidate = await createOsmActor({ hospitalId: hospital.id });
    await createOsmActor({ hospitalId: otherHospital.id });
    const patient = await createPatient(owner.actor, hospital.id, {
      identity: "candidate-patient",
      givenName: "ผู้ป่วย",
      familyName: "ยังไม่มอบหมาย",
    });

    const candidates = await listPatientOsmCandidates(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      value: "",
    });
    expect(candidates).toEqual([{ userId: candidate.userId, displayName: "ไม่ระบุชื่อ", contactPhone: null }]);
    const view = await getPatientOsmAssignmentManagementView(owner.actor, patient.relationshipId);
    expect(view.currentAssignment).toBeNull();

    const otherPatient = await createPatient(otherOwner.actor, otherHospital.id, {
      identity: "candidate-other-patient",
      givenName: "ผู้ป่วย",
      familyName: "โรงพยาบาลอื่น",
    });
    await expect(
      listPatientOsmCandidates(owner.actor, {
        patientHospitalRelationshipId: otherPatient.relationshipId,
        value: "",
      }),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("allows OSM read only for active assignments and current OSM/Hospital state", async () => {
    const hospitalA = await createHospital("ASSIGN-READ-A");
    const hospitalB = await createHospital("ASSIGN-READ-B");
    const ownerA = await createHospitalActor({ hospitalId: hospitalA.id });
    const ownerB = await createHospitalActor({ hospitalId: hospitalB.id });
    const osmA = await createOsmActor({ hospitalId: hospitalA.id });
    const osmB = await createOsmActor({ hospitalId: hospitalB.id });
    const patientA = await createPatient(ownerA.actor, hospitalA.id, {
      identity: "same-human",
      givenName: "ผู้ป่วย",
      familyName: "โรงพยาบาลเอ",
      hospitalNumber: "HN-A",
    });
    const patientB = await createPatient(ownerB.actor, hospitalB.id, {
      identity: "same-human",
      givenName: "ผู้ป่วย",
      familyName: "โรงพยาบาลเอ",
      hospitalNumber: "HN-B",
    });
    await prisma.patientProfile.update({
      where: { id: patientA.patientProfileId },
      data: {
        dateOfBirth: new Date("1977-01-01T00:00:00.000Z"),
        gender: "ชาย",
        phoneNumber: "0812345678",
        addressText: "99 ถนนตัวอย่าง",
        emergencyContactName: "สมหญิง ผู้ติดต่อ",
        emergencyContactPhone: "0898765432",
        occupation: "เกษตรกร",
        educationLevel: "มัธยมศึกษา",
      },
    });
    const unassigned = await createPatient(ownerA.actor, hospitalA.id, {
      identity: "unassigned-human",
      givenName: "ผู้ป่วย",
      familyName: "ยังไม่มอบหมาย",
    });

    await assignOsmToPatient(ownerA.actor, {
      patientHospitalRelationshipId: patientA.relationshipId,
      osmUserId: osmA.userId,
    });

    const assigned = await findAssignedPatientDirectory(osmA.actor, {
      lookupType: "NAME",
      value: "",
      page: "1",
    });
    expect(assigned.items.map((item) => item.patientHospitalRelationshipId)).toEqual([
      patientA.relationshipId,
    ]);
    expect(assigned.items[0]?.activeProgramId).toBeNull();

    // Follow-up selection opens only the current ACTIVE Program, never a completed one.
    await prisma.patientProgram.create({
      data: {
        patientHospitalRelationshipId: patientA.relationshipId,
        createdByUserId: ownerA.actor.userId,
        status: PatientProgramStatus.COMPLETED,
        startedAt: new Date("2026-08-01T05:00:00.000Z"),
        completedAt: new Date("2026-08-20T05:00:00.000Z"),
      },
    });
    const activeProgram = await prisma.patientProgram.create({
      data: {
        patientHospitalRelationshipId: patientA.relationshipId,
        createdByUserId: ownerA.actor.userId,
        status: PatientProgramStatus.ACTIVE,
      },
      select: { id: true },
    });
    await expect(findAssignedPatientDirectory(osmA.actor, {
      lookupType: "NAME",
      value: "",
      page: "1",
    })).resolves.toMatchObject({
      items: [{ patientHospitalRelationshipId: patientA.relationshipId, activeProgramId: activeProgram.id }],
    });
    await expect(
      findAssignedPatientDirectory(osmB.actor, {
        lookupType: "NAME",
        value: "",
        page: "1",
      }),
    ).resolves.toMatchObject({ total: 0, items: [] });
    await expect(getPatientDirectoryDetail(osmA.actor, patientA.relationshipId)).resolves.toMatchObject({
      hospitalNumber: "HN-A",
      profile: {
        phoneNumber: "0812345678",
        addressText: "99 ถนนตัวอย่าง",
      },
    });
    await expect(getPatientDirectoryDetail(osmA.actor, patientB.relationshipId)).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(getPatientDirectoryDetail(osmA.actor, unassigned.relationshipId)).rejects.toBeInstanceOf(
      NotFoundError,
    );

    await unassignOsmFromPatient(ownerA.actor, {
      patientHospitalRelationshipId: patientA.relationshipId,
    });
    await expect(findAssignedPatientDirectory(osmA.actor, {
      lookupType: "NAME",
      value: "",
      page: "1",
    })).resolves.toMatchObject({ total: 0, items: [] });

    await assignOsmToPatient(ownerA.actor, {
      patientHospitalRelationshipId: patientA.relationshipId,
      osmUserId: osmA.userId,
    });
    await prisma.user.update({ where: { id: osmA.userId }, data: { status: UserStatus.SUSPENDED } });
    await expect(findAssignedPatientDirectory(osmA.actor, {
      lookupType: "NAME",
      value: "",
      page: "1",
    })).resolves.toMatchObject({ total: 0, items: [] });

    await prisma.user.update({ where: { id: osmA.userId }, data: { status: UserStatus.ACTIVE } });
    await prisma.osmHospitalRelationship.updateMany({
      where: { userId: osmA.userId, hospitalId: hospitalA.id },
      data: { status: MembershipStatus.SUSPENDED },
    });
    await expect(findAssignedPatientDirectory(osmA.actor, {
      lookupType: "NAME",
      value: "",
      page: "1",
    })).resolves.toMatchObject({ total: 0, items: [] });
  });

  it("narrows a multi-Hospital OSM roster to the selected Hospital without ever widening it", async () => {
    const hospitalA = await createHospital("ASSIGN-SCOPE-A");
    const hospitalB = await createHospital("ASSIGN-SCOPE-B");
    const hospitalC = await createHospital("ASSIGN-SCOPE-C");
    const ownerA = await createHospitalActor({ hospitalId: hospitalA.id });
    const ownerB = await createHospitalActor({ hospitalId: hospitalB.id });
    const ownerC = await createHospitalActor({ hospitalId: hospitalC.id });
    const osm = await createOsmActor({ hospitalId: hospitalA.id });
    await prisma.osmHospitalRelationship.create({
      data: { userId: osm.userId, hospitalId: hospitalB.id, status: MembershipStatus.ACTIVE },
    });
    const multiHospitalOsm: ActorContext = {
      ...osm.actor,
      osmHospitalRelationships: [
        ...osm.actor.osmHospitalRelationships,
        { hospitalId: hospitalB.id, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE },
      ],
    };
    const otherOsmAtC = await createOsmActor({ hospitalId: hospitalC.id });
    const patientA = await createPatient(ownerA.actor, hospitalA.id, { identity: "scope-a", givenName: "ผู้ป่วย", familyName: "เอ" });
    const patientB = await createPatient(ownerB.actor, hospitalB.id, { identity: "scope-b", givenName: "ผู้ป่วย", familyName: "บี" });
    const patientC = await createPatient(ownerC.actor, hospitalC.id, { identity: "scope-c", givenName: "ผู้ป่วย", familyName: "ซี" });
    await assignOsmToPatient(ownerA.actor, { patientHospitalRelationshipId: patientA.relationshipId, osmUserId: osm.userId });
    await assignOsmToPatient(ownerB.actor, { patientHospitalRelationshipId: patientB.relationshipId, osmUserId: osm.userId });
    await assignOsmToPatient(ownerC.actor, { patientHospitalRelationshipId: patientC.relationshipId, osmUserId: otherOsmAtC.userId });
    const roster = async (hospitalId?: string) => {
      const page = await findAssignedPatientDirectory(multiHospitalOsm, { lookupType: "NAME", value: "", page: "1", hospitalId });
      return { ids: page.items.map((item) => item.patientHospitalRelationshipId).sort(), total: page.total, filter: page.hospitalFilter };
    };

    await expect(roster()).resolves.toEqual({
      ids: [patientA.relationshipId, patientB.relationshipId].sort(),
      total: 2,
      filter: null,
    });
    await expect(roster(hospitalA.id.toUpperCase())).resolves.toEqual({
      ids: [patientA.relationshipId],
      total: 1,
      filter: { hospitalId: hospitalA.id, hospitalName: "โรงพยาบาล ASSIGN-SCOPE-A" },
    });
    await expect(roster(hospitalB.id)).resolves.toMatchObject({ ids: [patientB.relationshipId], total: 1 });
    // A forged locator for a Hospital the OSM has no relationship with stays empty and unnamed.
    await expect(roster(hospitalC.id)).resolves.toEqual({
      ids: [],
      total: 0,
      filter: { hospitalId: hospitalC.id, hospitalName: null },
    });
  });

  it("keeps one active assignment under concurrent assignment attempts", async () => {
    const hospital = await createHospital("ASSIGN-CONCURRENT");
    const owner = await createHospitalActor({ hospitalId: hospital.id });
    const osmA = await createOsmActor({ hospitalId: hospital.id });
    const osmB = await createOsmActor({ hospitalId: hospital.id });
    const patient = await createPatient(owner.actor, hospital.id, {
      identity: "concurrent-patient",
      givenName: "ผู้ป่วย",
      familyName: "พร้อมกัน",
    });

    const results = await Promise.allSettled([
      assignOsmToPatient(owner.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
        osmUserId: osmA.userId,
      }),
      assignOsmToPatient(owner.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
        osmUserId: osmB.userId,
      }),
    ]);

    expect(results.some((result) => result.status === "fulfilled")).toBe(true);
    expect(
      await prisma.patientOsmAssignment.count({
        where: { patientHospitalRelationshipId: patient.relationshipId, endedAt: null },
      }),
    ).toBe(1);
    await expect(
      prisma.patientOsmAssignment.create({
        data: {
          patientHospitalRelationshipId: patient.relationshipId,
          osmUserId: osmA.userId,
          assignedByUserId: owner.userId,
        },
      }),
    ).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
  });
});
