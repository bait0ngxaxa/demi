import "server-only";

import { createHash } from "node:crypto";

import { AppointmentStatus, Prisma, type PrismaClient } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { runSerializableTransaction } from "@/lib/db/serializable-transaction";
import { isTransactionConflictError, type UniqueConstraint } from "@/lib/db/transaction-error";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import {
  getAccessibleGoalPlanActivityContextForProgram,
  getAccessiblePreProgramGoalPlanActivityContext,
} from "@/modules/goals/services/goal-query-service";
import {
  resolvePatientProgramByIdAccessContext,
  type PatientProgramAccessContext,
} from "@/modules/patient-program/services/patient-program-access-service";
import { PATIENT_PROGRAM_MANAGE_CAPABILITY } from "@/modules/patient-program/policies/patient-program-policy";
import { toProgramRoundNumber } from "@/modules/patient-program-rounds/domain/round-catalog";
import { RoundConflictError } from "@/modules/patient-program-rounds/domain/round-conflict-error";
import { assertServiceDateConfirmed } from "@/modules/patient-program-rounds/services/round-service-date-confirmation";
import { assertFollowupRoundWritable, currentOpenRound } from "@/modules/patient-program-rounds/services/round-sequencing";
import { lockActivePatientProgram } from "@/modules/patient-program/services/patient-program-lifecycle-service";
import {
  ApplicationError,
  ConflictError,
  ForbiddenError,
  InfrastructureError,
  FieldValidationError,
  ValidationError,
} from "@/shared/errors/application-error";
import { confirmedWarningsMetadata } from "@/shared/save-warnings/save-warning";
import { isServiceDateAfter, SERVICE_DATE_FUTURE_MESSAGE, serviceDateToUtcDate } from "@/shared/time/service-date";

import type { FollowupProgressStatus } from "../domain/followup-definitions";
import {
  FollowupProgressIncompleteError,
  followupProgressCoverage,
  isFollowupProgressComplete,
} from "../domain/followup-progress-coverage";
import { FOLLOWUP_RECORD_CAPABILITY } from "../policies/followup-policy";
import {
  followupCreateRequestSchema,
  followupProgramCreateRequestSchema,
  type FollowupProgramCreateRequest,
  type FollowupCreateRequest,
} from "../schemas/followup-schemas";
import { resolveFollowupAccessContext } from "./followup-access-service";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

/** The next attempt replays the same submission, or derives the next round from the committed Follow-up. */
export const FOLLOWUP_UNIQUE_RACES: readonly UniqueConstraint[] = [
  { model: "PatientFollowup", fields: ["submissionNonce"] },
  { model: "PatientFollowup", fields: ["patientProgramId", "roundNumber"] },
  { model: "PatientFollowup", fields: ["patientHospitalRelationshipId", "roundNumber"] },
];

export type FollowupDatabase = PrismaClient;

export type FollowupServiceDependencies = {
  database?: FollowupDatabase;
  now?: () => Date;
  transactionRetries?: number;
};

export type FollowupSubmissionResult = {
  followupId: string;
  patientProgramId: string | null;
  patientHospitalRelationshipId: string;
  hospitalId: string;
  roundNumber: number;
  recordedAt: Date;
  createdAt: Date;
};

type NormalizedFollowupProgress = {
  goalActivityCode: string;
  status: FollowupProgressStatus;
  achievedDays: number | null;
  note: string | null;
};

type NormalizedFollowupRequest = {
  patientHospitalRelationshipId: string;
  patientProgramId: string | null;
  submissionNonce: string;
  appointmentId: string | null;
  sourceGoalPlanId: string | null;
  serviceDate: string;
  planAdjusted: boolean;
  hasObstacle: boolean;
  obstacleNote: string | null;
  weight: number | null;
  waistCircumference: number | null;
  systolicBloodPressure: number | null;
  diastolicBloodPressure: number | null;
  bloodSugar: number | null;
  heightCm: number | null;
  confidenceScore: number | null;
  reflectionNote: string | null;
  followedPlan: boolean | null;
  expertAdvice: string | null;
  confidencePlan: string | null;
  generalNote: string | null;
  activityProgress: NormalizedFollowupProgress[];
};

