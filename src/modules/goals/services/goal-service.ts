import "server-only";

import { Prisma, type PrismaClient } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import {
  resolvePatientProgramByIdAccessContext,
  type PatientProgramAccessContext,
} from "@/modules/patient-program/services/patient-program-access-service";
import { PATIENT_PROGRAM_MANAGE_CAPABILITY } from "@/modules/patient-program/policies/patient-program-policy";
import {
  GOAL_PLAN_ROUND,
  toProgramRoundNumber,
} from "@/modules/patient-program-rounds/domain/round-catalog";
import {
  assertFollowupRoundWritable,
  assertRoundWritable,
} from "@/modules/patient-program-rounds/services/round-sequencing";
import { lockActivePatientProgram } from "@/modules/patient-program/services/patient-program-lifecycle-service";
import { getAccessibleScreeningSummary } from "@/modules/screening/services/screening-query-service";
import {
  ApplicationError,
  ConflictError,
  ForbiddenError,
  InfrastructureError,
  NotFoundError,
  ValidationError,
} from "@/shared/errors/application-error";

import { getGoalTemplate, GOAL_TEMPLATE_KEY, GOAL_TEMPLATE_VERSION } from "../domain/goal-templates";
import {
  validateGoalPlanInput,
  type ValidatedGoalPlan,
  type ValidatedGoalPlanBooklet,
} from "../domain/goal-validation";
import { GOAL_PLAN_CAPABILITY } from "../policies/goal-policy";
import {
  goalPlanProgramSubmitRequestSchema,
  goalPlanSubmitRequestSchema,
  type GoalPlanProgramSubmitRequest,
  type GoalPlanSubmitRequest,
} from "../schemas/goal-schemas";
import { resolveGoalPlanHorizon } from "./goal-plan-horizon-resolver";
import {
  resolveGoalAccessContext,
  type GoalAccessContext,
} from "./goal-access-service";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type GoalDatabase = PrismaClient;

export type GoalServiceDependencies = {
  database?: GoalDatabase;
  now?: () => Date;
  transactionRetries?: number;
};

export type GoalPlanSubmissionResult = {
  goalPlanId: string;
  patientProgramId: string | null;
  patientHospitalRelationshipId: string;
  hospitalId: string;
  roundNumber: number;
  createdAt: Date;
};

type GoalPlanRetrySnapshot = {
  id: string;
  patientHospitalRelationshipId: string;
  patientProgramId: string | null;
  createdByUserId: string;
  sourceScreeningAssessmentId: string | null;
  sourceFollowupId: string | null;
  submissionNonce: string;
  templateKey: string;
  templateVersion: string;
  roundNumber: number;
  primaryGoalCode: string;
  primaryGoalNote: string | null;
  weeklyNote: string | null;
  createdAt: Date;
  items: Array<{
    activityCode: string;
    targetDays: number;
    targetValue: number | null;
    targetUnit: string | null;
    sortOrder: number;
  }>;
};

const DEFAULT_TRANSACTION_RETRIES = 2;

/** R2-E: the booklet columns, in the order of ValidatedGoalPlanBooklet. */
const BOOKLET_COLUMNS = [
  "planHorizon",
  "goalWeightLossKg",
  "goalWaistCm",
  "goalBloodSugarMgDl",
  "goalHba1cPercent",
  "goalCustomText",
  "foodPlanText",
  "foodStartDate",
  "foodNotSet",
  "exercisePlanText",
  "exerciseStartDate",
  "exerciseNotSet",
  "otherPlanText",
  "otherStartDate",
  "problemsAfterOneMonth",
  "patientSignatureName",
  "witnessSignatureName",
] as const satisfies readonly (keyof ValidatedGoalPlanBooklet)[];

const goalPlanBookletSelect = Object.fromEntries(BOOKLET_COLUMNS.map((column) => [column, true])) as {
  [Column in (typeof BOOKLET_COLUMNS)[number]]: true;
};

function bookletSnapshot(values: Partial<Record<keyof ValidatedGoalPlanBooklet, unknown>> | null): string {
  return JSON.stringify(
    BOOKLET_COLUMNS.map((column) => {
      const value = values?.[column] ?? null;
      return value instanceof Date ? value.toISOString() : value;
    }),
  );
}

