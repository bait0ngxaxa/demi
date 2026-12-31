import "server-only";

import { assertPatientMayRecordOver } from "@/modules/patient-program-rounds/services/round-record-ownership";
import { findRoundRecordingReceipt, recordRoundRecordingReceipt } from "@/modules/patient-program-rounds/services/round-recording-receipt";

import { Prisma, type PrismaClient } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { runSerializableTransaction } from "@/lib/db/serializable-transaction";
import { isTransactionConflictError, type UniqueConstraint } from "@/lib/db/transaction-error";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import { serviceDateToUtcDate } from "@/shared/time/service-date";
import {
  ApplicationError,
  ConflictError,
  ForbiddenError,
  InfrastructureError,
  NotFoundError,
  ValidationError,
} from "@/shared/errors/application-error";

import {
  FLOATING_CHART_SCORE_FIELDS,
  patientProgramRoundToolConfidenceRequestSchema,
  patientProgramRoundToolDreamCardRequestSchema,
  patientProgramRoundToolFloatingChartRequestSchema,
  patientProgramRoundToolArtifactAssociationRequestSchema,
  patientProgramRoundToolHealthChoiceRequestSchema,
  patientProgramRoundToolMicroHabitRequestSchema,
  patientProgramRoundToolMyChangeRequestSchema,
  patientProgramRoundToolPlanReviewRequestSchema,
  patientProgramRoundToolRoutineRequestSchema,
  type PatientProgramRoundToolActivity as PatientProgramRoundToolActivitySchema,
  type PatientProgramRoundToolArtifactActivity,
  type PatientProgramRoundToolArtifactAssociationRequest,
  type PatientProgramRoundToolConfidenceRequest,
  type PatientProgramRoundToolDreamCardRequest,
  type PatientProgramRoundToolFloatingChartRequest,
  type PatientProgramRoundToolHealthChoiceRequest,
  type PatientProgramRoundToolMicroHabitRequest,
  type PatientProgramRoundToolMyChangeRequest,
  type PatientProgramRoundToolPlanReviewRequest,
  type PatientProgramRoundToolRoutineRequest,
} from "../schemas/patient-program-round-tool-schemas";
import {
  GOAL_PLAN_ROUND,
  isFollowupRound,
  isMyChangeRound,
  isValidRoundNumber,
  PLAN_REVIEW_RECORD_ROUND,
  toFollowupRoundNumber,
} from "@/modules/patient-program-rounds/domain/round-catalog";
import { recordRoundLedgerEvidence, ROUND_LEDGER_UNIQUE_RACES } from "@/modules/patient-program-rounds/services/round-ledger";
import {
  assertActivePlanItem,
  classifyRoundActivity,
  type SingularRoundStepCode,
} from "@/modules/patient-program-rounds/services/round-plan-service";
import { assertRoundWritable } from "@/modules/patient-program-rounds/services/round-sequencing";

import {
  lockActivePatientProgram,
  type ActivePatientProgramMutationContext,
} from "./patient-program-lifecycle-service";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

/** One record per Program round and one photo per activity: the next attempt finds the committed record or photo. */
export const ROUND_TOOL_UNIQUE_RACES: readonly UniqueConstraint[] = [
  { model: "PatientProgramRoundRoutine", fields: ["patientProgramId", "roundNumber"] },
  { model: "PatientProgramRoundFloatingChart", fields: ["patientProgramId", "roundNumber"] },
  { model: "PatientProgramRoundDreamCard", fields: ["patientProgramId", "roundNumber"] },
  { model: "PatientProgramRoundConfidence", fields: ["patientProgramId", "roundNumber"] },
  { model: "PatientProgramRoundHealthChoice", fields: ["patientProgramId", "roundNumber"] },
  { model: "PatientProgramRoundMicroHabit", fields: ["patientProgramId", "roundNumber"] },
  { model: "PatientProgramRoundMyChange", fields: ["patientProgramId", "roundNumber"] },
  { model: "PatientProgramRoundPlanReview", fields: ["patientProgramId", "roundNumber"] },
  { model: "PatientProgramRoundToolArtifact", fields: ["patientEvidenceArtifactId", "patientHospitalRelationshipId"] },
  { model: "PatientProgramRoundToolArtifact", fields: ["routineId", "patientProgramId"] },
  { model: "PatientProgramRoundToolArtifact", fields: ["floatingChartId", "patientProgramId"] },
  { model: "PatientProgramRoundToolArtifact", fields: ["dreamCardId", "patientProgramId"] },
  { model: "PatientProgramRoundToolArtifact", fields: ["goalPlanId", "patientProgramId", "patientHospitalRelationshipId"] },
  { model: "PatientProgramRoundToolArtifact", fields: ["healthChoiceId", "patientProgramId"] },
  { model: "PatientProgramRoundToolArtifact", fields: ["microHabitId", "patientProgramId"] },
  { model: "PatientProgramRoundToolArtifact", fields: ["myChangeId", "patientProgramId"] },
  { model: "PatientProgramRoundToolArtifact", fields: ["planReviewId", "patientProgramId"] },
  ...ROUND_LEDGER_UNIQUE_RACES,
];

export type PatientProgramRoundToolDatabase = PrismaClient;

export type PatientProgramRoundToolServiceDependencies = {
  database?: PatientProgramRoundToolDatabase;
  now?: () => Date;
  transactionRetries?: number;
};

export type PatientProgramRoundToolActivity = PatientProgramRoundToolActivitySchema;

export type PatientProgramRoundToolArtifactAssociationOperation =
  | "ASSOCIATED"
  | "ALREADY_ASSOCIATED";

export type PatientProgramRoundToolOperation = "RECORDED" | "ALREADY_RECORDED";

export type PatientProgramRoundToolMutationResult = {
  activity: PatientProgramRoundToolActivity;
  operation: PatientProgramRoundToolOperation;
  recordId: string;
  patientProgramId: string;
  patientHospitalRelationshipId: string;
  hospitalId: string;
  roundNumber: number;
  recordedByUserId: string;
  recordedAt: Date;
};

export type PatientProgramRoundToolArtifactAssociationResult = {
  activity: PatientProgramRoundToolArtifactActivity;
  operation: PatientProgramRoundToolArtifactAssociationOperation;
  associationId: string;
  artifactId: string;
  patientProgramId: string;
  patientHospitalRelationshipId: string;
  hospitalId: string;
  associatedAt: Date;
};

const routineMutationSelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  recordedByUserId: true,
  recordedAt: true,
  routineDate: true,
  entries: {
    orderBy: { sortOrder: "asc" },
    select: { timeText: true, activity: true, adjustment: true },
  },
} satisfies Prisma.PatientProgramRoundRoutineSelect;

const floatingChartMutationSelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  recordedByUserId: true,
  recordedAt: true,
  summary: true,
  familyScore: true,
  eatingScore: true,
  workScore: true,
  healthScore: true,
  financeScore: true,
  travelScore: true,
  exerciseScore: true,
  wellbeingScore: true,
} satisfies Prisma.PatientProgramRoundFloatingChartSelect;

const dreamCardMutationSelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  recordedByUserId: true,
  recordedAt: true,
  dream: true,
  obstacle: true,
  weeklyGoal: true,
} satisfies Prisma.PatientProgramRoundDreamCardSelect;

const confidenceMutationSelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  recordedByUserId: true,
  recordedAt: true,
  score: true,
  improvementPlan: true,
} satisfies Prisma.PatientProgramRoundConfidenceSelect;

const healthChoiceMutationSelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  recordedByUserId: true,
  recordedAt: true,
  choice: true,
  importantNow: true,
  concerns: true,
  helperName: true,
  nextTalkDate: true,
  contactChannels: true,
} satisfies Prisma.PatientProgramRoundHealthChoiceSelect;

const microHabitMutationSelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  recordedByUserId: true,
  recordedAt: true,
  goal: true,
  targetDate: true,
  contractMade: true,
  companionName: true,
} satisfies Prisma.PatientProgramRoundMicroHabitSelect;

const myChangeMutationSelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  recordedByUserId: true,
  recordedAt: true,
  currentText: true,
  futureText: true,
  threeMonthsLaterText: true,
} satisfies Prisma.PatientProgramRoundMyChangeSelect;

const planReviewMutationSelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  recordedByUserId: true,
  recordedAt: true,
  followedPlan: true,
  whatHappened: true,
  planAdjusted: true,
  adjustmentNote: true,
} satisfies Prisma.PatientProgramRoundPlanReviewSelect;

const artifactAssociationSelect = {
  id: true,
  patientProgramId: true,
  patientHospitalRelationshipId: true,
  patientEvidenceArtifactId: true,
  routineId: true,
  floatingChartId: true,
  dreamCardId: true,
  goalPlanId: true,
  healthChoiceId: true,
  microHabitId: true,
  planReviewId: true,
  myChangeId: true,
  createdAt: true,
} satisfies Prisma.PatientProgramRoundToolArtifactSelect;

function getDatabase(
  dependencies: PatientProgramRoundToolServiceDependencies,
): PatientProgramRoundToolDatabase {
  return dependencies.database ?? getPrisma();
}

function getNow(dependencies: PatientProgramRoundToolServiceDependencies): Date {
  const now = dependencies.now ? dependencies.now() : new Date();
  const copy = new Date(now.getTime());

  if (Number.isNaN(copy.getTime())) {
    throw new InfrastructureError("Round tool time could not be resolved");
  }

  return copy;
}

function isKnownRequestError(error: unknown, code: string): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}

function normalizeDatabaseError(error: unknown): ApplicationError {
  if (error instanceof ApplicationError) {
    return error;
  }

  if (isTransactionConflictError(error)) {
    return new ConflictError("กิจกรรม Service 1 ถูกบันทึกพร้อมกับคำขออื่น กรุณาตรวจสอบข้อมูลล่าสุด");
  }

  if (isKnownRequestError(error, "P2003")) {
    return new ConflictError("ข้อมูลความสัมพันธ์ของกิจกรรม Service 1 ไม่สอดคล้องกัน");
  }

  return toInfrastructureError("patient-program.patient-program-round-tool-service", error, "Round tool could not be saved");
}

function runSerializable<T>(
  database: PatientProgramRoundToolDatabase,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  retryLimit?: number,
): Promise<T> {
  return runSerializableTransaction(database, operation, retryLimit, { retryUniqueViolations: ROUND_TOOL_UNIQUE_RACES });
}

function toMutationResult(
  activity: PatientProgramRoundToolActivity,
  operation: PatientProgramRoundToolOperation,
  record: {
    id: string;
    patientProgramId: string;
    roundNumber: number;
    recordedByUserId: string;
    recordedAt: Date;
  },
  hospitalId: string,
  patientHospitalRelationshipId: string,
): PatientProgramRoundToolMutationResult {
  return {
    activity,
    operation,
    recordId: record.id,
    patientProgramId: record.patientProgramId,
    patientHospitalRelationshipId,
    hospitalId,
    roundNumber: record.roundNumber,
    recordedByUserId: record.recordedByUserId,
    recordedAt: record.recordedAt,
  };
}

async function auditRecordedActivity(
  transaction: Prisma.TransactionClient,
  input: {
    action: string;
    resourceType: string;
    resourceId: string;
    activity: PatientProgramRoundToolActivity;
    patientProgramId: string;
    patientHospitalRelationshipId: string;
    hospitalId: string;
    actorUserId: string;
    roundNumber: number;
  },
): Promise<void> {
  await recordAuditEvent(
    {
      actorUserId: input.actorUserId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      metadata: {
        patientProgramId: input.patientProgramId,
        patientHospitalRelationshipId: input.patientHospitalRelationshipId,
        hospitalId: input.hospitalId,
        activity: input.activity,
        roundNumber: input.roundNumber,
      },
    },
    transaction,
  );
}

type PatientProgramRoundToolArtifactAssociationRecord = Prisma.PatientProgramRoundToolArtifactGetPayload<{
  select: typeof artifactAssociationSelect;
}>;

function getArtifactAssociationActivity(
  association: PatientProgramRoundToolArtifactAssociationRecord,
): PatientProgramRoundToolArtifactActivity {
  if (association.routineId !== null) {
    return "ROUTINE";
  }

  if (association.floatingChartId !== null) {
    return "FLOATING_CHART";
  }

  if (association.dreamCardId !== null) {
    return "DREAM_CARD";
  }

  if (association.goalPlanId !== null) {
    return "GOAL_PLAN";
  }

  if (association.healthChoiceId !== null) {
    return "HEALTH_CHOICE";
  }

  if (association.microHabitId !== null) {
    return "MICRO_HABIT";
  }

  if (association.planReviewId !== null) {
    return "PLAN_REVIEW";
  }

  if (association.myChangeId !== null) {
    return "MY_CHANGE";
  }

  throw new InfrastructureError("Round tool evidence association is invalid");
}

function getActivityAssociationWhere(
  activity: PatientProgramRoundToolArtifactActivity,
  activityRecordId: string,
  patientProgramId: string,
): Prisma.PatientProgramRoundToolArtifactWhereInput {
  const base = { patientProgramId };

  switch (activity) {
    case "ROUTINE":
      return { ...base, routineId: activityRecordId };
    case "FLOATING_CHART":
      return { ...base, floatingChartId: activityRecordId };
    case "DREAM_CARD":
      return { ...base, dreamCardId: activityRecordId };
    case "GOAL_PLAN":
      return { ...base, goalPlanId: activityRecordId };
    case "HEALTH_CHOICE":
      return { ...base, healthChoiceId: activityRecordId };
    case "MICRO_HABIT":
      return { ...base, microHabitId: activityRecordId };
    case "PLAN_REVIEW":
      return { ...base, planReviewId: activityRecordId };
    case "MY_CHANGE":
      return { ...base, myChangeId: activityRecordId };
  }
}