const followupRetrySelect = {
  id: true,
  patientHospitalRelationshipId: true,
  patientProgramId: true,
  createdByUserId: true,
  submissionNonce: true,
  submissionRequestHash: true,
  roundNumber: true,
  recordedAt: true,
  createdAt: true,
} satisfies Prisma.PatientFollowupSelect;

type FollowupRetryRecord = Prisma.PatientFollowupGetPayload<{
  select: typeof followupRetrySelect;
}>;

const followupSubmissionSelect = {
  id: true,
  patientHospitalRelationshipId: true,
  patientProgramId: true,
  roundNumber: true,
  recordedAt: true,
  createdAt: true,
} satisfies Prisma.PatientFollowupSelect;

type FollowupSubmissionRecord = Prisma.PatientFollowupGetPayload<{
  select: typeof followupSubmissionSelect;
}>;

function getDatabase(dependencies: FollowupServiceDependencies): FollowupDatabase {
  return dependencies.database ?? getPrisma();
}

function getNow(dependencies: FollowupServiceDependencies): Date {
  const now = dependencies.now ? dependencies.now() : new Date();
  const copy = new Date(now.getTime());

  if (Number.isNaN(copy.getTime())) {
    throw new InfrastructureError("Follow-up time could not be resolved");
  }

  return copy;
}

function normalizeDatabaseError(error: unknown): ApplicationError {
  if (error instanceof ApplicationError) {
    return error;
  }

  if (isTransactionConflictError(error)) {
    return new ConflictError("The Follow-up operation conflicted with another request");
  }

  return toInfrastructureError("followups.followup-service", error, "Follow-up could not be saved");
}

function runSerializable<T>(
  database: FollowupDatabase,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  retryLimit?: number,
): Promise<T> {
  return runSerializableTransaction(database, operation, retryLimit, { retryUniqueViolations: FOLLOWUP_UNIQUE_RACES });
}

function nullableText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function nullableUuid(value: string | null | undefined): string | null {
  return value ? value.toLowerCase() : null;
}

function normalizeFollowupInput(
  input: FollowupCreateRequest,
  patientProgramId: string | null = null,
): NormalizedFollowupRequest {
  return {
    patientHospitalRelationshipId: input.patientHospitalRelationshipId.toLowerCase(),
    patientProgramId: patientProgramId?.toLowerCase() ?? null,
    submissionNonce: input.submissionNonce.toLowerCase(),
    appointmentId: nullableUuid(input.appointmentId),
    sourceGoalPlanId: nullableUuid(input.sourceGoalPlanId),
    serviceDate: input.serviceDate,
    planAdjusted: input.planAdjusted,
    hasObstacle: input.hasObstacle,
    obstacleNote: input.hasObstacle ? nullableText(input.obstacleNote) : null,
    weight: input.weight ?? null,
    waistCircumference: input.waistCircumference ?? null,
    systolicBloodPressure: input.systolicBloodPressure ?? null,
    diastolicBloodPressure: input.diastolicBloodPressure ?? null,
    bloodSugar: input.bloodSugar ?? null,
    heightCm: input.heightCm ?? null,
    confidenceScore: input.confidenceScore ?? null,
    reflectionNote: nullableText(input.reflectionNote),
    followedPlan: input.followedPlan ?? null,
    expertAdvice: nullableText(input.expertAdvice),
    confidencePlan: nullableText(input.confidencePlan),
    generalNote: nullableText(input.generalNote),
    activityProgress: input.activityProgress
      .map((row) => ({
        goalActivityCode: row.goalActivityCode.trim(),
        status: row.status,
        achievedDays: row.achievedDays ?? null,
        note: nullableText(row.note),
      }))
      .sort((left, right) => left.goalActivityCode.localeCompare(right.goalActivityCode)),
  };
}

