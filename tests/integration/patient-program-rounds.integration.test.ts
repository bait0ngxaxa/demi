import { getProgramReportingProjection } from "@/modules/reporting/services/program-report-query-service";
import {
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  Role,
  UserStatus,
  Prisma,
} from "@prisma/client";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { getFollowupDetailForProgram } from "@/modules/followups/services/followup-query-service";
import { createFollowup, createFollowupForProgram as createFollowupForProgramService } from "@/modules/followups/services/followup-service";
import { createGoalPlanForProgram } from "@/modules/goals/services/goal-service";
import {
  assignOsmToPatient,
  unassignOsmFromPatient,
} from "@/modules/patient-assignment/services/patient-osm-assignment-service";
import { createPatientFinalAssessment } from "@/modules/patient-final-assessment/services/patient-final-assessment-service";
import {
  getProgramRoundDetail,
  getProgramRoundsOverview,
  getRoundOneScreeningGap,
} from "@/modules/patient-program-rounds/services/round-query-service";
import {
  completePatientProgramRound,
  recordPatientProgramRoundProfile,
  recordPatientProgramRoundReview,
  recordPatientProgramRoundVitals,
  skipPatientProgramRoundStep as skipPlanItem,
  unskipPatientProgramRoundStep as unskipPlanItem,
} from "@/modules/patient-program-rounds/services/round-service";
import { recordRoundAchieveScore } from "@/modules/patient-program-rounds/services/round-achieve-score-service";
import { addRoundPlanItem, removeRoundPlanItem, markCustomItemDone, unmarkCustomItemDone, addProgramRound } from "@/modules/patient-program-rounds/services/round-plan-write-service";
import { roundAchieveScoreReceiptQuery, roundPlanReceiptQuery, roundRecordingReceiptQuery } from "@/modules/patient-program-rounds/services/round-recording-receipt";
import { getOwnPatientFollowupDetail, getOwnPatientProgramRounds, listOwnFollowupSummaries } from "@/modules/patient-self/services/patient-self-care-query-service";
import { getOwnServiceProgress } from "@/modules/patient-self/services/patient-service-progress-query-service";
import { openPatientProgram } from "@/modules/patient-program/services/patient-program-service";
import {
  associatePatientProgramServiceOneArtifact,
  recordPatientProgramServiceOneConfidence,
  recordPatientProgramServiceOneDreamCard,
  recordPatientProgramServiceOneHealthChoice,
  recordPatientProgramServiceOneMicroHabit,
  recordPatientProgramServiceOneMyChange,
  recordPatientProgramServiceOnePlanReview,
  recordPatientProgramServiceOneFloatingChart,
  recordPatientProgramServiceOneRoutine,
} from "@/modules/patient-program/services/patient-program-service-one-service";
import { provisionPatientFixture as provisionPatient } from "./support/patient-provisioning";
import { getHospitalReportingDatasetForExport } from "@/modules/reporting/services/hospital-report-query-service";
import { submitScreening } from "@/modules/screening/services/screening-service";
import { ConfirmationRequiredError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/shared/errors/application-error";

import { dreamCard, healthChoice, microHabit, planReview, routineTable } from "./support/booklet-forms";
import { bookletGoalPayload, myChangeRoundFive, myChangeRoundOne, oneMonthGoalPayload, oneMonthPlan } from "./support/booklet-forms";
import { RoundConflictError } from "@/modules/patient-program-rounds/domain/round-conflict-error";
import { ROUND_GOAL_PLAN_REQUIRED_MESSAGE, ROUND_ITEM_CATALOG, roundGuideline, type RoundStepCode } from "@/modules/patient-program-rounds/domain/round-steps";
import { planDrivenMigrationGuidelineCodes } from "../support/plan-driven-migration-guideline";

import { clearProgramRoundCompletions, openProgramRound } from "./support/program-rounds";
import { withProgramGoalPlan } from "./support/program-followups";
import { signedInActor } from "../support/signed-in-actor";

const prisma = getPrisma();
let sequence = 0;
const previousCursorSecret = process.env.DEMI_HOSPITAL_REPORTING_CURSOR_SECRET;
const floatingChartScores = {
  familyScore: -5,
  eatingScore: -4,
  workScore: -3,
  healthScore: -2,
  financeScore: -1,
  travelScore: 0,
  exerciseScore: 1,
  wellbeingScore: 5,
};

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
  await prisma.patientEvidenceArtifact.deleteMany();
  await prisma.auditEvent.deleteMany();
  await prisma.appointmentLineNotification.deleteMany();
  await prisma.patientOsmAssignment.deleteMany();
  await prisma.patientActivation.deleteMany();
  await prisma.patientHospitalHealthHistory.deleteMany();
  await prisma.patientHospitalRelationship.deleteMany();
  await prisma.personalExerciseEntry.deleteMany();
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
      hospitalCode: `ROUND-${code}-${sequence}`,
      name: `โรงพยาบาล Round ${code}`,
      status: HospitalStatus.ACTIVE,
    },
    select: { id: true },
  });
}

async function createUser(label: string): Promise<{ userId: string; personId: string }> {
  sequence += 1;
  const person = await prisma.person.create({
    data: { identityKeyHash: `round-${label}-${sequence}` },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE },
    select: { id: true },
  });

  return { userId: user.id, personId: person.id };
}

async function createOwner(hospitalId: string): Promise<{ actor: ActorContext; userId: string }> {
  const { userId, personId } = await createUser("owner");

  await prisma.userRole.create({ data: { userId, role: Role.HOSPITAL } });
  await prisma.hospitalMembership.create({
    data: { userId, hospitalId, membershipType: MembershipType.OWNER, status: MembershipStatus.ACTIVE },
  });

  return {
    userId,
    actor: await signedInActor({
      userId,
      personId,
      roles: [Role.HOSPITAL],
      hospitalMemberships: [
        {
          hospitalId,
          membershipType: MembershipType.OWNER,
          profession: null,
          status: MembershipStatus.ACTIVE,
          hospitalStatus: HospitalStatus.ACTIVE,
        },
      ],
      osmHospitalRelationships: [],
    }),
  };
}

async function createOsm(hospitalId: string): Promise<{ actor: ActorContext; userId: string }> {
  const { userId, personId } = await createUser("osm");

  await prisma.userRole.create({ data: { userId, role: Role.OSM } });
  await prisma.osmHospitalRelationship.create({
    data: { userId, hospitalId, status: MembershipStatus.ACTIVE },
  });

  return {
    userId,
    actor: {
      userId,
      personId,
      roles: [Role.OSM],
      hospitalMemberships: [],
      osmHospitalRelationships: [
        { hospitalId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE },
      ],
    },
  };
}

async function createPatient(actor: ActorContext, hospitalId: string, value: string): Promise<string> {
  const result = await provisionPatient(actor, {
    identity: { namespace: "round-integration", value },
    targetHospitalId: hospitalId,
    givenName: "สมชาย",
    familyName: "รอบบริการ",
    hospitalNumber: `HN-ROUND-${value}`,
  });

  return result.relationshipId;
}

type Fixture = {
  hospitalId: string;
  owner: Awaited<ReturnType<typeof createOwner>>;
  osm: Awaited<ReturnType<typeof createOsm>>;
  relationshipId: string;
  programId: string;
};

async function createFixture(label: string): Promise<Fixture> {
  const hospital = await createHospital(label);
  const owner = await createOwner(hospital.id);
  const osm = await createOsm(hospital.id);
  const relationshipId = await createPatient(owner.actor, hospital.id, label);

  await assignOsmToPatient(owner.actor, {
    patientHospitalRelationshipId: relationshipId,
    osmUserId: osm.userId,
  });
  const program = await openPatientProgram(owner.actor, { patientHospitalRelationshipId: relationshipId });

  return { hospitalId: hospital.id, owner, osm, relationshipId, programId: program.patientProgramId };
}

function vitalsInput(programId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    patientProgramId: programId,
    roundNumber: 1,
    submissionNonce: randomUUID(),
    serviceDate: "2026-08-17", confirmWarnings: true,
    weight: 74,
    heightCm: 162,
    waistCircumference: 92,
    systolicBloodPressure: 130,
    diastolicBloodPressure: 85,
    bloodSugar: 118,
    ...overrides,
  };
}

function reviewInput(
  programId: string,
  roundNumber: number,
  toolCode: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return { patientProgramId: programId, roundNumber, toolCode, submissionNonce: randomUUID(), ...overrides };
}

function screeningInput(
  relationshipId: string,
  programId?: string,
  instrument: "PAM" | "PROMS" = "PAM",
): Record<string, unknown> {
  return {
    patientHospitalRelationshipId: relationshipId,
    ...(programId ? { patientProgramId: programId } : {}),
    submissionNonce: randomUUID(),
    instrument,
    responses: {
      answers: instrument === "PAM"
        ? { "pam-1": 2, "pam-2": 2, "pam-3": 2, "pam-4": 2, "pam-5": 2 }
        : { "proms-1": 3, "proms-2": 3, "proms-3": 3, "proms-4": 3 },
    },
  };
}

async function expectDenied(promise: Promise<unknown>): Promise<void> {
  await expect(promise).rejects.toSatisfy(
    (error: unknown) => error instanceof ForbiddenError || error instanceof NotFoundError,
  );
}

function followupInput(programId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    patientProgramId: programId,
    submissionNonce: randomUUID(),
    appointmentId: null,
    sourceGoalPlanId: null,
    weight: 72,
    waistCircumference: null,
    systolicBloodPressure: null,
    diastolicBloodPressure: null,
    bloodSugar: 105,
    // R2-F: ทบทวนแผนสุขภาพ answered.
    followedPlan: true,
    reflectionNote: "ทำตามแผนได้ต่อเนื่อง",
    generalNote: null,
    serviceDate: "2026-08-20", confirmWarnings: true,
    planAdjusted: false,
    hasObstacle: false,
    activityProgress: [],
    ...overrides,
  };
}

// D1/D2: Follow-ups without a named plan report every activity of the Program's latest Goal Plan.
const createFollowupForProgram = withProgramGoalPlan(createFollowupForProgramService);

function goalInput(programId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    patientProgramId: programId,
    submissionNonce: randomUUID(),
    sourceScreeningAssessmentId: null,
    ...oneMonthGoalPayload(),
    ...overrides,
  };
}

/** D2: a Program Follow-up needs a Goal Plan, which is made in round 2 (SR-D5); then opens rounds up to `roundNumber`. */
async function openRoundWithGoalPlan(fixture: Fixture, roundNumber: number): Promise<void> {
  await openProgramRound(fixture.programId, 2);
  await createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId));
  await openProgramRound(fixture.programId, roundNumber);
}

/**
 * FR-1b: skip requests name the plan item. These tests address a round's single item of a step by its step
 * code; a step the round's active plan does not list gets an unknown item id.
 */
async function withPlanItem(input: Record<string, unknown>): Promise<Record<string, unknown>> {
  if (!("stepCode" in input)) {
    return input;
  }

  const { stepCode, ...request } = input;
  const item = await prisma.patientProgramRoundPlanItem.findFirst({
    where: {
      patientProgramId: String(input.patientProgramId).toLowerCase(),
      roundNumber: Number(input.roundNumber),
      stepCode: stepCode as RoundStepCode,
      removedAt: null,
    },
    select: { id: true },
  });

  return { ...request, planItemId: item?.id ?? randomUUID() };
}

async function skipPatientProgramRoundStep(actor: ActorContext, input: Record<string, unknown>) {
  return skipPlanItem(actor, await withPlanItem(input));
}

async function unskipPatientProgramRoundStep(actor: ActorContext, input: Record<string, unknown>) {
  return unskipPlanItem(actor, await withPlanItem(input));
}

function completion(programId: string, roundNumber: number, submissionNonce = randomUUID()): Record<string, unknown> {
  return { patientProgramId: programId, roundNumber, submissionNonce };
}

/** Ensures one DONE fixture activity, then closes the round through FR-D1 (remaining TODOs are system-skipped). */
async function skipRestAndComplete(fixture: Fixture, roundNumber: number): Promise<void> {
  // D2: round 2 cannot end without the Program's Goal Plan; tests of other concerns get one here.
  if (roundNumber === 2 && (await prisma.patientGoalPlan.count({ where: { patientProgramId: fixture.programId } })) === 0) {
    await createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId));
  }

  const detail = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, fixture.programId, String(roundNumber));

  if (!detail.status.steps.some((step) => step.status === "DONE")) {
    const added = await addRoundPlanItem(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber, stepCode: "CUSTOM", customTitle: "กิจกรรมบริการสำหรับ fixture", submissionNonce: randomUUID() });
    await markCustomItemDone(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber, planItemId: added.planItemId, submissionNonce: randomUUID() });
  }
  await completePatientProgramRound(fixture.osm.actor, completion(fixture.programId, roundNumber));
}

async function stepStatus(fixture: Fixture, roundNumber: number, stepCode: string): Promise<string | undefined> {
  const detail = await getProgramRoundDetail(fixture.owner.actor, fixture.relationshipId, fixture.programId, String(roundNumber));
  return detail.status.steps.find((step) => step.code === stepCode)?.status;
}

async function expectSequenced(promise: Promise<unknown>, message?: string): Promise<void> {
  await expect(promise).rejects.toMatchObject({ name: "RoundConflictError", ...(message ? { message } : {}) });
}

describe("Flexible service round writes (FR-2)", () => {
  beforeAll(async () => { await prisma.$connect(); await clearDatabase(); });
  afterEach(clearDatabase);
  afterAll(async () => { await prisma.$disconnect(); });

  function request(fixture: Fixture, roundNumber = 1): { patientProgramId: string; roundNumber: number; submissionNonce: string } {
    return { patientProgramId: fixture.programId, roundNumber, submissionNonce: randomUUID() };
  }

  async function activeItem(fixture: Fixture, stepCode: RoundStepCode, roundNumber = 1): Promise<string> {
    const item = await prisma.patientProgramRoundPlanItem.findFirstOrThrow({ where: { patientProgramId: fixture.programId, roundNumber, stepCode, removedAt: null }, select: { id: true } });
    return item.id;
  }

  it("removes and re-adds a guideline item, rejects duplicates, DONE removal and skipped removal", async () => {
    const fixture = await createFixture("fr2-edit");
    const planItemId = await activeItem(fixture, "PAM");
    const remove = { ...request(fixture), planItemId };
    await removeRoundPlanItem(fixture.osm.actor, remove);
    await expect(removeRoundPlanItem(fixture.osm.actor, remove)).resolves.toMatchObject({ operation: "ALREADY_RECORDED" });
    await addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "PAM" });
    expect(await activeItem(fixture, "PAM")).not.toBe(planItemId);
    await expect(addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "PAM" })).rejects.toBeInstanceOf(RoundConflictError);
    const habit = await activeItem(fixture, "MICRO_HABIT");
    await skipPlanItem(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber: 1, planItemId: habit, reasonCode: "PATIENT_UNABLE" });
    await expect(removeRoundPlanItem(fixture.osm.actor, { ...request(fixture), planItemId: habit })).rejects.toBeInstanceOf(RoundConflictError);
    await unskipPlanItem(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber: 1, planItemId: habit });
    await recordPatientProgramServiceOneMicroHabit(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber: 1, ...microHabit() });
    await expect(removeRoundPlanItem(fixture.osm.actor, { ...request(fixture), planItemId: habit })).rejects.toBeInstanceOf(RoundConflictError);
    await expect(addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "HEALTHY_PLAN" })).rejects.toBeInstanceOf(RoundConflictError);
    await expect(addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "HEALTH_PATH_REVIEW" })).rejects.toBeInstanceOf(RoundConflictError);
  });

  it("CUSTOM done/undone is nonce-idempotent; one DONE closes all TODOs including two CUSTOM items atomically", async () => {
    const fixture = await createFixture("fr2-close");
    for (const title of ["รายการแรก", "รายการที่สอง"]) await addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "CUSTOM", customTitle: title });
    const custom = await activeItem(fixture, "CUSTOM");
    const mark = { ...request(fixture), planItemId: custom, note: "ทำแล้ว" };
    await markCustomItemDone(fixture.osm.actor, mark);
    await unmarkCustomItemDone(fixture.osm.actor, { ...request(fixture), planItemId: custom });
    await expect(markCustomItemDone(fixture.osm.actor, mark)).resolves.toMatchObject({ operation: "ALREADY_RECORDED" });
    expect((await prisma.patientProgramRoundPlanItem.findUniqueOrThrow({ where: { id: custom } })).doneAt).toBeNull();
    await expect(completePatientProgramRound(fixture.osm.actor, request(fixture))).rejects.toBeInstanceOf(RoundConflictError);
    await recordPatientProgramServiceOneMicroHabit(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber: 1, ...microHabit() });
    const close = request(fixture);
    const first = await completePatientProgramRound(fixture.osm.actor, close);
    expect(first).toMatchObject({ done: 1, skipped: 0, notDone: 10 });
    expect(await completePatientProgramRound(fixture.osm.actor, close)).toMatchObject({ done: 1, skipped: 0, notDone: 10, operation: "ALREADY_RECORDED" });
    expect(await prisma.patientProgramRoundStepSkip.count({ where: { patientProgramId: fixture.programId, stepCode: "CUSTOM", reasonCode: "NOT_DONE_AT_CLOSE" } })).toBe(2);
    expect(await prisma.patientProgramRound.count({ where: { patientProgramId: fixture.programId, roundNumber: 2 } })).toBe(1);
  });

  it("opens empty rounds 7..12, never 13, and rejects an open round or a Final Assessment", async () => {
    const fixture = await createFixture("fr2-extra");
    await expect(addProgramRound(fixture.osm.actor, { patientProgramId: fixture.programId, submissionNonce: randomUUID() })).rejects.toBeInstanceOf(RoundConflictError);
    await openProgramRound(fixture.programId, 7);
    for (let round = 7; round <= 12; round += 1) {
      const add = { patientProgramId: fixture.programId, submissionNonce: randomUUID() };
      await expect(addProgramRound(fixture.osm.actor, add)).resolves.toMatchObject({ roundNumber: round });
      await expect(addProgramRound(fixture.osm.actor, add)).resolves.toMatchObject({ roundNumber: round, operation: "ALREADY_RECORDED" });
      await expect(completePatientProgramRound(fixture.osm.actor, request(fixture, round))).rejects.toBeInstanceOf(RoundConflictError);
      await expect(addProgramRound(fixture.osm.actor, { ...add, submissionNonce: randomUUID() })).rejects.toBeInstanceOf(RoundConflictError);
      const added = await addRoundPlanItem(fixture.osm.actor, { ...request(fixture, round), stepCode: "CUSTOM", customTitle: "กิจกรรมบริการ" });
      await markCustomItemDone(fixture.osm.actor, { ...request(fixture, round), planItemId: added.planItemId });
      await completePatientProgramRound(fixture.osm.actor, request(fixture, round));
    }
    await expect(addProgramRound(fixture.osm.actor, { patientProgramId: fixture.programId, submissionNonce: randomUUID() })).rejects.toBeInstanceOf(RoundConflictError);
    await createPatientFinalAssessment(fixture.osm.actor, { patientProgramId: fixture.programId, patientHospitalRelationshipId: fixture.relationshipId, serviceDate: "2026-08-21", confirmWarnings: true, weight: 70 });
  }, 20_000);

  it("D1/D2: a Program Follow-up names its Goal Plan and reports every activity of it, or writes nothing", async () => {
    const fixture = await createFixture("followup-coverage");
    const programId = fixture.programId;
    await openRoundWithGoalPlan(fixture, 3);
    const plan = await prisma.patientGoalPlan.findFirstOrThrow({ where: { patientProgramId: programId }, select: { id: true } });
    const input = (activityProgress: unknown[], overrides: Record<string, unknown> = {}) =>
      followupInput(programId, { sourceGoalPlanId: plan.id, activityProgress, ...overrides });
    const written = async () => ({
      followups: await prisma.patientFollowup.count({ where: { patientProgramId: programId } }),
      progress: await prisma.patientFollowupActivityProgress.count({ where: { followup: { patientProgramId: programId } } }),
    });

    // The unwrapped service: nothing fills the plan or the progress in.
    await expect(createFollowupForProgramService(fixture.osm.actor, input([], { sourceGoalPlanId: null }))).rejects.toBeInstanceOf(ValidationError);
    await expect(
      createFollowupForProgramService(fixture.osm.actor, input([{ goalActivityCode: "stop_sweet", status: "DONE", achievedDays: 4 }])),
    ).rejects.toMatchObject({ name: "FollowupProgressIncompleteError", message: "กรุณาบันทึกความคืบหน้าให้ครบทุกกิจกรรมในแผนสุขภาพ" });
    await expect(
      createFollowupForProgramService(fixture.osm.actor, input([
        { goalActivityCode: "stop_sweet", status: "DONE", achievedDays: null },
        { goalActivityCode: "cardio", status: "DONE", achievedDays: 3 },
      ])),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await written()).toEqual({ followups: 0, progress: 0 });

    await createFollowupForProgramService(fixture.osm.actor, input([
      { goalActivityCode: "stop_sweet", status: "PARTIAL", achievedDays: 3 },
      { goalActivityCode: "cardio", status: "NOT_APPLICABLE", achievedDays: null },
    ]));
    expect(await written()).toEqual({ followups: 1, progress: 2 });
  });

  it("D2: refuses to end round 2 without the Program's Goal Plan and writes nothing", async () => {
    const fixture = await createFixture("round2-plan");
    await openProgramRound(fixture.programId, 2);
    const done = await addRoundPlanItem(fixture.osm.actor, { ...request(fixture, 2), stepCode: "CUSTOM", customTitle: "ทำแล้ว" });
    await markCustomItemDone(fixture.osm.actor, { ...request(fixture, 2), planItemId: done.planItemId });
    const detail = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, fixture.programId, "2");
    expect(detail.status).toMatchObject({ canComplete: false, completionBlockedReason: ROUND_GOAL_PLAN_REQUIRED_MESSAGE });

    await expect(completePatientProgramRound(fixture.osm.actor, request(fixture, 2)))
      .rejects.toMatchObject({ name: "RoundConflictError", message: ROUND_GOAL_PLAN_REQUIRED_MESSAGE });
    expect(await prisma.patientProgramRoundCompletion.count({ where: { patientProgramId: fixture.programId, roundNumber: 2 } })).toBe(0);
    expect(await prisma.patientProgramRoundStepSkip.count({ where: { patientProgramId: fixture.programId, roundNumber: 2 } })).toBe(0);

    await createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId));
    await expect(completePatientProgramRound(fixture.osm.actor, request(fixture, 2))).resolves.toMatchObject({ operation: "RECORDED", done: 2 });
  });

  it("derives Follow-up from the current round despite an earlier missing Follow-up and refuses duplicates", async () => {
    const fixture = await createFixture("fr2-followup");
    // Round 1 has no Goal Plan yet; the round is refused before the plan is looked up.
    await expect(createFollowupForProgram(fixture.osm.actor, followupInput(fixture.programId, { sourceGoalPlanId: randomUUID() }))).rejects.toBeInstanceOf(RoundConflictError);
    await openProgramRound(fixture.programId, 2);
    await createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId));
    await expect(createFollowupForProgram(fixture.osm.actor, followupInput(fixture.programId))).rejects.toBeInstanceOf(RoundConflictError);
    await openProgramRound(fixture.programId, 4);
    await createFollowupForProgram(fixture.osm.actor, followupInput(fixture.programId));
    expect(await prisma.patientFollowup.findFirst({ where: { patientProgramId: fixture.programId }, select: { roundNumber: true } })).toEqual({ roundNumber: 2 });
    await expect(createFollowupForProgram(fixture.osm.actor, followupInput(fixture.programId))).rejects.toBeInstanceOf(RoundConflictError);
    await skipRestAndComplete(fixture, 4);
    for (const stepCode of ["VITALS", "HEALTH_PLAN_REVIEW"] as const) {
      await removeRoundPlanItem(fixture.osm.actor, { ...request(fixture, 5), planItemId: await activeItem(fixture, stepCode, 5) });
    }
    await expect(createFollowupForProgram(fixture.osm.actor, followupInput(fixture.programId))).rejects.toBeInstanceOf(RoundConflictError);
  }, 15_000);

  it("allows Final Assessment after round 7 and prevents adding round 8 afterward", async () => {
    const fixture = await createFixture("fr2-after7");
    await openProgramRound(fixture.programId, 7);
    await addProgramRound(fixture.osm.actor, { patientProgramId: fixture.programId, submissionNonce: randomUUID() });
    await expect(createPatientFinalAssessment(fixture.osm.actor, { patientProgramId: fixture.programId, patientHospitalRelationshipId: fixture.relationshipId, serviceDate: "2026-08-21", confirmWarnings: true, weight: 70 })).rejects.toBeInstanceOf(RoundConflictError);
    const item = await addRoundPlanItem(fixture.osm.actor, { ...request(fixture, 7), stepCode: "CUSTOM", customTitle: "ครั้งเพิ่มเติม" });
    await markCustomItemDone(fixture.osm.actor, { ...request(fixture, 7), planItemId: item.planItemId });
    await completePatientProgramRound(fixture.osm.actor, request(fixture, 7));
    await createPatientFinalAssessment(fixture.osm.actor, { patientProgramId: fixture.programId, patientHospitalRelationshipId: fixture.relationshipId, serviceDate: "2026-08-21", confirmWarnings: true, weight: 70 });
    await expect(addProgramRound(fixture.osm.actor, { patientProgramId: fixture.programId, submissionNonce: randomUUID() })).rejects.toBeInstanceOf(RoundConflictError);
  });

  it("refuses once-per-program additions already DONE elsewhere; round 2 adds its Goal Plan item without one (G-D5)", async () => {
    const fixture = await createFixture("fr2-once");
    await submitScreening(fixture.osm.actor, screeningInput(fixture.relationshipId, fixture.programId));
    await completePatientProgramRound(fixture.osm.actor, request(fixture));
    await expect(addRoundPlanItem(fixture.osm.actor, { ...request(fixture, 2), stepCode: "PAM" })).rejects.toBeInstanceOf(RoundConflictError);
    // Round 2 already lists แผนดูแลตนเองใน 1 เดือน; removed, it can be added back before any Goal Plan exists.
    await expect(addRoundPlanItem(fixture.osm.actor, { ...request(fixture, 2), stepCode: "HEALTHY_PLAN" })).rejects.toBeInstanceOf(RoundConflictError);
    await removeRoundPlanItem(fixture.osm.actor, { ...request(fixture, 2), planItemId: await activeItem(fixture, "HEALTHY_PLAN", 2) });
    await expect(addRoundPlanItem(fixture.osm.actor, { ...request(fixture, 2), stepCode: "HEALTHY_PLAN" })).resolves.toMatchObject({ operation: "RECORDED" });
    // G-D6: the retired เส้นทางสุขภาพ is never offered again.
    await expect(addRoundPlanItem(fixture.osm.actor, { ...request(fixture, 2), stepCode: "HEALTH_PATH" })).rejects.toBeInstanceOf(RoundConflictError);
  });

  it("denies every new staff write to patients, caregivers, unassigned OSM and other or Parent hospitals", async () => {
    const fixture = await createFixture("fr2-denied");
    const parent = await createHospital("fr2-parent");
    const parentOwner = await createOwner(parent.id);
    await prisma.hospitalServiceAreaEligibility.createMany({ data: [
      { hospitalId: parent.id, kind: "PARENT", verifiedAt: new Date() },
      { hospitalId: fixture.hospitalId, kind: "CHILD", verifiedAt: new Date() },
    ] });
    await prisma.hospitalServiceArea.create({ data: { parentHospitalId: parent.id, childHospitalId: fixture.hospitalId, createdByUserId: parentOwner.userId } });
    const outsider = await createHospital("fr2-outside");
    const outsideOwner = await createOwner(outsider.id);
    const unassigned = await createOsm(fixture.hospitalId);
    const identities: ActorContext[] = [parentOwner.actor, outsideOwner.actor, unassigned.actor];
    for (const role of [Role.PATIENT, Role.CAREGIVER]) {
      const user = await createUser(`fr2-${role}`);
      await prisma.userRole.create({ data: { userId: user.userId, role } });
      identities.push({ ...user, roles: [role], hospitalMemberships: [], osmHospitalRelationships: [] });
    }
    const item = await addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "CUSTOM", customTitle: "สำหรับทดสอบสิทธิ์" });
    for (const denied of identities) {
      await expectDenied(addRoundPlanItem(denied, { ...request(fixture), stepCode: "CUSTOM", customTitle: "ไม่ได้รับอนุญาต" }));
      for (const write of [removeRoundPlanItem, markCustomItemDone, unmarkCustomItemDone]) await expectDenied(write(denied, { ...request(fixture), planItemId: item.planItemId }));
      await expectDenied(addProgramRound(denied, { patientProgramId: fixture.programId, submissionNonce: randomUUID() }));
    }
  });

  it("serializes completion against a plan edit and never changes a frozen plan", async () => {
    const fixture = await createFixture("fr2-race");
    await recordPatientProgramServiceOneMicroHabit(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber: 1, ...microHabit() });
    const results = await Promise.allSettled([
      completePatientProgramRound(fixture.osm.actor, request(fixture)),
      addRoundPlanItem(fixture.owner.actor, { ...request(fixture), stepCode: "CUSTOM", customTitle: "รายการพร้อมจบ" }),
    ]);
    expect(results[0].status).toBe("fulfilled");
    const active = await prisma.patientProgramRoundPlanItem.findMany({ where: { patientProgramId: fixture.programId, roundNumber: 1, removedAt: null }, select: { id: true, stepCode: true } });
    const skips = await prisma.patientProgramRoundStepSkip.findMany({ where: { patientProgramId: fixture.programId, roundNumber: 1 }, select: { planItemId: true } });
    const resolved = new Set(skips.map((skip) => skip.planItemId));
    expect(active.every((item) => item.stepCode === "MICRO_HABIT" || resolved.has(item.id))).toBe(true);
    await expect(addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "CUSTOM", customTitle: "หลังจบ" })).rejects.toBeInstanceOf(RoundConflictError);
  });
});

