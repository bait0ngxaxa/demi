import { addProgramRound, addRoundPlanItem, markCustomItemDone } from "@/modules/patient-program-rounds/services/round-plan-write-service";
import { completePatientProgramRound, recordPatientProgramRoundVitals } from "@/modules/patient-program-rounds/services/round-service";
import { calculateBodyMassIndex } from "@/modules/patient-program-rounds/domain/body-mass-index";
import { GUIDELINE_ROUND_COUNT } from "@/modules/patient-program-rounds/domain/round-catalog";
import { submitScreening } from "@/modules/screening/services/screening-service";
import { getHospitalReportingDatasetForExport } from "@/modules/reporting/services/hospital-report-query-service";
import {
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  PatientProgramStatus,
  Role,
  UserStatus,
} from "@prisma/client";
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { assignOsmToPatient, unassignOsmFromPatient } from "@/modules/patient-assignment/services/patient-osm-assignment-service";
import { createPatientBaseline } from "@/modules/patient-baseline/services/patient-baseline-service";
import { createPatientFinalAssessment as createPatientFinalAssessmentService } from "@/modules/patient-final-assessment/services/patient-final-assessment-service";
import { createGoalPlan, createGoalPlanForProgram as createGoalPlanForProgramService } from "@/modules/goals/services/goal-service";
import { createFollowup, createFollowupForProgram as createFollowupForProgramService } from "@/modules/followups/services/followup-service";
import * as serviceOne from "@/modules/patient-program/services/patient-program-service-one-service";
import { completePatientProgram, openPatientProgram } from "@/modules/patient-program/services/patient-program-service";
import { provisionPatientFixture as provisionPatient } from "./support/patient-provisioning";
import {
  afterOpening,
  clearProgramRoundCompletions,
  inRound,
  openFinalAssessmentRound,
  openFollowupRound,
  openGoalPlanRound,
  openProgramRound,
} from "./support/program-rounds";
import { bookletPlan, dreamCard, oneMonthPlan, routineTable, withDefaults } from "./support/booklet-forms";
import { withProgramGoalPlan } from "./support/program-followups";
import { getProgramReportingProjection } from "@/modules/reporting/services/program-report-query-service";
import { ForbiddenError, NotFoundError } from "@/shared/errors/application-error";
import { signedInActor } from "../support/signed-in-actor";

const prisma = getPrisma();
let sequence = 0;

// Phase R1 (SR-D5/SR-D8): writes are placed in their round; sequencing is covered by the rounds tests.
const recordPatientProgramServiceOneRoutine = inRound(withDefaults(serviceOne.recordPatientProgramServiceOneRoutine, routineTable()), () => 1);
const recordPatientProgramServiceOneDreamCard = inRound(
  withDefaults(serviceOne.recordPatientProgramServiceOneDreamCard, { weeklyGoal: dreamCard().weeklyGoal }),
  () => 3,
);
const createGoalPlanForProgram = afterOpening(createGoalPlanForProgramService, openGoalPlanRound);
// D1/D2: Follow-ups report every activity of the Program's latest Goal Plan.
const createFollowupForProgram = afterOpening(withProgramGoalPlan(createFollowupForProgramService), openFollowupRound);
const createPatientFinalAssessment = afterOpening(createPatientFinalAssessmentService, openFinalAssessmentRound);

