import "server-only";

import { PatientProgramStatus, Prisma, type PrismaClient } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import {
  resolvePatientProgramByIdAccessContext,
  type PatientProgramAccessContext,
} from "@/modules/patient-program/services/patient-program-access-service";
import {
  PATIENT_PROGRAM_MANAGE_CAPABILITY,
  PATIENT_PROGRAM_READ_CAPABILITY,
  type PatientProgramCapability,
} from "@/modules/patient-program/policies/patient-program-policy";
import { patientProgramIdSchema } from "@/modules/patient-program/schemas/patient-program-schemas";
import { GOAL_PLAN_ROUND, toProgramRoundNumber } from "@/modules/patient-program-rounds/domain/round-catalog";
import {
  ApplicationError,
  ConflictError,
  ForbiddenError,
  InfrastructureError,
  NotFoundError,
} from "@/shared/errors/application-error";
import {
  getAccessibleScreeningSummary,
  getAccessibleScreeningSummaries,
  getLatestAccessibleScreeningSummary,
  type ScreeningSummary,
} from "@/modules/screening/services/screening-query-service";

import {
  getGoalActivity,
  getGoalTemplate,
  GOAL_TEMPLATE_KEY,
  GOAL_TEMPLATE_VERSION,
  type GoalActivityCategory,
  type GoalTemplate,
} from "../domain/goal-templates";
import { goalPlanHorizonForProgramRound, goalPlanTitle, type GoalPlanHorizon } from "../domain/goal-plan-horizon";
import { resolveGoalPlanHorizon } from "./goal-plan-horizon-resolver";
import { GOAL_PLAN_CAPABILITY, GOAL_READ_CAPABILITY } from "../policies/goal-policy";
import {
  goalPlanIdSchema,
  goalPlanRelationshipIdSchema,
} from "../schemas/goal-schemas";
import {
  resolveGoalAccessContext,
  type GoalPatientSummary,
} from "./goal-access-service";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type GoalQueryDatabase = PrismaClient | Prisma.TransactionClient;

export type GoalQueryDependencies = {
  database?: GoalQueryDatabase;
};

export type GoalPlanCreateDependencies = GoalQueryDependencies & {
  requestedScreeningId?: unknown;
  /** Program plans: the Follow-up that chose "ปรับแผน"; it sets the plan's horizon (G-D10). */
  sourceFollowupId?: string | null;
};

export type GoalScreeningContext = ScreeningSummary;

export type GoalHistoryItem = {
  goalPlanId: string;
  patientProgramId: string | null;
  roundNumber: number;
  createdAt: Date;
  createdByDisplayName: string;
  primaryGoalCode: string;
  primaryGoalLabel: string;
  activityCount: number;
  templateKey: string;
  templateVersion: string;
  sourceScreening: GoalScreeningContext | null;
};

export type GoalPlanOverview = {
  patient: GoalPatientSummary;
  latestScreening: GoalScreeningContext | null;
  latest: GoalHistoryItem | null;
  items: GoalHistoryItem[];
};

export type GoalPlanProgramOverview = GoalPlanOverview & {
  patientProgramId: string;
};

export type GoalPlanCreateContext = {
  patient: GoalPatientSummary;
  latestScreening: GoalScreeningContext | null;
  template: GoalTemplate;
  /** G-D10: the booklet form of the new plan, derived on the server as the create service does. */
  planHorizon: GoalPlanHorizon;
};

export type GoalPlanProgramCreateContext = GoalPlanCreateContext & {
  patientProgramId: string;
};

export type GoalPlanItemDetail = {
  goalPlanItemId: string;
  activityCode: string;
  activityLabel: string;
  activityCategory: GoalActivityCategory;
  targetDays: number;
  targetValue: number | null;
  targetUnit: string | null;
  sortOrder: number;
};