describe("Program service rounds: must-complete flow (Phase R1)", () => {
  beforeAll(async () => {
    process.env.DEMI_HOSPITAL_REPORTING_CURSOR_SECRET = "synthetic-round-navigator-integration-secret";
    await prisma.$connect();
    await clearDatabase();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    if (previousCursorSecret === undefined) delete process.env.DEMI_HOSPITAL_REPORTING_CURSOR_SECRET;
    else process.env.DEMI_HOSPITAL_REPORTING_CURSOR_SECRET = previousCursorSecret;
    await prisma.$disconnect();
  });

  it("walks an assigned OSM through round 1 to an explicit, audited, read-only completion", async () => {
    const fixture = await createFixture("walk");
    const programId = fixture.programId;

    const initial = await getProgramRoundsOverview(fixture.osm.actor, fixture.relationshipId, programId);
    expect(initial.rounds.map((round) => round.state)).toEqual(["NOT_STARTED", "LOCKED", "LOCKED", "LOCKED", "LOCKED", "LOCKED"]);
    expect(initial.after.state).toBe("LOCKED");

    // FR-D1: one recorded item permits staff to end the round.
    await recordPatientProgramServiceOneMicroHabit(fixture.osm.actor, { patientProgramId: programId, roundNumber: 1, ...microHabit() });
    const started = await getProgramRoundsOverview(fixture.osm.actor, fixture.relationshipId, programId);
    expect(started.rounds[0]).toMatchObject({ state: "IN_PROGRESS", resolvedItems: 1, totalItems: 15 });
    expect((await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, programId, "1")).status.canComplete).toBe(true);

    const profile = await prisma.patientHospitalProfile.findUnique({
      where: { patientHospitalRelationshipId: fixture.relationshipId },
      select: { version: true },
    });
    await recordPatientProgramRoundVitals(
      fixture.osm.actor,
      vitalsInput(programId, { preferredName: " ลุงชาย ", occupation: "ชาวนา", profileVersion: profile?.version ?? null }),
    );
    await submitScreening(fixture.osm.actor, screeningInput(fixture.relationshipId, programId));
    await submitScreening(fixture.osm.actor, screeningInput(fixture.relationshipId, programId, "PROMS"));
    await recordPatientProgramServiceOneFloatingChart(fixture.osm.actor, {
      patientProgramId: programId,
      roundNumber: 1,
      ...floatingChartScores,
      summary: "ลอยจม",
    });
    await recordPatientProgramServiceOneRoutine(fixture.osm.actor, { patientProgramId: programId, roundNumber: 1, ...routineTable() });
    await recordPatientProgramServiceOneHealthChoice(fixture.osm.actor, { patientProgramId: programId, roundNumber: 1, ...healthChoice() });
    await recordPatientProgramServiceOneMyChange(fixture.osm.actor, { patientProgramId: programId, roundNumber: 1, ...myChangeRoundOne() });

    const ready = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, programId, "1");
    // G-D6: the booklet round 1; SR-D12: รู้จักตัวฉันเอง from the preferred name.
    expect(ready.status.steps.map((step) => [step.code, step.status])).toEqual([
      ["VITALS", "DONE"],
      ["KNOW_SELF", "DONE"],
      ["PAM", "DONE"],
      ["PROMS", "DONE"],
      ["FLOATING_CHART", "DONE"],
      ["ROUTINE", "DONE"],
      ["HEALTH_CHOICE", "DONE"],
      ["MICRO_HABIT", "DONE"],
      ["MY_CHANGE", "DONE"],
    ]);
    expect(ready.patient).toMatchObject({ preferredName: "ลุงชาย", occupation: "ชาวนา" });
    expect(ready.status.canComplete).toBe(true);

    const nonce = randomUUID();
    const first = await completePatientProgramRound(fixture.osm.actor, completion(programId, 1, nonce));
    const replay = await completePatientProgramRound(fixture.osm.actor, completion(programId, 1, nonce));
    expect([first.operation, replay.operation]).toEqual(["RECORDED", "ALREADY_RECORDED"]);

    const stored = await prisma.patientProgramRoundCompletion.findMany({ where: { patientProgramId: programId } });
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ roundNumber: 1, completedByUserId: fixture.osm.userId, submissionNonce: nonce });
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { action: "patient_program_round.completed" } });
    expect(audit.metadata).toMatchObject({ roundNumber: 1, doneSteps: 9, skippedSteps: 0 });

    const after = await getProgramRoundsOverview(fixture.osm.actor, fixture.relationshipId, programId);
    expect(after.rounds.slice(0, 3).map((round) => round.state)).toEqual(["COMPLETED", "NOT_STARTED", "LOCKED"]);

    // SR-D4: a completed round is read-only (an identical retry stays an idempotent no-op).
    await expect(
      recordPatientProgramServiceOneRoutine(fixture.owner.actor, { patientProgramId: programId, roundNumber: 1, ...routineTable() }),
    ).resolves.toMatchObject({ operation: "ALREADY_RECORDED" });
    const currentVersion = (await prisma.patientHospitalProfile.findUniqueOrThrow({
      where: { patientHospitalRelationshipId: fixture.relationshipId },
      select: { version: true },
    })).version;
    await expectSequenced(
      recordPatientProgramRoundProfile(fixture.owner.actor, {
        patientProgramId: programId,
        roundNumber: 1,
        preferredName: "ชื่อใหม่",
        profileVersion: currentVersion,
      }),
      "ครั้งที่ 1 จบบริการแล้ว ข้อมูลของครั้งนี้เป็นแบบอ่านอย่างเดียว",
    );
    await expectSequenced(
      skipPatientProgramRoundStep(fixture.owner.actor, { patientProgramId: programId, roundNumber: 1, stepCode: "PAM", reasonCode: "PATIENT_DECLINED" }),
    );
  });

  it("refuses every round-scoped write path until the previous round is completed (SR-D5)", async () => {
    const fixture = await createFixture("sequence");
    const programId = fixture.programId;
    const actor = fixture.osm.actor;

    await expectSequenced(
      recordPatientProgramRoundVitals(actor, vitalsInput(programId, { roundNumber: 2 })),
      "ต้องจบบริการครั้งที่ 1 ก่อน จึงจะบันทึกครั้งที่ 2 ได้",
    );
    await expectSequenced(recordPatientProgramServiceOneConfidence(actor, { patientProgramId: programId, roundNumber: 2, score: 5 }));
    await expectSequenced(recordPatientProgramServiceOneRoutine(actor, { patientProgramId: programId, roundNumber: 2, ...routineTable() }));
    await expectSequenced(recordPatientProgramServiceOneDreamCard(actor, { patientProgramId: programId, roundNumber: 3, ...dreamCard() }));
    // ADR-0022: a round not opened yet refuses every tool before its plan is consulted.
    for (const roundNumber of [2, 3, 5, 6]) {
      await expectSequenced(
        recordPatientProgramServiceOneFloatingChart(actor, {
          patientProgramId: programId,
          roundNumber,
          ...floatingChartScores,
        }),
      );
    }
    await expectSequenced(createGoalPlanForProgram(actor, goalInput(programId)));
    await expectSequenced(createFollowupForProgram(actor, followupInput(programId, { sourceGoalPlanId: randomUUID() })), "บันทึกติดตามผลได้เฉพาะครั้งบริการปัจจุบัน ตั้งแต่ครั้งที่ 3");
    await expectSequenced(
      createPatientFinalAssessment(actor, {
        patientProgramId: programId,
        patientHospitalRelationshipId: fixture.relationshipId,
        serviceDate: "2026-08-21", confirmWarnings: true,
        weight: 69,
      }),
      "ต้องจบบริการทุกครั้งที่เปิดไว้ (อย่างน้อย 6 ครั้ง) ก่อนบันทึกการประเมินหลังจบโปรแกรม",
    );
    await expectSequenced(
      skipPatientProgramRoundStep(actor, { patientProgramId: programId, roundNumber: 2, stepCode: "ROUTINE", reasonCode: "PATIENT_DECLINED" }),
    );
    await expectSequenced(completePatientProgramRound(actor, completion(programId, 2)));
    expect(await prisma.patientGoalPlan.count({ where: { patientProgramId: programId } })).toBe(0);
    expect(await prisma.patientFollowup.count({ where: { patientProgramId: programId } })).toBe(0);
    expect(await prisma.patientProgramServiceOneConfidence.count({ where: { patientProgramId: programId } })).toBe(0);

    // After round 1 the plan opens; after round 2 the plan is closed and Follow-up 1 (round 3) opens.
    await skipRestAndComplete(fixture, 1);
    await createGoalPlanForProgram(actor, goalInput(programId));
    await expectSequenced(createFollowupForProgram(actor, followupInput(programId)));
    // The Program screening belongs to round 1, which is now completed.
    await expectSequenced(submitScreening(actor, screeningInput(fixture.relationshipId, programId)));
    await skipRestAndComplete(fixture, 2);
    await expectSequenced(createGoalPlanForProgram(actor, goalInput(programId)), "ครั้งที่ 2 จบบริการแล้ว ข้อมูลของครั้งนี้เป็นแบบอ่านอย่างเดียว");
    await expect(createFollowupForProgram(actor, followupInput(programId))).resolves.toMatchObject({ roundNumber: 1 });
    await expectSequenced(createFollowupForProgram(actor, followupInput(programId)), "ครั้งนี้บันทึกติดตามผลแล้ว");
  });

  it("stores micro-habit, chart, routine and dream results per round (SR-D8/SR-D11, G-D3)", async () => {
    const fixture = await createFixture("per-round");
    const programId = fixture.programId;

    const first = await recordPatientProgramServiceOneMicroHabit(fixture.osm.actor, { patientProgramId: programId, roundNumber: 1, ...microHabit("ดื่มกาแฟดำ") });
    const roundOneChart = await recordPatientProgramServiceOneFloatingChart(fixture.osm.actor, {
      patientProgramId: programId,
      roundNumber: 1,
      ...floatingChartScores,
    });
    await skipRestAndComplete(fixture, 1);
    const second = await recordPatientProgramServiceOneMicroHabit(fixture.osm.actor, { patientProgramId: programId, roundNumber: 2, ...microHabit("ลดเครื่องปรุงรสในอาหาร") });

    expect(second.recordId).not.toBe(first.recordId);
    expect(
      await prisma.patientProgramServiceOneMicroHabit.findMany({
        where: { patientProgramId: programId },
        orderBy: { roundNumber: "asc" },
        select: { roundNumber: true, goal: true },
      }),
    ).toEqual([{ roundNumber: 1, goal: "ดื่มกาแฟดำ" }, { roundNumber: 2, goal: "ลดเครื่องปรุงรสในอาหาร" }]);
    expect(await prisma.patientProgramRoundActivity.count({ where: { patientProgramId: programId, toolCode: "MICRO_HABIT" } })).toBe(2);

    // Tools a round's plan does not list are rejected by the service and by the database (ADR-0022).
    await expect(
      recordPatientProgramServiceOneFloatingChart(fixture.osm.actor, {
        patientProgramId: programId,
        roundNumber: 2,
        ...floatingChartScores,
        summary: null,
      }),
    ).rejects.toThrow(new RoundConflictError("รายการนี้ไม่อยู่ในแผนของครั้งที่ 2"));
    await expect(
      prisma.patientProgramServiceOneDreamCard.create({ data: { patientProgramId: programId, roundNumber: 1, recordedByUserId: fixture.osm.userId } }),
    ).rejects.toThrow();
    await expect(
      prisma.patientProgramServiceOneRoutine.create({ data: { patientProgramId: programId, roundNumber: 3, recordedByUserId: fixture.osm.userId } }),
    ).rejects.toThrow();
    await recordPatientProgramServiceOneConfidence(fixture.osm.actor, { patientProgramId: programId, roundNumber: 2, score: 6 });
    await expect(
      prisma.patientProgramServiceOneConfidence.create({ data: { patientProgramId: programId, roundNumber: 2, recordedByUserId: fixture.osm.userId, score: 1 } }),
    ).rejects.toMatchObject({ code: "P2002" });

    // Round 3 needs its own ความฝันของฉัน.
    await skipRestAndComplete(fixture, 2);
    expect(await stepStatus(fixture, 3, "DREAM_CARD")).toBe("TODO");
    await expect(
      recordPatientProgramServiceOneDreamCard(fixture.osm.actor, { patientProgramId: programId, roundNumber: 3, dream: "อยากเดินได้ไกล" }),
    ).rejects.toBeInstanceOf(ValidationError);
    await recordPatientProgramServiceOneDreamCard(fixture.osm.actor, { patientProgramId: programId, roundNumber: 3, ...dreamCard("อยากเดินได้ไกล") });
    expect(await stepStatus(fixture, 3, "DREAM_CARD")).toBe("DONE");
    expect(
      await prisma.patientProgramServiceOneDreamCard.findFirstOrThrow({
        where: { patientProgramId: programId, roundNumber: 3 },
        select: { dream: true, obstacle: true, weeklyGoal: true, description: true },
      }),
    ).toEqual({ dream: "อยากเดินได้ไกล", obstacle: null, weeklyGoal: "เดินเล่นกับหลานวันละ 10 นาที", description: null });
    // The database refuses a booklet card without this week's small goal.
    await expect(
      prisma.patientProgramServiceOneDreamCard.update({
        where: { patientProgramId_roundNumber: { patientProgramId: programId, roundNumber: 3 } },
        data: { weeklyGoal: null },
      }),
    ).rejects.toThrow();

    await skipRestAndComplete(fixture, 3);
    const roundFourScores = { ...floatingChartScores, familyScore: 5, wellbeingScore: -5 };
    const roundFourChart = await recordPatientProgramServiceOneFloatingChart(fixture.osm.actor, {
      patientProgramId: programId,
      roundNumber: 4,
      ...roundFourScores,
    });
    expect(roundFourChart.recordId).not.toBe(roundOneChart.recordId);
    const roundFour = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, programId, "4");
    expect(roundFour.serviceOne.floatingChart).toMatchObject({
      recorded: true,
      scores: roundFourScores,
      roundOneScores: floatingChartScores,
    });
  });

  it("requires a reason to skip, shows it, lets a recording replace it and freezes it after completion (SR-D3)", async () => {
    const fixture = await createFixture("skip");
    const programId = fixture.programId;
    const skip = { patientProgramId: programId, roundNumber: 1, stepCode: "PAM" };

    await expect(skipPatientProgramRoundStep(fixture.osm.actor, { ...skip, reasonCode: "OTHER" })).rejects.toBeInstanceOf(ValidationError);
    await skipPatientProgramRoundStep(fixture.osm.actor, { ...skip, reasonCode: "OTHER", note: "ผู้ป่วยไม่สะดวก" });
    expect(await stepStatus(fixture, 1, "PAM")).toBe("SKIPPED");
    const round = await getProgramRoundDetail(fixture.owner.actor, fixture.relationshipId, programId, "1");
    expect(round.status.steps.find((step) => step.code === "PAM")?.skip).toMatchObject({ reasonCode: "OTHER", note: "ผู้ป่วยไม่สะดวก" });
    const skipAudit = await prisma.auditEvent.findFirstOrThrow({ where: { action: "patient_program_round.step_skipped" } });
    expect(JSON.stringify(skipAudit.metadata)).not.toContain("ผู้ป่วยไม่สะดวก");

    // Recording the step replaces the skip; an explicit unskip reopens a step.
    await submitScreening(fixture.osm.actor, screeningInput(fixture.relationshipId, programId));
    expect(await stepStatus(fixture, 1, "PAM")).toBe("DONE");
    await skipPatientProgramRoundStep(fixture.osm.actor, { ...skip, stepCode: "ROUTINE", reasonCode: "EQUIPMENT_UNAVAILABLE" });
    await unskipPatientProgramRoundStep(fixture.osm.actor, { ...skip, stepCode: "ROUTINE" });
    expect(await stepStatus(fixture, 1, "ROUTINE")).toBe("TODO");

    await skipRestAndComplete(fixture, 1);
    // The database freezes skips of a completed round even outside the service.
    await expect(
      prisma.patientProgramRoundStepSkip.deleteMany({ where: { patientProgramId: programId, roundNumber: 1 } }),
    ).rejects.toThrow();
    await expect(
      prisma.patientProgramRoundCompletion.updateMany({ where: { patientProgramId: programId }, data: { roundNumber: 2 } }),
    ).rejects.toThrow();
    await expect(prisma.patientProgramRoundCompletion.deleteMany({ where: { patientProgramId: programId } })).rejects.toThrow();

    // The Patient SELF view uses the same progress, read-only.
    expect((await getProgramRoundsOverview(fixture.owner.actor, fixture.relationshipId, programId)).rounds[0]?.state).toBe("COMPLETED");
  });

  it("completes round 4 for a kept plan and for an adjusted plan (interim rule)", async () => {
    for (const planAdjusted of [false, true]) {
      const fixture = await createFixture(`round4-${planAdjusted}`);
      const programId = fixture.programId;

      await skipRestAndComplete(fixture, 1);
      const plan = await createGoalPlanForProgram(fixture.osm.actor, goalInput(programId));
      await skipRestAndComplete(fixture, 2);
      await createFollowupForProgram(fixture.osm.actor, followupInput(programId, { sourceGoalPlanId: plan.goalPlanId }));
      await skipRestAndComplete(fixture, 3);
      const followup = await createFollowupForProgram(
        fixture.osm.actor,
        followupInput(programId, { sourceGoalPlanId: plan.goalPlanId, planAdjusted }),
      );

      expect(await stepStatus(fixture, 4, "HEALTH_PLAN_REVIEW")).toBe("DONE");
      expect(await stepStatus(fixture, 4, "HEALTHY_PLAN")).toBe(planAdjusted ? "TODO" : "DONE");

      if (planAdjusted) {
        // G-D10: a round-4 adjustment makes the 3-month plan.
        await createGoalPlanForProgram(fixture.osm.actor, goalInput(programId, { ...bookletGoalPayload(), sourceFollowupId: followup.followupId }));
        expect(await stepStatus(fixture, 4, "HEALTHY_PLAN")).toBe("DONE");
      }

      await skipRestAndComplete(fixture, 4);
      const overview = await getProgramRoundsOverview(fixture.osm.actor, fixture.relationshipId, programId);
      expect(overview.rounds[3]?.state).toBe("COMPLETED");
    }
    // Two Programs walked through four rounds of serializable writes each.
  }, 15_000);

  it("reviews the health path in round 6 and opens the After assessment when all rounds are completed", async () => {
    const fixture = await createFixture("round6");
    const programId = fixture.programId;
    await recordPatientProgramRoundVitals(fixture.osm.actor, vitalsInput(programId));

    await skipRestAndComplete(fixture, 1);
    const plan = await createGoalPlanForProgram(fixture.osm.actor, goalInput(programId));
    await skipRestAndComplete(fixture, 2);
    for (const round of [3, 4, 5]) {
      await createFollowupForProgram(fixture.osm.actor, followupInput(programId, { sourceGoalPlanId: plan.goalPlanId }));
      await skipRestAndComplete(fixture, round);
    }

    // The review target now spans rounds 1..6 and requires the round-1 baseline.
    await createFollowupForProgram(
      fixture.osm.actor,
      followupInput(programId, { sourceGoalPlanId: plan.goalPlanId, waistCircumference: 90, systolicBloodPressure: 128, diastolicBloodPressure: 82 }),
    );
    const round6 = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, programId, "6");
    expect(round6.healthPath).toHaveLength(6);
    expect(round6.status.steps.find((step) => step.code === "HEALTH_PATH_REVIEW")?.status).toBe("TODO");

    await recordPatientProgramServiceOneConfidence(fixture.osm.actor, { patientProgramId: programId, roundNumber: 6, score: 9 });
    expect((await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, programId, "6")).status.canComplete).toBe(true);
    await recordPatientProgramRoundReview(fixture.osm.actor, reviewInput(programId, 6, "HEALTH_PATH"));
    await completePatientProgramRound(fixture.osm.actor, completion(programId, 6));

    const overview = await getProgramRoundsOverview(fixture.osm.actor, fixture.relationshipId, programId);
    expect(overview.rounds.every((round) => round.state === "COMPLETED")).toBe(true);
    expect(overview.after.state).toBe("NOT_RECORDED");
    await expect(
      createPatientFinalAssessment(fixture.owner.actor, {
        patientProgramId: programId,
        patientHospitalRelationshipId: fixture.relationshipId,
        serviceDate: "2026-08-21", confirmWarnings: true,
        weight: 69,
      }),
    ).resolves.toMatchObject({ patientProgramId: programId });
  });

  it("counts the vitals step done only with every measurement; missing values are added or skipped", async () => {
    const fixture = await createFixture("vitals-complete");
    const programId = fixture.programId;
    const vitalsStep = async (roundNumber: number) =>
      (await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, programId, String(roundNumber))).status.steps.find(
        (step) => step.code === "VITALS",
      );

    await recordPatientProgramRoundVitals(
      fixture.osm.actor,
      vitalsInput(programId, { waistCircumference: null, systolicBloodPressure: null, diastolicBloodPressure: null, bloodSugar: null }),
    );
    expect(await vitalsStep(1)).toMatchObject({
      status: "TODO",
      missingMeasurements: ["waistCircumference", "bloodSugar", "systolicBloodPressure", "diastolicBloodPressure"],
    });

    // Skipping every other step leaves no DONE item while the vitals are incomplete.
    const detail = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, programId, "1");
    for (const step of detail.status.steps.filter((candidate) => candidate.status === "TODO" && candidate.code !== "VITALS")) {
      await skipPatientProgramRoundStep(fixture.osm.actor, { patientProgramId: programId, roundNumber: 1, stepCode: step.code, reasonCode: "PATIENT_UNABLE" });
    }
    expect((await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, programId, "1")).status.canComplete).toBe(false);
    await expect(completePatientProgramRound(fixture.osm.actor, completion(programId, 1))).rejects.toBeInstanceOf(RoundConflictError);

    // FR-D4a: a new recording may correct values before close; supplements keep the other values.
    await expect(recordPatientProgramRoundVitals(fixture.osm.actor, vitalsInput(programId, { weight: 75, waistCircumference: null, systolicBloodPressure: null, diastolicBloodPressure: null, bloodSugar: null }))).resolves.toMatchObject({ operation: "RECORDED" });
    await expect(
      recordPatientProgramRoundVitals(fixture.osm.actor, vitalsInput(programId, { weight: null, heightCm: null })),
    ).resolves.toMatchObject({ operation: "RECORDED" });
    expect(await prisma.patientProgramRoundVitals.findMany({ where: { patientProgramId: programId } })).toEqual([
      expect.objectContaining({ weight: 75, heightCm: 162, waistCircumference: 92, systolicBloodPressure: 130, diastolicBloodPressure: 85, bloodSugar: 118 }),
    ]);
    expect(await prisma.auditEvent.count({ where: { action: "patient_program_round.vitals_supplemented" } })).toBe(1);
    expect(await vitalsStep(1)).toMatchObject({ status: "DONE", missingMeasurements: [] });
    await completePatientProgramRound(fixture.osm.actor, completion(programId, 1));

    // Rounds 3-6: a Follow-up without vitals leaves the vitals step open, the plan review is still done.
    const plan = await createGoalPlanForProgram(fixture.osm.actor, goalInput(programId));
    await skipRestAndComplete(fixture, 2);
    await createFollowupForProgram(
      fixture.osm.actor,
      followupInput(programId, { sourceGoalPlanId: plan.goalPlanId, weight: null, bloodSugar: null }),
    );
    expect(await vitalsStep(3)).toMatchObject({
      status: "TODO",
      missingMeasurements: ["weight", "waistCircumference", "bloodSugar", "systolicBloodPressure", "diastolicBloodPressure"],
    });
    expect(await stepStatus(fixture, 3, "HEALTH_PLAN_REVIEW")).toBe("DONE");
    await skipPatientProgramRoundStep(fixture.osm.actor, { patientProgramId: programId, roundNumber: 3, stepCode: "VITALS", reasonCode: "EQUIPMENT_UNAVAILABLE" });
    expect(await stepStatus(fixture, 3, "VITALS")).toBe("SKIPPED");
  });

  it("keeps one completion row under concurrent completes and one vitals row under concurrent saves", async () => {
    const fixture = await createFixture("concurrent");
    const programId = fixture.programId;

    const requests = [
      { actor: fixture.osm.actor, input: vitalsInput(programId) },
      { actor: fixture.osm.actor, input: vitalsInput(programId, { weight: 80 }) },
      { actor: fixture.owner.actor, input: vitalsInput(programId, { weight: 81 }) },
    ];
    const saves = await Promise.allSettled(requests.map(({ actor, input }) => recordPatientProgramRoundVitals(actor, input)));
    expect(saves.filter((result) => result.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    expect(await prisma.patientProgramRoundVitals.count({ where: { patientProgramId: programId } })).toBe(1);
    const latest = await prisma.patientProgramRoundVitals.findFirstOrThrow({ where: { patientProgramId: programId } });
    expect([74, 80, 81]).toContain(latest.weight);
    for (const [index, result] of saves.entries()) {
      if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ConflictError);
      else await expect(recordPatientProgramRoundVitals(requests[index].actor, requests[index].input)).resolves.toMatchObject({ operation: "ALREADY_RECORDED" });
    }
    expect(await prisma.patientProgramRoundVitals.findUniqueOrThrow({ where: { id: latest.id } })).toMatchObject({ weight: latest.weight, recordedByUserId: latest.recordedByUserId });

    const detail = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, programId, "1");
    for (const step of detail.status.steps.filter((candidate) => candidate.status === "TODO")) {
      await skipPatientProgramRoundStep(fixture.osm.actor, { patientProgramId: programId, roundNumber: 1, stepCode: step.code, reasonCode: "PATIENT_DECLINED" });
    }

    const completes = await Promise.allSettled([
      completePatientProgramRound(fixture.osm.actor, completion(programId, 1)),
      completePatientProgramRound(fixture.owner.actor, completion(programId, 1)),
    ]);
    for (const result of completes) {
      if (result.status === "rejected") expect(result.reason).toBeInstanceOf(ConflictError);
    }
    expect(completes.some((result) => result.status === "fulfilled")).toBe(true);
    expect(await prisma.patientProgramRoundCompletion.count({ where: { patientProgramId: programId } })).toBe(1);
  });

  it("denies unassigned, other-hospital and network-only readers every round write", async () => {
    const fixture = await createFixture("authz");
    const otherOsm = await createOsm(fixture.hospitalId);
    const otherHospital = await createHospital("other");
    const outsideOwner = await createOwner(otherHospital.id);
    const outsideOsm = await createOsm(otherHospital.id);

    for (const actor of [otherOsm.actor, outsideOwner.actor, outsideOsm.actor]) {
      await expectDenied(getProgramRoundsOverview(actor, fixture.relationshipId, fixture.programId));
      await expectDenied(recordPatientProgramRoundVitals(actor, vitalsInput(fixture.programId)));
      await expectDenied(recordPatientProgramRoundReview(actor, reviewInput(fixture.programId, 2, "PAM")));
      await expectDenied(
        skipPatientProgramRoundStep(actor, { patientProgramId: fixture.programId, roundNumber: 1, stepCode: "PAM", reasonCode: "PATIENT_DECLINED" }),
      );
      await expectDenied(completePatientProgramRound(actor, completion(fixture.programId, 1)));
      await expectDenied(
        recordPatientProgramRoundProfile(actor, { patientProgramId: fixture.programId, roundNumber: 1, preferredName: "ไม่ควรได้", profileVersion: null }),
      );
    }
    expect(await prisma.patientProgramRoundVitals.count()).toBe(0);
    expect(await prisma.patientProgramRoundStepSkip.count()).toBe(0);
    expect(await prisma.patientProgramRoundCompletion.count()).toBe(0);

    // Ending the assignment removes the OSM's access; hospital staff of the exact hospital still write.
    await unassignOsmFromPatient(fixture.owner.actor, { patientHospitalRelationshipId: fixture.relationshipId });
    await expectDenied(recordPatientProgramRoundVitals(fixture.osm.actor, vitalsInput(fixture.programId)));
    await expect(recordPatientProgramRoundVitals(fixture.owner.actor, vitalsInput(fixture.programId))).resolves.toMatchObject({
      operation: "RECORDED",
    });
  });

  it("links the screening to one Program only and rejects a Program of another relationship", async () => {
    const fixture = await createFixture("screening");
    const otherRelationshipId = await createPatient(fixture.owner.actor, fixture.hospitalId, "screening-other");

    await submitScreening(fixture.osm.actor, screeningInput(fixture.relationshipId, fixture.programId));
    await expect(
      submitScreening(fixture.osm.actor, screeningInput(fixture.relationshipId, fixture.programId)),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      submitScreening(fixture.owner.actor, screeningInput(otherRelationshipId, fixture.programId)),
    ).rejects.toBeInstanceOf(NotFoundError);
    await submitScreening(fixture.owner.actor, screeningInput(fixture.relationshipId));

    expect(await prisma.screeningAssessment.count({ where: { patientProgramId: fixture.programId } })).toBe(1);
    expect(await prisma.screeningAssessment.count({ where: { patientHospitalRelationshipId: fixture.relationshipId } })).toBe(2);
    expect(await prisma.patientProgramRoundActivity.count({ where: { toolCode: "PAM" } })).toBe(1);
    expect(await prisma.patientProgramRoundActivity.count({ where: { toolCode: "PROMS" } })).toBe(0);
  });

  it("OSM-SCREENING-IN-ROUND1: reports the round-1 screening gap; an unlinked screening never fills it", async () => {
    const fixture = await createFixture("round-one-gap");
    const otherRelationshipId = await createPatient(fixture.owner.actor, fixture.hospitalId, "round-one-gap-none");

    expect(await getRoundOneScreeningGap(fixture.osm.actor, fixture.relationshipId, null))
      .toEqual({ patientProgramId: fixture.programId, missing: ["PAM", "PROMS"] });
    // A screening recorded outside the Program does not answer round 1.
    await submitScreening(fixture.osm.actor, screeningInput(fixture.relationshipId));
    expect(await getRoundOneScreeningGap(fixture.osm.actor, fixture.relationshipId, "PAM"))
      .toEqual({ patientProgramId: fixture.programId, missing: ["PAM"] });

    await submitScreening(fixture.osm.actor, screeningInput(fixture.relationshipId, fixture.programId));
    expect(await getRoundOneScreeningGap(fixture.osm.actor, fixture.relationshipId, "PAM")).toBeNull();
    expect(await getRoundOneScreeningGap(fixture.owner.actor, fixture.relationshipId, null))
      .toEqual({ patientProgramId: fixture.programId, missing: ["PROMS"] });
    // No ACTIVE Program: no gap.
    expect(await getRoundOneScreeningGap(fixture.owner.actor, otherRelationshipId, null)).toBeNull();
  });

  it("records and skips PAM and PROMs independently; a legacy combined screening answers both (R2-C)", async () => {
    const fixture = await createFixture("instruments");

    await skipPatientProgramRoundStep(fixture.osm.actor, {
      patientProgramId: fixture.programId,
      roundNumber: 1,
      stepCode: "PAM",
      reasonCode: "PATIENT_DECLINED",
    });
    await submitScreening(fixture.osm.actor, screeningInput(fixture.relationshipId, fixture.programId, "PROMS"));
    expect(await stepStatus(fixture, 1, "PAM")).toBe("SKIPPED");
    expect(await stepStatus(fixture, 1, "PROMS")).toBe("DONE");
    await expect(
      submitScreening(fixture.osm.actor, screeningInput(fixture.relationshipId, fixture.programId, "PROMS")),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(
      await prisma.patientProgramRoundActivity.findMany({
        where: { patientProgramId: fixture.programId },
        select: { toolCode: true, roundNumber: true },
      }),
    ).toEqual([{ toolCode: "PROMS", roundNumber: 1 }]);

    // A legacy combined screening (recorded before R2) answers both steps and blocks new results.
    const legacy = await createFixture("instruments-legacy");
    await prisma.screeningAssessment.create({
      data: {
        patientHospitalRelationshipId: legacy.relationshipId,
        patientProgramId: legacy.programId,
        conductedByUserId: legacy.osm.userId,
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
    expect(await stepStatus(legacy, 1, "PAM")).toBe("DONE");
    expect(await stepStatus(legacy, 1, "PROMS")).toBe("DONE");
    for (const instrument of ["PAM", "PROMS"] as const) {
      await expect(
        submitScreening(legacy.osm.actor, screeningInput(legacy.relationshipId, legacy.programId, instrument)),
      ).rejects.toBeInstanceOf(ConflictError);
    }
    const dataset = await getHospitalReportingDatasetForExport(legacy.owner.actor, { hospitalId: legacy.hospitalId });
    expect(dataset.programs.find((program) => program.patientProgramId === legacy.programId)?.screening).toMatchObject({
      pam: { state: "PRESENT", value: { score: 10 } },
      proms: { state: "PRESENT", value: { legacyTotal: 12 } },
    });
  });

  it("derives ทบทวนแผนสุขภาพ from the R2 answers and stores height and expert advice (R2-D/R2-F)", async () => {
    const fixture = await createFixture("plan-review");
    const programId = fixture.programId;

    await recordPatientProgramRoundVitals(fixture.osm.actor, vitalsInput(programId));
    await skipRestAndComplete(fixture, 1);
    const plan = await createGoalPlanForProgram(fixture.osm.actor, goalInput(programId));
    await skipRestAndComplete(fixture, 2);
    await expect(
      createFollowupForProgram(fixture.osm.actor, followupInput(programId, { sourceGoalPlanId: plan.goalPlanId, followedPlan: undefined })),
    ).rejects.toBeInstanceOf(ValidationError);
    // "เกิดอะไรขึ้นบ้าง?" is required: a blank answer would leave the step TODO on an immutable Follow-up.
    for (const reflectionNote of [null, "   "]) {
      await expect(
        createFollowupForProgram(fixture.osm.actor, followupInput(programId, { sourceGoalPlanId: plan.goalPlanId, reflectionNote })),
      ).rejects.toBeInstanceOf(ValidationError);
    }
    const round3Followup = await createFollowupForProgram(
      fixture.osm.actor,
      followupInput(programId, { sourceGoalPlanId: plan.goalPlanId, followedPlan: false, reflectionNote: "ลืมเดิน", heightCm: 158 }),
    );
    expect(await stepStatus(fixture, 3, "HEALTH_PLAN_REVIEW")).toBe("DONE");
    const round3 = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, programId, "3");
    expect(round3.vitals).toMatchObject({ heightCm: 158 });
    expect(round3.planReview).toEqual({ followedPlan: false, reflectionNote: "ลืมเดิน", expertAdvice: null });
    // A row without the answer (written before the rule) stays TODO under R2-F.
    await prisma.patientFollowup.update({ where: { id: round3Followup.followupId }, data: { reflectionNote: null } });
    expect(await stepStatus(fixture, 3, "HEALTH_PLAN_REVIEW")).toBe("TODO");

    await skipRestAndComplete(fixture, 3);
    await createFollowupForProgram(
      fixture.osm.actor,
      followupInput(programId, {
        sourceGoalPlanId: plan.goalPlanId,
        followedPlan: false,
        reflectionNote: "ฝนตกเดินไม่ได้",
        expertAdvice: "  เดินในบ้านแทน  ",
      }),
    );
    expect(await stepStatus(fixture, 4, "HEALTH_PLAN_REVIEW")).toBe("DONE");
    // Round 4 keeps the latest height from round 3's Follow-up when it records none.
    expect((await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, programId, "4")).vitals).toMatchObject({ heightCm: 158 });
    expect(
      await prisma.patientFollowup.findFirstOrThrow({
        where: { patientProgramId: programId, roundNumber: 2 },
        select: { followedPlan: true, reflectionNote: true, expertAdvice: true },
      }),
    ).toEqual({ followedPlan: false, reflectionNote: "ฝนตกเดินไม่ได้", expertAdvice: "เดินในบ้านแทน" });

    // Directly changing a legacy answer after close cannot replace the skip captured at close.
    await prisma.patientFollowup.update({ where: { id: round3Followup.followupId }, data: { followedPlan: null } });
    expect(await stepStatus(fixture, 3, "HEALTH_PLAN_REVIEW")).toBe("SKIPPED");
  });

  it("needs a life table row or a photo of the paper page, and attaches the signed plan page (R2-E/R2-G)", async () => {
    const fixture = await createFixture("life-table");
    const programId = fixture.programId;

    await recordPatientProgramServiceOneRoutine(fixture.osm.actor, { patientProgramId: programId, roundNumber: 1, routineDate: "2026-10-20", entries: [] });
    expect(await stepStatus(fixture, 1, "ROUTINE")).toBe("TODO");
    const photo = await prisma.patientEvidenceArtifact.create({
      data: {
        patientHospitalRelationshipId: fixture.relationshipId,
        storageObjectKey: `r2/${randomUUID()}.jpg`,
        mediaType: "image/jpeg",
        byteSize: 1024,
        contentSha256: "a".repeat(64),
        createdByUserId: fixture.osm.userId,
      },
      select: { id: true },
    });
    await associatePatientProgramServiceOneArtifact(fixture.osm.actor, {
      patientProgramId: programId,
      roundNumber: 1,
      activity: "ROUTINE",
      patientEvidenceArtifactId: photo.id,
    });
    expect(await stepStatus(fixture, 1, "ROUTINE")).toBe("DONE");

    await skipRestAndComplete(fixture, 1);
    const plan = await createGoalPlanForProgram(fixture.osm.actor, goalInput(programId));
    const signed = await prisma.patientEvidenceArtifact.create({
      data: {
        patientHospitalRelationshipId: fixture.relationshipId,
        storageObjectKey: `r2/${randomUUID()}.jpg`,
        mediaType: "image/jpeg",
        byteSize: 2048,
        contentSha256: "b".repeat(64),
        createdByUserId: fixture.osm.userId,
      },
      select: { id: true },
    });
    await associatePatientProgramServiceOneArtifact(fixture.osm.actor, {
      patientProgramId: programId,
      roundNumber: 2,
      activity: "GOAL_PLAN",
      patientEvidenceArtifactId: signed.id,
    });
    expect(
      await prisma.patientProgramServiceOneArtifactAssociation.findFirstOrThrow({
        where: { patientEvidenceArtifactId: signed.id },
        select: { goalPlanId: true },
      }),
    ).toEqual({ goalPlanId: plan.goalPlanId });
  });

  it("reports the earliest ruler (round 2) as Before, a skipped tool as not done, and round 3 for the dream card (R1-E, G-D7)", async () => {
    const fixture = await createFixture("report");
    const programId = fixture.programId;

    await recordPatientProgramRoundVitals(fixture.osm.actor, vitalsInput(programId));
    // The floating chart is skipped with a reason, so it reports as not done.
    await skipPatientProgramRoundStep(fixture.osm.actor, { patientProgramId: programId, roundNumber: 1, stepCode: "FLOATING_CHART", reasonCode: "EQUIPMENT_UNAVAILABLE" });
    await recordPatientProgramServiceOneRoutine(fixture.osm.actor, { patientProgramId: programId, roundNumber: 1, ...routineTable() });
    await skipRestAndComplete(fixture, 1);
    await recordPatientProgramRoundVitals(fixture.osm.actor, vitalsInput(programId, { roundNumber: 2, weight: 73, heightCm: 163, bloodSugar: 112 }));
    await recordPatientProgramServiceOneConfidence(fixture.osm.actor, { patientProgramId: programId, roundNumber: 2, score: 4 });
    await skipRestAndComplete(fixture, 2);
    await recordPatientProgramServiceOneDreamCard(fixture.osm.actor, { patientProgramId: programId, roundNumber: 3, ...dreamCard("ความฝัน") });
    // A later ruler never replaces the earliest one.
    await recordPatientProgramServiceOneConfidence(fixture.osm.actor, { patientProgramId: programId, roundNumber: 3, score: 9 });

    const dataset = await getHospitalReportingDatasetForExport(fixture.owner.actor, { hospitalId: fixture.hospitalId });
    const row = dataset.programs.find((program) => program.patientProgramId === programId);

    expect(row?.serviceOne).toMatchObject({
      routine: { state: "PRESENT" },
      floatingChart: { state: "MISSING" },
      dreamCard: { state: "PRESENT" },
      confidence: { state: "PRESENT", value: { score: 4, roundNumber: 2 } },
    });
    expect(row?.roundVitals.round2).toMatchObject({
      state: "PRESENT",
      value: { measurements: { bloodSugar: { value: 112 }, weight: { value: 73 } } },
    });
    expect(row?.latestHeightCm).toEqual({ state: "RECORDED", value: 163 });
  });

  it("enforces round shape in the database", async () => {
    const fixture = await createFixture("constraints");
    const base = {
      patientProgramId: fixture.programId,
      patientHospitalRelationshipId: fixture.relationshipId,
    };

    // ADR-0022: rounds are numbered 1-12, and every round fact needs its round opened.
    await expect(
      prisma.patientProgramRoundVitals.create({
        data: { ...base, recordedByUserId: fixture.osm.userId, roundNumber: 13, serviceDate: new Date("2026-08-17"), weight: 70, submissionNonce: randomUUID() },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.patientProgramRoundVitals.create({
        data: { ...base, recordedByUserId: fixture.osm.userId, roundNumber: 3, serviceDate: new Date("2026-08-17"), weight: 70, submissionNonce: randomUUID() },
      }),
    ).rejects.toThrow(/has not been opened/u);
    await expect(
      prisma.patientProgramRoundCompletion.create({
        data: { ...base, completedByUserId: fixture.osm.userId, roundNumber: 13, submissionNonce: randomUUID() },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.patientProgramRoundCompletion.create({
        data: { ...base, completedByUserId: fixture.osm.userId, roundNumber: 7, submissionNonce: randomUUID() },
      }),
    ).rejects.toThrow(/has not been opened/u);
    await expect(
      prisma.patientProgramRoundStepSkip.create({
        data: { ...base, skippedByUserId: fixture.osm.userId, roundNumber: 1, planItemId: randomUUID(), stepCode: "PAM", reasonCode: "OTHER", note: null },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.patientHospitalProfile.update({
        where: { patientHospitalRelationshipId: fixture.relationshipId },
        data: { preferredName: " padded " },
      }),
    ).rejects.toThrow();

    await prisma.patientProgramServiceOneFloatingChart.create({
      data: {
        patientProgramId: fixture.programId,
        roundNumber: 1,
        recordedByUserId: fixture.osm.userId,
        summary: "สรุป legacy",
      },
    });
    expect(await stepStatus(fixture, 1, "FLOATING_CHART")).toBe("DONE");
    // Round 4's plan lists the floating chart once the round is opened.
    await openProgramRound(fixture.programId, 4);
    await expect(
      prisma.patientProgramServiceOneFloatingChart.create({
        data: {
          patientProgramId: fixture.programId,
          roundNumber: 4,
          recordedByUserId: fixture.osm.userId,
          familyScore: 0,
        },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.patientProgramServiceOneFloatingChart.create({
        data: {
          patientProgramId: fixture.programId,
          roundNumber: 4,
          recordedByUserId: fixture.osm.userId,
          familyScore: 6,
          eatingScore: 0,
          workScore: 0,
          healthScore: 0,
          financeScore: 0,
          travelScore: 0,
          exerciseScore: 0,
          wellbeingScore: 0,
        },
      }),
    ).rejects.toThrow();
    await expect(
      prisma.patientProgramServiceOneFloatingChart.create({
        data: {
          patientProgramId: fixture.programId,
          roundNumber: 4,
          recordedByUserId: fixture.osm.userId,
          familyScore: -5,
          eatingScore: -5,
          workScore: 0,
          healthScore: 0,
          financeScore: 0,
          travelScore: 0,
          exerciseScore: 5,
          wellbeingScore: 5,
        },
      }),
    ).resolves.toMatchObject({ familyScore: -5, wellbeingScore: 5 });
  });
});

describe("Plan-driven service rounds foundation (ADR-0022, FR-1)", () => {
  const migrationSql = readFileSync(
    resolve(process.cwd(), "prisma/migrations/20261124100000_plan_driven_service_rounds/migration.sql"),
    "utf8",
  );
  const dataStepStatements = migrationSql
    .slice(migrationSql.indexOf("-- BEGIN FR-1 data step"), migrationSql.indexOf("-- END FR-1 data step"))
    .split(";")
    .map((statement) => statement.replace(/^\s*--.*$/gmu, "").trim())
    .filter(Boolean);
  const guidelineCodes = (roundNumber: number) => roundGuideline(roundNumber).map((step) => step.code);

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

  async function activePlan(programId: string, roundNumber: number) {
    return prisma.patientProgramRoundPlanItem.findMany({
      where: { patientProgramId: programId, roundNumber, removedAt: null },
      orderBy: { position: "asc" },
      select: { id: true, stepCode: true, position: true, origin: true, addedByUserId: true },
    });
  }

  function planItem(fixture: Fixture, roundNumber: number, data: Record<string, unknown>) {
    return prisma.patientProgramRoundPlanItem.create({
      data: {
        patientProgramId: fixture.programId,
        patientHospitalRelationshipId: fixture.relationshipId,
        roundNumber,
        position: 20,
        origin: "ADDED",
        addedByUserId: fixture.osm.userId,
        stepCode: "CUSTOM",
        customTitle: "เดินรอบหมู่บ้าน",
        ...data,
      } as unknown as Prisma.PatientProgramRoundPlanItemUncheckedCreateInput,
      select: { id: true },
    });
  }

  it("opens round 1 with the Program and round n + 1 on completing round n, each with the guideline plan", async () => {
    const fixture = await createFixture("plan-open");

    const opened = await prisma.patientProgramRound.findMany({
      where: { patientProgramId: fixture.programId },
      select: { roundNumber: true, origin: true, openedByUserId: true },
    });
    expect(opened).toEqual([{ roundNumber: 1, origin: "GUIDELINE", openedByUserId: fixture.owner.userId }]);
    const roundOne = await activePlan(fixture.programId, 1);
    expect(roundOne.map((item) => item.stepCode)).toEqual(guidelineCodes(1));
    expect(roundOne.map((item) => item.position)).toEqual(guidelineCodes(1).map((_, index) => index + 1));
    expect(roundOne.every((item) => item.origin === "GUIDELINE" && item.addedByUserId === null)).toBe(true);

    await skipRestAndComplete(fixture, 1);

    const roundTwo = await prisma.patientProgramRound.findUnique({
      where: { patientProgramId_roundNumber: { patientProgramId: fixture.programId, roundNumber: 2 } },
      select: { origin: true, openedByUserId: true },
    });
    expect(roundTwo).toEqual({ origin: "GUIDELINE", openedByUserId: fixture.osm.userId });
    expect((await activePlan(fixture.programId, 2)).map((item) => item.stepCode)).toEqual(guidelineCodes(2));
    expect(await prisma.patientProgramRound.count({ where: { patientProgramId: fixture.programId } })).toBe(2);
  });

  it("rejects a tool result without an active plan item, also after a soft removal, and accepts it once re-added", async () => {
    const fixture = await createFixture("plan-tool");
    const routine = { patientProgramId: fixture.programId, roundNumber: 1, recordedByUserId: fixture.osm.userId };
    const [routineItem] = (await activePlan(fixture.programId, 1)).filter((item) => item.stepCode === "ROUTINE");
    expect(routineItem).toBeDefined();

    // Round 2 is not opened: no plan item, so the database refuses the tool (service path: sequencing).
    await expect(
      prisma.patientProgramServiceOneRoutine.create({ data: { ...routine, roundNumber: 2 } }),
    ).rejects.toThrow(/does not list this tool/u);

    await prisma.patientProgramRoundPlanItem.update({
      where: { id: routineItem?.id },
      data: { removedAt: new Date(), removedByUserId: fixture.osm.userId },
    });
    await expect(prisma.patientProgramServiceOneRoutine.create({ data: routine })).rejects.toThrow(/does not list this tool/u);
    await expect(
      recordPatientProgramServiceOneRoutine(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber: 1, ...routineTable() }),
    ).rejects.toThrow(new RoundConflictError("รายการนี้ไม่อยู่ในแผนของครั้งที่ 1"));
    expect(await stepStatus(fixture, 1, "ROUTINE")).toBeUndefined();

    // A removal is final; re-adding the step creates a new item (the partial unique key allows it).
    await expect(
      prisma.patientProgramRoundPlanItem.update({ where: { id: routineItem?.id }, data: { removedAt: null, removedByUserId: null } }),
    ).rejects.toThrow(/identity and removal cannot be changed/u);
    await planItem(fixture, 1, { stepCode: "ROUTINE", customTitle: null });
    await expect(planItem(fixture, 1, { stepCode: "ROUTINE", customTitle: null })).rejects.toMatchObject({ code: "P2002" });

    await recordPatientProgramServiceOneRoutine(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber: 1, ...routineTable() });
    expect(await stepStatus(fixture, 1, "ROUTINE")).toBe("DONE");
    expect(
      await prisma.patientProgramRoundPlanItem.count({ where: { patientProgramId: fixture.programId, roundNumber: 1, stepCode: "ROUTINE" } }),
    ).toBe(2);
  });

  it("allows several CUSTOM items and enforces their title, done and origin shape", async () => {
    const fixture = await createFixture("plan-custom");
    const now = new Date();

    await planItem(fixture, 1, { customTitle: "เดินรอบหมู่บ้าน" });
    await planItem(fixture, 1, { customTitle: "ลดน้ำหวาน", position: 21 });
    const done = await planItem(fixture, 1, {
      customTitle: "นัดตรวจตา",
      position: 22,
      doneAt: now,
      doneByUserId: fixture.osm.userId,
      doneNote: "ไปตรวจแล้ว",
    });
    const detail = await getProgramRoundDetail(fixture.owner.actor, fixture.relationshipId, fixture.programId, "1");
    expect(detail.status.steps.filter((step) => step.code === "CUSTOM").map((step) => [step.label, step.status])).toEqual([
      ["เดินรอบหมู่บ้าน", "TODO"],
      ["ลดน้ำหวาน", "TODO"],
      ["นัดตรวจตา", "DONE"],
    ]);
    expect(detail.status.steps.find((step) => step.planItemId === done.id)?.status).toBe("DONE");

    const rejected: Record<string, unknown>[] = [
      { customTitle: null },
      { customTitle: "  " },
      { customTitle: " เว้นวรรค " },
      { customTitle: "ก".repeat(121) },
      { stepCode: "ROUTINE", customTitle: "ตาราง" },
      { stepCode: "HEALTHY_PLAN", customTitle: null, doneAt: now, doneByUserId: fixture.osm.userId },
      { doneAt: now },
      { doneByUserId: fixture.osm.userId },
      { doneNote: "ยังไม่ได้ทำ" },
      { doneAt: now, doneByUserId: fixture.osm.userId, doneNote: " " },
      { removedAt: now },
      { origin: "GUIDELINE" },
      { addedByUserId: null },
      { position: 0 },
    ];
    for (const data of rejected) {
      await expect(planItem(fixture, 1, data)).rejects.toThrow();
    }
  });

  it("freezes the plan and the round row of a completed round and never deletes a round or plan item", async () => {
    const fixture = await createFixture("plan-frozen");
    await skipRestAndComplete(fixture, 1);
    const [roundOneItem] = await activePlan(fixture.programId, 1);
    const [roundTwoItem] = await activePlan(fixture.programId, 2);

    await expect(planItem(fixture, 1, {})).rejects.toThrow(/plan of a completed program round/u);
    await expect(
      prisma.patientProgramRoundPlanItem.update({ where: { id: roundOneItem?.id }, data: { position: 30 } }),
    ).rejects.toThrow(/plan of a completed program round/u);
    await expect(
      prisma.patientProgramRoundPlanItem.update({
        where: { id: roundOneItem?.id },
        data: { removedAt: new Date(), removedByUserId: fixture.osm.userId },
      }),
    ).rejects.toThrow(/plan of a completed program round/u);
    await expect(
      prisma.patientProgramRound.update({
        where: { patientProgramId_roundNumber: { patientProgramId: fixture.programId, roundNumber: 1 } },
        data: { openedAt: new Date() },
      }),
    ).rejects.toThrow(/completed program round cannot be changed/u);

    // The open round 2 plan is editable (FR-2), but nothing is ever hard-deleted outside the reset switch.
    await expect(
      prisma.patientProgramRoundPlanItem.update({ where: { id: roundTwoItem?.id }, data: { position: 30 } }),
    ).resolves.toMatchObject({ position: 30 });
    await expect(prisma.patientProgramRoundPlanItem.delete({ where: { id: roundTwoItem?.id } })).rejects.toThrow(
      /removed by marking them removed/u,
    );
    await expect(
      prisma.patientProgramRound.delete({
        where: { patientProgramId_roundNumber: { patientProgramId: fixture.programId, roundNumber: 2 } },
      }),
    ).rejects.toThrow(/cannot be removed/u);
  });

  it("numbers rounds 1-12 with GUIDELINE exactly for rounds 1-6 and requires an opened round for every round fact", async () => {
    const fixture = await createFixture("plan-range");
    const round = (roundNumber: number, origin: "GUIDELINE" | "EXTRA") =>
      prisma.patientProgramRound.create({
        data: {
          patientProgramId: fixture.programId,
          patientHospitalRelationshipId: fixture.relationshipId,
          roundNumber,
          origin,
          openedAt: new Date(),
          openedByUserId: fixture.osm.userId,
          submissionNonce: randomUUID(),
        },
        select: { roundNumber: true },
      });

    await expect(round(13, "EXTRA")).rejects.toThrow();
    await expect(round(0, "GUIDELINE")).rejects.toThrow();
    await expect(round(3, "EXTRA")).rejects.toThrow();
    await expect(round(7, "GUIDELINE")).rejects.toThrow();
    await expect(round(1, "GUIDELINE")).rejects.toMatchObject({ code: "P2002" });
    // FR-1b: round 7 opens only once round 6 is completed.
    await expect(round(7, "EXTRA")).rejects.toThrow(/previous round is completed/u);
    await openProgramRound(fixture.programId, 7);
    await expect(round(7, "EXTRA")).resolves.toEqual({ roundNumber: 7 });

    // Rounds 7-12 open with an empty plan; a tool there needs a plan item first.
    const tool = { patientProgramId: fixture.programId, roundNumber: 7, recordedByUserId: fixture.osm.userId };
    await expect(prisma.patientProgramServiceOneDreamCard.create({ data: tool })).rejects.toThrow(/does not list this tool/u);
    await planItem(fixture, 7, { stepCode: "DREAM_CARD", customTitle: null, position: 1 });
    await expect(prisma.patientProgramServiceOneDreamCard.create({ data: tool, select: { roundNumber: true } })).resolves.toEqual({
      roundNumber: 7,
    });

    const scope = { patientProgramId: fixture.programId, patientHospitalRelationshipId: fixture.relationshipId };
    await expect(
      prisma.patientProgramRoundStepSkip.create({
        data: { ...scope, roundNumber: 8, planItemId: randomUUID(), stepCode: "VITALS", reasonCode: "PATIENT_DECLINED", skippedByUserId: fixture.osm.userId },
      }),
    ).rejects.toThrow(/needs an active plan item/u);
    await expect(
      prisma.patientProgramRoundVitals.create({
        data: { ...scope, roundNumber: 7, serviceDate: new Date("2026-08-17"), weight: 70, recordedByUserId: fixture.osm.userId, submissionNonce: randomUUID() },
        select: { roundNumber: true },
      }),
    ).resolves.toEqual({ roundNumber: 7 });
  });

  it("seeds round 1 and each round after a completed one from the guideline for 0, 3 and 6 completions", async () => {
    const programs = [
      { id: randomUUID(), relationshipId: randomUUID(), creatorId: randomUUID(), completions: 0 },
      { id: randomUUID(), relationshipId: randomUUID(), creatorId: randomUUID(), completions: 3 },
      { id: randomUUID(), relationshipId: randomUUID(), creatorId: randomUUID(), completions: 6 },
    ];
    const startedAt = new Date("2026-08-01T03:00:00.000Z");
    const completedAt = (roundNumber: number) => new Date(Date.UTC(2026, 7, 1 + roundNumber * 7, 3));
    const completerId = randomUUID();
    const rollback = new Error("roll back the data step rehearsal");

    // Temporary tables shadow the real ones for this transaction only (as in the R2b migration test).
    await expect(
      prisma.$transaction(async (transaction) => {
        await transaction.$executeRaw`
          CREATE TEMPORARY TABLE "PatientProgram" (
            "id" UUID PRIMARY KEY, "patientHospitalRelationshipId" UUID NOT NULL,
            "startedAt" TIMESTAMPTZ(3) NOT NULL, "createdByUserId" UUID NOT NULL
          ) ON COMMIT DROP`;
        await transaction.$executeRaw`
          CREATE TEMPORARY TABLE "PatientProgramRoundCompletion" (
            "patientProgramId" UUID NOT NULL, "patientHospitalRelationshipId" UUID NOT NULL, "roundNumber" INTEGER NOT NULL,
            "completedAt" TIMESTAMPTZ(3) NOT NULL, "completedByUserId" UUID NOT NULL
          ) ON COMMIT DROP`;
        await transaction.$executeRaw`
          CREATE TEMPORARY TABLE "PatientProgramRound" (
            "id" UUID PRIMARY KEY, "patientProgramId" UUID NOT NULL, "patientHospitalRelationshipId" UUID NOT NULL,
            "roundNumber" INTEGER NOT NULL, "origin" "PatientProgramRoundOrigin" NOT NULL, "openedAt" TIMESTAMPTZ(3) NOT NULL,
            "openedByUserId" UUID NOT NULL, "submissionNonce" UUID NOT NULL UNIQUE, UNIQUE ("patientProgramId", "roundNumber")
          ) ON COMMIT DROP`;
        await transaction.$executeRaw`
          CREATE TEMPORARY TABLE "PatientProgramRoundPlanItem" (
            "id" UUID PRIMARY KEY, "patientProgramId" UUID NOT NULL, "patientHospitalRelationshipId" UUID NOT NULL,
            "roundNumber" INTEGER NOT NULL, "stepCode" "PatientProgramRoundStepCode" NOT NULL, "position" INTEGER NOT NULL,
            "origin" "PatientProgramRoundPlanItemOrigin" NOT NULL, "createdAt" TIMESTAMPTZ(3) NOT NULL
          ) ON COMMIT DROP`;

        for (const program of programs) {
          await transaction.$executeRaw`
            INSERT INTO "PatientProgram" ("id", "patientHospitalRelationshipId", "startedAt", "createdByUserId")
            VALUES (${program.id}::uuid, ${program.relationshipId}::uuid, ${startedAt}, ${program.creatorId}::uuid)`;
          for (let roundNumber = 1; roundNumber <= program.completions; roundNumber += 1) {
            await transaction.$executeRaw`
              INSERT INTO "PatientProgramRoundCompletion" ("patientProgramId", "patientHospitalRelationshipId", "roundNumber", "completedAt", "completedByUserId")
              VALUES (${program.id}::uuid, ${program.relationshipId}::uuid, ${roundNumber}, ${completedAt(roundNumber)}, ${completerId}::uuid)`;
          }
        }

        for (const statement of dataStepStatements) {
          await transaction.$executeRawUnsafe(statement);
        }

        const rounds = await transaction.$queryRaw<Array<{
          patientProgramId: string; roundNumber: number; origin: string; openedAt: Date; openedByUserId: string;
        }>>`
          SELECT "patientProgramId"::text AS "patientProgramId", "roundNumber", "origin"::text AS "origin", "openedAt", "openedByUserId"::text AS "openedByUserId"
          FROM "PatientProgramRound" ORDER BY "patientProgramId", "roundNumber"`;
        const items = await transaction.$queryRaw<Array<{
          patientProgramId: string; roundNumber: number; stepCode: string; position: number; origin: string; createdAt: Date;
        }>>`
          SELECT "patientProgramId"::text AS "patientProgramId", "roundNumber", "stepCode"::text AS "stepCode", "position", "origin"::text AS "origin", "createdAt"
          FROM "PatientProgramRoundPlanItem" ORDER BY "patientProgramId", "roundNumber", "position"`;

        for (const program of programs) {
          const expectedRounds = Array.from({ length: Math.min(program.completions + 1, 6) }, (_, index) => index + 1);
          const programRounds = rounds.filter((row) => row.patientProgramId === program.id);

          expect(programRounds.map((row) => row.roundNumber)).toEqual(expectedRounds);
          expect(programRounds.every((row) => row.origin === "GUIDELINE")).toBe(true);
          expect(programRounds[0]).toMatchObject({ openedAt: startedAt, openedByUserId: program.creatorId });
          for (const row of programRounds.slice(1)) {
            expect(row).toMatchObject({ openedAt: completedAt(row.roundNumber - 1), openedByUserId: completerId });
          }

          for (const roundNumber of expectedRounds) {
            const plan = items.filter((row) => row.patientProgramId === program.id && row.roundNumber === roundNumber);
            const openedAt = programRounds.find((row) => row.roundNumber === roundNumber)?.openedAt;

            // The data step seeded the guideline frozen at that migration (an applied migration is never edited).
            expect(plan.map((row) => [row.stepCode, row.position])).toEqual(
              planDrivenMigrationGuidelineCodes(roundNumber).map((code, index) => [code, index + 1]),
            );
            expect(plan.every((row) => row.origin === "GUIDELINE" && row.createdAt.getTime() === openedAt?.getTime())).toBe(true);
          }
        }

        throw rollback;
      }),
    ).rejects.toBe(rollback);
    expect(await prisma.patientProgramRound.count({ where: { patientProgramId: { in: programs.map((program) => program.id) } } })).toBe(0);
  });
});

describe("Round skips keyed by plan item, ledger range and round opening order (ADR-0022, FR-1b)", () => {
  const migrationSql = readFileSync(
    resolve(process.cwd(), "prisma/migrations/20261125100000_round_skips_by_plan_item/migration.sql"),
    "utf8",
  );
  const dataStep = migrationSql.slice(
    migrationSql.indexOf("-- BEGIN FR-1b data step"),
    migrationSql.indexOf("-- END FR-1b data step"),
  );
  // The trigger toggles around the UPDATE do not apply to the temporary tables of the rehearsal.
  const backfillStatements = [
    /DO \$\$[\s\S]*?\$\$;/u.exec(dataStep)?.[0] ?? "",
    /UPDATE "PatientProgramRoundStepSkip"[\s\S]*?;/u.exec(dataStep)?.[0] ?? "",
  ];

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

  function addPlanItem(fixture: Fixture, roundNumber: number, data: Record<string, unknown>) {
    return prisma.patientProgramRoundPlanItem.create({
      data: {
        patientProgramId: fixture.programId,
        patientHospitalRelationshipId: fixture.relationshipId,
        roundNumber,
        origin: "ADDED",
        addedByUserId: fixture.osm.userId,
        ...data,
      } as unknown as Prisma.PatientProgramRoundPlanItemUncheckedCreateInput,
      select: { id: true },
    });
  }

  function rawSkip(fixture: Fixture, data: { planItemId: string; roundNumber: number; stepCode: RoundStepCode }) {
    return prisma.patientProgramRoundStepSkip.create({
      data: {
        patientProgramId: fixture.programId,
        patientHospitalRelationshipId: fixture.relationshipId,
        reasonCode: "PATIENT_DECLINED",
        skippedByUserId: fixture.osm.userId,
        ...data,
      },
      select: { id: true },
    });
  }

  async function guidelineItemId(fixture: Fixture, roundNumber: number, stepCode: RoundStepCode): Promise<string> {
    const item = await prisma.patientProgramRoundPlanItem.findFirstOrThrow({
      where: { patientProgramId: fixture.programId, roundNumber, stepCode, removedAt: null },
      select: { id: true },
    });

    return item.id;
  }

  function removeItem(fixture: Fixture, id: string) {
    return prisma.patientProgramRoundPlanItem.update({
      where: { id },
      data: { removedAt: new Date(), removedByUserId: fixture.osm.userId },
      select: { id: true },
    });
  }

  it("links every existing skip to its round's item of the step and fails loudly without exactly one", async () => {
    expect(backfillStatements.every((statement) => statement.length > 0)).toBe(true);
    const programId = randomUUID();
    const rollback = new Error("roll back the backfill rehearsal");

    const rehearse = (items: readonly (readonly [number, string, boolean])[], skips: readonly (readonly [number, string])[]) =>
      prisma.$transaction(async (transaction) => {
        // Temporary tables shadow the real ones for this transaction only (as in the FR-1 data step test).
        await transaction.$executeRaw`
          CREATE TEMPORARY TABLE "PatientProgramRoundPlanItem" (
            "id" UUID PRIMARY KEY, "patientProgramId" UUID NOT NULL, "roundNumber" INTEGER NOT NULL,
            "stepCode" "PatientProgramRoundStepCode" NOT NULL, "removedAt" TIMESTAMPTZ(3)
          ) ON COMMIT DROP`;
        await transaction.$executeRaw`
          CREATE TEMPORARY TABLE "PatientProgramRoundStepSkip" (
            "id" UUID PRIMARY KEY, "patientProgramId" UUID NOT NULL, "roundNumber" INTEGER NOT NULL,
            "stepCode" "PatientProgramRoundStepCode" NOT NULL, "planItemId" UUID
          ) ON COMMIT DROP`;
        for (const [roundNumber, stepCode, removed] of items) {
          await transaction.$executeRaw`
            INSERT INTO "PatientProgramRoundPlanItem" ("id", "patientProgramId", "roundNumber", "stepCode", "removedAt")
            VALUES (gen_random_uuid(), ${programId}::uuid, ${roundNumber}, ${stepCode}::"PatientProgramRoundStepCode", ${removed ? new Date() : null})`;
        }
        for (const [roundNumber, stepCode] of skips) {
          await transaction.$executeRaw`
            INSERT INTO "PatientProgramRoundStepSkip" ("id", "patientProgramId", "roundNumber", "stepCode")
            VALUES (gen_random_uuid(), ${programId}::uuid, ${roundNumber}, ${stepCode}::"PatientProgramRoundStepCode")`;
        }

        for (const statement of backfillStatements) {
          await transaction.$executeRawUnsafe(statement);
        }

        const linked = await transaction.$queryRaw<Array<{ roundNumber: number; stepCode: string; itemRound: number | null; itemStep: string | null }>>`
          SELECT "skip"."roundNumber", "skip"."stepCode"::text AS "stepCode",
                 "item"."roundNumber" AS "itemRound", "item"."stepCode"::text AS "itemStep"
          FROM "PatientProgramRoundStepSkip" AS "skip"
          LEFT JOIN "PatientProgramRoundPlanItem" AS "item" ON "item"."id" = "skip"."planItemId"
          ORDER BY "skip"."roundNumber", "skip"."stepCode"::text`;
        expect(linked).toEqual(
          [...skips]
            .sort((left, right) => left[0] - right[0] || left[1].localeCompare(right[1]))
            .map(([roundNumber, stepCode]) => ({ roundNumber, stepCode, itemRound: roundNumber, itemStep: stepCode })),
        );

        throw rollback;
      });

    await expect(
      rehearse(
        [[1, "VITALS", false], [1, "PAM", false], [1, "PROMS", false], [2, "ROUTINE", false], [2, "VITALS", false]],
        [[1, "PAM"], [1, "PROMS"], [2, "ROUTINE"]],
      ),
    ).rejects.toBe(rollback);
    await expect(rehearse([[1, "VITALS", false]], [[1, "PAM"]])).rejects.toThrow(/do not match exactly one plan item/u);
    await expect(rehearse([[1, "PAM", true], [1, "PAM", false]], [[1, "PAM"]])).rejects.toThrow(
      /do not match exactly one plan item/u,
    );
  });

  it("lets two CUSTOM items of one round each hold their own skip through the skip service", async () => {
    const fixture = await createFixture("skip-custom");
    const walk = await addPlanItem(fixture, 1, { stepCode: "CUSTOM", customTitle: "เดินรอบหมู่บ้าน", position: 20 });
    const garden = await addPlanItem(fixture, 1, { stepCode: "CUSTOM", customTitle: "ทำสวน", position: 21 });
    const target = { patientProgramId: fixture.programId, roundNumber: 1 };
    const customStatuses = async () => {
      const detail = await getProgramRoundDetail(fixture.owner.actor, fixture.relationshipId, fixture.programId, "1");
      return detail.status.steps.filter((step) => step.code === "CUSTOM").map((step) => [step.planItemId, step.status]);
    };

    await expect(
      skipPlanItem(fixture.osm.actor, { ...target, planItemId: walk.id, reasonCode: "PATIENT_DECLINED" }),
    ).resolves.toMatchObject({ operation: "RECORDED" });
    expect(await customStatuses()).toEqual([[walk.id, "SKIPPED"], [garden.id, "TODO"]]);

    await expect(
      skipPlanItem(fixture.osm.actor, { ...target, planItemId: garden.id, reasonCode: "PATIENT_UNABLE" }),
    ).resolves.toMatchObject({ operation: "RECORDED" });
    expect(await customStatuses()).toEqual([[walk.id, "SKIPPED"], [garden.id, "SKIPPED"]]);

    await expect(unskipPlanItem(fixture.osm.actor, { ...target, planItemId: walk.id })).resolves.toMatchObject({
      operation: "RECORDED",
    });
    expect(await customStatuses()).toEqual([[walk.id, "TODO"], [garden.id, "SKIPPED"]]);

    // An item outside the round's plan is refused before anything is written.
    await expect(
      skipPlanItem(fixture.osm.actor, { ...target, planItemId: randomUUID(), reasonCode: "PATIENT_DECLINED" }),
    ).rejects.toBeInstanceOf(ValidationError);
    expect(await prisma.patientProgramRoundStepSkip.count({ where: { patientProgramId: fixture.programId } })).toBe(1);
  });

  it("rejects a skip of a removed item and the removal of a skipped item", async () => {
    const fixture = await createFixture("skip-removed");
    const routine = await guidelineItemId(fixture, 1, "ROUTINE");
    const habit = await guidelineItemId(fixture, 1, "MICRO_HABIT");

    await removeItem(fixture, routine);
    await expect(rawSkip(fixture, { planItemId: routine, roundNumber: 1, stepCode: "ROUTINE" })).rejects.toThrow(
      /needs an active plan item/u,
    );
    await expect(
      skipPlanItem(fixture.osm.actor, {
        patientProgramId: fixture.programId,
        roundNumber: 1,
        planItemId: routine,
        reasonCode: "PATIENT_DECLINED",
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    // The step added again starts without a skip and takes its own.
    const readded = await addPlanItem(fixture, 1, { stepCode: "ROUTINE", position: 20 });
    expect(await stepStatus(fixture, 1, "ROUTINE")).toBe("TODO");
    await rawSkip(fixture, { planItemId: readded.id, roundNumber: 1, stepCode: "ROUTINE" });
    expect(await stepStatus(fixture, 1, "ROUTINE")).toBe("SKIPPED");

    await rawSkip(fixture, { planItemId: habit, roundNumber: 1, stepCode: "MICRO_HABIT" });
    await expect(removeItem(fixture, habit)).rejects.toThrow(/unskipped before it is removed/u);
    await unskipPlanItem(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber: 1, planItemId: habit });
    await expect(removeItem(fixture, habit)).resolves.toEqual({ id: habit });
  });

  it("keeps a skip's step and round equal to its item's (composite foreign key)", async () => {
    const fixture = await createFixture("skip-fk");
    const routine = await guidelineItemId(fixture, 1, "ROUTINE");

    await expect(rawSkip(fixture, { planItemId: routine, roundNumber: 1, stepCode: "PAM" })).rejects.toMatchObject({ code: "P2003" });
    await openProgramRound(fixture.programId, 2);
    // G-D6: round 2 lists the micro-habit (not the routine) by the booklet guideline.
    const roundTwoRoutine = await guidelineItemId(fixture, 2, "MICRO_HABIT");
    // Round 1 is completed now; its item cannot carry a skip of the open round 2, nor another step's skip.
    await expect(rawSkip(fixture, { planItemId: routine, roundNumber: 2, stepCode: "ROUTINE" })).rejects.toMatchObject({
      code: "P2003",
    });
    await expect(rawSkip(fixture, { planItemId: roundTwoRoutine, roundNumber: 2, stepCode: "VITALS" })).rejects.toMatchObject({
      code: "P2003",
    });
    await expect(rawSkip(fixture, { planItemId: roundTwoRoutine, roundNumber: 2, stepCode: "MICRO_HABIT" })).resolves.toEqual({
      id: expect.any(String),
    });
    await expect(rawSkip(fixture, { planItemId: roundTwoRoutine, roundNumber: 2, stepCode: "MICRO_HABIT" })).rejects.toMatchObject({
      code: "P2002",
    });
  });

  it("accepts ledger rows in round 7 once it is opened and opens a round only after the one before it", async () => {
    const fixture = await createFixture("ledger-order");
    const scope = { patientProgramId: fixture.programId, patientHospitalRelationshipId: fixture.relationshipId };
    const round = (roundNumber: number) =>
      prisma.patientProgramRound.create({
        data: {
          ...scope,
          roundNumber,
          origin: roundNumber <= 6 ? "GUIDELINE" : "EXTRA",
          openedAt: new Date(),
          openedByUserId: fixture.osm.userId,
          submissionNonce: randomUUID(),
        },
        select: { roundNumber: true },
      });
    const ledger = (roundNumber: number) =>
      prisma.patientProgramRoundActivity.create({
        data: {
          ...scope,
          roundNumber,
          toolCode: "CONFIDENCE_RULER",
          source: "EXTRA",
          mode: "RECORDED",
          performedAt: new Date(),
          recordedByUserId: fixture.osm.userId,
          submissionNonce: randomUUID(),
        },
        select: { roundNumber: true },
      });

    // Round 1 always opens; a later round only once the round before it is completed.
    await clearProgramRoundCompletions([fixture.programId]);
    await expect(round(3)).rejects.toThrow(/previous round is completed/u);
    await expect(round(1)).resolves.toEqual({ roundNumber: 1 });
    await expect(round(2)).rejects.toThrow(/previous round is completed/u);

    await openProgramRound(fixture.programId, 7);
    await expect(round(8)).rejects.toThrow(/previous round is completed/u);
    await expect(round(7)).resolves.toEqual({ roundNumber: 7 });
    await expect(ledger(7)).resolves.toEqual({ roundNumber: 7 });
    await expect(ledger(13)).rejects.toThrow();
  });
});


describe("Patient self-recording in the current active round (FR-4)", () => {
  beforeAll(async () => { await prisma.$connect(); await clearDatabase(); });
  afterEach(clearDatabase);
  afterAll(async () => { await prisma.$disconnect(); });

  async function patientActor(fixture: Fixture): Promise<ActorContext> {
    const relationship = await prisma.patientHospitalRelationship.findUniqueOrThrow({ where: { id: fixture.relationshipId }, select: { patientProfile: { select: { personId: true } } } });
    const user = await prisma.user.update({ where: { personId: relationship.patientProfile.personId }, data: { status: UserStatus.ACTIVE }, select: { id: true, personId: true } });
    return { userId: user.id, personId: user.personId, roles: [Role.PATIENT], hospitalMemberships: [], osmHospitalRelationships: [] };
  }
  function request(fixture: Fixture, roundNumber = 1): { patientProgramId: string; roundNumber: number; submissionNonce: string } { return { patientProgramId: fixture.programId, roundNumber, submissionNonce: randomUUID() }; }
  /** G-D6: the booklet round 1 has no ruler; these tests add it to round 1's plan as staff do with "เพิ่มรายการ". */
  async function planRulerInRoundOne(fixture: Fixture): Promise<void> {
    await addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "CONFIDENCE_RULER" });
  }

  it("PP-1: opens ติดตาม, records an allowed item and sees it done on return, without another patient's or ended care", async () => {
    const fixture = await createFixture("pp1-self");
    const patient = await patientActor(fixture);
    const other = await createFixture("pp1-other");
    const ownProfile = await prisma.patientProfile.findUniqueOrThrow({ where: { personId: patient.personId } });
    const secondHospital = await createHospital("pp1-own-second");
    const secondOwn = await prisma.patientHospitalRelationship.create({ data: { patientProfileId: ownProfile.id, hospitalId: secondHospital.id } });
    await planRulerInRoundOne(fixture);
    const before = await getOwnServiceProgress(patient, { database: prisma });
    expect(before.map(({ relationshipId }) => relationshipId).sort()).toEqual([fixture.relationshipId, secondOwn.id].sort());
    expect(before.some(({ relationshipId }) => relationshipId === other.relationshipId)).toBe(false);
    const current = before.find(({ relationshipId }) => relationshipId === fixture.relationshipId);
    expect(current?.currentRound?.selfRecordableStepKeys).toContain("CONFIDENCE_RULER");
    await recordPatientProgramServiceOneConfidence(patient, { ...request(fixture), score: 8 });
    const servicesAfter = await getOwnServiceProgress(patient, { database: prisma });
    const after = servicesAfter.find(({ relationshipId }) => relationshipId === fixture.relationshipId);
    const ruler = after?.recordingRound?.status.steps.find(({ code }) => code === "CONFIDENCE_RULER");
    expect(after?.currentRound?.steps.find(({ planItemId }) => planItemId === ruler?.planItemId)).toMatchObject({ status: "DONE", evidence: { byPatient: true } });
    expect(after?.currentRound?.selfRecordableStepKeys).not.toContain("CONFIDENCE_RULER");
    expect(JSON.stringify(after)).not.toContain("completedByUser");
    await prisma.patientHospitalRelationship.update({ where: { id: fixture.relationshipId }, data: { endedAt: new Date(), endedByUserId: fixture.owner.userId, endReason: "PP-1 test" } });
    expect((await getOwnServiceProgress(patient, { database: prisma })).map(({ relationshipId }) => relationshipId)).toEqual([secondOwn.id]);
  }, 20_000);

  it("PATIENT-SERVICES-HUB: lists own Follow-ups by service round with the staff BR-04 score, and never another patient's", async () => {
    const fixture = await createFixture("hub-self");
    const patient = await patientActor(fixture);
    const other = await createFixture("hub-other");
    await skipRestAndComplete(fixture, 1);
    const plan = await createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId));
    await skipRestAndComplete(fixture, 2);
    const followup = await createFollowupForProgram(fixture.osm.actor, followupInput(fixture.programId, { sourceGoalPlanId: plan.goalPlanId, planAdjusted: false, hasObstacle: true }));

    const summaries = await listOwnFollowupSummaries(patient, fixture.relationshipId, { database: prisma });
    expect(summaries).toHaveLength(1);
    expect(summaries[0]).toMatchObject({ followupId: followup.followupId, roundNumber: 3, planAdjusted: false, hasObstacle: true });
    expect(summaries[0]?.serviceDate?.toISOString().slice(0, 10)).toBe("2026-08-20");
    // The fixture reports every plan activity at its target: the shared BR-04 function scores 100%.
    expect(summaries[0]?.achievement).toMatchObject({ ratePercent: 100, aboveThreshold: true });
    expect(summaries[0]?.achievement?.achievedDays).toBe(summaries[0]?.achievement?.targetDays);
    const detail = await getOwnPatientFollowupDetail(patient, fixture.relationshipId, followup.followupId, { database: prisma });
    expect(detail.achievement).toEqual(summaries[0]?.achievement);

    const [progress] = await getOwnServiceProgress(patient, { database: prisma });
    expect(progress?.currentRound).toMatchObject({ number: 3, followupRecorded: true });
    expect(progress?.rounds.slice(0, 2).every(({ state, completedAt }) => state === "COMPLETED" && completedAt instanceof Date)).toBe(true);

    await expectDenied(listOwnFollowupSummaries(patient, other.relationshipId, { database: prisma }));
    await expectDenied(listOwnFollowupSummaries(fixture.osm.actor, fixture.relationshipId, { database: prisma }));
  }, 20_000);

  it("FR-6: removes and re-adds in round 1, ends rounds 1-6 early, adds two CUSTOM items in round 7, then records Final and the extra-round report", async () => {
    const fixture = await createFixture("fr6-seven");
    const routine = await prisma.patientProgramRoundPlanItem.findFirstOrThrow({ where: { patientProgramId: fixture.programId, roundNumber: 1, stepCode: "ROUTINE", removedAt: null } });
    await removeRoundPlanItem(fixture.osm.actor, { ...request(fixture), planItemId: routine.id });
    const restored = await addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "ROUTINE" });
    expect(restored.planItemId).not.toBe(routine.id);
    for (let roundNumber = 1; roundNumber <= 6; roundNumber += 1) {
      const done = await addRoundPlanItem(fixture.osm.actor, { ...request(fixture, roundNumber), stepCode: "CUSTOM", customTitle: `ทำแล้วครั้งที่ ${roundNumber}` });
      await markCustomItemDone(fixture.osm.actor, { ...request(fixture, roundNumber), planItemId: done.planItemId });
      // D2: round 2 ends only with the Program's Goal Plan, which also answers its plan step.
      if (roundNumber === 2) await createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId));
      expect(await completePatientProgramRound(fixture.osm.actor, request(fixture, roundNumber))).toMatchObject({ done: roundNumber === 2 ? 2 : 1 });
    }
    expect(await prisma.patientProgramRoundStepSkip.findUniqueOrThrow({ where: { planItemId: restored.planItemId } })).toMatchObject({ reasonCode: "NOT_DONE_AT_CLOSE", skippedByUserId: fixture.osm.userId });
    await addProgramRound(fixture.osm.actor, { patientProgramId: fixture.programId, submissionNonce: randomUUID() });
    expect(await prisma.patientProgramRoundPlanItem.count({ where: { patientProgramId: fixture.programId, roundNumber: 7 } })).toBe(0);
    const first = await addRoundPlanItem(fixture.osm.actor, { ...request(fixture, 7), stepCode: "CUSTOM", customTitle: "ทำแล้ว" });
    await addRoundPlanItem(fixture.osm.actor, { ...request(fixture, 7), stepCode: "CUSTOM", customTitle: "ยังไม่ได้ทำ" });
    await markCustomItemDone(fixture.osm.actor, { ...request(fixture, 7), planItemId: first.planItemId });
    expect(await completePatientProgramRound(fixture.osm.actor, request(fixture, 7))).toMatchObject({ done: 1, skipped: 0, notDone: 1 });
    await createPatientFinalAssessment(fixture.osm.actor, { patientProgramId: fixture.programId, patientHospitalRelationshipId: fixture.relationshipId, serviceDate: "2026-08-21", confirmWarnings: true, weight: 70 });
    const detail = await getProgramReportingProjection(fixture.osm.actor, fixture.relationshipId, fixture.programId);
    const hospital = await getHospitalReportingDatasetForExport(fixture.owner.actor, { hospitalId: fixture.hospitalId });
    expect(detail.rounds).toHaveLength(7);
    expect(detail.rounds[6]).toMatchObject({ plannedItems: 2, doneItems: 1, notDoneAtCloseItems: 1 });
    expect(detail.extraRoundsCompleted).toBe(1);
    expect(hospital.programs[0].extraRoundsCompleted).toBe(1);
    expect(detail.finalAssessment.state).toBe("PRESENT");
    await expect(addProgramRound(fixture.osm.actor, { patientProgramId: fixture.programId, submissionNonce: randomUUID() })).rejects.toBeInstanceOf(RoundConflictError);
  }, 20_000);

  it("FR-6: the patient self-records vitals and ruler, the assigned OSM ends the round, and reports retain the patient provenance", async () => {
    const fixture = await createFixture("fr6-self");
    const patient = await patientActor(fixture);
    await planRulerInRoundOne(fixture);
    await recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId));
    await recordPatientProgramServiceOneConfidence(patient, { ...request(fixture), score: 8 });
    const before = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, fixture.programId, 1);
    expect(before.status.steps.filter((step) => ROUND_ITEM_CATALOG[step.code].patientRecordable && step.evidence?.byPatient).map((step) => step.code).sort()).toEqual(["CONFIDENCE_RULER", "VITALS"]);
    await completePatientProgramRound(fixture.osm.actor, request(fixture));
    const report = await getProgramReportingProjection(fixture.osm.actor, fixture.relationshipId, fixture.programId);
    // VITALS and the added ruler; G-D6: round 1 no longer lists the vitals-derived เส้นทางสุขภาพ.
    expect(report.rounds[0]).toMatchObject({ completed: true, doneItems: 2, patientRecordedItems: 2 });
    expect(report.rounds[0].notDoneAtCloseItems).toBe(report.rounds[0].plannedItems - 2);
    const hospital = await getHospitalReportingDatasetForExport(fixture.owner.actor, { hospitalId: fixture.hospitalId });
    expect(hospital.programs[0].rounds[0]).toMatchObject({ patientRecordedItems: 2, vitals: { weight: 74, bloodSugar: 118 } });
    expect((await prisma.patientProgramRoundVitals.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).recordedByUserId).toBe(patient.userId);
    await expect(recordPatientProgramServiceOneConfidence(patient, { ...request(fixture), score: 9 })).rejects.toBeInstanceOf(RoundConflictError);
  }, 15_000);

  it("FR-6: serializes a patient recording against staff completion without leaving unresolved plan items", async () => {
    const fixture = await createFixture("fr6-race");
    const patient = await patientActor(fixture);
    await planRulerInRoundOne(fixture);
    await recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId));
    const results = await Promise.allSettled([
      recordPatientProgramServiceOneConfidence(patient, { ...request(fixture), score: 8 }),
      completePatientProgramRound(fixture.osm.actor, request(fixture)),
    ]);
    expect(results[1].status).toBe("fulfilled");
    if (results[0].status === "rejected") expect(results[0].reason).toBeInstanceOf(RoundConflictError);
    const round = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, fixture.programId, 1);
    expect(round.status.state).toBe("COMPLETED");
    expect(round.status.steps.every((step) => step.status === "DONE" || step.status === "SKIPPED")).toBe(true);
    expect(round.status.steps.find((step) => step.code === "CONFIDENCE_RULER")?.status).toBe(results[0].status === "fulfilled" ? "DONE" : "SKIPPED");
  }, 15_000);

  it("records all twelve allowed items through the shared services and retains the patient as recorder", async () => {
    const fixture = await createFixture("fr4-all");
    const patient = await patientActor(fixture);
    await planRulerInRoundOne(fixture);
    await addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "DREAM_CARD" });
    const custom = await addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "CUSTOM", customTitle: "เดินรอบบ้าน" });
    await recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId));
    const profile = await prisma.patientHospitalProfile.findUnique({ where: { patientHospitalRelationshipId: fixture.relationshipId }, select: { version: true } });
    const name = { ...request(fixture), preferredName: "สมชาย", profileVersion: profile?.version ?? null };
    await recordPatientProgramRoundProfile(patient, name);
    await expect(recordPatientProgramRoundProfile(patient, name)).resolves.toMatchObject({ operation: "ALREADY_RECORDED" });
    for (const instrument of ["PAM", "PROMS"] as const) {
      const input = screeningInput(fixture.relationshipId, fixture.programId, instrument);
      const result = await submitScreening(patient, input);
      expect((await submitScreening(patient, input)).screeningAssessmentId).toBe(result.screeningAssessmentId);
      await expect(submitScreening(patient, { ...input, submissionNonce: randomUUID() })).rejects.toBeInstanceOf(ConflictError);
    }
    const ruler = { ...request(fixture), score: 6 };
    await recordPatientProgramServiceOneConfidence(patient, ruler);
    await expect(recordPatientProgramServiceOneConfidence(patient, ruler)).resolves.toMatchObject({ operation: "ALREADY_RECORDED" });
    await expect(recordPatientProgramServiceOneConfidence(patient, { ...ruler, score: 8 })).rejects.toBeInstanceOf(ConflictError);
    await recordPatientProgramServiceOneRoutine(patient, { ...request(fixture), ...routineTable() });
    await recordPatientProgramServiceOneFloatingChart(patient, { ...request(fixture), ...floatingChartScores, summary: "วันนี้สบายใจ" });
    await recordPatientProgramServiceOneDreamCard(patient, { ...request(fixture), ...dreamCard() });
    // G-D2/G-D3: the booklet tools of round 1 are patient-recordable.
    await recordPatientProgramServiceOneHealthChoice(patient, { ...request(fixture), ...healthChoice("UNDECIDED") });
    await recordPatientProgramServiceOneMicroHabit(patient, { ...request(fixture), ...microHabit() });
    // G-D13: การเปลี่ยนแปลงของฉัน too.
    await recordPatientProgramServiceOneMyChange(patient, { ...request(fixture), ...myChangeRoundOne() });
    await markCustomItemDone(patient, { ...request(fixture), planItemId: custom.planItemId, note: "เดินแล้ว" });
    expect((await prisma.patientProgramRoundVitals.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).recordedByUserId).toBe(patient.userId);
    expect(await prisma.screeningAssessment.count({ where: { patientProgramId: fixture.programId, conductedByUserId: patient.userId } })).toBe(2);
    expect(await prisma.patientProgramRoundActivity.count({ where: { patientProgramId: fixture.programId, recordedByUserId: patient.userId } })).toBe(10);
    expect((await prisma.patientProgramRoundPlanItem.findUniqueOrThrow({ where: { id: custom.planItemId } })).doneByUserId).toBe(patient.userId);
    const staffView = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, fixture.programId, 1);
    const patientSteps = staffView.status.steps.filter((step) => ROUND_ITEM_CATALOG[step.code].patientRecordable);
    expect(patientSteps).toHaveLength(12);
    expect(patientSteps.every((step) => step.evidence?.byPatient)).toBe(true);
    const ownView = await getOwnPatientProgramRounds(patient, fixture.relationshipId, fixture.programId);
    expect(ownView.rounds[0].canSelfRecord).toBe(true);
    expect(ownView.rounds[0].status.steps.every((step) => step.evidence?.byDisplayName == null)).toBe(true);
  }, 20_000);

  it("lets staff re-record before close without replaying a superseded patient request", async () => {
    const fixture = await createFixture("fr4-replace");
    const patient = await patientActor(fixture);
    await planRulerInRoundOne(fixture);
    const input = { ...request(fixture), score: 4, improvementPlan: "เดินทุกวัน" };
    await recordPatientProgramServiceOneConfidence(patient, input);
    await recordPatientProgramServiceOneConfidence(fixture.osm.actor, { ...input, submissionNonce: randomUUID(), score: 7 });
    await recordPatientProgramServiceOneConfidence(patient, input);
    expect(await prisma.patientProgramServiceOneConfidence.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).toMatchObject({ score: 7, recordedByUserId: fixture.osm.userId });
    const vitals = vitalsInput(fixture.programId);
    await recordPatientProgramRoundVitals(patient, vitals);
    await recordPatientProgramRoundVitals(fixture.osm.actor, { ...vitals, submissionNonce: randomUUID(), weight: 70 });
    await recordPatientProgramRoundVitals(patient, vitals);
    expect(await prisma.patientProgramRoundVitals.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).toMatchObject({ weight: 70, recordedByUserId: fixture.osm.userId });
    await completePatientProgramRound(fixture.osm.actor, request(fixture));
    await expect(recordPatientProgramServiceOneConfidence(patient, input)).rejects.toBeInstanceOf(RoundConflictError);
  });

  it("denies another patient, inactive programs, locked/completed rounds and removed plan items", async () => {
    const fixture = await createFixture("fr4-scope");
    const patient = await patientActor(fixture);
    const other = await createFixture("fr4-other");
    await expect(recordPatientProgramRoundVitals(patient, vitalsInput(other.programId))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId, { roundNumber: 2 }))).rejects.toBeInstanceOf(RoundConflictError);
    const item = await prisma.patientProgramRoundPlanItem.findFirstOrThrow({ where: { patientProgramId: fixture.programId, stepCode: "VITALS" } });
    await removeRoundPlanItem(fixture.osm.actor, { ...request(fixture), planItemId: item.id });
    await expect(recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId))).rejects.toBeInstanceOf(RoundConflictError);
    await prisma.patientProgram.update({ where: { id: fixture.programId }, data: { status: "COMPLETED", completedAt: new Date() } });
    await expect(recordPatientProgramServiceOneConfidence(patient, { ...request(fixture), score: 4 })).rejects.toBeInstanceOf(RoundConflictError);
  });

  it("never grants the patient plan, skip, undo, completion, add-round, review, Goal Plan or Final Assessment authority", async () => {
    const fixture = await createFixture("fr4-staff-only");
    const patient = await patientActor(fixture);
    const custom = await addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "CUSTOM", customTitle: "รายการ" });
    for (const operation of [
      () => addRoundPlanItem(patient, { ...request(fixture), stepCode: "CUSTOM", customTitle: "ห้าม" }),
      () => removeRoundPlanItem(patient, { ...request(fixture), planItemId: custom.planItemId }),
      () => unmarkCustomItemDone(patient, { ...request(fixture), planItemId: custom.planItemId }),
      () => skipPlanItem(patient, { patientProgramId: fixture.programId, roundNumber: 1, planItemId: custom.planItemId, reasonCode: "OTHER", note: "ห้าม" }),
      () => unskipPlanItem(patient, { patientProgramId: fixture.programId, roundNumber: 1, planItemId: custom.planItemId }),
      () => completePatientProgramRound(patient, request(fixture)),
      () => addProgramRound(patient, { patientProgramId: fixture.programId, submissionNonce: randomUUID() }),
      () => recordPatientProgramRoundReview(patient, reviewInput(fixture.programId, 1, "HEALTH_PATH")),
      () => createGoalPlanForProgram(patient, { patientProgramId: fixture.programId, submissionNonce: randomUUID(), ...oneMonthGoalPayload() }),
      () => createPatientFinalAssessment(patient, { patientProgramId: fixture.programId, patientHospitalRelationshipId: fixture.relationshipId, serviceDate: "2026-08-21", confirmWarnings: true, weight: 70 }),
    ]) await expectDenied(operation());
    for (const roles of [[Role.CAREGIVER], [Role.HOSPITAL], [Role.OSM]]) {
      const user = await createUser("fr4-denied");
      await prisma.userRole.createMany({ data: roles.map((role) => ({ userId: user.userId, role })) });
      const denied = { ...user, roles, hospitalMemberships: [], osmHospitalRelationships: [] };
      await expectDenied(recordPatientProgramRoundVitals(denied, vitalsInput(fixture.programId)));
    }
  }, 15_000);
  it("records moved screenings in round 2 and self-measured vitals and ruler in an added round 7", async () => {
    const fixture = await createFixture("fr4-moved");
    const patient = await patientActor(fixture);
    await planRulerInRoundOne(fixture);
    await skipPatientProgramRoundStep(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber: 1, stepCode: "PAM", reasonCode: "PATIENT_DECLINED" });
    await recordPatientProgramServiceOneConfidence(fixture.osm.actor, { ...request(fixture), score: 5 });
    await completePatientProgramRound(fixture.osm.actor, request(fixture));
    for (const instrument of ["PAM", "PROMS"] as const) {
      await addRoundPlanItem(fixture.osm.actor, { ...request(fixture, 2), stepCode: instrument });
      await submitScreening(patient, screeningInput(fixture.relationshipId, fixture.programId, instrument));
      expect(await prisma.patientProgramRoundActivity.findFirstOrThrow({ where: { patientProgramId: fixture.programId, toolCode: instrument } })).toMatchObject({ roundNumber: 2, recordedByUserId: patient.userId });
    }
    const closed = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, fixture.programId, 1);
    expect(closed.status.steps.find((step) => step.code === "PAM")).toMatchObject({ status: "SKIPPED", skip: { reasonCode: "PATIENT_DECLINED" } });
    expect(closed.status.steps.find((step) => step.code === "PROMS")).toMatchObject({ status: "SKIPPED", skip: { reasonCode: "NOT_DONE_AT_CLOSE" } });
    await openProgramRound(fixture.programId, 7);
    await addProgramRound(fixture.osm.actor, { patientProgramId: fixture.programId, submissionNonce: randomUUID() });
    for (const stepCode of ["VITALS", "CONFIDENCE_RULER"] as const) await addRoundPlanItem(fixture.osm.actor, { ...request(fixture, 7), stepCode });
    await recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId, { roundNumber: 7 }));
    await recordPatientProgramServiceOneConfidence(patient, { ...request(fixture, 7), score: 8 });
    const view = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, fixture.programId, 7);
    expect(view.vitals).toMatchObject({ byPatient: true, heightCm: 162 });
    expect(view.status.steps.every((step) => step.status === "DONE" && step.evidence?.byPatient)).toBe(true);
    await completePatientProgramRound(fixture.osm.actor, request(fixture, 7));
    await expect(recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId, { roundNumber: 7 }))).rejects.toBeInstanceOf(RoundConflictError);
  }, 15_000);

  it("rechecks the registered patient role, active account and own active relationship from the database", async () => {
    const fixture = await createFixture("fr4-revoked");
    const patient = await patientActor(fixture);
    await prisma.userRole.deleteMany({ where: { userId: patient.userId, role: Role.PATIENT } });
    await expect(recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId))).rejects.toBeInstanceOf(ForbiddenError);
    await prisma.userRole.create({ data: { userId: patient.userId, role: Role.PATIENT } });
    await prisma.user.update({ where: { id: patient.userId }, data: { status: UserStatus.SUSPENDED } });
    await expect(recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId))).rejects.toBeInstanceOf(ForbiddenError);
    await prisma.user.update({ where: { id: patient.userId }, data: { status: UserStatus.ACTIVE } });
    await expect(recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId, { preferredName: "ห้ามเขียนนอกขั้นตอน", profileVersion: null }))).rejects.toBeInstanceOf(ForbiddenError);
    await prisma.patientHospitalRelationship.update({ where: { id: fixture.relationshipId }, data: { endedAt: new Date(), endedByUserId: fixture.owner.userId, endReason: "สิ้นสุดการดูแล" } });
    await expect(recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId))).rejects.toBeInstanceOf(ForbiddenError);
    expect(await prisma.patientProgramRoundVitals.count({ where: { patientProgramId: fixture.programId } })).toBe(0);
  });

  it("FR-7: rejects a patient re-record over staff vitals and tools and writes nothing", async () => {
    const fixture = await createFixture("fr7-staff-rows");
    const patient = await patientActor(fixture);
    await planRulerInRoundOne(fixture);
    await addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "DREAM_CARD" });
    await recordPatientProgramRoundVitals(fixture.osm.actor, vitalsInput(fixture.programId, { waistCircumference: undefined, bloodSugar: undefined }));
    await recordPatientProgramServiceOneConfidence(fixture.osm.actor, { ...request(fixture), score: 5, improvementPlan: "เดินทุกวัน" });
    await recordPatientProgramServiceOneRoutine(fixture.osm.actor, { ...request(fixture), ...routineTable() });
    await recordPatientProgramServiceOneFloatingChart(fixture.osm.actor, { ...request(fixture), ...floatingChartScores, summary: "เจ้าหน้าที่บันทึก" });
    await recordPatientProgramServiceOneDreamCard(fixture.osm.actor, { ...request(fixture), ...dreamCard() });
    const where = { where: { patientProgramId: fixture.programId } };
    const snapshot = async () => ({
      vitals: await prisma.patientProgramRoundVitals.findFirstOrThrow(where),
      confidence: await prisma.patientProgramServiceOneConfidence.findFirstOrThrow(where),
      routine: await prisma.patientProgramServiceOneRoutine.findFirstOrThrow({ ...where, include: { entries: true } }),
      chart: await prisma.patientProgramServiceOneFloatingChart.findFirstOrThrow(where),
      dream: await prisma.patientProgramServiceOneDreamCard.findFirstOrThrow(where),
      ledger: await prisma.patientProgramRoundActivity.findMany({ ...where, orderBy: { id: "asc" } }),
      audits: await prisma.auditEvent.count({ where: { metadata: { path: ["patientProgramId"], equals: fixture.programId } } }),
    });
    const before = await snapshot();
    // The staff partial vitals row is not DONE, so the patient view keeps the item but offers no form.
    const own = await getOwnPatientProgramRounds(patient, fixture.relationshipId, fixture.programId);
    expect(own.rounds[0].status.steps.find((step) => step.code === "VITALS")?.status).toBe("TODO");
    expect([...own.rounds[0].staffRecordedSteps].sort()).toEqual(["CONFIDENCE_RULER", "DREAM_CARD", "FLOATING_CHART", "ROUTINE", "VITALS"]);
    for (const attempt of [
      () => recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId, { waistCircumference: 80, bloodSugar: 100 })),
      () => recordPatientProgramServiceOneConfidence(patient, { ...request(fixture), score: 9 }),
      () => recordPatientProgramServiceOneRoutine(patient, { ...request(fixture), ...routineTable() }),
      () => recordPatientProgramServiceOneFloatingChart(patient, { ...request(fixture), ...floatingChartScores, summary: "ผู้ป่วยบันทึกทับ" }),
      () => recordPatientProgramServiceOneDreamCard(patient, { ...request(fixture), ...dreamCard(), dream: "ผู้ป่วยบันทึกทับ" }),
    ]) {
      await expect(attempt()).rejects.toMatchObject({ name: "RoundConflictError", message: "เจ้าหน้าที่/อสม. บันทึกรายการนี้แล้ว" });
    }
    expect(await snapshot()).toEqual(before);
    expect(before.vitals).toMatchObject({ recordedByUserId: fixture.osm.userId, waistCircumference: null, bloodSugar: null });
  }, 20_000);

  it("FR-7: a patient re-record of their own vitals keeps the values it did not supply", async () => {
    const fixture = await createFixture("fr7-own");
    const patient = await patientActor(fixture);
    await recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId));
    await recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId, { weight: 73, waistCircumference: undefined, bloodSugar: undefined }));
    expect(await prisma.patientProgramRoundVitals.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).toMatchObject({
      weight: 73, heightCm: 162, waistCircumference: 92, systolicBloodPressure: 130, diastolicBloodPressure: 85, bloodSugar: 118, recordedByUserId: patient.userId,
    });
  });

  it("FR-7: staff re-recording a patient vitals row replaces the full set, takes provenance and is audited", async () => {
    const fixture = await createFixture("fr7-replace");
    const patient = await patientActor(fixture);
    await recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId));
    const result = await recordPatientProgramRoundVitals(fixture.osm.actor, vitalsInput(fixture.programId, { weight: 70, waistCircumference: undefined, bloodSugar: undefined }));
    expect(await prisma.patientProgramRoundVitals.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).toMatchObject({
      weight: 70, heightCm: 162, waistCircumference: null, systolicBloodPressure: 130, diastolicBloodPressure: 85, bloodSugar: null, recordedByUserId: fixture.osm.userId,
    });
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { action: "patient_program_round.vitals_recorded", resourceId: result.roundVitalsId, actorUserId: fixture.osm.userId } });
    expect(audit.metadata).toMatchObject({ reRecorded: true, replacedPatientRecord: true });
    const staffView = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, fixture.programId, 1);
    expect(staffView.vitals).toMatchObject({ byPatient: false, weight: 70, bloodSugar: null });
  });

  it("FR-7: receipt lookups ignore an unrelated audit event that carries the same submissionNonce key", async () => {
    const fixture = await createFixture("fr7-receipt");
    const patient = await patientActor(fixture);
    const nonce = randomUUID();
    await prisma.auditEvent.create({ data: { actorUserId: fixture.osm.userId, action: "patient_program.unrelated", resourceType: "Unrelated", resourceId: fixture.programId, metadata: { submissionNonce: nonce, requestHash: "unrelated" } } });
    const added = await addRoundPlanItem(fixture.osm.actor, { patientProgramId: fixture.programId, roundNumber: 1, submissionNonce: nonce, stepCode: "CUSTOM", customTitle: "เดินรอบบ้าน" });
    expect(added).toMatchObject({ operation: "RECORDED" });
    expect(await prisma.patientProgramRoundPlanItem.findUniqueOrThrow({ where: { id: added.planItemId } })).toMatchObject({ customTitle: "เดินรอบบ้าน" });
    await addRoundPlanItem(fixture.osm.actor, { ...request(fixture), stepCode: "CONFIDENCE_RULER" });
    const recordingNonce = randomUUID();
    await prisma.auditEvent.create({ data: { actorUserId: patient.userId, action: "patient_program.unrelated", resourceType: "Unrelated", resourceId: fixture.programId, metadata: { submissionNonce: recordingNonce, requestHash: "unrelated" } } });
    await expect(recordPatientProgramServiceOneConfidence(patient, { patientProgramId: fixture.programId, roundNumber: 1, submissionNonce: recordingNonce, score: 6 })).resolves.toMatchObject({ operation: "RECORDED" });
  });

  it("FR-7b: refuses patient round 3 vitals once the round's staff Follow-up holds measurements and writes nothing", async () => {
    const fixture = await createFixture("fr7b-followup");
    const patient = await patientActor(fixture);
    await openRoundWithGoalPlan(fixture, 3);
    await createFollowupForProgram(fixture.osm.actor, followupInput(fixture.programId));
    const counts = async () => ({
      vitals: await prisma.patientProgramRoundVitals.count({ where: { patientProgramId: fixture.programId } }),
      ledger: await prisma.patientProgramRoundActivity.count({ where: { patientProgramId: fixture.programId } }),
      receipts: await prisma.auditEvent.count({ where: { action: "patient_program_round.recording_request", actorUserId: patient.userId } }),
    });
    const before = await counts();
    const own = await getOwnPatientProgramRounds(patient, fixture.relationshipId, fixture.programId);
    expect(own.rounds.find((round) => round.roundNumber === 3)?.staffRecordedSteps).toContain("VITALS");
    await expect(recordPatientProgramRoundVitals(patient, vitalsInput(fixture.programId, { roundNumber: 3, serviceDate: "2026-08-21" })))
      .rejects.toMatchObject({ name: "RoundConflictError", message: "เจ้าหน้าที่/อสม. บันทึกรายการนี้แล้ว" });
    expect(await counts()).toEqual({ ...before, vitals: 0 });
    const staffView = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, fixture.programId, 3);
    expect(staffView.vitals).toMatchObject({ source: "FOLLOWUP", weight: 72, bloodSugar: 105 });
  }, 15_000);

  it("FR-7b: allows patient vitals when the Follow-up holds no measurement, and a later staff Follow-up is shown", async () => {
    const empty = await createFixture("fr7b-empty");
    const emptyPatient = await patientActor(empty);
    await openRoundWithGoalPlan(empty, 3);
    await createFollowupForProgram(empty.osm.actor, followupInput(empty.programId, { weight: null, bloodSugar: null }));
    await expect(recordPatientProgramRoundVitals(emptyPatient, vitalsInput(empty.programId, { roundNumber: 3, serviceDate: "2026-08-21" })))
      .resolves.toMatchObject({ operation: "RECORDED" });

    const later = await createFixture("fr7b-later");
    const laterPatient = await patientActor(later);
    await openRoundWithGoalPlan(later, 3);
    await recordPatientProgramRoundVitals(laterPatient, vitalsInput(later.programId, { roundNumber: 3, serviceDate: "2026-08-19" }));
    await createFollowupForProgram(later.osm.actor, followupInput(later.programId));
    const staffView = await getProgramRoundDetail(later.osm.actor, later.relationshipId, later.programId, 3);
    expect(staffView.vitals).toMatchObject({ source: "FOLLOWUP", byPatient: false, weight: 72, bloodSugar: 105 });
    await expect(recordPatientProgramRoundVitals(laterPatient, vitalsInput(later.programId, { roundNumber: 3, serviceDate: "2026-08-19", weight: 71 })))
      .rejects.toMatchObject({ name: "RoundConflictError" });
  }, 20_000);

  it("FR-7/AS-1: every receipt lookup is served by AuditEvent_round_plan_submission_nonce_key", async () => {
    for (const query of [roundPlanReceiptQuery(randomUUID()), roundRecordingReceiptQuery(randomUUID()), roundAchieveScoreReceiptQuery(randomUUID())]) {
      const plan = await prisma.$transaction(async (transaction) => {
        // Tiny test tables favour a sequential scan; disabling it shows whether the index can serve the query.
        await transaction.$executeRaw`SET LOCAL enable_seqscan = off`;
        return transaction.$queryRaw<{ "QUERY PLAN": string }[]>(Prisma.sql`EXPLAIN ${query}`);
      });
      const text = plan.map((row) => row["QUERY PLAN"]).join("\n");
      // A key lookup, not a scan of every receipt (Prisma's JSON-path filter only reaches the index predicate).
      // The planner may pick a plain or a bitmap index scan depending on table statistics; both use the key.
      expect(text).toMatch(/(Bitmap )?Index Scan (using|on) "AuditEvent_round_plan_submission_nonce_key"/);
      expect(text).toContain("Index Cond: ((metadata ->> 'submissionNonce'::text)");
    }
  });
});