async function findActivityRecord(
  transaction: Prisma.TransactionClient,
  activity: PatientProgramRoundToolArtifactActivity,
  patientProgramId: string,
  roundNumber: number,
): Promise<{ id: string } | null> {
  const where = { patientProgramId_roundNumber: { patientProgramId, roundNumber } };

  switch (activity) {
    case "ROUTINE":
      return transaction.patientProgramRoundRoutine.findUnique({ where, select: { id: true } });
    case "FLOATING_CHART":
      return transaction.patientProgramRoundFloatingChart.findUnique({ where, select: { id: true } });
    case "DREAM_CARD":
      return transaction.patientProgramRoundDreamCard.findUnique({ where, select: { id: true } });
    case "HEALTH_CHOICE":
      return transaction.patientProgramRoundHealthChoice.findUnique({ where, select: { id: true } });
    case "MICRO_HABIT":
      return transaction.patientProgramRoundMicroHabit.findUnique({ where, select: { id: true } });
    case "PLAN_REVIEW":
      return transaction.patientProgramRoundPlanReview.findUnique({ where, select: { id: true } });
    case "MY_CHANGE":
      return transaction.patientProgramRoundMyChange.findUnique({ where, select: { id: true } });
    case "GOAL_PLAN":
      // R2-E: the round's plan: the Program's first plan (round 2) or the plan adjusted from the round's
      // Follow-up.
      return roundNumber === GOAL_PLAN_ROUND
        ? transaction.patientGoalPlan.findFirst({
            where: { patientProgramId, sourceFollowupId: null },
            orderBy: { roundNumber: "asc" },
            select: { id: true },
          })
        : transaction.patientGoalPlan.findFirst({
            where: { patientProgramId, sourceFollowup: { roundNumber: toFollowupRoundNumber(roundNumber) } },
            select: { id: true },
          });
  }
}

/** The round an evidence photo belongs to must hold that record: a listed tool, or a plan round (2-6). */
function assertArtifactActivityInRound(activity: PatientProgramRoundToolArtifactActivity, roundNumber: number): void {
  if (activity === "GOAL_PLAN") {
    if (roundNumber !== GOAL_PLAN_ROUND && !isFollowupRound(roundNumber)) {
      throw new ValidationError("A Goal Plan photo belongs to rounds 2-6");
    }

    return;
  }

  assertToolRound(roundNumber);
}

/** The plan item each record answers; the round-2 plan review answers HEALTH_PLAN_REVIEW (G-D4). */
const ACTIVITY_TOOL_CODES: Readonly<Record<PatientProgramRoundToolActivity, SingularRoundStepCode>> = {
  ROUTINE: "ROUTINE",
  FLOATING_CHART: "FLOATING_CHART",
  DREAM_CARD: "DREAM_CARD",
  CONFIDENCE: "CONFIDENCE_RULER",
  HEALTH_CHOICE: "HEALTH_CHOICE",
  MICRO_HABIT: "MICRO_HABIT",
  PLAN_REVIEW: "HEALTH_PLAN_REVIEW",
  MY_CHANGE: "MY_CHANGE",
};

function assertToolRound(roundNumber: number): void {
  if (!isValidRoundNumber(roundNumber)) {
    throw new ValidationError("This round tool is not part of the selected round");
  }
}

/** SR-D8 on plans (ADR-0022): a per-round result needs the tool in the open round's active plan. */
async function assertToolInPlan(
  transaction: Prisma.TransactionClient,
  patientProgramId: string,
  activity: PatientProgramRoundToolActivity,
  roundNumber: number,
): Promise<void> {
  await assertActivePlanItem(transaction, patientProgramId, roundNumber, ACTIVITY_TOOL_CODES[activity]);
}

function toArtifactAssociationResult(
  association: PatientProgramRoundToolArtifactAssociationRecord,
  activity: PatientProgramRoundToolArtifactActivity,
  operation: PatientProgramRoundToolArtifactAssociationOperation,
  hospitalId: string,
): PatientProgramRoundToolArtifactAssociationResult {
  return {
    activity,
    operation,
    associationId: association.id,
    artifactId: association.patientEvidenceArtifactId,
    patientProgramId: association.patientProgramId,
    patientHospitalRelationshipId: association.patientHospitalRelationshipId,
    hospitalId,
    associatedAt: association.createdAt,
  };
}

async function associateArtifactInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: PatientProgramRoundToolArtifactAssociationRequest,
  now: Date,
): Promise<PatientProgramRoundToolArtifactAssociationResult> {
  const { access, program } = await lockActivePatientProgram(
    transaction,
    actor,
    input.patientProgramId.toLowerCase(),
  );
  const patientProgramId = program.id;
  const patientHospitalRelationshipId = access.patient.patientHospitalRelationshipId;
  const patientEvidenceArtifactId = input.patientEvidenceArtifactId.toLowerCase();
  const artifact = await transaction.patientEvidenceArtifact.findFirst({
    where: {
      id: patientEvidenceArtifactId,
      patientHospitalRelationshipId,
      // N4: a removed photo cannot be attached; it answers NotFound like an unknown one.
      removedAt: null,
    },
    select: { id: true },
  });

  if (!artifact) {
    throw new NotFoundError();
  }

  const existingByArtifact = await transaction.patientProgramRoundToolArtifact.findFirst({
    where: {
      patientEvidenceArtifactId: artifact.id,
      patientHospitalRelationshipId,
    },
    select: artifactAssociationSelect,
  });

  if (existingByArtifact) {
    const existingActivity = getArtifactAssociationActivity(existingByArtifact);

    if (existingByArtifact.patientProgramId !== patientProgramId) {
      throw new ConflictError("หลักฐานรูปนี้ถูกผูกกับโปรแกรม Service 1 อื่นแล้ว");
    }

    if (existingActivity === input.activity) {
      return toArtifactAssociationResult(
        existingByArtifact,
        existingActivity,
        "ALREADY_ASSOCIATED",
        access.target.hospitalId,
      );
    }

    throw new ConflictError("หลักฐานรูปนี้ถูกผูกกับกิจกรรม Service 1 อื่นแล้ว");
  }

  assertArtifactActivityInRound(input.activity, input.roundNumber);
  const activityRecord = await findActivityRecord(transaction, input.activity, patientProgramId, input.roundNumber);

  if (!activityRecord) {
    throw new ConflictError("กรุณาบันทึกกิจกรรม Service 1 ก่อนแนบหลักฐานรูป");
  }

  const existingForActivity = await transaction.patientProgramRoundToolArtifact.findFirst({
    where: getActivityAssociationWhere(input.activity, activityRecord.id, patientProgramId),
    select: artifactAssociationSelect,
  });

  if (existingForActivity) {
    throw new ConflictError("กิจกรรมนี้มีหลักฐานรูปแล้วและไม่สามารถเปลี่ยนแทนในรอบนี้ได้");
  }

  await assertRoundWritable(transaction, patientProgramId, input.roundNumber);

  if (input.activity !== "GOAL_PLAN") {
    await assertToolInPlan(transaction, patientProgramId, input.activity, input.roundNumber);
  }

  const association = await transaction.patientProgramRoundToolArtifact.create({
    data: {
      patientProgramId,
      patientHospitalRelationshipId,
      patientEvidenceArtifactId: artifact.id,
      routineId: input.activity === "ROUTINE" ? activityRecord.id : null,
      floatingChartId: input.activity === "FLOATING_CHART" ? activityRecord.id : null,
      dreamCardId: input.activity === "DREAM_CARD" ? activityRecord.id : null,
      goalPlanId: input.activity === "GOAL_PLAN" ? activityRecord.id : null,
      healthChoiceId: input.activity === "HEALTH_CHOICE" ? activityRecord.id : null,
      microHabitId: input.activity === "MICRO_HABIT" ? activityRecord.id : null,
      planReviewId: input.activity === "PLAN_REVIEW" ? activityRecord.id : null,
      myChangeId: input.activity === "MY_CHANGE" ? activityRecord.id : null,
      createdAt: now,
    },
    select: artifactAssociationSelect,
  });

  await recordAuditEvent(
    {
      actorUserId: access.actor.userId,
      action: "patient_program.round_tool.artifact_attached",
      resourceType: "PatientProgramRoundToolArtifact",
      resourceId: association.id,
      metadata: {
        patientProgramId,
        patientHospitalRelationshipId,
        hospitalId: access.target.hospitalId,
        activity: input.activity,
        artifactId: artifact.id,
        roundNumber: input.roundNumber,
      },
    },
    transaction,
  );

  return toArtifactAssociationResult(
    association,
    input.activity,
    "ASSOCIATED",
    access.target.hospitalId,
  );
}