/** R2-E: the booklet fields of a booklet-v1 plan. Dates are calendar dates (YYYY-MM-DD). */
export type GoalPlanBookletDetail = {
  /** G-D10: which booklet form the plan was made with. */
  horizon: GoalPlanHorizon;
  goals: {
    weightLossKg: number | null;
    waistCm: number | null;
    bloodSugarMgDl: number | null;
    hba1cPercent: number | null;
    customText: string | null;
  };
  food: { notSet: boolean; planText: string | null; startDate: string | null };
  exercise: { notSet: boolean; planText: string | null; startDate: string | null };
  /** G-D11: "อื่นๆ" of a 1-month plan; null when not chosen. */
  other: { planText: string; startDate: string | null } | null;
  problemsAfterOneMonth: string | null;
  patientSignatureName: string | null;
  witnessSignatureName: string | null;
};

export type GoalPlanDetail = {
  patient: GoalPatientSummary;
  goalPlanId: string;
  patientProgramId: string | null;
  roundNumber: number;
  createdAt: Date;
  createdByDisplayName: string;
  primaryGoalCode: string;
  primaryGoalLabel: string;
  primaryGoalNote: string | null;
  weeklyNote: string | null;
  templateKey: string;
  templateVersion: string;
  sourceScreening: GoalScreeningContext | null;
  items: GoalPlanItemDetail[];
  /** Null for legacy-prototype-v1 plans. */
  booklet: GoalPlanBookletDetail | null;
  /** Program plans: the round the plan belongs to (2 = first plan; else its Follow-up's round). */
  programRoundNumber: number | null;
  /** R2-E: photo of the signed plan page (Program plans only). */
  signedPageEvidence: {
    artifactId: string;
    mediaType: string;
    byteSize: number;
    uploadedAt: Date;
    associatedAt: Date;
  } | null;
};

export type GoalPlanProgramDetail = Omit<GoalPlanDetail, "patientProgramId"> & {
  patientProgramId: string;
};

export type GoalPlanActivityReference = GoalPlanItemDetail;

export type AccessibleGoalPlanReference = {
  goalPlanId: string;
  patientProgramId: string | null;
  roundNumber: number;
  createdAt: Date;
  primaryGoalCode: string;
  primaryGoalLabel: string;
  primaryGoalNote: string | null;
  weeklyNote: string | null;
  items: GoalPlanActivityReference[];
};

const GOAL_HISTORY_LIMIT = 50;

const goalHistorySelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  createdAt: true,
  primaryGoalCode: true,
  templateKey: true,
  templateVersion: true,
  planHorizon: true,
  sourceScreeningAssessmentId: true,
  createdByUser: {
    select: {
      person: {
        select: {
          givenName: true,
          familyName: true,
        },
      },
    },
  },
  _count: {
    select: { items: true },
  },
} satisfies Prisma.PatientGoalPlanSelect;

const goalDetailSelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  createdAt: true,
  primaryGoalCode: true,
  primaryGoalNote: true,
  weeklyNote: true,
  templateKey: true,
  templateVersion: true,
  planHorizon: true,
  sourceScreeningAssessmentId: true,
  goalWeightLossKg: true,
  goalWaistCm: true,
  goalBloodSugarMgDl: true,
  goalHba1cPercent: true,
  goalCustomText: true,
  foodPlanText: true,
  foodStartDate: true,
  foodNotSet: true,
  exercisePlanText: true,
  exerciseStartDate: true,
  exerciseNotSet: true,
  otherPlanText: true,
  otherStartDate: true,
  problemsAfterOneMonth: true,
  patientSignatureName: true,
  witnessSignatureName: true,
  sourceFollowup: { select: { roundNumber: true } },
  serviceOneArtifactAssociation: {
    select: {
      createdAt: true,
      patientEvidenceArtifact: { select: { id: true, mediaType: true, byteSize: true, createdAt: true } },
    },
  },
  createdByUser: {
    select: {
      person: {
        select: {
          givenName: true,
          familyName: true,
        },
      },
    },
  },
  items: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      activityCode: true,
      targetDays: true,
      targetValue: true,
      targetUnit: true,
      sortOrder: true,
    },
  },
} satisfies Prisma.PatientGoalPlanSelect;

const goalPlanReferenceSelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  createdAt: true,
  primaryGoalCode: true,
  primaryGoalNote: true,
  weeklyNote: true,
  templateKey: true,
  templateVersion: true,
  planHorizon: true,
  items: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      id: true,
      activityCode: true,
      targetDays: true,
      targetValue: true,
      targetUnit: true,
      sortOrder: true,
    },
  },
} satisfies Prisma.PatientGoalPlanSelect;

type GoalHistoryRecord = Prisma.PatientGoalPlanGetPayload<{
  select: typeof goalHistorySelect;
}>;

type GoalDetailRecord = Prisma.PatientGoalPlanGetPayload<{
  select: typeof goalDetailSelect;
}>;

type GoalPlanReferenceRecord = Prisma.PatientGoalPlanGetPayload<{
  select: typeof goalPlanReferenceSelect;
}>;

function getDatabase(dependencies: GoalQueryDependencies): GoalQueryDatabase {
  return dependencies.database ?? getPrisma();
}

function toGoalPatientSummary(
  access: PatientProgramAccessContext,
): GoalPatientSummary {
  return {
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    displayName: access.patient.displayName,
    hospitalNumber: access.patient.hospitalNumber,
    hospital: access.patient.hospital,
  };
}

async function resolveGoalProgramAccess(
  actor: ActorContext | null | undefined,
  programId: unknown,
  database: GoalQueryDatabase,
  capability: PatientProgramCapability = PATIENT_PROGRAM_READ_CAPABILITY,
): Promise<PatientProgramAccessContext> {
  const parsedProgramId = patientProgramIdSchema.safeParse(programId);

  if (!parsedProgramId.success) {
    throw new NotFoundError();
  }

  return resolvePatientProgramByIdAccessContext(
    actor,
    parsedProgramId.data.toLowerCase(),
    capability,
    database,
  );
}

function toDisplayName(person: {
  givenName: string | null;
  familyName: string | null;
}): string {
  const nameParts = [person.givenName, person.familyName]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));

  return nameParts.join(" ") || "ไม่ระบุชื่อ";
}

function getHistoricalTemplate(templateKey: string, templateVersion: string): GoalTemplate {
  const template = getGoalTemplate(templateKey, templateVersion);

  if (!template) {
    throw new InfrastructureError("The historical Goal Plan template is unavailable");
  }

  return template;
}

/** G-D12: a 1-month booklet plan is titled with the 1-month booklet heading. */
function getPrimaryGoalLabel(template: GoalTemplate, primaryGoalCode: string, horizon: GoalPlanHorizon): string {
  const goal = template.primaryGoals.find((candidate) => candidate.code === primaryGoalCode);

  if (!goal) {
    throw new InfrastructureError("The historical primary Goal is unavailable");
  }

  return goalPlanTitle(template, goal.label, horizon);
}

function assertHistoricalItems(template: GoalTemplate, records: Array<{ activityCode: string }>): void {
  for (const record of records) {
    if (!getGoalActivity(template, record.activityCode)) {
      throw new InfrastructureError("The historical Goal activity is unavailable");
    }
  }
}

function toHistoryItem(
  record: GoalHistoryRecord,
  sourceScreening: GoalScreeningContext | null,
): GoalHistoryItem {
  const template = getHistoricalTemplate(record.templateKey, record.templateVersion);

  return {
    goalPlanId: record.id,
    patientProgramId: record.patientProgramId ?? null,
    roundNumber: record.roundNumber,
    createdAt: record.createdAt,
    createdByDisplayName: toDisplayName(record.createdByUser.person),
    primaryGoalCode: record.primaryGoalCode,
    primaryGoalLabel: getPrimaryGoalLabel(template, record.primaryGoalCode, record.planHorizon),
    activityCount: record._count.items,
    templateKey: record.templateKey,
    templateVersion: record.templateVersion,
    sourceScreening,
  };
}

function toDateOnly(value: Date | null): string | null {
  return value ? value.toISOString().slice(0, 10) : null;
}