const goalPlanRetrySelect = {
  id: true,
  patientHospitalRelationshipId: true,
  patientProgramId: true,
  createdByUserId: true,
  sourceScreeningAssessmentId: true,
  sourceFollowupId: true,
  submissionNonce: true,
  templateKey: true,
  templateVersion: true,
  roundNumber: true,
  primaryGoalCode: true,
  primaryGoalNote: true,
  weeklyNote: true,
  ...goalPlanBookletSelect,
  createdAt: true,
  items: {
    orderBy: { sortOrder: "asc" },
    select: {
      activityCode: true,
      targetDays: true,
      targetValue: true,
      targetUnit: true,
      sortOrder: true,
    },
  },
} satisfies Prisma.PatientGoalPlanSelect;

type GoalPlanRetryRecord = Prisma.PatientGoalPlanGetPayload<{
  select: typeof goalPlanRetrySelect;
}>;

function getDatabase(dependencies: GoalServiceDependencies): GoalDatabase {
  return dependencies.database ?? getPrisma();
}

function getNow(dependencies: GoalServiceDependencies): Date {
  return dependencies.now ? new Date(dependencies.now().getTime()) : new Date();
}

function isKnownRequestError(error: unknown, code: string): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}

function isRetryableTransactionError(error: unknown): boolean {
  return isKnownRequestError(error, "P2034") || isKnownRequestError(error, "P2002");
}

function normalizeDatabaseError(error: unknown): ApplicationError {
  if (error instanceof ApplicationError) {
    return error;
  }

  if (isKnownRequestError(error, "P2002") || isKnownRequestError(error, "P2034")) {
    return new ConflictError("The Goal Plan submission conflicted with another request");
  }

  return toInfrastructureError("goals.goal-service", error, "Goal Plan could not be submitted");
}

async function runSerializable<T>(
  database: GoalDatabase,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  retryLimit: number,
): Promise<T> {
  let retryCount = 0;

  while (true) {
    try {
      return await database.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error: unknown) {
      if (!isRetryableTransactionError(error) || retryCount >= retryLimit) {
        throw error;
      }

      retryCount += 1;
    }
  }
}

function canonicalizeItems(items: GoalPlanRetrySnapshot["items"]): GoalPlanRetrySnapshot["items"] {
  return [...items]
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .map((item) => ({
      activityCode: item.activityCode,
      targetDays: item.targetDays,
      targetValue: item.targetValue,
      targetUnit: item.targetUnit,
      sortOrder: item.sortOrder,
    }));
}

function hasSamePlanPayload(
  existing: GoalPlanRetryRecord,
  actor: ActorContext,
  input: ValidatedGoalPlan,
  patientProgramId: string | null = null,
  sourceFollowupId: string | null = null,
): boolean {
  return (
    (existing.sourceFollowupId ?? null) === sourceFollowupId &&
    existing.patientHospitalRelationshipId === input.patientHospitalRelationshipId &&
    (existing.patientProgramId ?? null) === patientProgramId &&
    existing.createdByUserId === actor.userId &&
    existing.sourceScreeningAssessmentId === input.sourceScreeningAssessmentId &&
    existing.submissionNonce === input.submissionNonce &&
    existing.templateKey === GOAL_TEMPLATE_KEY &&
    existing.templateVersion === GOAL_TEMPLATE_VERSION &&
    existing.primaryGoalCode === input.primaryGoalCode &&
    existing.primaryGoalNote === input.primaryGoalNote &&
    existing.weeklyNote === input.weeklyNote &&
    bookletSnapshot(existing) === bookletSnapshot(input.booklet) &&
    JSON.stringify(canonicalizeItems(existing.items)) ===
      JSON.stringify(canonicalizeItems(input.items))
  );
}

async function assertSourceScreeningIsAccessible(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: ValidatedGoalPlan,
): Promise<void> {
  if (!input.sourceScreeningAssessmentId) {
    return;
  }

  const screening = await getAccessibleScreeningSummary(
    actor,
    input.patientHospitalRelationshipId,
    input.sourceScreeningAssessmentId,
    { database: transaction },
  );

  // R2-C: only a PAM (or a legacy combined screening) sources a Goal Plan.
  if (screening.instrument === "PROMS") {
    throw new ValidationError("A PROMs screening cannot source a Goal Plan");
  }
}

