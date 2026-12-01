// Mobile layout audit fixture (docs/engineering/MOBILE_LAYOUT_AUDIT.md). Loaded by scripts/mobile-layout-audit.mjs
// through jiti against the disposable integration database only. Accounts, roles and memberships are inserted the
// way the integration tests insert them (no service owns those); every care record is created through the same
// application services the integration tests use.
import { randomUUID } from "node:crypto";

import { HospitalStatus, MembershipStatus, MembershipType, Role, UserStatus } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { createAppointment } from "@/modules/appointments/services/appointment-service";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { acceptCurrentLegalTerms } from "@/modules/legal/services/legal-service";
import { assignOsmToPatient } from "@/modules/patient-assignment/services/patient-osm-assignment-service";
import { createPersonalMedication } from "@/modules/medications/services/personal-medication-service";
import { createPatientBaseline } from "@/modules/patient-baseline/services/patient-baseline-service";
import { openPatientProgram } from "@/modules/patient-program/services/patient-program-service";

import { currentLegalAcceptance } from "../integration/support/legal";
import { provisionPatientFixture } from "../integration/support/patient-provisioning";

export type MobileLayoutRole = "PATIENT" | "OSM" | "OWNER";

export type MobileLayoutAccount = {
  role: MobileLayoutRole;
  /** What the person types into the real /login national ID field. */
  identity: string;
  authSubject: string;
  providerLoginAlias: string;
};

export type MobileLayoutFixture = {
  hospitalId: string;
  relationshipId: string;
  programId: string;
  appointmentId: string;
  accounts: readonly MobileLayoutAccount[];
};

const DAY_MS = 24 * 60 * 60 * 1000;

/** A checksum-valid synthetic Thai national ID, so no test-ID bypass is needed. */
function syntheticNationalId(seed: number): string {
  const body = `9${String(seed).padStart(11, "0")}`.slice(0, 12);
  const sum = [...body].reduce((total, digit, index) => total + Number(digit) * (13 - index), 0);
  return `${body}${(11 - (sum % 11)) % 10}`;
}

async function createStaffAccount(input: {
  role: "OSM" | "OWNER";
  hospitalId: string;
  identity: string;
  givenName: string;
  familyName: string;
}): Promise<{ account: MobileLayoutAccount; actor: ActorContext }> {
  const prisma = getPrisma();
  const account: MobileLayoutAccount = {
    role: input.role,
    identity: input.identity,
    authSubject: randomUUID(),
    providerLoginAlias: `mobile-layout-${randomUUID()}@example.invalid`,
  };
  const person = await prisma.person.create({
    data: {
      identityKeyHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: input.identity }),
      givenName: input.givenName,
      familyName: input.familyName,
    },
    select: { id: true },
  });
  const role = input.role === "OSM" ? Role.OSM : Role.HOSPITAL;
  const user = await prisma.user.create({
    data: {
      personId: person.id,
      status: UserStatus.ACTIVE,
      authSubject: account.authSubject,
      providerLoginAlias: account.providerLoginAlias,
      roles: { create: [{ role }] },
    },
    select: { id: true },
  });
  if (input.role === "OSM") {
    await prisma.osmHospitalRelationship.create({ data: { userId: user.id, hospitalId: input.hospitalId, status: MembershipStatus.ACTIVE } });
    return {
      account,
      actor: {
        userId: user.id,
        personId: person.id,
        roles: [Role.OSM],
        hospitalMemberships: [],
        osmHospitalRelationships: [{ hospitalId: input.hospitalId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }],
      },
    };
  }
  await prisma.hospitalMembership.create({
    data: { userId: user.id, hospitalId: input.hospitalId, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
  });
  return {
    account,
    actor: {
      userId: user.id,
      personId: person.id,
      roles: [Role.HOSPITAL],
      hospitalMemberships: [{
        hospitalId: input.hospitalId,
        membershipType: MembershipType.OWNER,
        profession: null,
        status: MembershipStatus.ACTIVE,
        hospitalStatus: HospitalStatus.ACTIVE,
      }],
      osmHospitalRelationships: [],
    },
  };
}

/**
 * One ACTIVE Hospital, its OWNER, one OSM assigned to one ACTIVE Patient with a Baseline, a Program whose round 1 is
 * open, one upcoming appointment and one personal medication. Every account has accepted the current legal terms, so no notice covers pages.
 */