function toBookletDetail(record: GoalDetailRecord, template: GoalTemplate): GoalPlanBookletDetail | null {
  if (!template.booklet) {
    return null;
  }

  return {
    horizon: record.planHorizon,
    goals: {
      weightLossKg: record.goalWeightLossKg,
      waistCm: record.goalWaistCm,
      bloodSugarMgDl: record.goalBloodSugarMgDl,
      hba1cPercent: record.goalHba1cPercent,
      customText: record.goalCustomText,
    },
    food: {
      notSet: record.foodNotSet === true,
      planText: record.foodPlanText,
      startDate: toDateOnly(record.foodStartDate),
    },
    exercise: {
      notSet: record.exerciseNotSet === true,
      planText: record.exercisePlanText,
      startDate: toDateOnly(record.exerciseStartDate),
    },
    other: record.otherPlanText
      ? { planText: record.otherPlanText, startDate: toDateOnly(record.otherStartDate) }
      : null,
    problemsAfterOneMonth: record.problemsAfterOneMonth,
    patientSignatureName: record.patientSignatureName,
    witnessSignatureName: record.witnessSignatureName,
  };
}

function toDetail(
  record: GoalDetailRecord,
  patient: GoalPatientSummary,
  sourceScreening: GoalScreeningContext | null,
): GoalPlanDetail {
  const template = getHistoricalTemplate(record.templateKey, record.templateVersion);
  assertHistoricalItems(template, record.items);

  return {
    patient,
    goalPlanId: record.id,
    patientProgramId: record.patientProgramId ?? null,
    roundNumber: record.roundNumber,
    createdAt: record.createdAt,
    createdByDisplayName: toDisplayName(record.createdByUser.person),
    primaryGoalCode: record.primaryGoalCode,
    primaryGoalLabel: getPrimaryGoalLabel(template, record.primaryGoalCode, record.planHorizon),
    primaryGoalNote: record.primaryGoalNote,
    weeklyNote: record.weeklyNote,
    templateKey: record.templateKey,
    templateVersion: record.templateVersion,
    sourceScreening,
    items: record.items.map((item) => {
      const activity = getGoalActivity(template, item.activityCode);

      if (!activity) {
        throw new InfrastructureError("The historical Goal activity is unavailable");
      }

      return {
        goalPlanItemId: item.id,
        activityCode: item.activityCode,
        activityLabel: activity.label,
        activityCategory: activity.category,
        targetDays: item.targetDays,
        targetValue: item.targetValue,
        targetUnit: item.targetUnit,
        sortOrder: item.sortOrder,
      };
    }),
    booklet: toBookletDetail(record, template),
    programRoundNumber: record.patientProgramId
      ? record.sourceFollowup
        ? toProgramRoundNumber(record.sourceFollowup.roundNumber)
        : GOAL_PLAN_ROUND
      : null,
    signedPageEvidence: record.serviceOneArtifactAssociation
      ? {
          artifactId: record.serviceOneArtifactAssociation.patientEvidenceArtifact.id,
          mediaType: record.serviceOneArtifactAssociation.patientEvidenceArtifact.mediaType,
          byteSize: record.serviceOneArtifactAssociation.patientEvidenceArtifact.byteSize,
          uploadedAt: record.serviceOneArtifactAssociation.patientEvidenceArtifact.createdAt,
          associatedAt: record.serviceOneArtifactAssociation.createdAt,
        }
      : null,
  };
}

function toGoalPlanReference(record: GoalPlanReferenceRecord): AccessibleGoalPlanReference {
  const template = getHistoricalTemplate(record.templateKey, record.templateVersion);
  assertHistoricalItems(template, record.items);

  return {
    goalPlanId: record.id,
    patientProgramId: record.patientProgramId ?? null,
    roundNumber: record.roundNumber,
    createdAt: record.createdAt,
    primaryGoalCode: record.primaryGoalCode,
    primaryGoalLabel: getPrimaryGoalLabel(template, record.primaryGoalCode, record.planHorizon),
    primaryGoalNote: record.primaryGoalNote,
    weeklyNote: record.weeklyNote,
    items: record.items.map((item) => {
      const activity = getGoalActivity(template, item.activityCode);

      if (!activity) {
        throw new InfrastructureError("The historical Goal activity is unavailable");
      }

      return {
        goalPlanItemId: item.id,
        activityCode: item.activityCode,
        activityLabel: activity.label,
        activityCategory: activity.category,
        targetDays: item.targetDays,
        targetValue: item.targetValue,
        targetUnit: item.targetUnit,
        sortOrder: item.sortOrder,
      };
    }),
  };
}