// The linked Follow-up must belong to the same locked Program, have answered "ปรับแผน",
// and not already have an adjusted plan.
async function assertAdjustedFollowupCanSourcePlan(
  transaction: Prisma.TransactionClient,
  patientProgramId: string,
  sourceFollowupId: string,
): Promise<{ followupRoundNumber: number }> {
  const followup = await transaction.patientFollowup.findFirst({
    where: { id: sourceFollowupId, patientProgramId },
    select: { planAdjusted: true, roundNumber: true },
  });

  if (!followup) {
    throw new NotFoundError();
  }

  if (followup.planAdjusted !== true) {
    throw new ValidationError("Only a Follow-up that chose to adjust the plan can source a new Goal Plan");
  }

  const linked = await transaction.patientGoalPlan.findUnique({
    where: { sourceFollowupId },
    select: { id: true },
  });

  if (linked) {
    throw new ConflictError("This Follow-up already has an adjusted Goal Plan");
  }

  return { followupRoundNumber: followup.roundNumber };
}

function toSubmissionResult(input: {
  goalPlanId: string;
  patientProgramId: string | null;
  patientHospitalRelationshipId: string;
  hospitalId: string;
  roundNumber: number;
  createdAt: Date;
}): GoalPlanSubmissionResult {
  return input;
}

function toGoalAccessContext(programAccess: PatientProgramAccessContext): GoalAccessContext {
  return {
    patient: {
      patientHospitalRelationshipId: programAccess.patient.patientHospitalRelationshipId,
      displayName: programAccess.patient.displayName,
      hospitalNumber: programAccess.patient.hospitalNumber,
      hospital: programAccess.patient.hospital,
    },
    target: programAccess.target,
  };
}

function toRelationshipGoalPlanInput(
  input: GoalPlanProgramSubmitRequest,
  patientHospitalRelationshipId: string,
): GoalPlanSubmitRequest {
  const { patientProgramId, sourceFollowupId, ...payload } = input;
  void patientProgramId;
  void sourceFollowupId;

  return {
    patientHospitalRelationshipId,
    ...payload,
  };
}