describe("Staff-entered round Achieve score (AS-1)", () => {
  beforeAll(async () => { await prisma.$connect(); await clearDatabase(); });
  afterEach(clearDatabase);
  afterAll(async () => { await prisma.$disconnect(); });

  async function createMember(hospitalId: string): Promise<ActorContext & { userId: string }> {
    const { userId, personId } = await createUser("member");
    await prisma.userRole.create({ data: { userId, role: Role.HOSPITAL } });
    await prisma.hospitalMembership.create({
      data: { userId, hospitalId, membershipType: MembershipType.MEMBER, status: MembershipStatus.ACTIVE },
    });
    return {
      userId,
      personId,
      roles: [Role.HOSPITAL],
      hospitalMemberships: [
        { hospitalId, membershipType: MembershipType.MEMBER, profession: null, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE },
      ],
      osmHospitalRelationships: [],
    };
  }

  async function ownPatientActor(fixture: Fixture): Promise<ActorContext> {
    const relationship = await prisma.patientHospitalRelationship.findUniqueOrThrow({ where: { id: fixture.relationshipId }, select: { patientProfile: { select: { personId: true } } } });
    const user = await prisma.user.update({ where: { personId: relationship.patientProfile.personId }, data: { status: UserStatus.ACTIVE }, select: { id: true, personId: true } });
    return { userId: user.id, personId: user.personId, roles: [Role.PATIENT], hospitalMemberships: [], osmHospitalRelationships: [] };
  }

  function scoreInput(fixture: Fixture, roundNumber: number, score: number | null, submissionNonce = randomUUID()) {
    return { patientProgramId: fixture.programId, roundNumber, score, submissionNonce };
  }

  async function storedScore(fixture: Fixture, roundNumber: number): Promise<number | null | undefined> {
    const row = await prisma.patientProgramRoundAchieveScore.findUnique({
      where: { patientProgramId_roundNumber: { patientProgramId: fixture.programId, roundNumber } },
      select: { score: true },
    });
    return row ? (row.score?.toNumber() ?? null) : undefined;
  }

  async function scoreAudits(fixture: Fixture) {
    const events = await prisma.auditEvent.findMany({
      where: { action: "patient_program_round.achieve_score_recorded" },
      orderBy: { createdAt: "asc" },
      select: { actorUserId: true, metadata: true },
    });
    return events.filter((event) => (event.metadata as { patientProgramId?: string } | null)?.patientProgramId === fixture.programId);
  }

  it("lets OWNER and MEMBER record, correct and clear a score on an open and a completed round, audited with old/new", async () => {
    const fixture = await createFixture("as1-record");
    const member = await createMember(fixture.hospitalId);

    await expect(recordRoundAchieveScore(fixture.owner.actor, scoreInput(fixture, 1, 72.5))).resolves.toMatchObject({ operation: "RECORDED", score: 72.5 });
    await expect(recordRoundAchieveScore(member, scoreInput(fixture, 1, 80))).resolves.toMatchObject({ operation: "RECORDED" });
    expect(await storedScore(fixture, 1)).toBe(80);
    await expect(recordRoundAchieveScore(member, scoreInput(fixture, 1, null))).resolves.toMatchObject({ operation: "RECORDED", score: null });
    expect(await storedScore(fixture, 1)).toBeNull();

    // AS-D1: the score is often judged at the next visit, so a completed round stays recordable.
    await skipRestAndComplete(fixture, 1);
    await expect(recordRoundAchieveScore(fixture.owner.actor, scoreInput(fixture, 1, 64.3))).resolves.toMatchObject({ operation: "RECORDED" });
    expect(await storedScore(fixture, 1)).toBe(64.3);
    await expect(recordRoundAchieveScore(member, scoreInput(fixture, 2, 50))).resolves.toMatchObject({ operation: "RECORDED" });
    await expectSequenced(recordRoundAchieveScore(member, scoreInput(fixture, 3, 50)));

    const audits = await scoreAudits(fixture);
    expect(audits.map(({ metadata }) => {
      const value = metadata as { roundNumber: number; previousScore: number | null; score: number | null };
      return [value.roundNumber, value.previousScore, value.score];
    })).toEqual([[1, null, 72.5], [1, 72.5, 80], [1, 80, null], [1, null, 64.3], [2, null, 50]]);
    expect(audits[1]?.actorUserId).toBe(member.userId);

    // The staff detail shows the score; the assigned OSM and the patient's own view never carry it.
    const staffDetail = await getProgramRoundDetail(fixture.owner.actor, fixture.relationshipId, fixture.programId, "1");
    expect(staffDetail.achieveScore).toEqual({ score: 64.3, editable: true, computedRatePercent: null });
    const osmDetail = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, fixture.programId, "1");
    expect(osmDetail.achieveScore).toBeNull();
    const own = await getOwnPatientProgramRounds(await ownPatientActor(fixture), fixture.relationshipId, fixture.programId);
    expect(own.rounds.every((round) => round.achieveScore === null)).toBe(true);

    // Reports: the staff score is part of the round report.
    const dataset = await getHospitalReportingDatasetForExport(fixture.owner.actor, { hospitalId: fixture.hospitalId });
    const row = dataset.programs.find((program) => program.patientProgramId === fixture.programId);
    expect(row?.rounds.find((round) => round.roundNumber === 1)).toMatchObject({ achieveScore: 64.3, followup: null });
    expect(row?.rounds.find((round) => round.roundNumber === 2)).toMatchObject({ achieveScore: 50 });
  });

  it("is idempotent by nonce and never reapplies an older request after a correction", async () => {
    const fixture = await createFixture("as1-nonce");
    const first = scoreInput(fixture, 1, 60);

    await recordRoundAchieveScore(fixture.owner.actor, first);
    await expect(recordRoundAchieveScore(fixture.owner.actor, first)).resolves.toMatchObject({ operation: "ALREADY_RECORDED" });
    await recordRoundAchieveScore(fixture.owner.actor, scoreInput(fixture, 1, 75));
    await expect(recordRoundAchieveScore(fixture.owner.actor, first)).resolves.toMatchObject({ operation: "ALREADY_RECORDED" });
    expect(await storedScore(fixture, 1)).toBe(75);
    await expect(recordRoundAchieveScore(fixture.owner.actor, { ...first, score: 61 })).rejects.toBeInstanceOf(RoundConflictError);
    const member = await createMember(fixture.hospitalId);
    await expect(recordRoundAchieveScore(member, first)).rejects.toBeInstanceOf(RoundConflictError);

    // An unchanged value is receipted too, so its retry cannot undo a later correction.
    const unchanged = scoreInput(fixture, 1, 75);
    await expect(recordRoundAchieveScore(fixture.owner.actor, unchanged)).resolves.toMatchObject({ operation: "ALREADY_RECORDED" });
    await recordRoundAchieveScore(fixture.owner.actor, scoreInput(fixture, 1, 90));
    await expect(recordRoundAchieveScore(fixture.owner.actor, unchanged)).resolves.toMatchObject({ operation: "ALREADY_RECORDED" });
    expect(await storedScore(fixture, 1)).toBe(90);
    expect(await scoreAudits(fixture)).toHaveLength(4);
  });

  it("forbids the assigned OSM, the patient, a caregiver, network read and another hospital", async () => {
    const fixture = await createFixture("as1-denied");
    const parent = await createHospital("as1-parent");
    const parentOwner = await createOwner(parent.id);
    await prisma.hospitalServiceAreaEligibility.createMany({ data: [
      { hospitalId: parent.id, kind: "PARENT", verifiedAt: new Date() },
      { hospitalId: fixture.hospitalId, kind: "CHILD", verifiedAt: new Date() },
    ] });
    await prisma.hospitalServiceArea.create({ data: { parentHospitalId: parent.id, childHospitalId: fixture.hospitalId, createdByUserId: parentOwner.userId } });
    const outsideOwner = await createOwner((await createHospital("as1-outside")).id);
    const caregiver = await createUser("as1-caregiver");
    await prisma.userRole.create({ data: { userId: caregiver.userId, role: Role.CAREGIVER } });
    const denied: ActorContext[] = [
      fixture.osm.actor,
      await ownPatientActor(fixture),
      { ...caregiver, roles: [Role.CAREGIVER], hospitalMemberships: [], osmHospitalRelationships: [] },
      parentOwner.actor,
      outsideOwner.actor,
    ];

    for (const actor of denied) {
      await expectDenied(recordRoundAchieveScore(actor, scoreInput(fixture, 1, 50)));
    }
    expect(await prisma.patientProgramRoundAchieveScore.count()).toBe(0);
    expect(await scoreAudits(fixture)).toHaveLength(0);
  });

  it("enforces the 0-100 range, an opened round, a fixed round and no deletion in the database", async () => {
    const fixture = await createFixture("as1-shape");
    for (const score of [100.1, -1, 12.34]) {
      await expect(recordRoundAchieveScore(fixture.owner.actor, scoreInput(fixture, 1, score))).rejects.toBeInstanceOf(ValidationError);
    }
    const row = (score: number, roundNumber = 1) => ({
      patientProgramId: fixture.programId,
      patientHospitalRelationshipId: fixture.relationshipId,
      roundNumber,
      score,
      recordedByUserId: fixture.owner.userId,
      recordedAt: new Date(),
      submissionNonce: randomUUID(),
    });
    await expect(prisma.patientProgramRoundAchieveScore.create({ data: row(100.1) })).rejects.toThrow();
    await expect(prisma.patientProgramRoundAchieveScore.create({ data: row(-1) })).rejects.toThrow();
    // Round 2 is not opened yet (composite foreign key to PatientProgramRound).
    await expect(prisma.patientProgramRoundAchieveScore.create({ data: row(50, 2) })).rejects.toThrow();
    await prisma.patientProgramRoundAchieveScore.create({ data: row(100) });
    await expect(prisma.patientProgramRoundAchieveScore.deleteMany({ where: { patientProgramId: fixture.programId } })).rejects.toThrow();
    await skipRestAndComplete(fixture, 1);
    await expect(prisma.patientProgramRoundAchieveScore.updateMany({ where: { patientProgramId: fixture.programId }, data: { roundNumber: 2 } })).rejects.toThrow();
  });
});