async function clearDatabase(): Promise<void> {
  await clearProgramRoundCompletions();
  await prisma.patientProgramRoundActivity.deleteMany();
  await prisma.patientProgramRoundVitals.deleteMany();
  await prisma.patientProgramServiceOneArtifactAssociation.deleteMany();
  await prisma.patientProgramServiceOneConfidence.deleteMany();
  await prisma.patientProgramServiceOneHealthChoice.deleteMany();
  await prisma.patientProgramServiceOneMicroHabit.deleteMany();
  await prisma.patientProgramServiceOneMyChange.deleteMany();
  await prisma.patientProgramServiceOnePlanReview.deleteMany();
  await prisma.patientProgramServiceOneDreamCard.deleteMany();
  await prisma.patientProgramServiceOneFloatingChart.deleteMany();
  await prisma.patientProgramServiceOneRoutineEntry.deleteMany();
  await prisma.patientProgramServiceOneRoutine.deleteMany();
  await prisma.patientFollowupActivityProgress.deleteMany();
  // Adjusted Goal Plans reference Follow-ups that may reference Goal Plans; clear the link first.
  await prisma.patientGoalPlan.updateMany({ where: { sourceFollowupId: { not: null } }, data: { sourceFollowupId: null } });
  await prisma.patientFollowup.deleteMany();
  await prisma.patientFinalAssessment.deleteMany();
  await prisma.patientAppointmentAssigneeAcceptance.deleteMany();
  await prisma.patientAppointment.deleteMany();
  await prisma.patientGoalItem.deleteMany();
  await prisma.patientGoalPlan.deleteMany();
  // Program-linked screenings reference the Program, so they are removed first.
  await prisma.screeningAssessment.deleteMany();
  await prisma.patientProgram.deleteMany();
  await prisma.patientBaseline.deleteMany();
  await prisma.screeningAssessment.deleteMany();
  await prisma.patientEvidenceArtifact.deleteMany();
  await prisma.auditEvent.deleteMany();
  await prisma.appointmentLineNotification.deleteMany();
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

async function createHospital(code: string): Promise<{ id: string }> {
  sequence += 1;
  return prisma.hospital.create({
    data: {
      hospitalCode: `REPORT-${code}-${sequence}`,
      name: `โรงพยาบาล Report ${code}`,
      status: HospitalStatus.ACTIVE,
    },
    select: { id: true },
  });
}

async function createHospitalActor(input: {
  hospitalId: string;
  membershipType?: MembershipType;
}): Promise<{ actor: ActorContext; userId: string }> {
  sequence += 1;
  const person = await prisma.person.create({
    data: { identityKeyHash: `report-hospital-${sequence}` },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE },
    select: { id: true },
  });
  const membershipType = input.membershipType ?? MembershipType.OWNER;

  await prisma.userRole.create({ data: { userId: user.id, role: Role.HOSPITAL } });
  await prisma.hospitalMembership.create({
    data: {
      userId: user.id,
      hospitalId: input.hospitalId,
      membershipType,
      status: MembershipStatus.ACTIVE,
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
          status: MembershipStatus.ACTIVE,
          hospitalStatus: HospitalStatus.ACTIVE,
        },
      ],
      osmHospitalRelationships: [],
    }),
  };
}

async function createOsmActor(hospitalId: string): Promise<{ actor: ActorContext; userId: string }> {
  sequence += 1;
  const person = await prisma.person.create({
    data: { identityKeyHash: `report-osm-${sequence}` },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE },
    select: { id: true },
  });

  await prisma.userRole.create({ data: { userId: user.id, role: Role.OSM } });
  await prisma.osmHospitalRelationship.create({
    data: { userId: user.id, hospitalId, status: MembershipStatus.ACTIVE },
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
          hospitalId,
          status: MembershipStatus.ACTIVE,
          hospitalStatus: HospitalStatus.ACTIVE,
        },
      ],
    },
  };
}

async function createAdminActor(): Promise<ActorContext> {
  sequence += 1;
  const person = await prisma.person.create({
    data: { identityKeyHash: `report-admin-${sequence}` },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE },
    select: { id: true },
  });

  await prisma.userRole.create({ data: { userId: user.id, role: Role.ADMIN } });

  return {
    userId: user.id,
    personId: person.id,
    roles: [Role.ADMIN],
    hospitalMemberships: [],
    osmHospitalRelationships: [],
  };
}

async function createPatient(
  actor: ActorContext,
  hospitalId: string,
  value: string,
): Promise<{ relationshipId: string; userId: string; personId: string }> {
  return provisionPatient(actor, {
    identity: { namespace: "program-reporting-integration", value },
    targetHospitalId: hospitalId,
    givenName: "สมชาย",
    familyName: `Report ${value}`,
    hospitalNumber: `HN-REPORT-${value}`,
  });
}