async function getLatestScreening(
  actor: ActorContext | null | undefined,
  database: GoalQueryDatabase,
  relationshipId: string,
): Promise<GoalScreeningContext | null> {
  try {
    return await getLatestAccessibleScreeningSummary(actor, relationshipId, { database });
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) {
      return null;
    }

    throw error;
  }
}

async function getHistoricalScreeningMap(
  actor: ActorContext | null | undefined,
  database: GoalQueryDatabase,
  relationshipId: string,
  records: GoalHistoryRecord[],
): Promise<Map<string, GoalScreeningContext>> {
  const screeningIds = [
    ...new Set(
      records
        .map((record) => record.sourceScreeningAssessmentId)
        .filter((screeningId): screeningId is string => screeningId !== null),
    ),
  ];

  if (screeningIds.length === 0) {
    return new Map();
  }

  try {
    const summaries = await getAccessibleScreeningSummaries(
      actor,
      relationshipId,
      screeningIds,
      { database },
    );

    return new Map(summaries.map((summary) => [summary.screeningAssessmentId, summary]));
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) {
      return new Map();
    }

    throw error;
  }
}

export async function getGoalPlanOverview(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  dependencies: GoalQueryDependencies = {},
): Promise<GoalPlanOverview> {
  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalAccessContext(
      actor,
      relationshipId,
      GOAL_READ_CAPABILITY,
      database,
    );
    const records = await database.patientGoalPlan.findMany({
      where: { patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: GOAL_HISTORY_LIMIT,
      select: goalHistorySelect,
    });
    const latestScreening = await getLatestScreening(
      actor,
      database,
      access.patient.patientHospitalRelationshipId,
    );
    const historicalScreenings = await getHistoricalScreeningMap(
      actor,
      database,
      access.patient.patientHospitalRelationshipId,
      records,
    );
    const items = records.map((record) =>
      toHistoryItem(
        record,
        record.sourceScreeningAssessmentId
          ? historicalScreenings.get(record.sourceScreeningAssessmentId) ?? null
          : null,
      ),
    );

    return {
      patient: access.patient,
      latestScreening,
      latest: items[0] ?? null,
      items,
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getGoalPlanOverview", error, "Goal Plan history could not be loaded");
  }
}

export async function getGoalPlanOverviewForProgram(
  actor: ActorContext | null | undefined,
  programId: unknown,
  dependencies: GoalQueryDependencies = {},
): Promise<GoalPlanProgramOverview> {
  const parsedProgramId = patientProgramIdSchema.safeParse(programId);

  if (!parsedProgramId.success) {
    throw new NotFoundError();
  }

  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalProgramAccess(actor, parsedProgramId.data, database);
    const normalizedProgramId = parsedProgramId.data.toLowerCase();
    const relationshipId = access.patient.patientHospitalRelationshipId;
    const records = await database.patientGoalPlan.findMany({
      where: {
        patientProgramId: normalizedProgramId,
        patientHospitalRelationshipId: relationshipId,
      },
      orderBy: [{ roundNumber: "desc" }, { id: "desc" }],
      take: GOAL_HISTORY_LIMIT,
      select: goalHistorySelect,
    });
    const latestScreening = await getLatestScreening(actor, database, relationshipId);
    const historicalScreenings = await getHistoricalScreeningMap(
      actor,
      database,
      relationshipId,
      records,
    );
    const items = records.map((record) =>
      toHistoryItem(
        record,
        record.sourceScreeningAssessmentId
          ? historicalScreenings.get(record.sourceScreeningAssessmentId) ?? null
          : null,
      ),
    );

    return {
      patientProgramId: normalizedProgramId,
      patient: toGoalPatientSummary(access),
      latestScreening,
      latest: items[0] ?? null,
      items,
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getGoalPlanOverviewForProgram", error, "Program Goal Plan history could not be loaded");
  }
}

export async function getGoalPlanCreateContext(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  dependencies: GoalPlanCreateDependencies = {},
): Promise<GoalPlanCreateContext> {
  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalAccessContext(
      actor,
      relationshipId,
      GOAL_PLAN_CAPABILITY,
      database,
    );
    const template = getHistoricalTemplate(GOAL_TEMPLATE_KEY, GOAL_TEMPLATE_VERSION);
    const requestedScreeningId = dependencies.requestedScreeningId;
    const requestedScreening =
      requestedScreeningId === undefined || requestedScreeningId === null || requestedScreeningId === ""
        ? await getLatestScreening(
            actor,
            database,
            access.patient.patientHospitalRelationshipId,
          )
        : await getAccessibleScreeningSummary(
            actor,
            access.patient.patientHospitalRelationshipId,
            requestedScreeningId,
            { database },
          );
    // R2-C: PROMs never sources a Goal Plan, so a requested PROMs screening is not offered.
    const latestScreening = requestedScreening?.instrument === "PROMS" ? null : requestedScreening;

    return {
      patient: access.patient,
      latestScreening,
      template,
      planHorizon: goalPlanHorizonForProgramRound(null),
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getGoalPlanCreateContext", error, "Goal Plan setup could not be loaded");
  }
}

export async function getGoalPlanDetail(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  goalPlanId: unknown,
  dependencies: GoalQueryDependencies = {},
): Promise<GoalPlanDetail> {
  const parsedRelationshipId = goalPlanRelationshipIdSchema.safeParse(relationshipId);
  const parsedGoalPlanId = goalPlanIdSchema.safeParse(goalPlanId);

  if (!parsedRelationshipId.success || !parsedGoalPlanId.success) {
    throw new NotFoundError();
  }

  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalAccessContext(
      actor,
      parsedRelationshipId.data,
      GOAL_READ_CAPABILITY,
      database,
    );
    const record = await database.patientGoalPlan.findFirst({
      where: {
        id: parsedGoalPlanId.data,
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      },
      select: goalDetailSelect,
    });

    if (!record) {
      throw new NotFoundError();
    }

    let sourceScreening: GoalScreeningContext | null = null;

    if (record.sourceScreeningAssessmentId) {
      try {
        sourceScreening = await getAccessibleScreeningSummary(
          actor,
          parsedRelationshipId.data,
          record.sourceScreeningAssessmentId,
          { database },
        );
      } catch (error: unknown) {
        if (!(error instanceof ForbiddenError)) {
          throw error;
        }
      }
    }

    return toDetail(record, access.patient, sourceScreening);
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getGoalPlanDetail", error, "Goal Plan detail could not be loaded");
  }
}