/**
 * SR-D8: round tools are recorded per round. The ledger row links the new record to its round in
 * the same transaction; it is not a second result.
 */
async function linkRoundToolRoundActivity(
  transaction: Prisma.TransactionClient,
  context: ActivePatientProgramMutationContext,
  input: {
    toolCode: "ROUTINE" | "FLOATING_CHART" | "DREAM_CARD" | "CONFIDENCE_RULER" | "HEALTH_CHOICE" | "MICRO_HABIT" | "MY_CHANGE" | "HEALTH_PLAN_REVIEW";
    linkedRecordType:
      | "ROUTINE"
      | "FLOATING_CHART"
      | "DREAM_CARD"
      | "CONFIDENCE"
      | "HEALTH_CHOICE"
      | "MICRO_HABIT"
      | "PLAN_REVIEW"
      | "MY_CHANGE";
    linkedRecordId: string;
    performedAt: Date;
    roundNumber: number;
  },
): Promise<void> {
  if (!isValidRoundNumber(input.roundNumber)) {
    throw new ValidationError("The program round is invalid");
  }

  await recordRoundLedgerEvidence(transaction, {
    patientProgramId: context.program.id,
    patientHospitalRelationshipId: context.access.patient.patientHospitalRelationshipId,
    roundNumber: input.roundNumber,
    toolCode: input.toolCode,
    source: await classifyRoundActivity(transaction, context.program.id, input.roundNumber, input.toolCode),
    mode: "RECORDED",
    linkedRecordType: input.linkedRecordType,
    linkedRecordId: input.linkedRecordId,
    recordedByUserId: context.access.actor.userId,
    performedAt: input.performedAt,
  });
}