describe("Booklet guideline records (G-D2..G-D5, PostgreSQL)", () => {
  beforeAll(async () => { await prisma.$connect(); await clearDatabase(); });
  afterEach(clearDatabase);
  afterAll(async () => { await prisma.$disconnect(); });

  async function patientActor(fixture: Fixture): Promise<ActorContext> {
    const relationship = await prisma.patientHospitalRelationship.findUniqueOrThrow({ where: { id: fixture.relationshipId }, select: { patientProfile: { select: { personId: true } } } });
    const user = await prisma.user.update({ where: { personId: relationship.patientProfile.personId }, data: { status: UserStatus.ACTIVE }, select: { id: true, personId: true } });
    return { userId: user.id, personId: user.personId, roles: [Role.PATIENT], hospitalMemberships: [], osmHospitalRelationships: [] };
  }
  const scope = (fixture: Fixture, roundNumber: number) => ({ patientProgramId: fixture.programId, roundNumber });
  const nonce = (fixture: Fixture, roundNumber: number) => ({ ...scope(fixture, roundNumber), submissionNonce: randomUUID() });

  it("opens rounds 1-4 with the booklet lists (G-D6)", async () => {
    const fixture = await createFixture("booklet-plans");
    await openProgramRound(fixture.programId, 4);
    const plan = async (roundNumber: number) => (await prisma.patientProgramRoundPlanItem.findMany({
      where: { patientProgramId: fixture.programId, roundNumber, removedAt: null }, orderBy: { position: "asc" }, select: { stepCode: true },
    })).map((item) => item.stepCode);

    expect(await plan(1)).toEqual(["VITALS", "KNOW_SELF", "PAM", "PROMS", "FLOATING_CHART", "ROUTINE", "HEALTH_CHOICE", "MICRO_HABIT", "MY_CHANGE"]);
    expect(await plan(2)).toEqual(["VITALS", "HEALTH_PLAN_REVIEW", "CONFIDENCE_RULER", "MICRO_HABIT", "HEALTHY_PLAN"]);
    expect(await plan(3)).toEqual(["VITALS", "HEALTH_PLAN_REVIEW", "CONFIDENCE_RULER", "DREAM_CARD", "MICRO_HABIT"]);
    expect(await plan(4)).toEqual(["VITALS", "HEALTH_PLAN_REVIEW", "FLOATING_CHART", "ROUTINE", "MICRO_HABIT", "HEALTH_CHOICE", "HEALTHY_PLAN"]);
  });

  it("refuses a result in a round whose plan lacks the item, in the service and in the database trigger", async () => {
    const fixture = await createFixture("booklet-trigger");
    await skipRestAndComplete(fixture, 1);
    // Round 2 does not list ทางเลือกสุขภาพ.
    await expect(recordPatientProgramServiceOneHealthChoice(fixture.osm.actor, { ...scope(fixture, 2), ...healthChoice() }))
      .rejects.toThrow(new RoundConflictError("รายการนี้ไม่อยู่ในแผนของครั้งที่ 2"));
    const row = { patientProgramId: fixture.programId, roundNumber: 2, recordedByUserId: fixture.osm.userId };
    await expect(prisma.patientProgramServiceOneHealthChoice.create({ data: { ...row, choice: "A" } })).rejects.toThrow(/does not list this tool/u);
    // A removed item refuses the micro-habit too.
    const habit = await prisma.patientProgramRoundPlanItem.findFirstOrThrow({ where: { patientProgramId: fixture.programId, roundNumber: 2, stepCode: "MICRO_HABIT" }, select: { id: true } });
    await removeRoundPlanItem(fixture.osm.actor, { ...nonce(fixture, 2), planItemId: habit.id });
    await expect(prisma.patientProgramServiceOneMicroHabit.create({ data: { ...row, goal: "เดิน", targetDate: new Date("2026-12-31") } })).rejects.toThrow(/does not list this tool/u);
    await expect(recordPatientProgramServiceOneMicroHabit(fixture.osm.actor, { ...scope(fixture, 2), ...microHabit() })).rejects.toBeInstanceOf(RoundConflictError);
  });

  it("keeps one result per round and freezes it once the round is completed", async () => {
    const fixture = await createFixture("booklet-frozen");
    const first = await recordPatientProgramServiceOneHealthChoice(fixture.osm.actor, { ...scope(fixture, 1), ...healthChoice("A") });
    await expect(recordPatientProgramServiceOneHealthChoice(fixture.osm.actor, { ...scope(fixture, 1), ...healthChoice("A") })).resolves.toMatchObject({ operation: "ALREADY_RECORDED", recordId: first.recordId });
    await expect(recordPatientProgramServiceOneHealthChoice(fixture.osm.actor, { ...scope(fixture, 1), ...healthChoice("C") })).rejects.toBeInstanceOf(ConflictError);
    await expect(prisma.patientProgramServiceOneHealthChoice.create({
      data: { patientProgramId: fixture.programId, roundNumber: 1, recordedByUserId: fixture.osm.userId, choice: "B" },
    })).rejects.toMatchObject({ code: "P2002" });
    await recordPatientProgramServiceOneMicroHabit(fixture.osm.actor, { ...scope(fixture, 1), ...microHabit() });
    await completePatientProgramRound(fixture.osm.actor, completion(fixture.programId, 1));

    // A re-record (new request) of a completed round is refused and changes nothing.
    await expectSequenced(recordPatientProgramServiceOneHealthChoice(fixture.osm.actor, { ...nonce(fixture, 1), ...healthChoice("C") }));
    await expectSequenced(recordPatientProgramServiceOneMicroHabit(fixture.osm.actor, { ...nonce(fixture, 1), ...microHabit("เปลี่ยน") }));
    expect(await prisma.patientProgramServiceOneHealthChoice.findMany({ where: { patientProgramId: fixture.programId }, select: { roundNumber: true, choice: true } }))
      .toEqual([{ roundNumber: 1, choice: "A" }]);
    expect((await prisma.patientProgramServiceOneMicroHabit.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).goal).toBe("ตื่นมาแกว่งแขน 15 นาที");
  });

  it("enforces the booklet value guards in the database", async () => {
    const fixture = await createFixture("booklet-checks");
    const row = { patientProgramId: fixture.programId, roundNumber: 1, recordedByUserId: fixture.osm.userId };
    await expect(prisma.patientProgramServiceOneHealthChoice.create({ data: { ...row, choice: "A", importantNow: "  " } })).rejects.toThrow();
    await expect(prisma.patientProgramServiceOneMicroHabit.create({ data: { ...row, goal: " เดิน ", targetDate: new Date("2026-12-31") } })).rejects.toThrow();
    await expect(prisma.$executeRaw`INSERT INTO "PatientProgramServiceOneHealthChoice" ("id", "patientProgramId", "roundNumber", "recordedByUserId", "choice") VALUES (gen_random_uuid(), ${fixture.programId}::uuid, 1, ${fixture.osm.userId}::uuid, 'D')`).rejects.toThrow();
  });

  it("accepts the plan review in round 2 only (CHECK) and answers round 2 ทบทวนแผนสุขภาพ with it (G-D4)", async () => {
    const fixture = await createFixture("booklet-review");
    await skipRestAndComplete(fixture, 1);
    expect(await stepStatus(fixture, 2, "HEALTH_PLAN_REVIEW")).toBe("TODO");
    await recordPatientProgramServiceOnePlanReview(fixture.osm.actor, { ...scope(fixture, 2), ...planReview(true) });
    expect(await stepStatus(fixture, 2, "HEALTH_PLAN_REVIEW")).toBe("DONE");
    expect(await prisma.patientProgramRoundActivity.findFirstOrThrow({ where: { patientProgramId: fixture.programId, toolCode: "HEALTH_PLAN_REVIEW" } }))
      .toMatchObject({ roundNumber: 2, source: "PLANNED", linkedRecordType: "SERVICE_ONE_PLAN_REVIEW" });

    // The CHECK refuses every other round, even one whose plan lists ทบทวนแผนสุขภาพ.
    await skipRestAndComplete(fixture, 2);
    await expect(prisma.patientProgramServiceOnePlanReview.create({
      data: { patientProgramId: fixture.programId, roundNumber: 3, recordedByUserId: fixture.osm.userId, followedPlan: true, whatHappened: "ทำได้", planAdjusted: false },
    })).rejects.toThrow(/PatientProgramServiceOnePlanReview_round_check/u);
    await expect(recordPatientProgramServiceOnePlanReview(fixture.osm.actor, { ...scope(fixture, 3), ...planReview() })).rejects.toBeInstanceOf(ValidationError);
  });

  it("D2/G-D5: round 2 cannot end without a Goal Plan, even with its review recorded", async () => {
    const fixture = await createFixture("booklet-goal-plan");
    await skipRestAndComplete(fixture, 1);
    await recordPatientProgramServiceOnePlanReview(fixture.osm.actor, { ...scope(fixture, 2), ...planReview(false) });
    await expect(completePatientProgramRound(fixture.osm.actor, completion(fixture.programId, 2)))
      .rejects.toMatchObject({ name: "RoundConflictError", message: ROUND_GOAL_PLAN_REQUIRED_MESSAGE });
    await createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId));
    expect(await stepStatus(fixture, 2, "HEALTHY_PLAN")).toBe("DONE");
    await expect(completePatientProgramRound(fixture.osm.actor, completion(fixture.programId, 2))).resolves.toMatchObject({ operation: "RECORDED" });
  });

  it("lets staff, the assigned อสม. and the patient in their own open round record the two tools; the review is staff only", async () => {
    const fixture = await createFixture("booklet-auth");
    const patient = await patientActor(fixture);
    await recordPatientProgramServiceOneHealthChoice(patient, { ...nonce(fixture, 1), ...healthChoice("UNDECIDED") });
    await recordPatientProgramServiceOneMicroHabit(fixture.owner.actor, { ...scope(fixture, 1), ...microHabit() });
    expect(await prisma.patientProgramServiceOneHealthChoice.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).toMatchObject({ recordedByUserId: patient.userId, choice: "UNDECIDED" });
    // FR-7: the patient cannot write over the staff micro-habit.
    await expect(recordPatientProgramServiceOneMicroHabit(patient, { ...nonce(fixture, 1), ...microHabit("ผู้ป่วยทับ") }))
      .rejects.toMatchObject({ name: "RoundConflictError", message: "เจ้าหน้าที่/อสม. บันทึกรายการนี้แล้ว" });

    await skipRestAndComplete(fixture, 1);
    const caregiver = await createUser("booklet-caregiver");
    await prisma.userRole.create({ data: { userId: caregiver.userId, role: Role.CAREGIVER } });
    const parent = await createHospital("booklet-parent");
    const parentOwner = await createOwner(parent.id);
    await prisma.hospitalServiceAreaEligibility.createMany({ data: [
      { hospitalId: parent.id, kind: "PARENT", verifiedAt: new Date() },
      { hospitalId: fixture.hospitalId, kind: "CHILD", verifiedAt: new Date() },
    ] });
    await prisma.hospitalServiceArea.create({ data: { parentHospitalId: parent.id, childHospitalId: fixture.hospitalId, createdByUserId: parentOwner.userId } });
    const unassigned = await createOsm(fixture.hospitalId);
    for (const denied of [patient, { ...caregiver, roles: [Role.CAREGIVER], hospitalMemberships: [], osmHospitalRelationships: [] }, parentOwner.actor, unassigned.actor]) {
      await expectDenied(recordPatientProgramServiceOnePlanReview(denied, { ...nonce(fixture, 2), ...planReview() }));
    }
    // Network (Parent) and unassigned อสม. are read-only for the tools too.
    for (const denied of [parentOwner.actor, unassigned.actor]) {
      await expectDenied(recordPatientProgramServiceOneMicroHabit(denied, { ...scope(fixture, 2), ...microHabit() }));
    }
    expect(await prisma.patientProgramServiceOnePlanReview.count({ where: { patientProgramId: fixture.programId } })).toBe(0);
    await recordPatientProgramServiceOnePlanReview(fixture.osm.actor, { ...scope(fixture, 2), ...planReview() });
    expect(await prisma.patientProgramServiceOnePlanReview.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).toMatchObject({ recordedByUserId: fixture.osm.userId, roundNumber: 2 });
  }, 20_000);
});