export async function getGoalPlanCreateContextForProgram(
  actor: ActorContext | null | undefined,
  programId: unknown,
  dependencies: GoalPlanCreateDependencies = {},
): Promise<GoalPlanProgramCreateContext> {
  const parsedProgramId = patientProgramIdSchema.safeParse(programId);

  if (!parsedProgramId.success) {
    throw new NotFoundError();
  }

  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalProgramAccess(
      actor,
      parsedProgramId.data,
      database,
      PATIENT_PROGRAM_MANAGE_CAPABILITY,
    );
    const normalizedProgramId = parsedProgramId.data.toLowerCase();
    const relationshipId = access.patient.patientHospitalRelationshipId;
    const program = await database.patientProgram.findFirst({
      where: {
        id: normalizedProgramId,
        patientHospitalRelationshipId: relationshipId,
        status: PatientProgramStatus.ACTIVE,
      },
      select: { id: true },
    });

    if (!program) {
      throw new ConflictError("The Patient Program is not active");
    }

    const template = getHistoricalTemplate(GOAL_TEMPLATE_KEY, GOAL_TEMPLATE_VERSION);
    const requestedScreeningId = dependencies.requestedScreeningId;
    const requestedScreening =
      requestedScreeningId === undefined || requestedScreeningId === null || requestedScreeningId === ""
        ? await getLatestScreening(access.actor, database, relationshipId)
        : await getAccessibleScreeningSummary(
            access.actor,
            relationshipId,
            requestedScreeningId,
            { database },
          );
    // R2-C: PROMs never sources a Goal Plan, so a requested PROMs screening is not offered.
    const latestScreening = requestedScreening?.instrument === "PROMS" ? null : requestedScreening;

    return {
      patientProgramId: normalizedProgramId,
      patient: toGoalPatientSummary(access),
      latestScreening,
      template,
      planHorizon: await resolveGoalPlanHorizon(
        database,
        normalizedProgramId,
        dependencies.sourceFollowupId?.toLowerCase() ?? null,
      ),
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getGoalPlanCreateContextForProgram", error, "Program Goal Plan setup could not be loaded");
  }
}