function baselineInput(relationshipId: string): Record<string, unknown> {
  return {
    patientHospitalRelationshipId: relationshipId,
    recordedOn: "2026-08-16",
    weight: 72.5,
    waistCircumference: 90,
    bloodPressureSystolic: 120,
    bloodPressureDiastolic: 80,
    bloodSugarDtx: 95,
  };
}

function goalInput(patientProgramId: string, customGoal = "เป้าหมายของ Program"): Record<string, unknown> {
  return {
    patientProgramId,
    submissionNonce: randomUUID(),
    sourceScreeningAssessmentId: null,
    // G-D10: a Program's first plan (round 2) is the 1-month plan.
    booklet: oneMonthPlan({
      food: { notSet: true, planText: null, startDate: null },
      other: { planText: customGoal, startDate: null },
    }),
    items: [{ activityCode: "exercise_walk", targetDays: 3, targetValue: 15, targetUnit: "minutes" }],
  };
}

function relationshipGoalInput(relationshipId: string): Record<string, unknown> {
  return {
    patientHospitalRelationshipId: relationshipId,
    submissionNonce: randomUUID(),
    sourceScreeningAssessmentId: null,
    booklet: bookletPlan({
      goals: { weightLossKg: null, waistCm: null, bloodSugarMgDl: null, hba1cPercent: null, customText: "ประวัติแผนก่อน Program" },
      exercise: { notSet: true, planText: null, startDate: null },
    }),
    items: [{ activityCode: "stop_sweet", targetDays: 4 }],
  };
}

function followupInput(
  patientProgramId: string,
  weight: number,
): Record<string, unknown> {
  return {
    patientProgramId,
    submissionNonce: randomUUID(),
    appointmentId: null,
    sourceGoalPlanId: null,
    weight,
    waistCircumference: null,
    systolicBloodPressure: null,
    diastolicBloodPressure: null,
    bloodSugar: null,
    followedPlan: true,
    reflectionNote: "ทำตามแผนได้",
    generalNote: null,
    serviceDate: "2026-08-01", confirmWarnings: true,
    planAdjusted: false,
    hasObstacle: false,
    activityProgress: [],
  };
}

function relationshipFollowupInput(relationshipId: string): Record<string, unknown> {
  return {
    patientHospitalRelationshipId: relationshipId,
    submissionNonce: randomUUID(),
    appointmentId: null,
    sourceGoalPlanId: null,
    weight: 60,
    waistCircumference: null,
    systolicBloodPressure: null,
    diastolicBloodPressure: null,
    bloodSugar: null,
    confidenceScore: null,
    reflectionNote: null,
    confidencePlan: null,
    generalNote: "ประวัติก่อน Program",
    serviceDate: "2026-08-01", confirmWarnings: true,
    planAdjusted: false,
    hasObstacle: false,
    activityProgress: [],
  };
}

function finalInput(
  patientProgramId: string,
  relationshipId: string,
  weight: number,
): Record<string, unknown> {
  return {
    patientProgramId,
    patientHospitalRelationshipId: relationshipId,
    serviceDate: "2026-08-21", confirmWarnings: true,
    weight,
    waistCircumference: null,
    systolicBloodPressure: null,
    diastolicBloodPressure: null,
    bloodSugar: null,
  };
}