async function createInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: GoalPlanSubmitRequest,
  now: Date,
  patientProgramId: string | null = null,
  programAccessOverride?: PatientProgramAccessContext,
  sourceFollowupId: string | null = null,
): Promise<GoalPlanSubmissionResult> {
  const normalizedProgramId = patientProgramId?.toLowerCase() ?? null;
  const normalizedSourceFollowupId = sourceFollowupId?.toLowerCase() ?? null;

  if (normalizedSourceFollowupId && !normalizedProgramId) {
    throw new ValidationError("A source Follow-up can only be linked to a Program Goal Plan");
  }

  const programAccess = normalizedProgramId
    ? programAccessOverride ??
      (await resolvePatientProgramByIdAccessContext(
        actor,
        normalizedProgramId,
        PATIENT_PROGRAM_MANAGE_CAPABILITY,
        transaction,
      ))
    : null;
  let access = programAccess
    ? toGoalAccessContext(programAccess)
    : await resolveGoalAccessContext(
        actor,
        input.patientHospitalRelationshipId,
        GOAL_PLAN_CAPABILITY,
        transaction,
      );
  let authoritativeActor = programAccess?.actor ?? actor;
  const template = getGoalTemplate(GOAL_TEMPLATE_KEY, GOAL_TEMPLATE_VERSION);

  if (!template) {
    throw new InfrastructureError("Goal Plan prototype definitions are unavailable");
  }

  const validated = validateGoalPlanInput(
    normalizedProgramId
      ? {
          ...input,
          patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
        }
      : input,
    template,
    await resolveGoalPlanHorizon(transaction, normalizedProgramId, normalizedSourceFollowupId),
  );
  await assertSourceScreeningIsAccessible(transaction, authoritativeActor, validated);

  const existing = await transaction.patientGoalPlan.findUnique({
    where: { submissionNonce: validated.submissionNonce },
    select: goalPlanRetrySelect,
  });

  if (existing) {
    if (
      !hasSamePlanPayload(
        existing,
        authoritativeActor,
        validated,
        normalizedProgramId,
        normalizedSourceFollowupId,
      )
    ) {
      throw new ConflictError("This Goal Plan submission token has already been used");
    }

    return toSubmissionResult({
      goalPlanId: existing.id,
      patientProgramId: existing.patientProgramId ?? null,
      patientHospitalRelationshipId: existing.patientHospitalRelationshipId,
      hospitalId: access.target.hospitalId,
      roundNumber: existing.roundNumber,
      createdAt: existing.createdAt,
    });
  }

  if (normalizedProgramId) {
    const locked = await lockActivePatientProgram(transaction, actor, normalizedProgramId);
    access = toGoalAccessContext(locked.access);
    authoritativeActor = locked.access.actor;

    // SR-D5: the first plan is the round 2 step; an adjusted plan belongs to its Follow-up's round.
    if (normalizedSourceFollowupId) {
      const { followupRoundNumber } = await assertAdjustedFollowupCanSourcePlan(
        transaction,
        normalizedProgramId,
        normalizedSourceFollowupId,
      );
      await assertFollowupRoundWritable(transaction, normalizedProgramId, toProgramRoundNumber(followupRoundNumber));
    } else {
      await assertRoundWritable(transaction, normalizedProgramId, GOAL_PLAN_ROUND);
    }
  }

  const latest = await transaction.patientGoalPlan.findFirst({
    where: normalizedProgramId
      ? { patientProgramId: normalizedProgramId }
      : {
          patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
          patientProgramId: null,
        },
    orderBy: [{ roundNumber: "desc" }],
    select: { roundNumber: true },
  });
  const roundNumber = (latest?.roundNumber ?? 0) + 1;

  const plan = await transaction.patientGoalPlan.create({
    data: {
      patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      patientProgramId: normalizedProgramId,
      createdByUserId: authoritativeActor.userId,
      sourceScreeningAssessmentId: validated.sourceScreeningAssessmentId,
      sourceFollowupId: normalizedSourceFollowupId,
      submissionNonce: validated.submissionNonce,
      templateKey: template.key,
      templateVersion: template.version,
      roundNumber,
      primaryGoalCode: validated.primaryGoalCode,
      primaryGoalNote: validated.primaryGoalNote,
      weeklyNote: validated.weeklyNote,
      ...(validated.booklet ?? {}),
      createdAt: now,
      items: {
        create: validated.items.map((item) => ({
          activityCode: item.activityCode,
          targetDays: item.targetDays,
          targetValue: item.targetValue,
          targetUnit: item.targetUnit,
          sortOrder: item.sortOrder,
          createdAt: now,
        })),
      },
    },
    select: {
      id: true,
      createdAt: true,
      roundNumber: true,
    },
  });

  await recordAuditEvent(
    {
      actorUserId: authoritativeActor.userId,
      action: "goal_plan.created",
      resourceType: "PatientGoalPlan",
      resourceId: plan.id,
      metadata: {
        goalPlanId: plan.id,
        ...(normalizedProgramId ? { patientProgramId: normalizedProgramId } : {}),
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
        hospitalId: access.target.hospitalId,
        roundNumber: plan.roundNumber,
        templateVersion: template.version,
        ...(validated.sourceScreeningAssessmentId
          ? { sourceScreeningAssessmentId: validated.sourceScreeningAssessmentId }
          : {}),
        ...(normalizedSourceFollowupId ? { sourceFollowupId: normalizedSourceFollowupId } : {}),
      },
    },
    transaction,
  );

  return toSubmissionResult({
    goalPlanId: plan.id,
    patientProgramId: normalizedProgramId,
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    hospitalId: access.target.hospitalId,
    roundNumber: plan.roundNumber,
    createdAt: plan.createdAt,
  });
}

export async function createGoalPlan(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: GoalServiceDependencies = {},
): Promise<GoalPlanSubmissionResult> {
  const parsed = goalPlanSubmitRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Goal Plan submission data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => createInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries ?? DEFAULT_TRANSACTION_RETRIES,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function createGoalPlanForProgram(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: GoalServiceDependencies = {},
): Promise<GoalPlanSubmissionResult> {
  const parsed = goalPlanProgramSubmitRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Program Goal Plan submission data is invalid");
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
          toRelationshipGoalPlanInput(
            parsed.data,
            programAccess.patient.patientHospitalRelationshipId,
          ),
          getNow(dependencies),
          parsed.data.patientProgramId,
          programAccess,
          parsed.data.sourceFollowupId ?? null,
        );
      },
      dependencies.transactionRetries ?? DEFAULT_TRANSACTION_RETRIES,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export const goalServiceInternals = {
  assertSourceScreeningIsAccessible,
  canonicalizeItems,
  createInTransaction,
  hasSamePlanPayload,
  isRetryableTransactionError,
  normalizeDatabaseError,
  runSerializable,
  toGoalAccessContext,
  toRelationshipGoalPlanInput,
};