async function recordRoutineInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: PatientProgramRoundToolRoutineRequest,
  now: Date,
): Promise<PatientProgramRoundToolMutationResult> {
  const context = await lockActivePatientProgram(
    transaction,
    actor,
    input.patientProgramId.toLowerCase(),
    { stepCode: "ROUTINE", roundNumber: input.roundNumber },
  );
  const { access, program } = context;
  const receipt = await findRoundRecordingReceipt(transaction, context, input, "ROUTINE");
  assertToolRound(input.roundNumber);
  const existing = await transaction.patientProgramRoundRoutine.findUnique({
    where: { patientProgramId_roundNumber: { patientProgramId: program.id, roundNumber: input.roundNumber } },
    select: routineMutationSelect,
  });

  if (receipt && existing) return toMutationResult("ROUTINE", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  if (receipt && !existing) throw new ConflictError("ไม่พบรายการที่บันทึกไว้ของคำขอนี้");
  assertPatientMayRecordOver(context, existing);
  if (existing && !input.submissionNonce) {
    const sameTable =
      existing.routineDate?.toISOString().slice(0, 10) === input.routineDate &&
      JSON.stringify(existing.entries) === JSON.stringify(input.entries);

    if (!sameTable) {
      throw new ConflictError("ตารางชีวิตของฉันถูกบันทึกแล้วและไม่สามารถแก้ไขในรอบนี้ได้");
    }

    return toMutationResult(
      "ROUTINE",
      "ALREADY_RECORDED",
      existing,
      access.target.hospitalId,
      access.patient.patientHospitalRelationshipId,
    );
  }

  await assertRoundWritable(transaction, program.id, input.roundNumber);
  await assertToolInPlan(transaction, program.id, "ROUTINE", input.roundNumber);

  const record = existing
    ? await transaction.patientProgramRoundRoutine.update({ where: { id: existing.id }, data: {
      recordedByUserId: access.actor.userId,
      recordedAt: now,
      routineDate: serviceDateToUtcDate(input.routineDate),
      entries: {
        deleteMany: {},
        create: input.entries.map((entry, sortOrder) => ({ sortOrder, ...entry })),
      },
    }, select: routineMutationSelect })
    : await transaction.patientProgramRoundRoutine.create({ data: {
      patientProgramId: program.id,
      roundNumber: input.roundNumber,
      recordedByUserId: access.actor.userId,
      recordedAt: now,
      routineDate: serviceDateToUtcDate(input.routineDate),
      entries: {
        create: input.entries.map((entry, sortOrder) => ({ sortOrder, ...entry })),
      },
    }, select: routineMutationSelect });

  await linkRoundToolRoundActivity(transaction, context, {
    toolCode: "ROUTINE",
    linkedRecordType: "ROUTINE",
    linkedRecordId: record.id,
    performedAt: now,
    roundNumber: input.roundNumber,
  });

  await auditRecordedActivity(transaction, {
    action: "patient_program.round_tool.routine_recorded",
    resourceType: "PatientProgramRoundRoutine",
    resourceId: record.id,
    activity: "ROUTINE",
    patientProgramId: program.id,
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    hospitalId: access.target.hospitalId,
    actorUserId: access.actor.userId,
    roundNumber: input.roundNumber,
  });

  await recordRoundRecordingReceipt(transaction, context, input, "ROUTINE", record.id);

  return toMutationResult(
    "ROUTINE",
    "RECORDED",
    record,
    access.target.hospitalId,
    access.patient.patientHospitalRelationshipId,
  );
}

async function recordFloatingChartInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: PatientProgramRoundToolFloatingChartRequest,
  now: Date,
): Promise<PatientProgramRoundToolMutationResult> {
  const context = await lockActivePatientProgram(
    transaction,
    actor,
    input.patientProgramId.toLowerCase(),
    { stepCode: "FLOATING_CHART", roundNumber: input.roundNumber },
  );
  const { access, program } = context;
  const receipt = await findRoundRecordingReceipt(transaction, context, input, "FLOATING_CHART");
  assertToolRound(input.roundNumber);
  const existing = await transaction.patientProgramRoundFloatingChart.findUnique({
    where: { patientProgramId_roundNumber: { patientProgramId: program.id, roundNumber: input.roundNumber } },
    select: floatingChartMutationSelect,
  });

  if (receipt && existing) return toMutationResult("FLOATING_CHART", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  if (receipt && !existing) throw new ConflictError("ไม่พบรายการที่บันทึกไว้ของคำขอนี้");
  assertPatientMayRecordOver(context, existing);
  if (existing && !input.submissionNonce) {
    if (
      existing.summary !== input.summary ||
      FLOATING_CHART_SCORE_FIELDS.some((field) => existing[field] !== input[field])
    ) {
      throw new ConflictError("กราฟวัดลอยจมถูกบันทึกแล้วและไม่สามารถแก้ไขในรอบนี้ได้");
    }

    return toMutationResult(
      "FLOATING_CHART",
      "ALREADY_RECORDED",
      existing,
      access.target.hospitalId,
      access.patient.patientHospitalRelationshipId,
    );
  }

  await assertRoundWritable(transaction, program.id, input.roundNumber);
  await assertToolInPlan(transaction, program.id, "FLOATING_CHART", input.roundNumber);

  const record = existing
    ? await transaction.patientProgramRoundFloatingChart.update({ where: { id: existing.id }, data: {
      recordedByUserId: access.actor.userId,
      recordedAt: now,
      summary: input.summary,
      familyScore: input.familyScore,
      eatingScore: input.eatingScore,
      workScore: input.workScore,
      healthScore: input.healthScore,
      financeScore: input.financeScore,
      travelScore: input.travelScore,
      exerciseScore: input.exerciseScore,
      wellbeingScore: input.wellbeingScore,
    }, select: floatingChartMutationSelect })
    : await transaction.patientProgramRoundFloatingChart.create({ data: {
      patientProgramId: program.id,
      roundNumber: input.roundNumber,
      recordedByUserId: access.actor.userId,
      recordedAt: now,
      summary: input.summary,
      familyScore: input.familyScore,
      eatingScore: input.eatingScore,
      workScore: input.workScore,
      healthScore: input.healthScore,
      financeScore: input.financeScore,
      travelScore: input.travelScore,
      exerciseScore: input.exerciseScore,
      wellbeingScore: input.wellbeingScore,
    }, select: floatingChartMutationSelect });

  await linkRoundToolRoundActivity(transaction, context, {
    toolCode: "FLOATING_CHART",
    linkedRecordType: "FLOATING_CHART",
    linkedRecordId: record.id,
    performedAt: now,
    roundNumber: input.roundNumber,
  });

  await auditRecordedActivity(transaction, {
    action: "patient_program.round_tool.floating_chart_recorded",
    resourceType: "PatientProgramRoundFloatingChart",
    resourceId: record.id,
    activity: "FLOATING_CHART",
    patientProgramId: program.id,
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    hospitalId: access.target.hospitalId,
    actorUserId: access.actor.userId,
    roundNumber: input.roundNumber,
  });

  await recordRoundRecordingReceipt(transaction, context, input, "FLOATING_CHART", record.id);

  return toMutationResult(
    "FLOATING_CHART",
    "RECORDED",
    record,
    access.target.hospitalId,
    access.patient.patientHospitalRelationshipId,
  );
}

async function recordDreamCardInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: PatientProgramRoundToolDreamCardRequest,
  now: Date,
): Promise<PatientProgramRoundToolMutationResult> {
  const context = await lockActivePatientProgram(
    transaction,
    actor,
    input.patientProgramId.toLowerCase(),
    { stepCode: "DREAM_CARD", roundNumber: input.roundNumber },
  );
  const { access, program } = context;
  const receipt = await findRoundRecordingReceipt(transaction, context, input, "DREAM_CARD");
  assertToolRound(input.roundNumber);
  const existing = await transaction.patientProgramRoundDreamCard.findUnique({
    where: { patientProgramId_roundNumber: { patientProgramId: program.id, roundNumber: input.roundNumber } },
    select: dreamCardMutationSelect,
  });

  if (receipt && existing) return toMutationResult("DREAM_CARD", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  if (receipt && !existing) throw new ConflictError("ไม่พบรายการที่บันทึกไว้ของคำขอนี้");
  assertPatientMayRecordOver(context, existing);
  if (existing && !input.submissionNonce) {
    if (
      existing.dream !== input.dream ||
      existing.obstacle !== input.obstacle ||
      existing.weeklyGoal !== input.weeklyGoal
    ) {
      throw new ConflictError("การ์ดความฝันถูกบันทึกแล้วและไม่สามารถแก้ไขในรอบนี้ได้");
    }

    return toMutationResult(
      "DREAM_CARD",
      "ALREADY_RECORDED",
      existing,
      access.target.hospitalId,
      access.patient.patientHospitalRelationshipId,
    );
  }

  await assertRoundWritable(transaction, program.id, input.roundNumber);
  await assertToolInPlan(transaction, program.id, "DREAM_CARD", input.roundNumber);

  const record = existing
    ? await transaction.patientProgramRoundDreamCard.update({ where: { id: existing.id }, data: {
      recordedByUserId: access.actor.userId,
      recordedAt: now,
      dream: input.dream,
      obstacle: input.obstacle,
      weeklyGoal: input.weeklyGoal,
    }, select: dreamCardMutationSelect })
    : await transaction.patientProgramRoundDreamCard.create({ data: {
      patientProgramId: program.id,
      roundNumber: input.roundNumber,
      recordedByUserId: access.actor.userId,
      recordedAt: now,
      dream: input.dream,
      obstacle: input.obstacle,
      weeklyGoal: input.weeklyGoal,
    }, select: dreamCardMutationSelect });

  await linkRoundToolRoundActivity(transaction, context, {
    toolCode: "DREAM_CARD",
    linkedRecordType: "DREAM_CARD",
    linkedRecordId: record.id,
    performedAt: now,
    roundNumber: input.roundNumber,
  });

  await auditRecordedActivity(transaction, {
    action: "patient_program.round_tool.dream_card_recorded",
    resourceType: "PatientProgramRoundDreamCard",
    resourceId: record.id,
    activity: "DREAM_CARD",
    patientProgramId: program.id,
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    hospitalId: access.target.hospitalId,
    actorUserId: access.actor.userId,
    roundNumber: input.roundNumber,
  });

  await recordRoundRecordingReceipt(transaction, context, input, "DREAM_CARD", record.id);

  return toMutationResult(
    "DREAM_CARD",
    "RECORDED",
    record,
    access.target.hospitalId,
    access.patient.patientHospitalRelationshipId,
  );
}

async function recordConfidenceInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: PatientProgramRoundToolConfidenceRequest,
  now: Date,
): Promise<PatientProgramRoundToolMutationResult> {
  const context = await lockActivePatientProgram(
    transaction,
    actor,
    input.patientProgramId.toLowerCase(),
    { stepCode: "CONFIDENCE_RULER", roundNumber: input.roundNumber },
  );
  const { access, program } = context;
  const receipt = await findRoundRecordingReceipt(transaction, context, input, "CONFIDENCE_RULER");
  assertToolRound(input.roundNumber);
  const existing = await transaction.patientProgramRoundConfidence.findUnique({
    where: { patientProgramId_roundNumber: { patientProgramId: program.id, roundNumber: input.roundNumber } },
    select: confidenceMutationSelect,
  });

  if (receipt && existing) return toMutationResult("CONFIDENCE", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  if (receipt && !existing) throw new ConflictError("ไม่พบรายการที่บันทึกไว้ของคำขอนี้");
  assertPatientMayRecordOver(context, existing);
  if (existing && !input.submissionNonce) {
    if (existing.score !== input.score || existing.improvementPlan !== input.improvementPlan) {
      throw new ConflictError("คะแนนความมั่นใจถูกบันทึกแล้วและไม่สามารถแก้ไขในรอบนี้ได้");
    }

    return toMutationResult(
      "CONFIDENCE",
      "ALREADY_RECORDED",
      existing,
      access.target.hospitalId,
      access.patient.patientHospitalRelationshipId,
    );
  }

  await assertRoundWritable(transaction, program.id, input.roundNumber);
  await assertToolInPlan(transaction, program.id, "CONFIDENCE", input.roundNumber);

  const record = existing
    ? await transaction.patientProgramRoundConfidence.update({ where: { id: existing.id }, data: {
      recordedByUserId: access.actor.userId,
      recordedAt: now,
      score: input.score,
      improvementPlan: input.improvementPlan,
    }, select: confidenceMutationSelect })
    : await transaction.patientProgramRoundConfidence.create({ data: {
      patientProgramId: program.id,
      roundNumber: input.roundNumber,
      recordedByUserId: access.actor.userId,
      recordedAt: now,
      score: input.score,
      improvementPlan: input.improvementPlan,
    }, select: confidenceMutationSelect });

  await linkRoundToolRoundActivity(transaction, context, {
    toolCode: "CONFIDENCE_RULER",
    linkedRecordType: "CONFIDENCE",
    linkedRecordId: record.id,
    performedAt: now,
    roundNumber: input.roundNumber,
  });

  await auditRecordedActivity(transaction, {
    action: "patient_program.round_tool.confidence_recorded",
    resourceType: "PatientProgramRoundConfidence",
    resourceId: record.id,
    activity: "CONFIDENCE",
    patientProgramId: program.id,
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    hospitalId: access.target.hospitalId,
    actorUserId: access.actor.userId,
    roundNumber: input.roundNumber,
  });

  await recordRoundRecordingReceipt(transaction, context, input, "CONFIDENCE_RULER", record.id);

  return toMutationResult(
    "CONFIDENCE",
    "RECORDED",
    record,
    access.target.hospitalId,
    access.patient.patientHospitalRelationshipId,
  );
}

function sameDateOnly(left: Date | null, right: string | null): boolean {
  return (left?.toISOString().slice(0, 10) ?? null) === right;
}

function optionalServiceDate(value: string | null): Date | null {
  return value === null ? null : serviceDateToUtcDate(value);
}

/** G-D2: ทางเลือกสุขภาพ, recorded like the dream card (staff, assigned อสม., patient in their own open round). */
async function recordHealthChoiceInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: PatientProgramRoundToolHealthChoiceRequest,
  now: Date,
): Promise<PatientProgramRoundToolMutationResult> {
  const context = await lockActivePatientProgram(
    transaction,
    actor,
    input.patientProgramId.toLowerCase(),
    { stepCode: "HEALTH_CHOICE", roundNumber: input.roundNumber },
  );
  const { access, program } = context;
  const receipt = await findRoundRecordingReceipt(transaction, context, input, "HEALTH_CHOICE");
  assertToolRound(input.roundNumber);
  const existing = await transaction.patientProgramRoundHealthChoice.findUnique({
    where: { patientProgramId_roundNumber: { patientProgramId: program.id, roundNumber: input.roundNumber } },
    select: healthChoiceMutationSelect,
  });

  if (receipt && existing) return toMutationResult("HEALTH_CHOICE", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  if (receipt && !existing) throw new ConflictError("ไม่พบรายการที่บันทึกไว้ของคำขอนี้");
  assertPatientMayRecordOver(context, existing);
  if (existing && !input.submissionNonce) {
    if (
      existing.choice !== input.choice ||
      existing.importantNow !== input.importantNow ||
      existing.concerns !== input.concerns ||
      existing.helperName !== input.helperName ||
      !sameDateOnly(existing.nextTalkDate, input.nextTalkDate) ||
      existing.contactChannels.join(",") !== input.contactChannels.join(",")
    ) {
      throw new ConflictError("ทางเลือกสุขภาพถูกบันทึกแล้วและไม่สามารถแก้ไขในรอบนี้ได้");
    }

    return toMutationResult("HEALTH_CHOICE", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  }

  await assertRoundWritable(transaction, program.id, input.roundNumber);
  await assertToolInPlan(transaction, program.id, "HEALTH_CHOICE", input.roundNumber);

  const values = {
    recordedByUserId: access.actor.userId,
    recordedAt: now,
    choice: input.choice,
    importantNow: input.importantNow,
    concerns: input.concerns,
    helperName: input.helperName,
    nextTalkDate: optionalServiceDate(input.nextTalkDate),
    contactChannels: input.contactChannels,
  };
  const record = existing
    ? await transaction.patientProgramRoundHealthChoice.update({ where: { id: existing.id }, data: values, select: healthChoiceMutationSelect })
    : await transaction.patientProgramRoundHealthChoice.create({
      data: { patientProgramId: program.id, roundNumber: input.roundNumber, ...values },
      select: healthChoiceMutationSelect,
    });

  await linkRoundToolRoundActivity(transaction, context, {
    toolCode: "HEALTH_CHOICE",
    linkedRecordType: "HEALTH_CHOICE",
    linkedRecordId: record.id,
    performedAt: now,
    roundNumber: input.roundNumber,
  });

  await auditRecordedActivity(transaction, {
    action: "patient_program.round_tool.health_choice_recorded",
    resourceType: "PatientProgramRoundHealthChoice",
    resourceId: record.id,
    activity: "HEALTH_CHOICE",
    patientProgramId: program.id,
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    hospitalId: access.target.hospitalId,
    actorUserId: access.actor.userId,
    roundNumber: input.roundNumber,
  });

  await recordRoundRecordingReceipt(transaction, context, input, "HEALTH_CHOICE", record.id);

  return toMutationResult("HEALTH_CHOICE", "RECORDED", record, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
}

/** G-D3: เป้าหมายพฤติกรรมเล็กๆ, recorded like the dream card. */
async function recordMicroHabitInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: PatientProgramRoundToolMicroHabitRequest,
  now: Date,
): Promise<PatientProgramRoundToolMutationResult> {
  const context = await lockActivePatientProgram(
    transaction,
    actor,
    input.patientProgramId.toLowerCase(),
    { stepCode: "MICRO_HABIT", roundNumber: input.roundNumber },
  );
  const { access, program } = context;
  const receipt = await findRoundRecordingReceipt(transaction, context, input, "MICRO_HABIT");
  assertToolRound(input.roundNumber);
  const existing = await transaction.patientProgramRoundMicroHabit.findUnique({
    where: { patientProgramId_roundNumber: { patientProgramId: program.id, roundNumber: input.roundNumber } },
    select: microHabitMutationSelect,
  });

  if (receipt && existing) return toMutationResult("MICRO_HABIT", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  if (receipt && !existing) throw new ConflictError("ไม่พบรายการที่บันทึกไว้ของคำขอนี้");
  assertPatientMayRecordOver(context, existing);
  if (existing && !input.submissionNonce) {
    if (
      existing.goal !== input.goal ||
      !sameDateOnly(existing.targetDate, input.targetDate) ||
      existing.contractMade !== input.contractMade ||
      existing.companionName !== input.companionName
    ) {
      throw new ConflictError("เป้าหมายพฤติกรรมเล็กๆ ถูกบันทึกแล้วและไม่สามารถแก้ไขในรอบนี้ได้");
    }

    return toMutationResult("MICRO_HABIT", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  }

  await assertRoundWritable(transaction, program.id, input.roundNumber);
  await assertToolInPlan(transaction, program.id, "MICRO_HABIT", input.roundNumber);

  const values = {
    recordedByUserId: access.actor.userId,
    recordedAt: now,
    goal: input.goal,
    targetDate: serviceDateToUtcDate(input.targetDate),
    contractMade: input.contractMade,
    companionName: input.companionName,
  };
  const record = existing
    ? await transaction.patientProgramRoundMicroHabit.update({ where: { id: existing.id }, data: values, select: microHabitMutationSelect })
    : await transaction.patientProgramRoundMicroHabit.create({
      data: { patientProgramId: program.id, roundNumber: input.roundNumber, ...values },
      select: microHabitMutationSelect,
    });

  await linkRoundToolRoundActivity(transaction, context, {
    toolCode: "MICRO_HABIT",
    linkedRecordType: "MICRO_HABIT",
    linkedRecordId: record.id,
    performedAt: now,
    roundNumber: input.roundNumber,
  });

  await auditRecordedActivity(transaction, {
    action: "patient_program.round_tool.micro_habit_recorded",
    resourceType: "PatientProgramRoundMicroHabit",
    resourceId: record.id,
    activity: "MICRO_HABIT",
    patientProgramId: program.id,
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    hospitalId: access.target.hospitalId,
    actorUserId: access.actor.userId,
    roundNumber: input.roundNumber,
  });

  await recordRoundRecordingReceipt(transaction, context, input, "MICRO_HABIT", record.id);

  return toMutationResult("MICRO_HABIT", "RECORDED", record, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
}

/** G-D13: การเปลี่ยนแปลงของฉัน in rounds 1 and 5, recorded like the dream card. */
async function recordMyChangeInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: PatientProgramRoundToolMyChangeRequest,
  now: Date,
): Promise<PatientProgramRoundToolMutationResult> {
  const context = await lockActivePatientProgram(
    transaction,
    actor,
    input.patientProgramId.toLowerCase(),
    { stepCode: "MY_CHANGE", roundNumber: input.roundNumber },
  );
  const { access, program } = context;
  const receipt = await findRoundRecordingReceipt(transaction, context, input, "MY_CHANGE");

  if (!isMyChangeRound(input.roundNumber)) {
    throw new ValidationError("การเปลี่ยนแปลงของฉันบันทึกได้ในครั้งที่ 1 และ 5");
  }

  const existing = await transaction.patientProgramRoundMyChange.findUnique({
    where: { patientProgramId_roundNumber: { patientProgramId: program.id, roundNumber: input.roundNumber } },
    select: myChangeMutationSelect,
  });

  if (receipt && existing) return toMutationResult("MY_CHANGE", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  if (receipt && !existing) throw new ConflictError("ไม่พบรายการที่บันทึกไว้ของคำขอนี้");
  assertPatientMayRecordOver(context, existing);
  if (existing && !input.submissionNonce) {
    if (
      existing.currentText !== input.currentText ||
      existing.futureText !== input.futureText ||
      existing.threeMonthsLaterText !== input.threeMonthsLaterText
    ) {
      throw new ConflictError("การเปลี่ยนแปลงของฉันถูกบันทึกแล้วและไม่สามารถแก้ไขในรอบนี้ได้");
    }

    return toMutationResult("MY_CHANGE", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  }

  await assertRoundWritable(transaction, program.id, input.roundNumber);
  await assertToolInPlan(transaction, program.id, "MY_CHANGE", input.roundNumber);

  const values = {
    recordedByUserId: access.actor.userId,
    recordedAt: now,
    currentText: input.currentText,
    futureText: input.futureText,
    threeMonthsLaterText: input.threeMonthsLaterText,
  };
  const record = existing
    ? await transaction.patientProgramRoundMyChange.update({ where: { id: existing.id }, data: values, select: myChangeMutationSelect })
    : await transaction.patientProgramRoundMyChange.create({
      data: { patientProgramId: program.id, roundNumber: input.roundNumber, ...values },
      select: myChangeMutationSelect,
    });

  await linkRoundToolRoundActivity(transaction, context, {
    toolCode: "MY_CHANGE",
    linkedRecordType: "MY_CHANGE",
    linkedRecordId: record.id,
    performedAt: now,
    roundNumber: input.roundNumber,
  });

  await auditRecordedActivity(transaction, {
    action: "patient_program.round_tool.my_change_recorded",
    resourceType: "PatientProgramRoundMyChange",
    resourceId: record.id,
    activity: "MY_CHANGE",
    patientProgramId: program.id,
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    hospitalId: access.target.hospitalId,
    actorUserId: access.actor.userId,
    roundNumber: input.roundNumber,
  });

  await recordRoundRecordingReceipt(transaction, context, input, "MY_CHANGE", record.id);

  return toMutationResult("MY_CHANGE", "RECORDED", record, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
}

/**
 * G-D4: round 2 ทบทวนแผนสุขภาพ. Staff and the assigned อสม. only (STAFF_REVIEW): the Program is locked with the
 * manage capability and without the patient self-recording path, so a Patient or caregiver is refused.
 */
async function recordPlanReviewInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: PatientProgramRoundToolPlanReviewRequest,
  now: Date,
): Promise<PatientProgramRoundToolMutationResult> {
  const context = await lockActivePatientProgram(transaction, actor, input.patientProgramId.toLowerCase());
  const { access, program } = context;

  if (input.roundNumber !== PLAN_REVIEW_RECORD_ROUND) {
    throw new ValidationError("The plan review record belongs to round 2");
  }

  const receipt = await findRoundRecordingReceipt(transaction, context, input, "HEALTH_PLAN_REVIEW");
  const existing = await transaction.patientProgramRoundPlanReview.findUnique({
    where: { patientProgramId_roundNumber: { patientProgramId: program.id, roundNumber: input.roundNumber } },
    select: planReviewMutationSelect,
  });

  if (receipt && existing) return toMutationResult("PLAN_REVIEW", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  if (receipt && !existing) throw new ConflictError("ไม่พบรายการที่บันทึกไว้ของคำขอนี้");
  if (existing && !input.submissionNonce) {
    if (
      existing.followedPlan !== input.followedPlan ||
      existing.whatHappened !== input.whatHappened ||
      existing.planAdjusted !== input.planAdjusted ||
      existing.adjustmentNote !== input.adjustmentNote
    ) {
      throw new ConflictError("การทบทวนแผนสุขภาพถูกบันทึกแล้วและไม่สามารถแก้ไขในรอบนี้ได้");
    }

    return toMutationResult("PLAN_REVIEW", "ALREADY_RECORDED", existing, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
  }

  await assertRoundWritable(transaction, program.id, input.roundNumber);
  await assertToolInPlan(transaction, program.id, "PLAN_REVIEW", input.roundNumber);

  const values = {
    recordedByUserId: access.actor.userId,
    recordedAt: now,
    followedPlan: input.followedPlan,
    whatHappened: input.whatHappened,
    planAdjusted: input.planAdjusted,
    adjustmentNote: input.adjustmentNote,
  };
  const record = existing
    ? await transaction.patientProgramRoundPlanReview.update({ where: { id: existing.id }, data: values, select: planReviewMutationSelect })
    : await transaction.patientProgramRoundPlanReview.create({
      data: { patientProgramId: program.id, roundNumber: input.roundNumber, ...values },
      select: planReviewMutationSelect,
    });

  await linkRoundToolRoundActivity(transaction, context, {
    toolCode: "HEALTH_PLAN_REVIEW",
    linkedRecordType: "PLAN_REVIEW",
    linkedRecordId: record.id,
    performedAt: now,
    roundNumber: input.roundNumber,
  });

  await auditRecordedActivity(transaction, {
    action: "patient_program.round_tool.plan_review_recorded",
    resourceType: "PatientProgramRoundPlanReview",
    resourceId: record.id,
    activity: "PLAN_REVIEW",
    patientProgramId: program.id,
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    hospitalId: access.target.hospitalId,
    actorUserId: access.actor.userId,
    roundNumber: input.roundNumber,
  });

  await recordRoundRecordingReceipt(transaction, context, input, "HEALTH_PLAN_REVIEW", record.id);

  return toMutationResult("PLAN_REVIEW", "RECORDED", record, access.target.hospitalId, access.patient.patientHospitalRelationshipId);
}

export async function recordPatientProgramRoundToolRoutine(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientProgramRoundToolServiceDependencies = {},
): Promise<PatientProgramRoundToolMutationResult> {
  const parsed = patientProgramRoundToolRoutineRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Routine round tool data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => recordRoutineInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function recordPatientProgramRoundToolFloatingChart(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientProgramRoundToolServiceDependencies = {},
): Promise<PatientProgramRoundToolMutationResult> {
  const parsed = patientProgramRoundToolFloatingChartRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Floating chart round tool data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => recordFloatingChartInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function recordPatientProgramRoundToolDreamCard(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientProgramRoundToolServiceDependencies = {},
): Promise<PatientProgramRoundToolMutationResult> {
  const parsed = patientProgramRoundToolDreamCardRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Dream card round tool data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => recordDreamCardInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function recordPatientProgramRoundToolConfidence(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientProgramRoundToolServiceDependencies = {},
): Promise<PatientProgramRoundToolMutationResult> {
  const parsed = patientProgramRoundToolConfidenceRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Confidence round tool data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => recordConfidenceInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function recordPatientProgramRoundToolHealthChoice(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientProgramRoundToolServiceDependencies = {},
): Promise<PatientProgramRoundToolMutationResult> {
  const parsed = patientProgramRoundToolHealthChoiceRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Health choice round tool data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => recordHealthChoiceInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function recordPatientProgramRoundToolMicroHabit(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientProgramRoundToolServiceDependencies = {},
): Promise<PatientProgramRoundToolMutationResult> {
  const parsed = patientProgramRoundToolMicroHabitRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Micro-habit round tool data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => recordMicroHabitInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function recordPatientProgramRoundToolMyChange(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientProgramRoundToolServiceDependencies = {},
): Promise<PatientProgramRoundToolMutationResult> {
  const parsed = patientProgramRoundToolMyChangeRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("My change round tool data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => recordMyChangeInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function recordPatientProgramRoundToolPlanReview(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientProgramRoundToolServiceDependencies = {},
): Promise<PatientProgramRoundToolMutationResult> {
  const parsed = patientProgramRoundToolPlanReviewRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Plan review round tool data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => recordPlanReviewInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function associatePatientProgramRoundToolArtifact(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientProgramRoundToolServiceDependencies = {},
): Promise<PatientProgramRoundToolArtifactAssociationResult> {
  const parsed = patientProgramRoundToolArtifactAssociationRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Round tool evidence association data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => associateArtifactInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}