function createFollowupRequestHash(
  actor: ActorContext,
  patientHospitalRelationshipId: string,
  input: NormalizedFollowupRequest,
): string {
  const canonicalPayload = {
    actorUserId: actor.userId.toLowerCase(),
    patientHospitalRelationshipId,
    ...(input.patientProgramId ? { patientProgramId: input.patientProgramId } : {}),
    appointmentId: input.appointmentId,
    sourceGoalPlanId: input.sourceGoalPlanId,
    serviceDate: input.serviceDate,
    planAdjusted: input.planAdjusted,
    hasObstacle: input.hasObstacle,
    obstacleNote: input.obstacleNote,
    weight: input.weight,
    waistCircumference: input.waistCircumference,
    systolicBloodPressure: input.systolicBloodPressure,
    diastolicBloodPressure: input.diastolicBloodPressure,
    bloodSugar: input.bloodSugar,
    confidenceScore: input.confidenceScore,
    reflectionNote: input.reflectionNote,
    confidencePlan: input.confidencePlan,
    generalNote: input.generalNote,
    activityProgress: input.activityProgress,
    // R2-D/F fields join the hash only when present, so earlier request hashes stay comparable.
    ...(input.heightCm !== null ? { heightCm: input.heightCm } : {}),
    ...(input.followedPlan !== null ? { followedPlan: input.followedPlan } : {}),
    ...(input.expertAdvice !== null ? { expertAdvice: input.expertAdvice } : {}),
  };

  return createHash("sha256").update(JSON.stringify(canonicalPayload), "utf8").digest("hex");
}

function toSubmissionResult(
  record: FollowupSubmissionRecord | FollowupRetryRecord,
  hospitalId: string,
): FollowupSubmissionResult {
  return {
    followupId: record.id,
    patientProgramId: record.patientProgramId ?? null,
    patientHospitalRelationshipId: record.patientHospitalRelationshipId,
    hospitalId,
    roundNumber: record.roundNumber,
    recordedAt: record.recordedAt,
    createdAt: record.createdAt,
  };
}

function hasSameCreateRequestIdentity(
  existing: FollowupRetryRecord,
  actor: ActorContext,
  patientHospitalRelationshipId: string,
  submissionRequestHash: string,
  patientProgramId: string | null = null,
): boolean {
  return (
    existing.patientHospitalRelationshipId === patientHospitalRelationshipId &&
    (existing.patientProgramId ?? null) === patientProgramId &&
    existing.createdByUserId === actor.userId &&
    existing.submissionRequestHash === submissionRequestHash
  );
}

async function assertCompletedAppointment(
  transaction: Prisma.TransactionClient,
  patientHospitalRelationshipId: string,
  appointmentId: string,
): Promise<void> {
  const appointment = await transaction.patientAppointment.findFirst({
    where: {
      id: appointmentId,
      patientHospitalRelationshipId,
    },
    select: {
      id: true,
      status: true,
    },
  });

  if (!appointment || appointment.status !== AppointmentStatus.COMPLETED) {
    throw new ConflictError("The selected Appointment is not a completed Appointment for this patient");
  }
}

async function assertGoalActivityProgress(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: NormalizedFollowupRequest,
): Promise<void> {
  if (!input.sourceGoalPlanId) {
    // D2: the schema already requires the plan of a Program Follow-up; refuse here too.
    if (input.patientProgramId) {
      throw new ValidationError("A Program Follow-up requires its source Goal Plan");
    }

    if (input.activityProgress.length > 0) {
      throw new ValidationError("Goal activity progress requires a selected Goal Plan");
    }

    return;
  }

  const goalPlan = input.patientProgramId
    ? await getAccessibleGoalPlanActivityContextForProgram(
        actor,
        input.patientProgramId,
        input.sourceGoalPlanId,
        { database: transaction },
      )
    : await getAccessiblePreProgramGoalPlanActivityContext(
        actor,
        input.patientHospitalRelationshipId,
        input.sourceGoalPlanId,
        { database: transaction },
      );
  const coverage = followupProgressCoverage(
    goalPlan.items.map((item) => item.activityCode),
    input.activityProgress,
  );

  if (coverage.unknownActivityCodes.length > 0) {
    throw new ValidationError("Follow-up progress contains an activity outside the selected Goal Plan");
  }

  // D1: a Program Follow-up reports every activity of its plan exactly once; pre-Program ones may report a subset.
  if (input.patientProgramId && !isFollowupProgressComplete(coverage)) {
    throw new FollowupProgressIncompleteError();
  }
}