export async function getGoalPlanDetailForProgram(
  actor: ActorContext | null | undefined,
  programId: unknown,
  goalPlanId: unknown,
  dependencies: GoalQueryDependencies = {},
): Promise<GoalPlanProgramDetail> {
  const parsedProgramId = patientProgramIdSchema.safeParse(programId);
  const parsedGoalPlanId = goalPlanIdSchema.safeParse(goalPlanId);

  if (!parsedProgramId.success || !parsedGoalPlanId.success) {
    throw new NotFoundError();
  }

  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalProgramAccess(actor, parsedProgramId.data, database);
    const normalizedProgramId = parsedProgramId.data.toLowerCase();
    const relationshipId = access.patient.patientHospitalRelationshipId;
    const record = await database.patientGoalPlan.findFirst({
      where: {
        id: parsedGoalPlanId.data,
        patientProgramId: normalizedProgramId,
        patientHospitalRelationshipId: relationshipId,
      },
      select: goalDetailSelect,
    });

    if (!record) {
      throw new NotFoundError();
    }

    let sourceScreening: GoalScreeningContext | null = null;

    if (record.sourceScreeningAssessmentId) {
      try {
        sourceScreening = await getAccessibleScreeningSummary(
          actor,
          relationshipId,
          record.sourceScreeningAssessmentId,
          { database },
        );
      } catch (error: unknown) {
        if (!(error instanceof ForbiddenError)) {
          throw error;
        }
      }
    }

    return {
      ...toDetail(record, toGoalPatientSummary(access), sourceScreening),
      patientProgramId: normalizedProgramId,
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getGoalPlanDetailForProgram", error, "Program Goal Plan detail could not be loaded");
  }
}

export async function getAccessibleGoalPlanOptions(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  dependencies: GoalQueryDependencies = {},
): Promise<AccessibleGoalPlanReference[]> {
  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalAccessContext(
      actor,
      relationshipId,
      GOAL_READ_CAPABILITY,
      database,
    );
    const records = await database.patientGoalPlan.findMany({
      where: { patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: GOAL_HISTORY_LIMIT,
      select: goalPlanReferenceSelect,
    });

    return records.map(toGoalPlanReference);
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getAccessibleGoalPlanOptions", error, "Accessible Goal Plan references could not be loaded");
  }
}

export async function getAccessiblePreProgramGoalPlanOptions(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  dependencies: GoalQueryDependencies = {},
): Promise<AccessibleGoalPlanReference[]> {
  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalAccessContext(
      actor,
      relationshipId,
      GOAL_READ_CAPABILITY,
      database,
    );
    const records = await database.patientGoalPlan.findMany({
      where: {
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
        patientProgramId: null,
      },
      orderBy: [{ roundNumber: "desc" }, { id: "desc" }],
      take: GOAL_HISTORY_LIMIT,
      select: goalPlanReferenceSelect,
    });

    return records.map(toGoalPlanReference);
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getAccessiblePreProgramGoalPlanOptions", error, "Pre-Program Goal Plan references could not be loaded");
  }
}

export async function getAccessibleGoalPlanOptionsForProgram(
  actor: ActorContext | null | undefined,
  programId: unknown,
  dependencies: GoalQueryDependencies = {},
): Promise<AccessibleGoalPlanReference[]> {
  const parsedProgramId = patientProgramIdSchema.safeParse(programId);

  if (!parsedProgramId.success) {
    throw new NotFoundError();
  }

  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalProgramAccess(actor, parsedProgramId.data, database);
    const records = await database.patientGoalPlan.findMany({
      where: {
        patientProgramId: parsedProgramId.data.toLowerCase(),
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      },
      orderBy: [{ roundNumber: "desc" }, { id: "desc" }],
      take: GOAL_HISTORY_LIMIT,
      select: goalPlanReferenceSelect,
    });

    return records.map(toGoalPlanReference);
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getAccessibleGoalPlanOptionsForProgram", error, "Program Goal Plan references could not be loaded");
  }
}