describe("Phase 15E.1 Program reporting projection PostgreSQL boundary", () => {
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

  it.each([6, 8, 12])("reports %i real service rounds and their early-close counts in Program and Hospital projections", async (count) => {
    const hospital = await createHospital(`FR5-${count}`);
    const owner = await createHospitalActor({ hospitalId: hospital.id });
    const patient = await createPatient(owner.actor, hospital.id, `fr5-${count}`);
    const program = await openPatientProgram(owner.actor, { patientHospitalRelationshipId: patient.relationshipId });
    for (let roundNumber = 1; roundNumber <= count; roundNumber += 1) {
      const request = () => ({ patientProgramId: program.patientProgramId, roundNumber, submissionNonce: randomUUID() });
      if (roundNumber >= 7) await addProgramRound(owner.actor, { patientProgramId: program.patientProgramId, submissionNonce: randomUUID() });
      const done = await addRoundPlanItem(owner.actor, { ...request(), stepCode: "CUSTOM", customTitle: "ทำแล้ว" });
      await addRoundPlanItem(owner.actor, { ...request(), stepCode: "CUSTOM", customTitle: "ยังไม่ได้ทำ" });
      await markCustomItemDone(owner.actor, { ...request(), planItemId: done.planItemId });
      // D2: round 2 ends only with the Program's Goal Plan, which also answers its plan step.
      if (roundNumber === 2) await createGoalPlanForProgram(owner.actor, goalInput(program.patientProgramId));
      await completePatientProgramRound(owner.actor, request());
    }
    const detail = await getProgramReportingProjection(owner.actor, patient.relationshipId, program.patientProgramId);
    const dataset = await getHospitalReportingDatasetForExport(owner.actor, { hospitalId: hospital.id });
    expect(detail.rounds).toHaveLength(count);
    expect(detail.extraRoundsCompleted).toBe(count - 6);
    expect(dataset.programs[0].rounds).toEqual(detail.rounds);
    expect(dataset.programs[0].extraRoundsCompleted).toBe(count - 6);
    for (const round of detail.rounds) {
      expect(round).toMatchObject({ completed: true, doneItems: round.roundNumber === 2 ? 2 : 1, patientRecordedItems: 0 });
    }
    expect(detail.rounds.every((round) => round.notDoneAtCloseItems >= 1)).toBe(true);
    if (count > 6) expect(detail.rounds[6]).toMatchObject({ plannedItems: 2, doneItems: 1, notDoneAtCloseItems: 1 });
  }, 20_000);

  it("projects exact Program history with neutral missing states and explicit pagination", async () => {
    const hospital = await createHospital("ISOLATION");
    const owner = await createHospitalActor({
      hospitalId: hospital.id,
      membershipType: MembershipType.OWNER,
    });
    const patient = await createPatient(owner.actor, hospital.id, "A-B");

    await createPatientBaseline(owner.actor, baselineInput(patient.relationshipId));
    await createGoalPlan(owner.actor, relationshipGoalInput(patient.relationshipId));
    await createFollowup(owner.actor, relationshipFollowupInput(patient.relationshipId));

    const programA = await openPatientProgram(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
    });
    await recordPatientProgramServiceOneRoutine(owner.actor, {
      patientProgramId: programA.patientProgramId,
    });
    await createGoalPlanForProgram(owner.actor, goalInput(programA.patientProgramId));
    await createGoalPlanForProgram(owner.actor, goalInput(programA.patientProgramId, "แผนที่สองของ Program A"));

    for (let round = 1; round <= 7; round += 1) {
      // FR-D5: paginated follow-ups beyond six visits still belong to opened rounds. This report
      // fixture advances lifecycle rows directly; the rounds integration tests exercise staff writes.
      if (round === 5) await openFinalAssessmentRound({ patientProgramId: programA.patientProgramId });
      if (round >= 5) {
        await prisma.patientProgramRound.create({ data: {
          patientProgramId: programA.patientProgramId,
          patientHospitalRelationshipId: patient.relationshipId,
          roundNumber: round + 2,
          origin: "EXTRA",
          openedAt: new Date(),
          openedByUserId: owner.userId,
          submissionNonce: randomUUID(),
          planItems: { create: [{ stepCode: "VITALS", position: 1, origin: "ADDED", addedByUserId: owner.userId }] },
        } });
      }
      await createFollowupForProgram(owner.actor, followupInput(programA.patientProgramId, 60 + round));
      if (round >= 5) {
        await prisma.patientProgramRoundCompletion.create({ data: {
          patientProgramId: programA.patientProgramId,
          patientHospitalRelationshipId: patient.relationshipId,
          roundNumber: round + 2,
          completedByUserId: owner.userId,
          submissionNonce: randomUUID(),
        } });
      }
    }

    await createPatientFinalAssessment(
      owner.actor,
      finalInput(programA.patientProgramId, patient.relationshipId, 70),
    );
    await completePatientProgram(owner.actor, { patientProgramId: programA.patientProgramId });

    const programB = await openPatientProgram(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
    });
    await createGoalPlanForProgram(owner.actor, goalInput(programB.patientProgramId, "แผนของ Program B"));
    // ความฝันของฉัน is a round 3 result (SR-D11).
    await recordPatientProgramServiceOneDreamCard(owner.actor, {
      patientProgramId: programB.patientProgramId,
      dream: "ข้อมูลของ Program B",
    });
    await createFollowupForProgram(owner.actor, followupInput(programB.patientProgramId, 81));
    await createPatientFinalAssessment(
      owner.actor,
      finalInput(programB.patientProgramId, patient.relationshipId, 80),
    );

    const firstFollowupPage = await getProgramReportingProjection(
      owner.actor,
      patient.relationshipId,
      programA.patientProgramId,
      { goalPlans: { pageSize: 1 }, followups: { pageSize: 5 } },
    );
    const secondFollowupPage = await getProgramReportingProjection(
      owner.actor,
      patient.relationshipId,
      programA.patientProgramId,
      { followups: { pageSize: 5, cursor: firstFollowupPage.followups.nextCursor } },
    );
    const secondGoalPage = await getProgramReportingProjection(
      owner.actor,
      patient.relationshipId,
      programA.patientProgramId,
      { goalPlans: { pageSize: 1, cursor: firstFollowupPage.goalPlans.nextCursor } },
    );
    const programBReport = await getProgramReportingProjection(
      owner.actor,
      patient.relationshipId,
      programB.patientProgramId,
    );

    expect(firstFollowupPage).toMatchObject({
      patientProgramId: programA.patientProgramId,
      patientHospitalRelationshipId: patient.relationshipId,
      lifecycle: { status: PatientProgramStatus.COMPLETED, completedAt: expect.any(Date) },
      linkedBaseline: {
        state: "PRESENT",
        measurements: { weight: { state: "RECORDED", value: 72.5 } },
      },
      serviceOne: {
        routine: { state: "PRESENT", recorded: true },
        floatingChart: { state: "MISSING", recorded: false },
        dreamCard: { state: "MISSING", recorded: false },
      },
      goalPlans: { totalCount: 2, items: [{ roundNumber: 1 }], hasMore: true },
      followups: { totalCount: 7, items: expect.any(Array), hasMore: true },
      finalAssessment: {
        state: "PRESENT",
        measurements: { weight: { state: "RECORDED", value: 70 } },
      },
    });
    expect(firstFollowupPage.followups.items).toHaveLength(5);
    expect(firstFollowupPage.followups.items.map((item) => item.roundNumber)).toEqual([1, 2, 3, 4, 5]);
    expect(firstFollowupPage.followups.nextCursor).not.toBeNull();
    expect(secondFollowupPage.followups.items.map((item) => item.roundNumber)).toEqual([6, 7]);
    expect(secondFollowupPage.followups.hasMore).toBe(false);
    expect(secondGoalPage.goalPlans.items.map((item) => item.roundNumber)).toEqual([2]);
    expect(secondGoalPage.goalPlans.hasMore).toBe(false);

    expect(programBReport).toMatchObject({
      patientProgramId: programB.patientProgramId,
      linkedBaseline: { state: "MISSING", reason: "PROGRAM_HAS_NO_LINKED_BASELINE" },
      serviceOne: {
        routine: { state: "MISSING" },
        dreamCard: { state: "PRESENT", recorded: true },
      },
      goalPlans: { totalCount: 1, items: [{ roundNumber: 1 }] },
      followups: {
        totalCount: 1,
        items: [{ roundNumber: 1, measurements: { weight: { state: "RECORDED", value: 81 } } }],
      },
      finalAssessment: {
        state: "PRESENT",
        measurements: { weight: { state: "RECORDED", value: 80 } },
      },
    });
    expect(programBReport.goalPlans.items.map((item) => item.primaryGoalCode)).toEqual(["healthy-plan"]);
    expect(JSON.stringify(programBReport)).not.toContain("ประวัติแผนก่อน Program");
    expect(JSON.stringify(programBReport)).not.toContain("Program A");
    expect(JSON.stringify(programBReport)).not.toContain("hospitalNumber");
    expect(JSON.stringify(programBReport)).not.toContain("HN-REPORT-A-B");
    expect(JSON.stringify(programBReport)).not.toContain("BMI");
    expect(JSON.stringify(programBReport)).not.toContain("CVD");
    expect(JSON.stringify(programBReport)).not.toContain("HbA1c");
    expect(JSON.stringify(programBReport)).not.toContain("Height");
    expect(JSON.stringify(programBReport)).not.toContain("achievement");
    expect(JSON.stringify(programBReport)).not.toContain("success");
    expect(JSON.stringify(programBReport)).not.toContain("failure");
  });

  it("reports every opened round's vitals and the Program PAM/PROMs exactly as the Hospital workbook row (RPT-01)", async () => {
    const hospital = await createHospital("RPT01");
    const owner = await createHospitalActor({ hospitalId: hospital.id });
    const member = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER });
    const patient = await createPatient(owner.actor, hospital.id, "rpt01-a");
    const legacyPatient = await createPatient(owner.actor, hospital.id, "rpt01-b");
    const program = await openPatientProgram(owner.actor, { patientHospitalRelationshipId: patient.relationshipId });
    const legacyProgram = await openPatientProgram(owner.actor, { patientHospitalRelationshipId: legacyPatient.relationshipId });
    const programId = program.patientProgramId;
    await prisma.person.update({ where: { id: owner.actor.personId }, data: { givenName: "พยาบาล", familyName: "ผู้บันทึก" } });
    const vitals = (roundNumber: number, values: Record<string, unknown>): Record<string, unknown> => ({
      patientProgramId: programId,
      roundNumber,
      submissionNonce: randomUUID(),
      confirmWarnings: true,
      waistCircumference: null,
      systolicBloodPressure: null,
      diastolicBloodPressure: null,
      bloodSugar: null,
      ...values,
    });

    // Round 1: vitals plus the booklet PAM and PROMs of this Program.
    await recordPatientProgramRoundVitals(owner.actor, vitals(1, {
      serviceDate: "2026-08-17", weight: 74, heightCm: 162, waistCircumference: 92,
      systolicBloodPressure: 130, diastolicBloodPressure: 85, bloodSugar: 118,
    }));
    for (const instrument of ["PAM", "PROMS"] as const) {
      await submitScreening(owner.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
        patientProgramId: programId,
        submissionNonce: randomUUID(),
        instrument,
        responses: {
          answers: instrument === "PAM"
            ? { "pam-1": 2, "pam-2": 2, "pam-3": 2, "pam-4": 2, "pam-5": 2 }
            : { "proms-1": 3, "proms-2": 3, "proms-3": 3, "proms-4": 3 },
        },
      });
    }
    // Round 2: vitals with a new height. Round 3: a Follow-up measurement and no round vitals.
    await openProgramRound(programId, 2);
    await recordPatientProgramRoundVitals(owner.actor, vitals(2, { serviceDate: "2026-08-24", weight: 73, heightCm: 160, bloodSugar: 110 }));
    await createGoalPlanForProgram(owner.actor, goalInput(programId));
    await createFollowupForProgram(owner.actor, followupInput(programId, 71));
    // Rounds 4-6 stay without vitals; round 7 is an extra round with vitals and no height of its own.
    await openProgramRound(programId, GUIDELINE_ROUND_COUNT + 1);
    await addProgramRound(owner.actor, { patientProgramId: programId, submissionNonce: randomUUID() });
    await recordPatientProgramRoundVitals(owner.actor, vitals(7, { serviceDate: "2026-10-05", weight: 69, systolicBloodPressure: 121, diastolicBloodPressure: 79 }));

    // A legacy combined screening (read only) answers both PAM and PROMs of its Program.
    await prisma.screeningAssessment.create({
      data: {
        patientHospitalRelationshipId: legacyPatient.relationshipId,
        patientProgramId: legacyProgram.patientProgramId,
        conductedByUserId: owner.userId,
        submissionNonce: randomUUID(),
        instrument: "COMBINED",
        questionSetKey: "demi-screening",
        questionSetVersion: "legacy-prototype-v1",
        scoringVersion: "legacy-prototype-v1",
        responses: {
          pam: { "pam-1": 2, "pam-2": 2, "pam-3": 2, "pam-4": 2, "pam-5": 2 },
          proms: { "proms-1": 3, "proms-2": 3, "proms-3": 3, "proms-4": 3 },
          confidenceScore: 7,
          confidenceImprovementPlan: null,
        },
        result: { pamTotal: 10, promsTotal: 12, promsMin: 3, combinedTotal: 22, percentage: 50, level: "L3", zone: "YELLOW" },
      },
    });

    const report = await getProgramReportingProjection(owner.actor, patient.relationshipId, programId);
    const legacyReport = await getProgramReportingProjection(owner.actor, legacyPatient.relationshipId, legacyProgram.patientProgramId);
    const dataset = await getHospitalReportingDatasetForExport(owner.actor, { hospitalId: hospital.id });
    const row = dataset.programs.find((candidate) => candidate.patientProgramId === programId);
    const legacyRow = dataset.programs.find((candidate) => candidate.patientProgramId === legacyProgram.patientProgramId);
    const byRound = new Map(report.roundVitals.map((round) => [round.roundNumber, round.vitals]));
    const present = (roundNumber: number) => {
      const value = byRound.get(roundNumber);
      if (value?.state !== "PRESENT") throw new Error(`round ${roundNumber} vitals missing`);
      return value;
    };

    // Every opened round is reported in order, with explicit missing states.
    expect(report.roundVitals.map((round) => round.roundNumber)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(report.roundVitals.map((round) => round.title)).toEqual(report.rounds.map((round) => round.title));
    for (const roundNumber of [4, 5, 6]) expect(byRound.get(roundNumber)).toEqual({ state: "MISSING" });

    // Rounds 1 and 2 equal the workbook row's round vitals (same source, values and height).
    for (const [roundNumber, workbook] of [[1, row?.roundVitals.round1], [2, row?.roundVitals.round2]] as const) {
      const vitalsRecord = present(roundNumber);
      expect(workbook?.state).toBe("PRESENT");
      expect(vitalsRecord.source).toBe("ROUND_VITALS");
      expect(workbook).toEqual({
        state: "PRESENT",
        value: {
          serviceDate: vitalsRecord.serviceDate?.toISOString().slice(0, 10),
          measurements: vitalsRecord.measurements,
          heightCm: vitalsRecord.heightCm,
        },
      });
      expect(vitalsRecord.recordedBy).toEqual({ kind: "STAFF", displayName: "พยาบาล ผู้บันทึก" });
      expect(vitalsRecord.recordedAt).toBeInstanceOf(Date);
    }
    expect(present(1).bmi).toEqual({ state: "RECORDED", value: calculateBodyMassIndex(74, 162) });
    expect(present(2).bmi).toEqual({ state: "RECORDED", value: calculateBodyMassIndex(73, 160) });

    // Round 3 reads its Follow-up measurement; round 7 its own vitals with the latest recorded height.
    expect(present(3)).toMatchObject({
      source: "FOLLOWUP",
      measurements: { weight: { state: "RECORDED", value: 71 }, bloodSugar: { state: "NOT_RECORDED" } },
      heightCm: { state: "RECORDED", value: 160 },
      bmi: { state: "RECORDED", value: calculateBodyMassIndex(71, 160) },
    });
    expect(present(7)).toMatchObject({
      source: "ROUND_VITALS",
      measurements: {
        weight: { state: "RECORDED", value: 69 },
        systolicBloodPressure: { state: "RECORDED", value: 121 },
        diastolicBloodPressure: { state: "RECORDED", value: 79 },
        waistCircumference: { state: "NOT_RECORDED" },
      },
      heightCm: { state: "RECORDED", value: 160 },
      bmi: { state: "RECORDED", value: calculateBodyMassIndex(69, 160) },
    });

    // PAM/PROMs: identical to the workbook row, booklet and legacy combined alike.
    expect(report.screening).toEqual(row?.screening);
    expect(report.screening).toMatchObject({
      pam: { state: "PRESENT", value: { score: expect.any(Number) } },
      proms: { state: "PRESENT", value: { hasProblem: expect.any(Boolean) } },
    });
    expect(legacyReport.screening).toEqual(legacyRow?.screening);
    expect(legacyReport.screening).toMatchObject({
      pam: { state: "PRESENT", value: { score: 10 } },
      proms: { state: "PRESENT", value: { legacyTotal: 12 } },
    });
    expect(legacyReport.roundVitals).toEqual([{ roundNumber: 1, title: report.roundVitals[0]?.title, vitals: { state: "MISSING" } }]);

    // Same values for an equivalent reader; no new reader gains access.
    const memberReport = await getProgramReportingProjection(member.actor, patient.relationshipId, programId);
    expect(memberReport.roundVitals).toEqual(report.roundVitals);
    expect(memberReport.screening).toEqual(report.screening);
    await expect(
      getProgramReportingProjection(await createAdminActor(), patient.relationshipId, programId),
    ).rejects.toBeInstanceOf(ForbiddenError);
  }, 30_000);

  it("requires exact relationship ownership and current actor scope", async () => {
    const hospital = await createHospital("AUTH");
    const otherHospital = await createHospital("OTHER");
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    const member = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER });
    const otherOwner = await createHospitalActor({ hospitalId: otherHospital.id });
    const osm = await createOsmActor(hospital.id);
    const unassignedOsm = await createOsmActor(hospital.id);
    const admin = await createAdminActor();
    const patient = await createPatient(owner.actor, hospital.id, "auth");
    const otherPatient = await createPatient(owner.actor, hospital.id, "other");
    const program = await openPatientProgram(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
    });
    const otherProgram = await openPatientProgram(owner.actor, {
      patientHospitalRelationshipId: otherPatient.relationshipId,
    });

    await expect(
      getProgramReportingProjection(member.actor, patient.relationshipId, program.patientProgramId),
    ).resolves.toMatchObject({ patientProgramId: program.patientProgramId });
    await expect(
      getProgramReportingProjection(otherOwner.actor, patient.relationshipId, program.patientProgramId),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getProgramReportingProjection(owner.actor, patient.relationshipId, otherProgram.patientProgramId),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      getProgramReportingProjection(admin, patient.relationshipId, program.patientProgramId),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await assignOsmToPatient(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      osmUserId: osm.userId,
    });
    await expect(
      getProgramReportingProjection(osm.actor, patient.relationshipId, program.patientProgramId),
    ).resolves.toMatchObject({ patientProgramId: program.patientProgramId });
    await expect(
      getProgramReportingProjection(unassignedOsm.actor, patient.relationshipId, program.patientProgramId),
    ).rejects.toBeInstanceOf(NotFoundError);

    await unassignOsmFromPatient(owner.actor, { patientHospitalRelationshipId: patient.relationshipId });
    await expect(
      getProgramReportingProjection(osm.actor, patient.relationshipId, program.patientProgramId),
    ).rejects.toBeInstanceOf(NotFoundError);

    const patientActor: ActorContext = {
      userId: patient.userId,
      personId: patient.personId,
      roles: [Role.PATIENT],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    };
    await expect(
      getProgramReportingProjection(patientActor, patient.relationshipId, program.patientProgramId),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await prisma.hospitalMembership.updateMany({
      where: { userId: owner.userId, hospitalId: hospital.id },
      data: { status: MembershipStatus.SUSPENDED },
    });
    await expect(
      getProgramReportingProjection(owner.actor, patient.relationshipId, program.patientProgramId),
    ).rejects.toBeInstanceOf(NotFoundError);
  });
});