async function createInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: FollowupCreateRequest,
  now: Date,
  patientProgramId: string | null = null,
  programAccessOverride?: PatientProgramAccessContext,
): Promise<FollowupSubmissionResult> {
  const normalizedInput = normalizeFollowupInput(input, patientProgramId);
  const programAccess = normalizedInput.patientProgramId
    ? programAccessOverride ??
      (await resolvePatientProgramByIdAccessContext(
        actor,
        normalizedInput.patientProgramId,
        PATIENT_PROGRAM_MANAGE_CAPABILITY,
        transaction,
      ))
    : null;
  let authoritativeActor = programAccess?.actor ?? actor;
  const normalized = programAccess
    ? {
        ...normalizedInput,
        patientHospitalRelationshipId: programAccess.patient.patientHospitalRelationshipId,
      }
    : normalizedInput;
  let access = await resolveFollowupAccessContext(
    authoritativeActor,
    normalized.patientHospitalRelationshipId,
    FOLLOWUP_RECORD_CAPABILITY,
    transaction,
  );
  const submissionRequestHash = createFollowupRequestHash(
    authoritativeActor,
    access.patient.patientHospitalRelationshipId,
    normalized,
  );

  const existing = await transaction.patientFollowup.findUnique({
    where: { submissionNonce: normalized.submissionNonce },
    select: followupRetrySelect,
  });

  if (existing) {
    if (
      !hasSameCreateRequestIdentity(
        existing,
        authoritativeActor,
        access.patient.patientHospitalRelationshipId,
        submissionRequestHash,
        normalized.patientProgramId,
      )
    ) {
      throw new ConflictError("This Follow-up submission token has already been used");
    }

    return toSubmissionResult(existing, access.target.hospitalId);
  }

  if (isServiceDateAfter(normalized.serviceDate, now)) {
    throw new FieldValidationError("serviceDate", SERVICE_DATE_FUTURE_MESSAGE);
  }

  if (normalized.appointmentId) {
    await assertCompletedAppointment(
      transaction,
      access.patient.patientHospitalRelationshipId,
      normalized.appointmentId,
    );
  }

  if (normalized.patientProgramId) {
    const locked = await lockActivePatientProgram(
      transaction,
      actor,
      normalized.patientProgramId,
    );
    access = await resolveFollowupAccessContext(
      actor,
      locked.access.patient.patientHospitalRelationshipId,
      FOLLOWUP_RECORD_CAPABILITY,
      transaction,
    );
    authoritativeActor = locked.access.actor;
  }

  const latest = await transaction.patientFollowup.findFirst({
    where: normalized.patientProgramId
      ? { patientProgramId: normalized.patientProgramId }
      : {
          patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
          patientProgramId: null,
        },
    orderBy: [{ roundNumber: "desc" }],
    select: { roundNumber: true },
  });
  const roundNumber = normalized.patientProgramId
    ? (await currentOpenRound(transaction, normalized.patientProgramId)) - 2
    : (latest?.roundNumber ?? 0) + 1;

  if (normalized.patientProgramId) {
    // SR-D5: Follow-up k is the vitals and plan review of Program round k + 2.
    await assertFollowupRoundWritable(transaction, normalized.patientProgramId, toProgramRoundNumber(roundNumber));
    if (await transaction.patientFollowup.findFirst({ where: { patientProgramId: normalized.patientProgramId, roundNumber }, select: { id: true } })) {
      throw new RoundConflictError("ครั้งนี้บันทึกติดตามผลแล้ว");
    }
  }

  // After round sequencing, so a refused round reports its own reason; still before any write.
  await assertGoalActivityProgress(transaction, authoritativeActor, normalized);

  const confirmedWarnings = await assertServiceDateConfirmed(transaction, {
    serviceDate: normalized.serviceDate,
    now,
    confirmWarnings: input.confirmWarnings,
    patientProgramId: normalized.patientProgramId,
    beforeRoundNumber: toProgramRoundNumber(roundNumber),
  });

  const followup = await transaction.patientFollowup.create({
    data: {
      patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      patientProgramId: normalized.patientProgramId,
      appointmentId: normalized.appointmentId,
      sourceGoalPlanId: normalized.sourceGoalPlanId,
      createdByUserId: authoritativeActor.userId,
      roundNumber,
      submissionNonce: normalized.submissionNonce,
      submissionRequestHash,
      recordedAt: now,
      serviceDate: serviceDateToUtcDate(normalized.serviceDate),
      planAdjusted: normalized.planAdjusted,
      hasObstacle: normalized.hasObstacle,
      obstacleNote: normalized.obstacleNote,
      weight: normalized.weight,
      waistCircumference: normalized.waistCircumference,
      systolicBloodPressure: normalized.systolicBloodPressure,
      diastolicBloodPressure: normalized.diastolicBloodPressure,
      bloodSugar: normalized.bloodSugar,
      heightCm: normalized.heightCm,
      confidenceScore: normalized.confidenceScore,
      reflectionNote: normalized.reflectionNote,
      followedPlan: normalized.followedPlan,
      expertAdvice: normalized.expertAdvice,
      confidencePlan: normalized.confidencePlan,
      generalNote: normalized.generalNote,
      createdAt: now,
      ...(normalized.activityProgress.length > 0
        ? {
            activityProgress: {
              create: normalized.activityProgress.map((progress) => ({
                goalActivityCode: progress.goalActivityCode,
                status: progress.status,
                achievedDays: progress.achievedDays,
                note: progress.note,
                createdAt: now,
              })),
            },
          }
        : {}),
    },
    select: followupSubmissionSelect,
  });

  await recordAuditEvent(
    {
      actorUserId: authoritativeActor.userId,
      action: "followup.created",
      resourceType: "PatientFollowup",
      resourceId: followup.id,
      metadata: {
        followupId: followup.id,
        ...(normalized.patientProgramId
          ? { patientProgramId: normalized.patientProgramId }
          : {}),
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
        hospitalId: access.target.hospitalId,
        roundNumber: followup.roundNumber,
        ...(normalized.appointmentId ? { appointmentId: normalized.appointmentId } : {}),
        ...(normalized.sourceGoalPlanId ? { sourceGoalPlanId: normalized.sourceGoalPlanId } : {}),
        ...confirmedWarningsMetadata(confirmedWarnings),
      },
    },
    transaction,
  );

  return toSubmissionResult(followup, access.target.hospitalId);
}