export async function seedMobileLayoutFixture(): Promise<MobileLayoutFixture> {
  const prisma = getPrisma();
  const seed = Date.now() % 100_000_000;
  const hospital = await prisma.hospital.create({
    data: { hospitalCode: `MOBILE-${seed}`, name: "โรงพยาบาลตรวจหน้าจอมือถือ", status: HospitalStatus.ACTIVE },
    select: { id: true },
  });
  const owner = await createStaffAccount({
    role: "OWNER", hospitalId: hospital.id, identity: syntheticNationalId(seed * 10 + 1), givenName: "ผู้ดูแล", familyName: "โรงพยาบาล",
  });
  const osm = await createStaffAccount({
    role: "OSM", hospitalId: hospital.id, identity: syntheticNationalId(seed * 10 + 2), givenName: "สมใจ", familyName: "อสม.",
  });

  const patientIdentity = syntheticNationalId(seed * 10 + 3);
  const provisioned = await provisionPatientFixture(owner.actor, {
    identity: { namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: patientIdentity },
    targetHospitalId: hospital.id,
    givenName: "สมชาย",
    familyName: "ตรวจหน้าจอ",
    hospitalNumber: `HN-MOBILE-${seed}`,
  });
  // Activation hands credentials over interactively; the audit only needs the resulting ACTIVE account.
  const patient: MobileLayoutAccount = {
    role: "PATIENT",
    identity: patientIdentity,
    authSubject: randomUUID(),
    providerLoginAlias: `mobile-layout-${randomUUID()}@example.invalid`,
  };
  await prisma.user.update({
    where: { id: provisioned.userId },
    data: { status: UserStatus.ACTIVE, authSubject: patient.authSubject, providerLoginAlias: patient.providerLoginAlias },
  });
  const patientActor: ActorContext = {
    userId: provisioned.userId,
    personId: provisioned.personId,
    roles: [Role.PATIENT],
    hospitalMemberships: [],
    osmHospitalRelationships: [],
  };

  await assignOsmToPatient(owner.actor, { patientHospitalRelationshipId: provisioned.relationshipId, osmUserId: osm.actor.userId });
  await createPatientBaseline(owner.actor, {
    patientHospitalRelationshipId: provisioned.relationshipId,
    recordedOn: new Date(Date.now() - 7 * DAY_MS).toISOString().slice(0, 10),
    weight: 72.5,
    waistCircumference: 90,
    bloodPressureSystolic: 120,
    bloodPressureDiastolic: 80,
    bloodSugarDtx: 95,
    adaptationSummary: "ปรับการกินอาหารได้บางมื้อ",
    adaptationObstacles: "ทำงานกะดึก",
    adaptationOpportunities: "ครอบครัวช่วยเตรียมอาหาร",
    confidenceScore: 7,
    confidenceImprovementPlan: "เดินหลังอาหารเย็นทุกวัน",
    summary: "ความดันและน้ำหนักอยู่ในเกณฑ์ติดตาม",
    recommendations: "ลดอาหารเค็มและติดตามความดันทุกสัปดาห์",
  });
  // Opening the Program also opens guideline round 1 (patient-program-service).
  const program = await openPatientProgram(owner.actor, { patientHospitalRelationshipId: provisioned.relationshipId });
  const appointment = await createAppointment(owner.actor, {
    patientHospitalRelationshipId: provisioned.relationshipId,
    submissionNonce: randomUUID(),
    scheduledAt: new Date(Date.now() + 3 * DAY_MS).toISOString(),
    locationType: "HOME_VISIT",
    responsibleUserId: null,
    type: "FOLLOW_UP",
    assignedOsmUserId: osm.actor.userId,
  });
  // A late last dose so the home's "ยามื้อถัดไป" row is present for almost every run time (MOB-M4A).
  await createPersonalMedication(patientActor, { medicationName: "ยาลดความดัน", instructionText: "หลังอาหาร", times: ["08:00", "18:00", "23:59"] });

  const legal = await currentLegalAcceptance(prisma);
  for (const actor of [owner.actor, osm.actor, patientActor]) {
    await acceptCurrentLegalTerms(actor, { ...legal, channel: "WEB" });
  }

  return {
    hospitalId: hospital.id,
    relationshipId: provisioned.relationshipId,
    programId: program.patientProgramId,
    appointmentId: appointment.appointmentId,
    accounts: [patient, osm.account, owner.account],
  };
}