export async function getAccessibleGoalPlanActivityContext(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  goalPlanId: unknown,
  dependencies: GoalQueryDependencies = {},
): Promise<AccessibleGoalPlanReference> {
  const parsedRelationshipId = goalPlanRelationshipIdSchema.safeParse(relationshipId);
  const parsedGoalPlanId = goalPlanIdSchema.safeParse(goalPlanId);

  if (!parsedRelationshipId.success || !parsedGoalPlanId.success) {
    throw new NotFoundError();
  }

  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalAccessContext(
      actor,
      parsedRelationshipId.data,
      GOAL_READ_CAPABILITY,
      database,
    );
    const record = await database.patientGoalPlan.findFirst({
      where: {
        id: parsedGoalPlanId.data,
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      },
      select: goalPlanReferenceSelect,
    });

    if (!record) {
      throw new NotFoundError();
    }

    return toGoalPlanReference(record);
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getAccessibleGoalPlanActivityContext", error, "Goal Plan context could not be loaded");
  }
}

export async function getAccessiblePreProgramGoalPlanActivityContext(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  goalPlanId: unknown,
  dependencies: GoalQueryDependencies = {},
): Promise<AccessibleGoalPlanReference> {
  const parsedRelationshipId = goalPlanRelationshipIdSchema.safeParse(relationshipId);
  const parsedGoalPlanId = goalPlanIdSchema.safeParse(goalPlanId);

  if (!parsedRelationshipId.success || !parsedGoalPlanId.success) {
    throw new NotFoundError();
  }

  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalAccessContext(
      actor,
      parsedRelationshipId.data,
      GOAL_READ_CAPABILITY,
      database,
    );
    const record = await database.patientGoalPlan.findFirst({
      where: {
        id: parsedGoalPlanId.data,
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
        patientProgramId: null,
      },
      select: goalPlanReferenceSelect,
    });

    if (!record) {
      throw new NotFoundError();
    }

    return toGoalPlanReference(record);
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getAccessiblePreProgramGoalPlanActivityContext", error, "Pre-Program Goal Plan context could not be loaded");
  }
}

export async function getAccessibleGoalPlanActivityContextForProgram(
  actor: ActorContext | null | undefined,
  programId: unknown,
  goalPlanId: unknown,
  dependencies: GoalQueryDependencies = {},
): Promise<AccessibleGoalPlanReference> {
  const parsedProgramId = patientProgramIdSchema.safeParse(programId);
  const parsedGoalPlanId = goalPlanIdSchema.safeParse(goalPlanId);

  if (!parsedProgramId.success || !parsedGoalPlanId.success) {
    throw new NotFoundError();
  }

  try {
    const database = getDatabase(dependencies);
    const access = await resolveGoalProgramAccess(actor, parsedProgramId.data, database);
    const record = await database.patientGoalPlan.findFirst({
      where: {
        id: parsedGoalPlanId.data,
        patientProgramId: parsedProgramId.data.toLowerCase(),
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      },
      select: goalPlanReferenceSelect,
    });

    if (!record) {
      throw new NotFoundError();
    }

    return toGoalPlanReference(record);
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("goals.getAccessibleGoalPlanActivityContextForProgram", error, "Program Goal Plan context could not be loaded");
  }
}

export const goalQueryInternals = {
  assertHistoricalItems,
  getHistoricalTemplate,
  getHistoricalScreeningMap,
  getLatestScreening,
  resolveGoalProgramAccess,
  getPrimaryGoalLabel,
  toDisplayName,
  toHistoryItem,
  toDetail,
  toGoalPlanReference,
  goalHistorySelect,
  goalDetailSelect,
  goalPlanReferenceSelect,
};