describe("Booklet 1-month and 3-month Goal Plans (G-D10/G-D11, PostgreSQL)", () => {
  beforeAll(async () => { await prisma.$connect(); await clearDatabase(); });
  afterEach(clearDatabase);
  afterAll(async () => { await prisma.$disconnect(); });

  const horizonOf = async (goalPlanId: string) =>
    (await prisma.patientGoalPlan.findUniqueOrThrow({ where: { id: goalPlanId }, select: { planHorizon: true } })).planHorizon;

  it("saves the round-2 and round-3 plans as ONE_MONTH and a round-4 adjusted plan as THREE_MONTH through the service", async () => {
    const fixture = await createFixture("horizon-rounds");
    await openProgramRound(fixture.programId, 2);
    // The client never chooses the horizon: a 3-month payload in round 2 is refused.
    await expect(createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId, bookletGoalPayload())))
      .rejects.toBeInstanceOf(ValidationError);
    const first = await createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId));
    expect(await horizonOf(first.goalPlanId)).toBe("ONE_MONTH");

    await openProgramRound(fixture.programId, 3);
    const roundThree = await createFollowupForProgram(fixture.osm.actor, followupInput(fixture.programId, { planAdjusted: true }));
    const revised = await createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId, {
      sourceFollowupId: roundThree.followupId,
      booklet: oneMonthPlan({ other: { planText: "นอนก่อนสี่ทุ่ม", startDate: "2026-09-01" } }),
    }));
    expect(await prisma.patientGoalPlan.findUniqueOrThrow({ where: { id: revised.goalPlanId }, select: { planHorizon: true, otherPlanText: true, otherStartDate: true, goalWeightLossKg: true } }))
      .toEqual({ planHorizon: "ONE_MONTH", otherPlanText: "นอนก่อนสี่ทุ่ม", otherStartDate: new Date("2026-09-01T00:00:00.000Z"), goalWeightLossKg: null });

    await openProgramRound(fixture.programId, 4);
    const roundFour = await createFollowupForProgram(fixture.osm.actor, followupInput(fixture.programId, { planAdjusted: true }));
    await expect(createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId, { sourceFollowupId: roundFour.followupId })))
      .rejects.toBeInstanceOf(ValidationError);
    const threeMonth = await createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId, {
      ...bookletGoalPayload(),
      sourceFollowupId: roundFour.followupId,
    }));
    expect(await horizonOf(threeMonth.goalPlanId)).toBe("THREE_MONTH");
  }, 20_000);

  it("computes the round-3 Follow-up rate against a 1-month plan with food and exercise items", async () => {
    const fixture = await createFixture("horizon-rate");
    await openRoundWithGoalPlan(fixture, 3);
    const followup = await createFollowupForProgram(fixture.osm.actor, followupInput(fixture.programId, {
      activityProgress: [
        { goalActivityCode: "stop_sweet", status: "DONE", achievedDays: 4 },
        { goalActivityCode: "cardio", status: "PARTIAL", achievedDays: 1 },
      ],
    }));

    await expect(getFollowupDetailForProgram(fixture.osm.actor, fixture.programId, followup.followupId)).resolves.toMatchObject({
      achievement: { achievedDays: 5, targetDays: 7, ratePercent: 71 },
    });
  });

  it("enforces the horizon columns in the database", async () => {
    const fixture = await createFixture("horizon-checks");
    await openProgramRound(fixture.programId, 2);
    const plan = await createGoalPlanForProgram(fixture.osm.actor, goalInput(fixture.programId));
    const update = (data: Record<string, unknown>) => prisma.patientGoalPlan.update({ where: { id: plan.goalPlanId }, data });

    await expect(update({ goalWeightLossKg: 3 })).rejects.toThrow(/PatientGoalPlan_horizon_check/u);
    await expect(update({ problemsAfterOneMonth: "ลืมกินยา" })).rejects.toThrow(/PatientGoalPlan_horizon_check/u);
    await expect(update({ otherStartDate: new Date("2026-09-01") })).rejects.toThrow(/PatientGoalPlan_other_check/u);
    await expect(update({ otherPlanText: " นอน " })).rejects.toThrow(/PatientGoalPlan_other_check/u);
    await expect(update({ otherPlanText: "นอนก่อนสี่ทุ่ม", otherStartDate: new Date("2026-09-01") })).resolves.toMatchObject({ otherPlanText: "นอนก่อนสี่ทุ่ม" });
    await expect(update({ planHorizon: "THREE_MONTH" })).rejects.toThrow(/PatientGoalPlan_horizon_check/u);
    // Plans made before G-D10 default to the 3-month form.
    expect((await prisma.$queryRaw<{ column_default: string }[]>`SELECT column_default FROM information_schema.columns WHERE table_name = 'PatientGoalPlan' AND column_name = 'planHorizon'`)[0]?.column_default)
      .toMatch(/THREE_MONTH/u);
  });
});