function toRelationshipFollowupInput(
  input: FollowupProgramCreateRequest,
  patientHospitalRelationshipId: string,
): FollowupCreateRequest {
  const { patientProgramId, ...payload } = input;
  void patientProgramId;

  return {
    patientHospitalRelationshipId,
    ...payload,
  };
}

export async function createFollowup(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: FollowupServiceDependencies = {},
): Promise<FollowupSubmissionResult> {
  const parsed = followupCreateRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Follow-up submission data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => createInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function createFollowupForProgram(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: FollowupServiceDependencies = {},
): Promise<FollowupSubmissionResult> {
  const parsed = followupProgramCreateRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Program Follow-up submission data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      async (transaction) => {
        const programAccess = await resolvePatientProgramByIdAccessContext(
          actor,
          parsed.data.patientProgramId.toLowerCase(),
          PATIENT_PROGRAM_MANAGE_CAPABILITY,
          transaction,
        );

        return createInTransaction(
          transaction,
          actor,
          toRelationshipFollowupInput(
            parsed.data,
            programAccess.patient.patientHospitalRelationshipId,
          ),
          getNow(dependencies),
          parsed.data.patientProgramId,
          programAccess,
        );
      },
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export const followupServiceInternals = {
  assertCompletedAppointment,
  assertGoalActivityProgress,
  createFollowupRequestHash,
  createInTransaction,
  hasSameCreateRequestIdentity,
  normalizeDatabaseError,
  normalizeFollowupInput,
  runSerializable,
  toRelationshipFollowupInput,
};