describe("การเปลี่ยนแปลงของฉัน (G-D13, PostgreSQL)", () => {
  beforeAll(async () => { await prisma.$connect(); await clearDatabase(); });
  afterEach(clearDatabase);
  afterAll(async () => { await prisma.$disconnect(); });

  async function patientActor(fixture: Fixture): Promise<ActorContext> {
    const relationship = await prisma.patientHospitalRelationship.findUniqueOrThrow({ where: { id: fixture.relationshipId }, select: { patientProfile: { select: { personId: true } } } });
    const user = await prisma.user.update({ where: { personId: relationship.patientProfile.personId }, data: { status: UserStatus.ACTIVE }, select: { id: true, personId: true } });
    return { userId: user.id, personId: user.personId, roles: [Role.PATIENT], hospitalMemberships: [], osmHospitalRelationships: [] };
  }
  const scope = (fixture: Fixture, roundNumber: number) => ({ patientProgramId: fixture.programId, roundNumber });
  const nonce = (fixture: Fixture, roundNumber: number) => ({ ...scope(fixture, roundNumber), submissionNonce: randomUUID() });
  const plan = async (fixture: Fixture, roundNumber: number) => (await prisma.patientProgramRoundPlanItem.findMany({
    where: { patientProgramId: fixture.programId, roundNumber, removedAt: null }, orderBy: { position: "asc" }, select: { stepCode: true },
  })).map((item) => item.stepCode);

  it("opens round 5 with the booklet list and records rounds 1 and 5 as one journey", async () => {
    const fixture = await createFixture("my-change-journey");
    const first = await recordPatientProgramServiceOneMyChange(fixture.osm.actor, { ...scope(fixture, 1), ...myChangeRoundOne() });
    expect(await stepStatus(fixture, 1, "MY_CHANGE")).toBe("DONE");
    expect(await prisma.patientProgramRoundActivity.findFirstOrThrow({ where: { patientProgramId: fixture.programId, toolCode: "MY_CHANGE" } }))
      .toMatchObject({ roundNumber: 1, source: "PLANNED", linkedRecordType: "SERVICE_ONE_MY_CHANGE", linkedRecordId: first.recordId });

    await openRoundWithGoalPlan(fixture, 5);
    expect(await plan(fixture, 5)).toEqual(["VITALS", "HEALTH_PLAN_REVIEW", "ROUTINE", "MY_CHANGE"]);
    await recordPatientProgramServiceOneMyChange(fixture.osm.actor, { ...scope(fixture, 5), ...myChangeRoundFive() });
    expect(await stepStatus(fixture, 5, "MY_CHANGE")).toBe("DONE");

    const detail = await getProgramRoundDetail(fixture.owner.actor, fixture.relationshipId, fixture.programId, "5");
    expect(detail.serviceOne.myChange).toMatchObject({
      recorded: true,
      currentText: null,
      threeMonthsLaterText: "รอบเอวลดลง น้ำหนักลดลง",
      roundOne: { currentText: "เหนื่อยง่าย ปวดเข่า", futureText: "เดินแล้วไม่เจ็บเข่า" },
    });

    // The booklet's "ถ่ายรูปแล้วแปะ" is the evidence photo (G-D9).
    const photo = await prisma.patientEvidenceArtifact.create({
      data: { patientHospitalRelationshipId: fixture.relationshipId, storageObjectKey: `r2/${randomUUID()}.jpg`, mediaType: "image/jpeg", byteSize: 1024, contentSha256: "b".repeat(64), createdByUserId: fixture.osm.userId },
      select: { id: true },
    });
    await associatePatientProgramServiceOneArtifact(fixture.osm.actor, { ...scope(fixture, 5), activity: "MY_CHANGE", patientEvidenceArtifactId: photo.id });
    expect(await prisma.patientProgramServiceOneArtifactAssociation.findFirstOrThrow({ where: { patientEvidenceArtifactId: photo.id }, select: { myChangeId: true } }))
      .toEqual({ myChangeId: (await prisma.patientProgramServiceOneMyChange.findFirstOrThrow({ where: { patientProgramId: fixture.programId, roundNumber: 5 } })).id });
  }, 20_000);

  it("is offered in rounds 1 and 5 only and needs its plan item (service and trigger)", async () => {
    const fixture = await createFixture("my-change-rounds");
    const item = await prisma.patientProgramRoundPlanItem.findFirstOrThrow({ where: { patientProgramId: fixture.programId, roundNumber: 1, stepCode: "MY_CHANGE" }, select: { id: true } });
    await removeRoundPlanItem(fixture.osm.actor, { ...nonce(fixture, 1), planItemId: item.id });
    await expect(recordPatientProgramServiceOneMyChange(fixture.osm.actor, { ...scope(fixture, 1), ...myChangeRoundOne() })).rejects.toBeInstanceOf(RoundConflictError);
    await expect(prisma.patientProgramServiceOneMyChange.create({
      data: { patientProgramId: fixture.programId, roundNumber: 1, recordedByUserId: fixture.osm.userId, currentText: "เหนื่อยง่าย", futureText: "เดินได้" },
    })).rejects.toThrow(/does not list this tool/u);

    await skipRestAndComplete(fixture, 1);
    await expect(addRoundPlanItem(fixture.osm.actor, { ...nonce(fixture, 2), stepCode: "MY_CHANGE" }))
      .rejects.toThrow(new RoundConflictError("การเปลี่ยนแปลงของฉันบันทึกได้ในครั้งที่ 1 และ 5"));
    await expect(recordPatientProgramServiceOneMyChange(fixture.osm.actor, { ...scope(fixture, 2), ...myChangeRoundOne() })).rejects.toBeInstanceOf(ValidationError);
  });

  it("enforces the round and its texts in the database", async () => {
    const fixture = await createFixture("my-change-checks");
    const row = { patientProgramId: fixture.programId, recordedByUserId: fixture.osm.userId };
    await expect(prisma.patientProgramServiceOneMyChange.create({ data: { ...row, roundNumber: 1, currentText: "เหนื่อยง่าย" } }))
      .rejects.toThrow(/PatientProgramServiceOneMyChange_round_fields_check/u);
    await expect(prisma.patientProgramServiceOneMyChange.create({ data: { ...row, roundNumber: 1, currentText: "เหนื่อยง่าย", futureText: "เดินได้", threeMonthsLaterText: "ลดลง" } }))
      .rejects.toThrow(/PatientProgramServiceOneMyChange_round_fields_check/u);
    await expect(prisma.patientProgramServiceOneMyChange.create({ data: { ...row, roundNumber: 1, currentText: " เหนื่อยง่าย ", futureText: "เดินได้" } }))
      .rejects.toThrow(/PatientProgramServiceOneMyChange_text_check/u);

    // A round outside 1 and 5 is refused even when its plan lists the item.
    await skipRestAndComplete(fixture, 1);
    await skipRestAndComplete(fixture, 2);
    const round = await prisma.patientProgramRound.findFirstOrThrow({ where: { patientProgramId: fixture.programId, roundNumber: 3 }, select: { patientHospitalRelationshipId: true } });
    await prisma.patientProgramRoundPlanItem.create({
      data: { patientProgramId: fixture.programId, patientHospitalRelationshipId: round.patientHospitalRelationshipId, roundNumber: 3, stepCode: "MY_CHANGE", position: 99, origin: "ADDED", addedByUserId: fixture.osm.userId },
    });
    await expect(prisma.patientProgramServiceOneMyChange.create({ data: { ...row, roundNumber: 3, threeMonthsLaterText: "ลดลง" } }))
      .rejects.toThrow(/PatientProgramServiceOneMyChange_round_check/u);
  });

  it("keeps one result per round and freezes it once the round is completed", async () => {
    const fixture = await createFixture("my-change-frozen");
    const first = await recordPatientProgramServiceOneMyChange(fixture.osm.actor, { ...scope(fixture, 1), ...myChangeRoundOne() });
    await expect(recordPatientProgramServiceOneMyChange(fixture.osm.actor, { ...scope(fixture, 1), ...myChangeRoundOne() }))
      .resolves.toMatchObject({ operation: "ALREADY_RECORDED", recordId: first.recordId });
    await expect(recordPatientProgramServiceOneMyChange(fixture.osm.actor, { ...scope(fixture, 1), ...myChangeRoundOne("ต่างออกไป") }))
      .rejects.toBeInstanceOf(ConflictError);
    await expect(prisma.patientProgramServiceOneMyChange.create({
      data: { patientProgramId: fixture.programId, roundNumber: 1, recordedByUserId: fixture.osm.userId, currentText: "ก", futureText: "ข" },
    })).rejects.toMatchObject({ code: "P2002" });

    await completePatientProgramRound(fixture.osm.actor, completion(fixture.programId, 1));
    await expectSequenced(recordPatientProgramServiceOneMyChange(fixture.osm.actor, { ...nonce(fixture, 1), ...myChangeRoundOne("แก้หลังจบ") }));
    expect((await prisma.patientProgramServiceOneMyChange.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).currentText).toBe("เหนื่อยง่าย ปวดเข่า");
  });

  it("lets staff, the assigned อสม. and the patient in their own open round record it; others are denied", async () => {
    const fixture = await createFixture("my-change-auth");
    const patient = await patientActor(fixture);
    await recordPatientProgramServiceOneMyChange(patient, { ...nonce(fixture, 1), ...myChangeRoundOne() });
    expect(await prisma.patientProgramServiceOneMyChange.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).toMatchObject({ recordedByUserId: patient.userId });
    // Staff may record over the patient's entry with a new request.
    await recordPatientProgramServiceOneMyChange(fixture.owner.actor, { ...nonce(fixture, 1), ...myChangeRoundOne("เจ้าหน้าที่บันทึก") });
    // FR-7: the patient cannot write over the staff entry.
    await expect(recordPatientProgramServiceOneMyChange(patient, { ...nonce(fixture, 1), ...myChangeRoundOne("ผู้ป่วยทับ") }))
      .rejects.toMatchObject({ name: "RoundConflictError", message: "เจ้าหน้าที่/อสม. บันทึกรายการนี้แล้ว" });

    const parent = await createHospital("my-change-parent");
    const parentOwner = await createOwner(parent.id);
    await prisma.hospitalServiceAreaEligibility.createMany({ data: [
      { hospitalId: parent.id, kind: "PARENT", verifiedAt: new Date() },
      { hospitalId: fixture.hospitalId, kind: "CHILD", verifiedAt: new Date() },
    ] });
    await prisma.hospitalServiceArea.create({ data: { parentHospitalId: parent.id, childHospitalId: fixture.hospitalId, createdByUserId: parentOwner.userId } });
    const unassigned = await createOsm(fixture.hospitalId);
    for (const denied of [parentOwner.actor, unassigned.actor]) {
      await expectDenied(recordPatientProgramServiceOneMyChange(denied, { ...nonce(fixture, 1), ...myChangeRoundOne("ไม่มีสิทธิ์") }));
    }
    expect((await prisma.patientProgramServiceOneMyChange.findFirstOrThrow({ where: { patientProgramId: fixture.programId } })).currentText).toBe("เจ้าหน้าที่บันทึก");
  }, 20_000);
});

describe("Confirm an unlikely service date before the save (PostgreSQL)", () => {
  const dependencies = { now: () => new Date("2026-12-25T05:00:00.000Z") };
  const bothWarnings = [
    { code: "BEFORE_PREVIOUS_ROUND", serviceDate: "2025-12-25", previousServiceDate: "2026-12-10", previousRoundNumber: 1 },
    { code: "OLDER_THAN_30_DAYS", daysAgo: 365 },
  ];

  beforeAll(async () => { await prisma.$connect(); await clearDatabase(); });
  afterEach(clearDatabase);
  afterAll(async () => { await prisma.$disconnect(); });

  async function warningsOf(save: Promise<unknown>): Promise<unknown> {
    const error: unknown = await save.then(() => null, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(ConfirmationRequiredError);
    return error instanceof ConfirmationRequiredError ? error.warnings : null;
  }

  /** Every row a save could leave behind; audit events hold the round receipts too. */
  async function written(): Promise<readonly number[]> {
    return Promise.all([
      prisma.patientProgramRoundVitals.count(),
      prisma.patientFollowup.count(),
      prisma.patientFinalAssessment.count(),
      prisma.auditEvent.count(),
    ]);
  }

  async function confirmedAudits(action: string): Promise<unknown[]> {
    const events = await prisma.auditEvent.findMany({ where: { action }, select: { metadata: true } });
    return events.flatMap(({ metadata }) =>
      metadata && typeof metadata === "object" && "confirmedWarnings" in metadata ? [metadata.confirmedWarnings] : []);
  }

  async function fixtureWithRoundOne(label: string, serviceDate = "2026-12-10"): Promise<Fixture> {
    const fixture = await createFixture(label);
    await recordPatientProgramRoundVitals(
      fixture.osm.actor, { ...vitalsInput(fixture.programId, { serviceDate }), confirmWarnings: undefined }, dependencies);
    await skipRestAndComplete(fixture, 1);
    return fixture;
  }

  it("vitals: a warning writes nothing, the confirmed attempt with the same nonce saves once and is replayed", async () => {
    const fixture = await fixtureWithRoundOne("confirm-vitals");
    const { confirmWarnings: _confirmed, ...input } = vitalsInput(fixture.programId, { roundNumber: 2, serviceDate: "2025-12-25" });
    void _confirmed;
    const before = await written();

    expect(await warningsOf(recordPatientProgramRoundVitals(fixture.osm.actor, input, dependencies))).toEqual(bothWarnings);
    expect(await written()).toEqual(before);

    const saved = await recordPatientProgramRoundVitals(fixture.osm.actor, { ...input, confirmWarnings: true }, dependencies);
    expect(saved.operation).toBe("RECORDED");
    // The confirmation is not part of the identity: a replay with or without it finds the first result.
    for (const replay of [{ ...input, confirmWarnings: true }, input]) {
      expect(await recordPatientProgramRoundVitals(fixture.osm.actor, replay, dependencies))
        .toMatchObject({ operation: "ALREADY_RECORDED", roundVitalsId: saved.roundVitalsId });
    }
    expect(await prisma.patientProgramRoundVitals.count({ where: { roundNumber: 2 } })).toBe(1);
    expect(await confirmedAudits("patient_program_round.vitals_recorded")).toEqual(["BEFORE_PREVIOUS_ROUND,OLDER_THAN_30_DAYS"]);
  });

  it("vitals: refusals win over the confirmation step", async () => {
    const fixture = await createFixture("confirm-refusals");
    const old = { serviceDate: "2025-12-25", confirmWarnings: undefined };
    const save = (overrides: Record<string, unknown>) =>
      recordPatientProgramRoundVitals(fixture.osm.actor, vitalsInput(fixture.programId, { ...old, ...overrides }), dependencies);

    await expect(save({ serviceDate: "2026-12-26", confirmWarnings: true })).rejects.toMatchObject({ name: "ValidationError" });
    await expect(save({ roundNumber: 2 })).rejects.toBeInstanceOf(RoundConflictError);
    // A stale profile version is refused before the user is asked about the date.
    await expect(save({ preferredName: "ลุงชาย", profileVersion: 9 })).rejects.toBeInstanceOf(RoundConflictError);
    const stranger = await createOsm(fixture.hospitalId);
    await expectDenied(recordPatientProgramRoundVitals(stranger.actor, vitalsInput(fixture.programId, old), dependencies));
    expect(await prisma.patientProgramRoundVitals.count()).toBe(0);
  });

  it("vitals recorded again: the stored date never warns, a changed one does", async () => {
    const fixture = await createFixture("confirm-again");
    const old = vitalsInput(fixture.programId, { serviceDate: "2025-12-25", bloodSugar: null });
    await recordPatientProgramRoundVitals(fixture.osm.actor, old, dependencies);
    const again = (overrides: Record<string, unknown>) =>
      recordPatientProgramRoundVitals(
        fixture.osm.actor, { ...old, submissionNonce: randomUUID(), confirmWarnings: undefined, ...overrides }, dependencies);

    await expect(again({ bloodSugar: 110 })).resolves.toMatchObject({ operation: "RECORDED" }); // supplement
    await expect(again({ weight: 75 })).resolves.toMatchObject({ operation: "RECORDED" }); // new value
    expect(await warningsOf(again({ serviceDate: "2025-12-24" }))).toEqual([{ code: "OLDER_THAN_30_DAYS", daysAgo: 366 }]);
    await expect(again({ serviceDate: "2026-12-20" })).resolves.toMatchObject({ operation: "RECORDED" });
  });

  it("Follow-up: compares with all lower rounds, and the next round compares with its date", async () => {
    const fixture = await fixtureWithRoundOne("confirm-followup");
    await skipRestAndComplete(fixture, 2); // no service date
    const input = followupInput(fixture.programId, { serviceDate: "2025-12-25", confirmWarnings: undefined });
    const before = await written();

    expect(await warningsOf(createFollowupForProgram(fixture.osm.actor, input, dependencies))).toEqual(bothWarnings);
    expect(await written()).toEqual(before);
    await expect(createFollowupForProgram(fixture.osm.actor, { ...input, serviceDate: "2026-12-26", confirmWarnings: true }, dependencies))
      .rejects.toMatchObject({ name: "ValidationError" });

    const saved = await createFollowupForProgram(fixture.osm.actor, { ...input, confirmWarnings: true }, dependencies);
    for (const replay of [{ ...input, confirmWarnings: true }, input]) {
      expect((await createFollowupForProgram(fixture.osm.actor, replay, dependencies)).followupId).toBe(saved.followupId);
    }
    expect(await prisma.patientFollowup.count()).toBe(1);
    expect(await confirmedAudits("followup.created")).toEqual(["BEFORE_PREVIOUS_ROUND,OLDER_THAN_30_DAYS"]);
  });

  it("vitals after a round that has only a Follow-up date", async () => {
    const fixture = await fixtureWithRoundOne("confirm-followup-only");
    await skipRestAndComplete(fixture, 2);
    await createFollowupForProgram(
      fixture.osm.actor, followupInput(fixture.programId, { serviceDate: "2026-12-20", confirmWarnings: undefined }), dependencies);
    const detail = await getProgramRoundDetail(fixture.osm.actor, fixture.relationshipId, fixture.programId, "3");
    expect(detail.serviceDates).toEqual({ recorded: ["2026-12-20"], previous: { serviceDate: "2026-12-10", roundNumber: 1 } });
    await skipRestAndComplete(fixture, 3);

    const roundFour = (serviceDate: string) => recordPatientProgramRoundVitals(
      fixture.osm.actor, vitalsInput(fixture.programId, { roundNumber: 4, serviceDate, confirmWarnings: undefined }), dependencies);
    expect(await warningsOf(roundFour("2026-12-19"))).toEqual([
      { code: "BEFORE_PREVIOUS_ROUND", serviceDate: "2026-12-19", previousServiceDate: "2026-12-20", previousRoundNumber: 3 },
    ]);
    await expect(roundFour("2026-12-20")).resolves.toMatchObject({ operation: "RECORDED" });
  });

  it("Follow-up outside a Program: only the 30-day rule", async () => {
    const fixture = await fixtureWithRoundOne("confirm-outside");
    const { patientProgramId: _program, followedPlan: _plan, ...payload } = followupInput(fixture.programId, { confirmWarnings: undefined });
    void _program;
    void _plan;
    const input = { ...payload, patientHospitalRelationshipId: fixture.relationshipId, submissionNonce: randomUUID() };

    expect(await warningsOf(createFollowup(fixture.osm.actor, { ...input, serviceDate: "2026-11-24" }, dependencies)))
      .toEqual([{ code: "OLDER_THAN_30_DAYS", daysAgo: 31 }]);
    // Exactly 30 days ago, and before round 1 of the Program: no warning.
    await expect(createFollowup(fixture.osm.actor, { ...input, serviceDate: "2026-11-25" }, dependencies)).resolves.toMatchObject({ roundNumber: 1 });
  });

  it("Final Assessment: compares with every round, saves once after the confirmation and never twice", async () => {
    const fixture = await fixtureWithRoundOne("confirm-final");
    for (let round = 2; round <= 6; round += 1) await skipRestAndComplete(fixture, round);
    const input = {
      patientProgramId: fixture.programId, patientHospitalRelationshipId: fixture.relationshipId, serviceDate: "2025-12-25", weight: 70,
    };
    const before = await written();

    expect(await warningsOf(createPatientFinalAssessment(fixture.osm.actor, input, dependencies))).toEqual(bothWarnings);
    expect(await written()).toEqual(before);
    await expect(createPatientFinalAssessment(fixture.osm.actor, { ...input, serviceDate: "2026-12-26", confirmWarnings: true }, dependencies))
      .rejects.toMatchObject({ name: "ValidationError" });

    await createPatientFinalAssessment(fixture.osm.actor, { ...input, confirmWarnings: true }, dependencies);
    // A Final Assessment has no submission nonce: the Program's unique row answers a repeated save.
    await expect(createPatientFinalAssessment(fixture.osm.actor, { ...input, confirmWarnings: true }, dependencies))
      .rejects.toBeInstanceOf(ConflictError);
    expect(await prisma.patientFinalAssessment.count()).toBe(1);
    expect(await confirmedAudits("patient_final_assessment.created")).toEqual(["BEFORE_PREVIOUS_ROUND,OLDER_THAN_30_DAYS"]);
  }, 20_000);
});
