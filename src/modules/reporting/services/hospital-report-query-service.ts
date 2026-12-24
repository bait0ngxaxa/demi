import "server-only";

import { loadRoundReports } from "./round-report-query-service";
import { completedExtraRounds, type RoundReport } from "../projections/round-report-projection";
import { programScreeningReportSelect, toProgramScreeningReport } from "../projections/program-screening-report";

import { illnessDuration } from "@/modules/patient-hospital-profile/schemas/patient-health-history-schemas";

import { Buffer } from "node:buffer";
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  HospitalStatus,
  PatientClassificationType,
  PatientProgramStatus,
  Prisma,
  Role,
  UserStatus,
  type PatientProgramHealthChoiceOption,
  type PrismaClient,
} from "@prisma/client";
import { z } from "zod";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { activePatientHospitalRelationshipWhere } from "@/modules/patient-hospital-relationship/domain/patient-hospital-relationship-lifecycle";
import { computeFollowupAchievement, type FollowupAchievement } from "@/modules/followups/domain/followup-achievement";
import { patientProgramDisplayState, patientProgramDisplayStateWhere } from "@/modules/patient-program/domain/patient-program-display-state";
import { calculateBodyMassIndex } from "@/modules/patient-program-rounds/domain/body-mass-index";
import { followupReviewedPlan } from "@/modules/patient-program-rounds/domain/round-steps";
import {
  DREAM_CARD_ROUND,
  FOLLOWUP_ROUND_NUMBER_OFFSET,
  HEALTH_CHOICE_ROUNDS,
  MAX_PROGRAM_ROUNDS,
  PLAN_REVIEW_RECORD_ROUND,
  SERVICE_ONE_HOME_ROUND,
} from "@/modules/patient-program-rounds/domain/round-catalog";
import { getGoalTemplate, type GoalActivityCategory } from "@/modules/goals/domain/goal-templates";
import { serviceDateToUtcDate, toServiceDateOnly } from "@/shared/time/service-date";
import {
  ApplicationError,
  ForbiddenError,
  InfrastructureError,
  NotFoundError,
  ValidationError,
} from "@/shared/errors/application-error";

import {
  HOSPITAL_REPORT_CAPABILITIES,
  assertHospitalReportPolicy,
} from "../policies/hospital-report-policy";
import { GLOBAL_REPORTING_CAPABILITIES } from "../policies/global-reporting-policy";
import {
  HOSPITAL_NETWORK_CHILD_REPORT_CAPABILITIES,
  type HospitalNetworkChildReportCapability,
} from "../policies/hospital-network-child-report-policy";
import type {
  HospitalReportFact,
  HospitalReportFollowup,
  HospitalReportGoalPlan,
  HospitalReportMeasurementSet,
  HospitalReportProgramRow,
  HospitalReportRecord,
  HospitalReportingCohortSummary,
  HospitalReportingDataset,
  HospitalReportingPageProjection,
  HospitalReportingRelationshipSummary,
  HospitalReportingServiceProcessSummary,
  HospitalReportingSummary,
  NetworkReportingDataset,
  NetworkReportingHospital,
  NetworkReportingSection,
  ParentChildHospitalReportingProjection,
} from "../projections/hospital-report-projection";
import {
  hospitalReportExportRequestSchema,
  hospitalReportPageRequestSchema,
  networkReportExportPreviewRequestSchema,
  networkReportExportRequestSchema,
  parentChildHospitalReportBatchRequestSchema,
  parentChildHospitalReportRequestSchema,
  type HospitalReportCohort,
  type HospitalReportFilters,
  type NetworkReportExportRequest,
} from "../schemas/hospital-report-schemas";
import { resolveNetworkReportExportContext } from "./network-report-access-service";
import {
  resolveParentChildHospitalReportAccessContext,
  resolveParentChildHospitalReportAccessContexts,
  type ParentChildHospitalReportAccessContext,
} from "./parent-child-hospital-report-access-service";
import {
  parentChildHospitalReportingAuditReasonForError,
  recordParentChildHospitalReportingAudit,
  recordParentChildHospitalReportingAudits,
} from "./parent-child-hospital-report-audit-service";
import { resolveHospitalReportingAccessContext } from "./hospital-report-access-service";
import { resolveGlobalReportingAccessContext } from "./global-reporting-access-service";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export const HOSPITAL_REPORT_DEFAULT_PAGE_SIZE = 20;
export const HOSPITAL_REPORT_MAX_PAGE_SIZE = 50;
/** E4-D1: every Follow-up a Program can have (rounds 3–12), because the report file holds rounds 1–6 only. */
export const HOSPITAL_REPORT_FOLLOWUP_PREVIEW_LIMIT = MAX_PROGRAM_ROUNDS - FOLLOWUP_ROUND_NUMBER_OFFSET;
export const HOSPITAL_REPORT_GOAL_PLAN_PREVIEW_LIMIT = 3;
export const HOSPITAL_REPORT_EXPORT_MAX_PROGRAMS = 1_000;
export const HOSPITAL_REPORT_EXPORT_MAX_FOLLOWUPS = 10_000;
export const HOSPITAL_REPORT_EXPORT_MAX_GOAL_PLANS = 5_000;
export const HOSPITAL_REPORT_EXPORT_MAX_ACTIVITY_PROGRESS = 50_000;
export const HOSPITAL_REPORT_EXPORT_MAX_GOAL_ITEMS = 20_000;
/** ADR-0025: one network workbook holds at most this many Programs in total; the other limits scale ×5. */
export const NETWORK_REPORT_EXPORT_MAX_PROGRAMS = 5_000;
const NETWORK_REPORT_EXPORT_LIMIT_SCALE = 5;
export const HOSPITAL_REPORTING_CURSOR_SECRET_ENV = "DEMI_HOSPITAL_REPORTING_CURSOR_SECRET";

type ExportLimits = {
  programs: number;
  followups: number;
  goalPlans: number;
  activityProgress: number;
  goalItems: number;
};

const HOSPITAL_REPORT_EXPORT_LIMITS: ExportLimits = {
  programs: HOSPITAL_REPORT_EXPORT_MAX_PROGRAMS,
  followups: HOSPITAL_REPORT_EXPORT_MAX_FOLLOWUPS,
  goalPlans: HOSPITAL_REPORT_EXPORT_MAX_GOAL_PLANS,
  activityProgress: HOSPITAL_REPORT_EXPORT_MAX_ACTIVITY_PROGRESS,
  goalItems: HOSPITAL_REPORT_EXPORT_MAX_GOAL_ITEMS,
};

const NETWORK_REPORT_EXPORT_LIMITS: ExportLimits = {
  programs: NETWORK_REPORT_EXPORT_MAX_PROGRAMS,
  followups: HOSPITAL_REPORT_EXPORT_MAX_FOLLOWUPS * NETWORK_REPORT_EXPORT_LIMIT_SCALE,
  goalPlans: HOSPITAL_REPORT_EXPORT_MAX_GOAL_PLANS * NETWORK_REPORT_EXPORT_LIMIT_SCALE,
  activityProgress: HOSPITAL_REPORT_EXPORT_MAX_ACTIVITY_PROGRESS * NETWORK_REPORT_EXPORT_LIMIT_SCALE,
  goalItems: HOSPITAL_REPORT_EXPORT_MAX_GOAL_ITEMS * NETWORK_REPORT_EXPORT_LIMIT_SCALE,
};

const REPORT_TRANSACTION_OPTIONS = {
  isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
  maxWait: 5_000,
  timeout: 25_000,
} as const;

// A network workbook reads up to five times the single-Hospital bound in one snapshot.
const NETWORK_REPORT_TRANSACTION_OPTIONS = { ...REPORT_TRANSACTION_OPTIONS, timeout: 120_000 } as const;
// Progress buckets changed meaning; older continuations must restart under the new partition.
const REPORT_CURSOR_VERSION = 6;
const REPORT_CURSOR_TTL_MS = 15 * 60 * 1000;
const REPORT_CURSOR_ORDERING = "startedAt:desc,id:desc";
const REPORT_CURSOR_SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
const REPORT_CURSOR_PAYLOAD_PATTERN = /^[A-Za-z0-9_-]+$/u;
export const REPORT_CURSOR_SECRET_MIN_BYTES = 32;

export type HospitalReportQueryDatabase = PrismaClient | Prisma.TransactionClient;

export type HospitalReportQueryDependencies = {
  database?: PrismaClient;
};

export class HospitalReportExportLimitError extends ApplicationError {
  constructor(message: string) {
    super("VALIDATION", message);
    this.name = "HospitalReportExportLimitError";
  }
}

type ReportCursor = { startedAt: Date; id: string; direction: "next" | "previous"; page: number };
// Parent reporting currently returns only an allowlisted exact-Child summary, with no pageable Patient/Program
// rows or cursor. Any future pageable Parent operation must bind its signed cursor to the actor, exact Parent
// and Child, operation, page size, ordering and expiry, then re-resolve authority on every continuation.
type ReportScopeOperation = "HOSPITAL_OWNER" | "GLOBAL_ADMIN";
type ReportCursorContext = {
  actorId: string;
  hospitalId: string;
  pageSize: number;
  operation: ReportScopeOperation;
  filterBinding: string;
};

const cursorPayloadSchema = z
  .object({
    version: z.literal(REPORT_CURSOR_VERSION),
    context: z.object({
      actorId: z.string().uuid().transform((value) => value.toLowerCase()),
      hospitalId: z.string().uuid().transform((value) => value.toLowerCase()),
      pageSize: z.number().int().min(1).max(HOSPITAL_REPORT_MAX_PAGE_SIZE),
      ordering: z.literal(REPORT_CURSOR_ORDERING),
      operation: z.enum(["HOSPITAL_OWNER", "GLOBAL_ADMIN"]),
      filterBinding: z.string().length(64),
    }).strict(),
    startedAt: z.string().datetime({ offset: true }),
    id: z.string().uuid().transform((value) => value.toLowerCase()),
    direction: z.enum(["next", "previous"]),
    page: z.number().int().min(1),
    issuedAt: z.number().int().nonnegative(),
    expiresAt: z.number().int().positive(),
  })
  .strict();

/**
 * Phase F: the ACTIVE cohort (default) excludes relationships whose care ended; INCLUDE_ENDED keeps their history.
 * A list of Hospitals (ADR-0025 network export bounds) applies the same predicate to each of them.
 */
const reportRelationshipWhere = (
  hospitalId: string | readonly string[],
  cohort: HospitalReportCohort,
): Prisma.PatientHospitalRelationshipWhereInput => ({
  hospitalId: typeof hospitalId === "string" ? hospitalId : { in: [...hospitalId] },
  ...(cohort === "ACTIVE" ? activePatientHospitalRelationshipWhere : {}),
});

const reportHospitalProgramWhere = (
  hospitalId: string | readonly string[],
  cohort: HospitalReportCohort = "ACTIVE",
): Prisma.PatientProgramWhereInput => ({
  patientHospitalRelationship: { is: reportRelationshipWhere(hospitalId, cohort) },
  status: { in: [PatientProgramStatus.ACTIVE, PatientProgramStatus.COMPLETED] },
});

const reportProgramRelationshipSelect = {
  select: {
    healthHistory: { select: { diagnosisYear: true } },
    id: true,
    endedAt: true,
    hospitalNumber: true,
    patientProfileId: true,
    patientProfile: {
      select: {
        person: { select: { givenName: true, familyName: true } },
      },
    },
    osmAssignments: {
      where: {
        endedAt: null,
        osmUser: {
          is: {
            status: UserStatus.ACTIVE,
            roles: { some: { role: Role.OSM } },
          },
        },
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: 1,
      select: {
        createdAt: true,
        osmUser: {
          select: {
            person: { select: { givenName: true, familyName: true } },
          },
        },
      },
    },
  },
} satisfies Prisma.PatientProgramSelect["patientHospitalRelationship"];

const reportProgramBaselineSelect = {
  select: {
    id: true,
    recordedOn: true,
    weight: true,
    heightCm: true,
    waistCircumference: true,
    bloodPressureSystolic: true,
    bloodPressureDiastolic: true,
    bloodSugarDtx: true,
    hba1c: true,
    confidenceScore: true,
    cvdRiskScore: true,
  },
} satisfies Prisma.PatientProgramSelect["initialBaseline"];

// R1-E: report columns read the round-1 result ("Before"), and the dream card from round 3 (SR-D11).
const reportProgramServiceOneRoundOneSelect = {
  where: { roundNumber: SERVICE_ONE_HOME_ROUND },
  select: { recordedAt: true },
} satisfies Prisma.PatientProgramSelect["serviceOneRoutines"];

const reportProgramGoalPlanSelect = {
  orderBy: [{ roundNumber: "desc" }, { id: "desc" }],
  select: {
    id: true,
    roundNumber: true,
    primaryGoalCode: true,
    templateKey: true,
    templateVersion: true,
    items: {
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
      select: {
        activityCode: true,
        targetDays: true,
        targetValue: true,
        targetUnit: true,
      },
    },
  },
} satisfies Prisma.PatientProgramSelect["goalPlans"];

const reportProgramFollowupSelect = {
  orderBy: [{ roundNumber: "asc" }, { id: "asc" }],
  select: {
    id: true,
    roundNumber: true,
    recordedAt: true,
    serviceDate: true,
    planAdjusted: true,
    followedPlan: true,
    reflectionNote: true,
    sourceGoalPlanId: true,
    hasObstacle: true,
    weight: true,
    waistCircumference: true,
    systolicBloodPressure: true,
    diastolicBloodPressure: true,
    bloodSugar: true,
    sourceGoalPlan: {
      select: {
        templateKey: true,
        templateVersion: true,
        items: { select: { activityCode: true, targetDays: true } },
      },
    },
    activityProgress: {
      orderBy: [{ goalActivityCode: "asc" }, { id: "asc" }],
      select: { goalActivityCode: true, status: true, achievedDays: true },
    },
  },
} satisfies Prisma.PatientProgramSelect["followups"];

const reportProgramFinalSelect = {
  select: {
    recordedAt: true,
    serviceDate: true,
    weight: true,
    waistCircumference: true,
    systolicBloodPressure: true,
    diastolicBloodPressure: true,
    bloodSugar: true,
    hba1c: true,
    cvdRiskScore: true,
  },
} satisfies Prisma.PatientProgramSelect["finalAssessment"];

const reportProgramRoundVitalsSelect = {
  orderBy: { roundNumber: "asc" },
  select: {
    roundNumber: true,
    serviceDate: true,
    weight: true,
    heightCm: true,
    waistCircumference: true,
    systolicBloodPressure: true,
    diastolicBloodPressure: true,
    bloodSugar: true,
  },
} satisfies Prisma.PatientProgramSelect["roundVitals"];

const reportProgramBaseSelect = {
  id: true,
  patientHospitalRelationshipId: true,
  status: true,
  startedAt: true,
  completedAt: true,
  patientHospitalRelationship: reportProgramRelationshipSelect,
  initialBaseline: reportProgramBaselineSelect,
  serviceOneRoutines: reportProgramServiceOneRoundOneSelect,
  serviceOneFloatingCharts: reportProgramServiceOneRoundOneSelect,
  serviceOneDreamCards: { where: { roundNumber: DREAM_CARD_ROUND }, select: { recordedAt: true } },
  // G-D7: the Before ruler is the Program's earliest-round result (round 2 by the booklet guideline).
  serviceOneConfidences: {
    orderBy: { roundNumber: "asc" },
    take: 1,
    select: { recordedAt: true, score: true, roundNumber: true },
  },
  // G-D8: ทางเลือกสุขภาพ of rounds 1 and 4, เป้าหมายพฤติกรรมเล็กๆ of round 1 and the round-2 plan review.
  serviceOneHealthChoices: {
    where: { roundNumber: { in: [...HEALTH_CHOICE_ROUNDS] } },
    orderBy: { roundNumber: "asc" },
    take: HEALTH_CHOICE_ROUNDS.length,
    select: { recordedAt: true, roundNumber: true, choice: true },
  },
  serviceOneMicroHabits: {
    where: { roundNumber: SERVICE_ONE_HOME_ROUND },
    take: 1,
    select: { recordedAt: true },
  },
  serviceOnePlanReviews: {
    where: { roundNumber: PLAN_REVIEW_RECORD_ROUND },
    take: 1,
    select: { recordedAt: true, planAdjusted: true },
  },
  finalAssessment: reportProgramFinalSelect,
  roundVitals: reportProgramRoundVitalsSelect,
  screeningAssessments: programScreeningReportSelect,
} satisfies Prisma.PatientProgramSelect;

export const hospitalReportPageProgramSelect = {
  ...reportProgramBaseSelect,
  roundCompletions: { select: { roundNumber: true } },
  goalPlans: { ...reportProgramGoalPlanSelect, take: HOSPITAL_REPORT_GOAL_PLAN_PREVIEW_LIMIT },
  followups: {
    ...reportProgramFollowupSelect,
    take: HOSPITAL_REPORT_FOLLOWUP_PREVIEW_LIMIT,
  },
} satisfies Prisma.PatientProgramSelect;

export const hospitalReportExportProgramSelect = {
  ...reportProgramBaseSelect,
  goalPlans: reportProgramGoalPlanSelect,
  followups: reportProgramFollowupSelect,
} satisfies Prisma.PatientProgramSelect;

type HospitalReportProgramRecord = Prisma.PatientProgramGetPayload<{
  select: typeof hospitalReportPageProgramSelect;
}>;

type HospitalReportExportProgramRecord = Prisma.PatientProgramGetPayload<{
  select: typeof hospitalReportExportProgramSelect;
}>;

function getCursorSigningSecret(): string {
  const secret = process.env[HOSPITAL_REPORTING_CURSOR_SECRET_ENV];
  if (!secret || Buffer.byteLength(secret, "utf8") < REPORT_CURSOR_SECRET_MIN_BYTES) {
    throw new InfrastructureError("Hospital reporting cursor signing is not configured");
  }
  return secret;
}

function encodeCursor(record: ReportCursor, context: ReportCursorContext): string {
  const issuedAt = Date.now();
  const payload = Buffer.from(JSON.stringify({
    version: REPORT_CURSOR_VERSION,
    context: {
      actorId: context.actorId.toLowerCase(),
      hospitalId: context.hospitalId.toLowerCase(),
      pageSize: context.pageSize,
      ordering: REPORT_CURSOR_ORDERING,
      operation: context.operation,
      filterBinding: context.filterBinding,
    },
    startedAt: record.startedAt.toISOString(),
    id: record.id.toLowerCase(),
    direction: record.direction,
    page: record.page,
    issuedAt,
    expiresAt: issuedAt + REPORT_CURSOR_TTL_MS,
  }), "utf8").toString("base64url");
  const signature = createHmac("sha256", getCursorSigningSecret()).update(payload, "utf8").digest("base64url");
  return `${payload}.${signature}`;
}

function decodeCursor(value: string | undefined, context: ReportCursorContext): ReportCursor | null {
  if (!value) return null;

  try {
    const [encodedPayload, suppliedSignature, extra] = value.split(".");
    if (
      value.length > 1024 ||
      extra !== undefined ||
      !encodedPayload ||
      !suppliedSignature ||
      !REPORT_CURSOR_PAYLOAD_PATTERN.test(encodedPayload) ||
      !REPORT_CURSOR_SIGNATURE_PATTERN.test(suppliedSignature)
    ) {
      throw new Error("Malformed reporting cursor");
    }

    const payloadBytes = Buffer.from(encodedPayload, "base64url");
    if (payloadBytes.toString("base64url") !== encodedPayload) throw new Error("Malformed reporting cursor");

    const expectedSignature = createHmac("sha256", getCursorSigningSecret())
      .update(encodedPayload, "utf8")
      .digest();
    const actualSignature = Buffer.from(suppliedSignature, "base64url");
    if (
      actualSignature.length !== expectedSignature.length ||
      actualSignature.toString("base64url") !== suppliedSignature ||
      !timingSafeEqual(actualSignature, expectedSignature)
    ) {
      throw new Error("Invalid reporting cursor signature");
    }

    const decoded: unknown = JSON.parse(payloadBytes.toString("utf8"));
    const parsed = cursorPayloadSchema.safeParse(decoded);
    if (!parsed.success) throw new Error("Invalid reporting cursor");
    const now = Date.now();
    const { data } = parsed;
    if (
      data.context.actorId !== context.actorId.toLowerCase() ||
      data.context.hospitalId !== context.hospitalId.toLowerCase() ||
      data.context.pageSize !== context.pageSize ||
      data.context.ordering !== REPORT_CURSOR_ORDERING ||
      data.context.operation !== context.operation ||
      data.context.filterBinding !== context.filterBinding ||
      data.expiresAt <= now ||
      data.issuedAt > now + 30_000 ||
      data.expiresAt <= data.issuedAt ||
      data.expiresAt - data.issuedAt > REPORT_CURSOR_TTL_MS
    ) {
      throw new Error("Reporting cursor context or expiry is invalid");
    }
    return { startedAt: new Date(data.startedAt), id: data.id, direction: data.direction, page: data.page };
  } catch (error: unknown) {
    if (error instanceof InfrastructureError) throw error;
    throw new NotFoundError();
  }
}

function reportCursorWhere(cursor: ReportCursor | null): Prisma.PatientProgramWhereInput {
  if (!cursor) return {};
  return {
    OR: [
      { startedAt: { [cursor.direction === "previous" ? "gt" : "lt"]: cursor.startedAt } },
      { startedAt: cursor.startedAt, id: { [cursor.direction === "previous" ? "gt" : "lt"]: cursor.id } },
    ],
  };
}

function toFact<T extends number | string>(value: T | null): HospitalReportFact<T> {
  return value === null ? { state: "NOT_RECORDED" } : { state: "RECORDED", value };
}

function toUnavailable<T>(reason: "SOURCE_MISSING" | "CLINICAL_SEMANTICS_UNAPPROVED" | "NOT_PROGRAM_SCOPED"): HospitalReportFact<T> {
  return { state: "UNAVAILABLE", reason };
}

function toRecord<T>(value: T | null): HospitalReportRecord<T> {
  return value === null ? { state: "MISSING" } : { state: "PRESENT", value };
}

function toDisplayName(person: { givenName: string | null; familyName: string | null }): string {
  const parts = [person.givenName, person.familyName]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part));
  return parts.join(" ") || "ไม่ระบุชื่อ";
}

function toMeasurementSet(input: {
  bloodSugar: number | null;
  weight: number | null;
  waistCircumference: number | null;
  systolicBloodPressure: number | null;
  diastolicBloodPressure: number | null;
}): HospitalReportMeasurementSet {
  return {
    bloodSugar: toFact(input.bloodSugar),
    weight: toFact(input.weight),
    waistCircumference: toFact(input.waistCircumference),
    systolicBloodPressure: toFact(input.systolicBloodPressure),
    diastolicBloodPressure: toFact(input.diastolicBloodPressure),
  };
}

function toGoalPlan(record: {
  id: string;
  roundNumber: number;
  primaryGoalCode: string;
  templateKey: string;
  templateVersion: string;
  items: readonly {
    activityCode: string;
    targetDays: number;
    targetValue: number | null;
    targetUnit: string | null;
  }[];
}): HospitalReportGoalPlan {
  const template = getGoalTemplate(record.templateKey, record.templateVersion);
  const primaryGoalLabel =
    template?.primaryGoals.find((goal) => goal.code === record.primaryGoalCode)?.label ??
    record.primaryGoalCode;

  return {
    id: record.id,
    roundNumber: record.roundNumber,
    primaryGoalCode: record.primaryGoalCode,
    primaryGoalLabel,
    items: record.items.map((item) => ({
      activityCode: item.activityCode,
      activityLabel:
        template?.activities.find((activity) => activity.code === item.activityCode)?.label ??
        item.activityCode,
      category: template?.activities.find((activity) => activity.code === item.activityCode)?.category ?? null,
      targetDays: item.targetDays,
      targetValue: toFact(item.targetValue),
      targetUnit: toFact(item.targetUnit),
    })),
  };
}

/**
 * V2-D3: achieved days of the applicable (not NOT_APPLICABLE) activities of one category; null when the
 * Follow-up has no computable achievement or no applicable activity of that category.
 */
function achievedDaysOfCategory(
  achievement: FollowupAchievement | null,
  progress: readonly { goalActivityCode: string; status: string; achievedDays: number | null }[],
  categoryOf: (activityCode: string) => GoalActivityCategory | null,
  category: GoalActivityCategory,
): number | null {
  if (achievement === null) return null;
  const applicable = progress.filter(
    (row) => row.status !== "NOT_APPLICABLE" && categoryOf(row.goalActivityCode) === category,
  );
  if (applicable.length === 0) return null;
  return applicable.reduce((total, row) => total + (row.achievedDays ?? 0), 0);
}

function toFollowup(record: {
  id: string;
  roundNumber: number;
  recordedAt: Date;
  serviceDate: Date | null;
  planAdjusted: boolean | null;
  followedPlan: boolean | null;
  reflectionNote: string | null;
  sourceGoalPlanId: string | null;
  hasObstacle: boolean | null;
  weight: number | null;
  waistCircumference: number | null;
  systolicBloodPressure: number | null;
  diastolicBloodPressure: number | null;
  bloodSugar: number | null;
  sourceGoalPlan: {
    templateKey: string;
    templateVersion: string;
    items: readonly { activityCode: string; targetDays: number }[];
  } | null;
  activityProgress: readonly {
    goalActivityCode: string;
    status: HospitalReportFollowup["activityProgress"][number]["status"];
    achievedDays: number | null;
  }[];
}): HospitalReportFollowup {
  const template = record.sourceGoalPlan
    ? getGoalTemplate(record.sourceGoalPlan.templateKey, record.sourceGoalPlan.templateVersion)
    : null;
  const achievement = record.sourceGoalPlan
    ? computeFollowupAchievement(record.activityProgress, record.sourceGoalPlan.items)
    : null;
  const categoryOf = (activityCode: string): GoalActivityCategory | null =>
    template?.activities.find((activity) => activity.code === activityCode)?.category ?? null;
  return {
    id: record.id,
    roundNumber: record.roundNumber,
    recordedAt: record.recordedAt.toISOString(),
    serviceDate: record.serviceDate ? record.serviceDate.toISOString().slice(0, 10) : null,
    planAdjusted: record.planAdjusted,
    hasObstacle: record.hasObstacle,
    // V2-D4: the round page's ทบทวนแผน rule; the reflection text itself never leaves this function.
    planReviewed: followupReviewedPlan({
      goalPlanLinked: record.sourceGoalPlanId !== null,
      followedPlan: record.followedPlan,
      reflectionAnswered: Boolean(record.reflectionNote?.trim()),
      planAdjusted: record.planAdjusted,
    }),
    achievement,
    achievedDaysByCategory: {
      food: achievedDaysOfCategory(achievement, record.activityProgress, categoryOf, "FOOD"),
      exercise: achievedDaysOfCategory(achievement, record.activityProgress, categoryOf, "EXERCISE"),
    },
    measurements: toMeasurementSet(record),
    activityProgress: record.activityProgress.map((item) => ({
      activityCode: item.goalActivityCode,
      activityLabel: template?.activities.find((activity) => activity.code === item.goalActivityCode)?.label
        ?? "กิจกรรมที่บันทึก",
      status: item.status,
      achievedDays: item.achievedDays,
    })),
  };
}

type ReportRoundVitalsRecord = HospitalReportProgramRecord["roundVitals"][number];

function toRoundVitals(record: ReportRoundVitalsRecord | undefined): HospitalReportProgramRow["roundVitals"]["round1"] {
  return toRecord(
    record
      ? {
          serviceDate: record.serviceDate.toISOString().slice(0, 10),
          measurements: toMeasurementSet(record),
          heightCm: toFact(record.heightCm),
        }
      : null,
  );
}

function toBmiFact(weightKg: number | null, heightCm: number | null): HospitalReportFact<number> {
  return toFact(calculateBodyMassIndex(weightKg, heightCm));
}

function toServiceOneActivity(record: { recordedAt: Date } | undefined): HospitalReportProgramRow["serviceOne"]["routine"] {
  return record
    ? { state: "PRESENT", value: { recordedAt: record.recordedAt.toISOString() } }
    : { state: "MISSING" };
}

function toHealthChoiceRecord(
  record: { recordedAt: Date; choice: PatientProgramHealthChoiceOption } | undefined,
): HospitalReportProgramRow["booklet"]["healthChoice"]["round1"] {
  return record
    ? { state: "PRESENT", value: { recordedAt: record.recordedAt.toISOString(), choice: record.choice } }
    : { state: "MISSING" };
}

/** D9: the self-reported exercise average looks back 28 days (4 weeks) before the window end date. */
const WEEKLY_EXERCISE_WINDOW_DAYS = 28;
const WEEKLY_EXERCISE_WINDOW_WEEKS = WEEKLY_EXERCISE_WINDOW_DAYS / 7;
const WEEKLY_EXERCISE_QUERY_CHUNK = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

type WeeklyExerciseWindow = { patientProfileId: string; from: Date; to: Date };
type ExerciseMinutesEntry = { id: string; patientProfileId: string; occurredOn: Date; durationMinutes: number | null };

/** The 28 calendar days before `endDate` (YYYY-MM-DD), excluding `endDate`, as DATE bounds. */
function weeklyExerciseWindow(patientProfileId: string, endDate: string): WeeklyExerciseWindow {
  const end = serviceDateToUtcDate(endDate).getTime();

  return {
    patientProfileId,
    from: new Date(end - WEEKLY_EXERCISE_WINDOW_DAYS * DAY_MS),
    to: new Date(end - DAY_MS),
  };
}

function programWeeklyExerciseWindows(
  record: HospitalReportProgramRecord | HospitalReportExportProgramRecord,
): { before: WeeklyExerciseWindow; after: WeeklyExerciseWindow | null } {
  const profileId = record.patientHospitalRelationship.patientProfileId;
  const final = record.finalAssessment;
  const afterEnd = final
    ? (final.serviceDate ? final.serviceDate.toISOString().slice(0, 10) : toServiceDateOnly(final.recordedAt))
    : null;

  return {
    before: weeklyExerciseWindow(profileId, toServiceDateOnly(record.startedAt)),
    after: afterEnd ? weeklyExerciseWindow(profileId, afterEnd) : null,
  };
}

function averageWeeklyExerciseFact(
  entries: readonly ExerciseMinutesEntry[],
  window: WeeklyExerciseWindow | null,
): HospitalReportFact<number> {
  if (!window) return { state: "NOT_RECORDED" };

  let total = 0;
  let counted = 0;
  for (const entry of entries) {
    if (entry.durationMinutes === null || entry.occurredOn < window.from || entry.occurredOn > window.to) continue;
    total += entry.durationMinutes;
    counted += 1;
  }

  return counted === 0
    ? { state: "NOT_RECORDED" }
    : { state: "RECORDED", value: Math.round((total / WEEKLY_EXERCISE_WINDOW_WEEKS) * 10) / 10 };
}

/**
 * D9 (WB-DF-16): Before/After average self-reported exercise minutes per week per Program. Reads only
 * the date and duration of entries inside each Program's windows; Patient journal text is never read.
 * Entries belong to the Patient profile, not a Hospital, so every related Hospital gets the same value.
 * Disclosure basis: Patient consent confirmed by the Product Owner on 2026-10-16 (WB_ALIGNMENT_DECISIONS §จ).
 */
async function loadWeeklyExerciseFacts(
  database: HospitalReportQueryDatabase,
  records: readonly (HospitalReportProgramRecord | HospitalReportExportProgramRecord)[],
): Promise<Map<string, HospitalReportProgramRow["weeklyExercise"]>> {
  const windowsByProgram = new Map(records.map((record) => [record.id, programWeeklyExerciseWindows(record)]));
  const windows = [...windowsByProgram.values()].flatMap(({ before, after }) => (after ? [before, after] : [before]));
  const entriesById = new Map<string, ExerciseMinutesEntry>();

  for (let index = 0; index < windows.length; index += WEEKLY_EXERCISE_QUERY_CHUNK) {
    const chunk = windows.slice(index, index + WEEKLY_EXERCISE_QUERY_CHUNK);
    const entries = await database.personalExerciseEntry.findMany({
      where: {
        durationMinutes: { not: null },
        OR: chunk.map((window) => ({
          patientProfileId: window.patientProfileId,
          occurredOn: { gte: window.from, lte: window.to },
        })),
      },
      select: { id: true, patientProfileId: true, occurredOn: true, durationMinutes: true },
    });
    for (const entry of entries) entriesById.set(entry.id, entry);
  }

  const entriesByProfile = new Map<string, ExerciseMinutesEntry[]>();
  for (const entry of entriesById.values()) {
    const list = entriesByProfile.get(entry.patientProfileId) ?? [];
    list.push(entry);
    entriesByProfile.set(entry.patientProfileId, list);
  }

  return new Map(
    records.map((record) => {
      const programWindows = windowsByProgram.get(record.id)!;
      const entries = entriesByProfile.get(record.patientHospitalRelationship.patientProfileId) ?? [];

      return [
        record.id,
        {
          before: averageWeeklyExerciseFact(entries, programWindows.before),
          after: averageWeeklyExerciseFact(entries, programWindows.after),
        },
      ];
    }),
  );
}

function toHospitalReportProgramRow(
  record: HospitalReportProgramRecord | HospitalReportExportProgramRecord,
  counts: { goalPlans: number; followups: number },
  weeklyExercise: HospitalReportProgramRow["weeklyExercise"],
  rounds: readonly RoundReport[] = [],
): HospitalReportProgramRow {
  const relationship = record.patientHospitalRelationship;
  const assignment = relationship.osmAssignments[0];
  const baseline = record.initialBaseline;
  const finalAssessment = record.finalAssessment;
  const round1 = record.roundVitals.find((vitals) => vitals.roundNumber === 1);
  const round2 = record.roundVitals.find((vitals) => vitals.roundNumber === 2);
  const status = patientProgramDisplayState({ status: record.status, careEndedAt: relationship.endedAt });
  const latestHeightCm = record.roundVitals.filter((vitals) => vitals.heightCm !== null).at(-1)?.heightCm ?? baseline?.heightCm ?? null;

  return {
    rounds, extraRoundsCompleted: completedExtraRounds(rounds),
    patientProgramId: record.id,
    patientHospitalRelationshipId: relationship.id,
    patient: {
      displayName: toDisplayName(relationship.patientProfile.person),
      givenName: relationship.patientProfile.person.givenName,
      familyName: relationship.patientProfile.person.familyName,
      hospitalNumber: toFact(relationship.hospitalNumber),
    },
    currentRelationshipOsmAssignment: toRecord(
      assignment
        ? {
            displayName: toDisplayName(assignment.osmUser.person),
            assignedAt: assignment.createdAt.toISOString(),
          }
        : null,
    ),
    lifecycle: {
      status,
      startedAt: record.startedAt.toISOString(),
      completedAt: record.completedAt ? { state: "RECORDED", value: record.completedAt.toISOString() } : { state: "NOT_RECORDED" },
      careEndedAt: status === "CARE_ENDED" ? relationship.endedAt?.toISOString() ?? null : null,
    },
    baseline: toRecord(
      baseline
        ? {
            recordedOn: baseline.recordedOn.toISOString(),
            measurements: toMeasurementSet({
              bloodSugar: baseline.bloodSugarDtx,
              weight: baseline.weight,
              waistCircumference: baseline.waistCircumference,
              systolicBloodPressure: baseline.bloodPressureSystolic,
              diastolicBloodPressure: baseline.bloodPressureDiastolic,
            }),
            heightCm: toFact(baseline.heightCm),
            hba1c: toFact(baseline.hba1c),
            confidenceScore: toFact(baseline.confidenceScore),
            cvdRiskScore: toFact(baseline.cvdRiskScore),
          }
        : null,
    ),
    serviceOne: {
      routine: toServiceOneActivity(record.serviceOneRoutines[0]),
      floatingChart: toServiceOneActivity(record.serviceOneFloatingCharts[0]),
      dreamCard: toServiceOneActivity(record.serviceOneDreamCards[0]),
      confidence: record.serviceOneConfidences[0]
        ? {
            state: "PRESENT",
            value: {
              recordedAt: record.serviceOneConfidences[0].recordedAt.toISOString(),
              score: record.serviceOneConfidences[0].score,
              roundNumber: record.serviceOneConfidences[0].roundNumber,
            },
          }
        : { state: "MISSING" },
    },
    booklet: {
      healthChoice: {
        round1: toHealthChoiceRecord(record.serviceOneHealthChoices.find((choice) => choice.roundNumber === 1)),
        round4: toHealthChoiceRecord(record.serviceOneHealthChoices.find((choice) => choice.roundNumber === 4)),
      },
      microHabit: toServiceOneActivity(record.serviceOneMicroHabits[0]),
      planReview: record.serviceOnePlanReviews[0]
        ? {
            state: "PRESENT",
            value: {
              recordedAt: record.serviceOnePlanReviews[0].recordedAt.toISOString(),
              planAdjusted: record.serviceOnePlanReviews[0].planAdjusted,
            },
          }
        : { state: "MISSING" },
    },
    goalPlans: {
      totalCount: counts.goalPlans,
      items: record.goalPlans.map(toGoalPlan),
      hasMore: counts.goalPlans > record.goalPlans.length,
    },
    followups: {
      totalCount: counts.followups,
      items: record.followups.map(toFollowup),
      hasMore: counts.followups > record.followups.length,
    },
    finalAssessment: toRecord(
      finalAssessment
        ? {
            recordedAt: finalAssessment.recordedAt.toISOString(),
            serviceDate: finalAssessment.serviceDate ? finalAssessment.serviceDate.toISOString().slice(0, 10) : null,
            measurements: toMeasurementSet(finalAssessment),
            hba1c: toFact(finalAssessment.hba1c),
            cvdRiskScore: toFact(finalAssessment.cvdRiskScore),
          }
        : null,
    ),
    roundVitals: { round1: toRoundVitals(round1), round2: toRoundVitals(round2) },
    latestHeightCm: toFact(latestHeightCm),
    bmi: {
      baseline: toBmiFact(baseline?.weight ?? null, baseline?.heightCm ?? null),
      after: toBmiFact(finalAssessment?.weight ?? null, latestHeightCm),
    },
    screening: toProgramScreeningReport(record.screeningAssessments),
    illnessDuration: toFact(illnessDuration(relationship.healthHistory?.diagnosisYear)),
    weeklyExercise,
  };
}

async function countProgramRelatedRows(
  database: HospitalReportQueryDatabase,
  hospitalId: string,
  programIds: readonly string[],
): Promise<Map<string, { goalPlans: number; followups: number }>> {
  if (programIds.length === 0) return new Map();

  const [goalGroups, followupGroups] = await Promise.all([
    database.patientGoalPlan.groupBy({
      by: ["patientProgramId"],
      where: { patientProgramId: { in: [...programIds] }, patientHospitalRelationship: { hospitalId } },
      _count: { _all: true },
    }),
    database.patientFollowup.groupBy({
      by: ["patientProgramId"],
      where: { patientProgramId: { in: [...programIds] }, patientHospitalRelationship: { hospitalId } },
      _count: { _all: true },
    }),
  ]);
  const counts = new Map<string, { goalPlans: number; followups: number }>();

  for (const group of goalGroups) {
    if (group.patientProgramId) {
      counts.set(group.patientProgramId, {
        goalPlans: group._count._all,
        followups: counts.get(group.patientProgramId)?.followups ?? 0,
      });
    }
  }
  for (const group of followupGroups) {
    if (group.patientProgramId) {
      counts.set(group.patientProgramId, {
        goalPlans: counts.get(group.patientProgramId)?.goalPlans ?? 0,
        followups: group._count._all,
      });
    }
  }

  return counts;
}

/** C-D2: a relationship of the report cohort whose Patient profile is currently classified as `classification`. */
const classifiedRelationshipWhere = (
  relationshipWhere: Prisma.PatientHospitalRelationshipWhereInput,
  classification: PatientClassificationType,
): Prisma.PatientHospitalRelationshipWhereInput => ({
  ...relationshipWhere,
  patientProfile: { is: { patientClassification: { is: { classification } } } },
});

/** C-D1..C-D3: the same cohort as จำนวนเคส, plus each relationship's Patient's current classification. */
async function loadSummary(
  database: HospitalReportQueryDatabase,
  hospitalId: string,
  cohort: HospitalReportCohort = "ACTIVE",
): Promise<HospitalReportingSummary> {
  const relationshipWhere = reportRelationshipWhere(hospitalId, cohort);
  const [relationships, diabetes, risk] = await Promise.all([
    loadRelationshipSummary(database, hospitalId, cohort),
    database.patientHospitalRelationship.count({
      where: classifiedRelationshipWhere(relationshipWhere, PatientClassificationType.DIABETES),
    }),
    database.patientHospitalRelationship.count({
      where: classifiedRelationshipWhere(relationshipWhere, PatientClassificationType.RISK),
    }),
  ]);
  return {
    ...relationships,
    classifications: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", diabetes, risk },
  };
}

async function loadRelationshipSummary(
  database: HospitalReportQueryDatabase,
  hospitalId: string,
  cohort: HospitalReportCohort = "ACTIVE",
): Promise<HospitalReportingCohortSummary> {
  const relationshipWhere = reportRelationshipWhere(hospitalId, cohort);
  const programWhere = reportHospitalProgramWhere(hospitalId, cohort);
  const [relationshipCount, relationshipsWithoutProgram, programGroups, careEnded] = await Promise.all([
    database.patientHospitalRelationship.count({ where: relationshipWhere }),
    database.patientHospitalRelationship.count({
      where: { ...relationshipWhere, programs: { none: {} } },
    }),
    database.patientProgram.groupBy({
      by: ["status"],
      where: programWhere,
      _count: { _all: true },
    }),
    // The ACTIVE cohort holds no ended relationship, so it has none to count.
    cohort === "INCLUDE_ENDED"
      ? database.patientProgram.count({ where: { AND: [programWhere, patientProgramDisplayStateWhere.CARE_ENDED] } })
      : 0,
  ]);
  const programCounts = new Map(programGroups.map((group) => [group.status, group._count._all]));
  const active = (programCounts.get(PatientProgramStatus.ACTIVE) ?? 0) - careEnded;
  const completed = programCounts.get(PatientProgramStatus.COMPLETED) ?? 0;

  return {
    patientHospitalRelationships: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: relationshipCount },
    relationshipsWithoutProgram: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: relationshipsWithoutProgram },
    programs: { grain: "PATIENT_PROGRAM", total: active + completed + careEnded, active, completed, careEnded },
  };
}

async function loadServiceProcessSummary(
  database: HospitalReportQueryDatabase,
  hospitalId: string,
  cohort: HospitalReportCohort = "ACTIVE",
): Promise<HospitalReportingServiceProcessSummary> {
  const programWhere = reportHospitalProgramWhere(hospitalId, cohort);
  const [programsWithRoutineRecord, programsWithFloatingChartRecord,
    programsWithDreamCardRecord, programsWithConfidenceRecord] = await Promise.all([
    // Programs (not per-round rows) with the result the workbook reports: round 1, dream card round 3, and the
    // earliest-round ruler (G-D7: a Program has one exactly when it has any ruler).
    database.patientProgram.count({
      where: { AND: [programWhere, { serviceOneRoutines: { some: { roundNumber: SERVICE_ONE_HOME_ROUND } } }] },
    }),
    database.patientProgram.count({
      where: { AND: [programWhere, { serviceOneFloatingCharts: { some: { roundNumber: SERVICE_ONE_HOME_ROUND } } }] },
    }),
    database.patientProgram.count({
      where: { AND: [programWhere, { serviceOneDreamCards: { some: { roundNumber: DREAM_CARD_ROUND } } }] },
    }),
    database.patientProgram.count({
      where: { AND: [programWhere, { serviceOneConfidences: { some: {} } }] },
    }),
  ]);

  return {
    programsWithRoutineRecord: { grain: "PATIENT_PROGRAM", value: programsWithRoutineRecord },
    programsWithFloatingChartRecord: { grain: "PATIENT_PROGRAM", value: programsWithFloatingChartRecord },
    programsWithDreamCardRecord: { grain: "PATIENT_PROGRAM", value: programsWithDreamCardRecord },
    programsWithConfidenceRecord: { grain: "PATIENT_PROGRAM", value: programsWithConfidenceRecord },
  };
}

type ParentChildHospitalReportingSourceSnapshot = {
  dashboard: HospitalReportingRelationshipSummary;
  serviceProcess: HospitalReportingServiceProcessSummary;
};

async function loadParentChildHospitalReportingSourceSnapshot(
  database: HospitalReportQueryDatabase,
  hospitalId: string,
): Promise<ParentChildHospitalReportingSourceSnapshot> {
  // This exact-Child active cohort is not a historical Parent disclosure filter: access follows only the current
  // active network association (ADR-0016), so a former Parent loses the report immediately.
  const [summary, serviceProcess] = await Promise.all([
    loadRelationshipSummary(database, hospitalId),
    loadServiceProcessSummary(database, hospitalId),
  ]);
  // ADR-0013: a Parent gets the nine approved values only, so the ended count (always 0 here) is not disclosed.
  const { grain, total, active, completed } = summary.programs;

  return { dashboard: { ...summary, programs: { grain, total, active, completed } }, serviceProcess };
}

type ParentChildProgramCountRow = {
  hospitalId: string;
  active: number;
  completed: number;
  withRoutine: number;
  withFloatingChart: number;
  withDreamCard: number;
  withConfidence: number;
};

/**
 * The same nine exact-Child values as `loadParentChildHospitalReportingSourceSnapshot`, for several Children in three
 * grouped statements instead of seven per Child. Each Child's values come only from its own rows (grouped by
 * `hospitalId`); nothing is summed across Children. Every requested Child gets a snapshot, zero when it has no rows.
 */
async function loadParentChildHospitalReportingSourceSnapshots(
  database: HospitalReportQueryDatabase,
  hospitalIds: readonly string[],
): Promise<Map<string, ParentChildHospitalReportingSourceSnapshot>> {
  if (hospitalIds.length === 0) return new Map();
  const relationshipWhere = reportRelationshipWhere(hospitalIds, "ACTIVE");
  const [relationshipGroups, withoutProgramGroups, programRows] = await Promise.all([
    database.patientHospitalRelationship.groupBy({
      by: ["hospitalId"],
      where: relationshipWhere,
      _count: { _all: true },
    }),
    database.patientHospitalRelationship.groupBy({
      by: ["hospitalId"],
      where: { ...relationshipWhere, programs: { none: {} } },
      _count: { _all: true },
    }),
    // `reportHospitalProgramWhere(hospitalIds, "ACTIVE")` grouped by Hospital: Prisma cannot group programs by their
    // relationship's Hospital. The parity integration test pins this statement to the per-Child loaders, and
    // hospital-report-active-cohort.test.ts fails when `activePatientHospitalRelationshipWhere` (here
    // `r."endedAt" IS NULL`) changes.
    database.$queryRaw<ParentChildProgramCountRow[]>(Prisma.sql`
      SELECT r."hospitalId"::text AS "hospitalId",
        (count(*) FILTER (WHERE p."status"::text = ${PatientProgramStatus.ACTIVE}))::int AS "active",
        (count(*) FILTER (WHERE p."status"::text = ${PatientProgramStatus.COMPLETED}))::int AS "completed",
        (count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "PatientProgramServiceOneRoutine" s
          WHERE s."patientProgramId" = p."id" AND s."roundNumber" = ${SERVICE_ONE_HOME_ROUND})))::int AS "withRoutine",
        (count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "PatientProgramServiceOneFloatingChart" s
          WHERE s."patientProgramId" = p."id" AND s."roundNumber" = ${SERVICE_ONE_HOME_ROUND})))::int AS "withFloatingChart",
        (count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "PatientProgramServiceOneDreamCard" s
          WHERE s."patientProgramId" = p."id" AND s."roundNumber" = ${DREAM_CARD_ROUND})))::int AS "withDreamCard",
        (count(*) FILTER (WHERE EXISTS (
          SELECT 1 FROM "PatientProgramServiceOneConfidence" s
          WHERE s."patientProgramId" = p."id")))::int AS "withConfidence"
      FROM "PatientProgram" p
      JOIN "PatientHospitalRelationship" r ON r."id" = p."patientHospitalRelationshipId"
      WHERE r."hospitalId" = ANY(${[...hospitalIds]}::uuid[])
        AND r."endedAt" IS NULL
        AND p."status"::text IN (${PatientProgramStatus.ACTIVE}, ${PatientProgramStatus.COMPLETED})
      GROUP BY r."hospitalId"
    `),
  ]);
  const relationshipCounts = new Map(relationshipGroups.map((group) => [group.hospitalId, group._count._all]));
  const withoutProgramCounts = new Map(withoutProgramGroups.map((group) => [group.hospitalId, group._count._all]));
  const programCounts = new Map(programRows.map((row) => [row.hospitalId, row]));

  return new Map(hospitalIds.map((hospitalId) => {
    const programs = programCounts.get(hospitalId);
    const active = programs?.active ?? 0;
    const completed = programs?.completed ?? 0;
    return [hospitalId, {
      dashboard: {
        patientHospitalRelationships: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: relationshipCounts.get(hospitalId) ?? 0 },
        relationshipsWithoutProgram: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: withoutProgramCounts.get(hospitalId) ?? 0 },
        programs: { grain: "PATIENT_PROGRAM", total: active + completed, active, completed },
      },
      serviceProcess: {
        programsWithRoutineRecord: { grain: "PATIENT_PROGRAM", value: programs?.withRoutine ?? 0 },
        programsWithFloatingChartRecord: { grain: "PATIENT_PROGRAM", value: programs?.withFloatingChart ?? 0 },
        programsWithDreamCardRecord: { grain: "PATIENT_PROGRAM", value: programs?.withDreamCard ?? 0 },
        programsWithConfidenceRecord: { grain: "PATIENT_PROGRAM", value: programs?.withConfidence ?? 0 },
      },
    } satisfies ParentChildHospitalReportingSourceSnapshot];
  }));
}

function projectParentChildHospitalReportingContent(
  source: ParentChildHospitalReportingSourceSnapshot,
): ParentChildHospitalReportingProjection["content"] {
  return {
    state: "AVAILABLE",
    dashboard: { state: "AVAILABLE", value: source.dashboard },
    serviceProcess: { state: "AVAILABLE", value: source.serviceProcess },
  };
}

async function runConsistentRead<T>(
  database: HospitalReportQueryDatabase | undefined,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  options: typeof REPORT_TRANSACTION_OPTIONS | typeof NETWORK_REPORT_TRANSACTION_OPTIONS = REPORT_TRANSACTION_OPTIONS,
): Promise<T> {
  const client = database ?? getPrisma();
  if ("$transaction" in client && typeof client.$transaction === "function") {
    return client.$transaction(operation, options);
  }
  return operation(client);
}

type AuthorizedHospitalReportScope = {
  actor: ActorContext;
  hospital: {
    id: string;
    hospitalCode: string;
    name: string;
    status: HospitalStatus;
  };
  operation: ReportScopeOperation;
};

async function resolveAuthorizedHospitalReportScope(
  actor: ActorContext | null | undefined,
  hospitalId: string,
  operation: ReportScopeOperation,
  purpose: "page" | "export",
  database: HospitalReportQueryDatabase,
  cohort: HospitalReportCohort = "ACTIVE",
): Promise<AuthorizedHospitalReportScope> {
  if (operation === "GLOBAL_ADMIN") {
    if (cohort === "INCLUDE_ENDED") throw new ForbiddenError();
    const access = await resolveGlobalReportingAccessContext(
      actor,
      purpose === "export"
        ? GLOBAL_REPORTING_CAPABILITIES.export
        : GLOBAL_REPORTING_CAPABILITIES.hospitalRead,
      hospitalId,
      database,
    );
    if (!access.hospital) throw new NotFoundError();
    return { actor: access.actor, hospital: access.hospital, operation };
  }

  const access = await resolveHospitalReportingAccessContext(
    actor,
    hospitalId,
    purpose === "export"
      ? HOSPITAL_REPORT_CAPABILITIES.export
      : HOSPITAL_REPORT_CAPABILITIES.dashboardRead,
    database,
  );
  return { actor: access.actor, hospital: access.hospital, operation };
}

const activeProgramsWithoutAfterWhere = {
  ...patientProgramDisplayStateWhere.ACTIVE,
  finalAssessment: { is: null },
} satisfies Prisma.PatientProgramWhereInput;

function reportFiltersWhere(filters: HospitalReportFilters): Prisma.PatientProgramWhereInput {
  const clauses: Prisma.PatientProgramWhereInput[] = [];
  if (filters.status) clauses.push(patientProgramDisplayStateWhere[filters.status]);
  if (filters.progress === "COMPLETED" || filters.progress === "CARE_ENDED") {
    clauses.push(patientProgramDisplayStateWhere[filters.progress]);
  } else if (filters.progress === "AFTER_RECORDED") clauses.push({
    ...patientProgramDisplayStateWhere.ACTIVE, finalAssessment: { isNot: null },
  });
  else if (filters.progress !== "") {
    const round = Number(filters.progress);
    clauses.push({
      ...activeProgramsWithoutAfterWhere,
      roundCompletions: {
        ...(round > 0 ? { some: { roundNumber: round } } : {}),
        ...(round < 6 ? { none: { roundNumber: round + 1 } } : {}),
      },
    });
  }
  if (filters.search) {
    // Each name token can match either part of the patient's name; HN also supports partial matching.
    const tokens = filters.search.split(/\s+/u);
    clauses.push({ patientHospitalRelationship: { is: { OR: [
      { hospitalNumber: { contains: filters.search, mode: "insensitive" } },
      { patientProfile: { is: { person: { is: { AND: tokens.map((token) => ({ OR: [
        { givenName: { contains: token, mode: "insensitive" } },
        { familyName: { contains: token, mode: "insensitive" } },
      ] })) } } } } },
    ] } } });
  }
  return { AND: clauses };
}

async function loadHospitalReportingPage(
  actor: ActorContext | null | undefined,
  request: ReturnType<typeof hospitalReportPageRequestSchema.parse>,
  database: HospitalReportQueryDatabase,
  operation: ReportScopeOperation,
): Promise<HospitalReportingPageProjection> {
  const access = await resolveAuthorizedHospitalReportScope(
    actor,
    request.hospitalId,
    operation,
    "page",
    database,
    request.cohort ?? "ACTIVE",
  );
  if (operation === "HOSPITAL_OWNER") {
    assertHospitalReportPolicy({
      actor: access.actor,
      capability: HOSPITAL_REPORT_CAPABILITIES.rowRead,
      target: { hospitalId: access.hospital.id, hospitalStatus: access.hospital.status },
    });
  }

  const pageSize = request.pageSize ?? HOSPITAL_REPORT_DEFAULT_PAGE_SIZE;
  const cohort = request.cohort ?? "ACTIVE";
  const filters: HospitalReportFilters = { search: request.search, progress: request.progress, status: request.status };
  const cursorContext: ReportCursorContext = {
    actorId: access.actor.userId, hospitalId: access.hospital.id, pageSize, operation: access.operation,
    filterBinding: createHash("sha256").update(JSON.stringify({ cohort, ...filters })).digest("hex"),
  };
  const cursor = decodeCursor(request.cursor, cursorContext);
  const scope = reportHospitalProgramWhere(access.hospital.id, cohort);
  const filteredWhere: Prisma.PatientProgramWhereInput = { ...scope, AND: [reportFiltersWhere(filters)] };
  const backwards = cursor?.direction === "previous";
  const [records, summary, total, roundCounts, afterRecorded, serviceProcess] = await Promise.all([
    database.patientProgram.findMany({
      where: { ...scope, ...reportCursorWhere(cursor), AND: [reportFiltersWhere(filters)] },
      orderBy: [{ startedAt: backwards ? "asc" : "desc" }, { id: backwards ? "asc" : "desc" }],
      take: pageSize + 1,
      select: hospitalReportPageProgramSelect,
    }),
    loadSummary(database, access.hospital.id, cohort),
    database.patientProgram.count({ where: filteredWhere }),
    database.patientProgramRoundCompletion.groupBy({
      by: ["roundNumber"],
      where: { patientProgram: { is: { AND: [scope, activeProgramsWithoutAfterWhere] } } },
      _count: { _all: true },
    }),
    database.patientProgram.count({ where: { AND: [scope, reportFiltersWhere({ search: "", status: "", progress: "AFTER_RECORDED" })] } }),
    loadServiceProcessSummary(database, access.hospital.id, cohort),
  ]);
  const hasMore = records.length > pageSize;
  const slicedRecords = records.slice(0, pageSize);
  const pageRecords = backwards ? slicedRecords.reverse() : slicedRecords;
  const [childCounts, weeklyExercise, roundReports] = await Promise.all([
    countProgramRelatedRows(
      database,
      access.hospital.id,
      pageRecords.map((record) => record.id),
    ),
    loadWeeklyExerciseFacts(database, pageRecords),
    loadRoundReports(database, pageRecords.map((record) => record.id)),
  ]);
  const items = pageRecords.map((record) => {
    const row = toHospitalReportProgramRow(record,
      childCounts.get(record.id) ?? { goalPlans: 0, followups: 0 }, weeklyExercise.get(record.id)!, roundReports.get(record.id) ?? []);
    const dates = [...record.roundVitals.map((vital) => toServiceDateOnly(vital.serviceDate)),
      ...record.followups.flatMap((followup) => followup.serviceDate ? [toServiceDateOnly(followup.serviceDate)] : []),
      ...(record.finalAssessment?.serviceDate ? [toServiceDateOnly(record.finalAssessment.serviceDate)] : [])];
    return { ...row, completedRounds: record.roundCompletions.length, latestServiceDate: dates.sort().at(-1) ?? null };
  });
  const number = cursor?.page ?? 1;
  const atLeast = new Map(roundCounts.map((group) => [group.roundNumber, group._count._all]));
  const rounds = Array.from({ length: 7 }, (_, round) =>
    (round === 0 ? summary.programs.active - afterRecorded : atLeast.get(round) ?? 0) - (round < 6 ? atLeast.get(round + 1) ?? 0 : 0));
  const firstRecord = pageRecords.at(0);
  const lastRecord = pageRecords.at(-1);

  return {
    hospital: {
      id: access.hospital.id,
      hospitalCode: access.hospital.hospitalCode,
      name: access.hospital.name,
    },
    cohort,
    counts: summary,
    serviceProcess,
    filters,
    roundProgress: { rounds, afterRecorded, completed: summary.programs.completed, careEnded: summary.programs.careEnded },
    page: {
      items, pageSize, total, number,
      previousCursor: firstRecord && (backwards ? hasMore : number > 1)
        ? encodeCursor({ ...firstRecord, direction: "previous", page: Math.max(1, number - 1) }, cursorContext) : null,
      nextCursor: lastRecord && (backwards || hasMore)
        ? encodeCursor({ ...lastRecord, direction: "next", page: number + 1 }, cursorContext) : null,
    },
  };
}

async function getHospitalReportingPageForOperation(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
  operation: ReportScopeOperation,
): Promise<HospitalReportingPageProjection> {
  const parsed = hospitalReportPageRequestSchema.safeParse(input);
  if (!parsed.success) throw new NotFoundError();

  try {
    const database = dependencies.database ?? getPrisma();
    const projection = await runConsistentRead(database, (transaction) =>
      loadHospitalReportingPage(actor, parsed.data, transaction, operation),
    );
    await resolveAuthorizedHospitalReportScope(
      actor,
      parsed.data.hospitalId,
      operation,
      "page",
      database,
      parsed.data.cohort ?? "ACTIVE",
    );
    return projection;
  } catch (error: unknown) {
    if (
      error instanceof ForbiddenError ||
      error instanceof NotFoundError ||
      error instanceof InfrastructureError
    ) {
      throw error;
    }
    throw toInfrastructureError("reporting.getHospitalReportingPageForOperation", error, "Hospital reporting data could not be loaded");
  }
}

export async function getHospitalReportingPage(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
): Promise<HospitalReportingPageProjection> {
  return getHospitalReportingPageForOperation(actor, input, dependencies, "HOSPITAL_OWNER");
}

export async function getGlobalAdminHospitalReportingPage(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
): Promise<HospitalReportingPageProjection> {
  return getHospitalReportingPageForOperation(actor, input, dependencies, "GLOBAL_ADMIN");
}

async function loadParentChildHospitalReportingProjection(
  actor: ActorContext | null | undefined,
  request: ReturnType<typeof parentChildHospitalReportRequestSchema.parse>,
  transaction: Prisma.TransactionClient,
  capability: HospitalNetworkChildReportCapability,
): Promise<ParentChildHospitalReportingProjection> {
  const access = await resolveParentChildHospitalReportAccessContext(
    actor,
    request.parentHospitalId,
    request.hospitalId,
    transaction,
    capability,
  );
  // The access resolver already proved the active network association in this same snapshot.
  const source = await loadParentChildHospitalReportingSourceSnapshot(transaction, access.hospital.id);

  return toParentChildHospitalReportingProjection(access, source);
}

function toParentChildHospitalReportingProjection(
  access: ParentChildHospitalReportAccessContext,
  source: ParentChildHospitalReportingSourceSnapshot,
): ParentChildHospitalReportingProjection {
  return {
    operation: "PARENT_CHILD_REPORT",
    access: "PARENT_OWNER",
    parent: access.parent,
    hospital: { id: access.hospital.id, name: access.hospital.name },
    content: projectParentChildHospitalReportingContent(source),
  } satisfies ParentChildHospitalReportingProjection;
}

/**
 * Resolve one exact Child target and return only its approved Hospital-level summary fields.
 */
export async function getParentChildHospitalReportingPage(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
): Promise<ParentChildHospitalReportingProjection> {
  const parsed = parentChildHospitalReportRequestSchema.safeParse(input);
  if (!parsed.success) throw new NotFoundError();

  const database = dependencies.database ?? getPrisma();
  let projection: ParentChildHospitalReportingProjection;
  try {
    projection = await runConsistentRead(database, (transaction) =>
      loadParentChildHospitalReportingProjection(
        actor,
        parsed.data,
        transaction,
        HOSPITAL_NETWORK_CHILD_REPORT_CAPABILITIES.read,
      ),
    );

    await resolveParentChildHospitalReportAccessContext(
      actor,
      parsed.data.parentHospitalId,
      parsed.data.hospitalId,
      database,
    );
  } catch (error: unknown) {
    try {
      const denied = error instanceof ForbiddenError || error instanceof NotFoundError;
      await recordParentChildHospitalReportingAudit({
        actor,
        parentHospitalId: parsed.data.parentHospitalId,
        hospitalId: parsed.data.hospitalId,
        outcome: denied ? "denied" : "failed",
        reason: parentChildHospitalReportingAuditReasonForError(error),
      }, database);
    } catch (error: unknown) {
      throw toInfrastructureError("reporting.getParentChildHospitalReportingPage", error, "Parent-to-Child Hospital report could not be loaded");
    }

    if (
      error instanceof ForbiddenError ||
      error instanceof NotFoundError ||
      error instanceof InfrastructureError
    ) {
      throw error;
    }
    throw toInfrastructureError("reporting.getParentChildHospitalReportingPage", error, "Parent-to-Child Hospital report could not be loaded");
  }

  try {
    await recordParentChildHospitalReportingAudit({
      actor,
      parentHospitalId: parsed.data.parentHospitalId,
      hospitalId: parsed.data.hospitalId,
      outcome: "read",
    }, database);
  } catch (error: unknown) {
    throw toInfrastructureError("reporting.getParentChildHospitalReportingPage", error, "Parent-to-Child Hospital report could not be loaded");
  }

  return projection;
}

/**
 * `getParentChildHospitalReportingPage` for several exact Children of one Parent with constant query count: one
 * RepeatableRead snapshot authorizes each Child individually and reads all their summaries grouped by Hospital, the
 * same post-snapshot re-check runs once for all of them, and one insert writes the same per-Child audit event
 * (`read`, or `denied` with its reason). A denied Child maps to `null`, as the overview drops it. A failure of the
 * whole read audits every requested Child as `failed` (or `denied` when access itself was refused) and throws.
 */
export async function getParentChildHospitalReportingPages(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
): Promise<Map<string, ParentChildHospitalReportingProjection | null>> {
  const parsed = parentChildHospitalReportBatchRequestSchema.safeParse(input);
  if (!parsed.success) throw new NotFoundError();
  const { parentHospitalId } = parsed.data;
  const requested = [...new Set(parsed.data.hospitalIds)];
  // A Child equal to its Parent fails the single request's schema: denied without a read or an audit event.
  const hospitalIds = requested.filter((hospitalId) => hospitalId !== parentHospitalId);

  const database = dependencies.database ?? getPrisma();
  const failureContext = "reporting.getParentChildHospitalReportingPages";
  const outcomes = new Map<string, ParentChildHospitalReportingProjection | ForbiddenError | NotFoundError>();
  try {
    const snapshot = await runConsistentRead(database, async (transaction) => {
      const access = await resolveParentChildHospitalReportAccessContexts(
        actor,
        parentHospitalId,
        hospitalIds,
        transaction,
        HOSPITAL_NETWORK_CHILD_REPORT_CAPABILITIES.read,
      );
      const authorized = hospitalIds.flatMap((hospitalId) => {
        const result = access.get(hospitalId);
        return result?.allowed ? [result.access] : [];
      });
      // The access resolver already proved each active network association in this same snapshot.
      const sources = await loadParentChildHospitalReportingSourceSnapshots(
        transaction,
        authorized.map(({ hospital }) => hospital.id),
      );
      return { access, sources };
    });

    const readable = hospitalIds.filter((hospitalId) => snapshot.access.get(hospitalId)?.allowed === true);
    const recheck = await resolveParentChildHospitalReportAccessContexts(actor, parentHospitalId, readable, database);
    for (const hospitalId of hospitalIds) {
      const first = snapshot.access.get(hospitalId);
      const again = recheck.get(hospitalId);
      const source = snapshot.sources.get(hospitalId);
      if (!first || !first.allowed) outcomes.set(hospitalId, first?.error ?? new NotFoundError());
      else if (!again || !again.allowed) outcomes.set(hospitalId, again?.error ?? new NotFoundError());
      else if (!source) throw new InfrastructureError("Parent-to-Child Hospital report could not be loaded");
      else outcomes.set(hospitalId, toParentChildHospitalReportingProjection(first.access, source));
    }
  } catch (error: unknown) {
    try {
      const denied = error instanceof ForbiddenError || error instanceof NotFoundError;
      await recordParentChildHospitalReportingAudits(hospitalIds.map((hospitalId) => ({
        actor,
        parentHospitalId,
        hospitalId,
        outcome: denied ? "denied" : "failed",
        reason: parentChildHospitalReportingAuditReasonForError(error),
      })), database);
    } catch (auditError: unknown) {
      throw toInfrastructureError(failureContext, auditError, "Parent-to-Child Hospital report could not be loaded");
    }

    if (
      error instanceof ForbiddenError ||
      error instanceof NotFoundError ||
      error instanceof InfrastructureError
    ) {
      throw error;
    }
    throw toInfrastructureError(failureContext, error, "Parent-to-Child Hospital report could not be loaded");
  }

  try {
    await recordParentChildHospitalReportingAudits(hospitalIds.map((hospitalId) => {
      const outcome = outcomes.get(hospitalId);
      return outcome instanceof ForbiddenError || outcome instanceof NotFoundError || outcome === undefined
        ? {
          actor,
          parentHospitalId,
          hospitalId,
          outcome: "denied" as const,
          reason: parentChildHospitalReportingAuditReasonForError(outcome ?? new NotFoundError()),
        }
        : { actor, parentHospitalId, hospitalId, outcome: "read" as const };
    }), database);
  } catch (error: unknown) {
    throw toInfrastructureError(failureContext, error, "Parent-to-Child Hospital report could not be loaded");
  }

  return new Map(requested.map((hospitalId) => {
    const outcome = outcomes.get(hospitalId);
    return [hospitalId, outcome instanceof ForbiddenError || outcome instanceof NotFoundError || outcome === undefined
      ? null
      : outcome];
  }));
}

/**
 * ADR-0013 RPT-32: load the same exact-Child nine-value summary under the distinct export capability. The caller
 * builds the workbook, re-checks authority and audits; ended Patient relationships are excluded (no cohort option).
 */
export async function getParentChildHospitalReportingSummaryForExport(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
): Promise<ParentChildHospitalReportingProjection> {
  const parsed = parentChildHospitalReportRequestSchema.safeParse(input);
  if (!parsed.success) throw new NotFoundError();

  try {
    return await runConsistentRead(dependencies.database ?? getPrisma(), (transaction) =>
      loadParentChildHospitalReportingProjection(
        actor,
        parsed.data,
        transaction,
        HOSPITAL_NETWORK_CHILD_REPORT_CAPABILITIES.export,
      ),
    );
  } catch (error: unknown) {
    if (
      error instanceof ForbiddenError ||
      error instanceof NotFoundError ||
      error instanceof InfrastructureError
    ) {
      throw error;
    }
    throw toInfrastructureError("reporting.getParentChildHospitalReportingSummaryForExport", error, "Parent-to-Child Hospital report could not be loaded");
  }
}

function programLimitError(limits: ExportLimits): HospitalReportExportLimitError {
  return new HospitalReportExportLimitError(
    `ส่งออกได้ไม่เกิน ${limits.programs.toLocaleString("th-TH")} โปรแกรมต่อไฟล์`,
  );
}

function assertExportBounds(input: ExportLimits, limits: ExportLimits = HOSPITAL_REPORT_EXPORT_LIMITS): void {
  if (input.programs > limits.programs) {
    throw programLimitError(limits);
  }
  if (input.followups > limits.followups) {
    throw new HospitalReportExportLimitError("จำนวนบันทึกติดตามเกินขีดจำกัดการส่งออกที่รองรับ");
  }
  if (input.goalPlans > limits.goalPlans) {
    throw new HospitalReportExportLimitError("จำนวนแผนสุขภาพเกินขีดจำกัดการส่งออกที่รองรับ");
  }
  if (input.activityProgress > limits.activityProgress) {
    throw new HospitalReportExportLimitError("จำนวนรายการความคืบหน้ากิจกรรมเกินขีดจำกัดการส่งออกที่รองรับ");
  }
  if (input.goalItems > limits.goalItems) {
    throw new HospitalReportExportLimitError("จำนวนเป้าหมายกิจกรรมเกินขีดจำกัดการส่งออกที่รองรับ");
  }
}

async function countExportSourceRows(
  database: HospitalReportQueryDatabase,
  hospitalId: string | readonly string[],
  cohort: HospitalReportCohort = "ACTIVE",
): Promise<ExportLimits> {
  const programWhere = reportHospitalProgramWhere(hospitalId, cohort);
  const followupWhere: Prisma.PatientFollowupWhereInput = {
    patientProgram: { is: programWhere },
  };
  const goalPlanWhere: Prisma.PatientGoalPlanWhereInput = {
    patientProgram: { is: programWhere },
  };
  const [programs, followups, goalPlans, activityProgress, goalItems] = await Promise.all([
    database.patientProgram.count({ where: programWhere }),
    database.patientFollowup.count({ where: followupWhere }),
    database.patientGoalPlan.count({ where: goalPlanWhere }),
    database.patientFollowupActivityProgress.count({
      where: { followup: { is: { patientProgram: { is: programWhere } } } },
    }),
    database.patientGoalItem.count({ where: { goalPlan: { is: goalPlanWhere } } }),
  ]);
  return { programs, followups, goalPlans, activityProgress, goalItems };
}

/** One Hospital's export Program records in the workbook's row order; callers have already authorized it. */
async function loadExportProgramRecords(
  database: HospitalReportQueryDatabase,
  hospitalId: string,
  cohort: HospitalReportCohort,
  limits: ExportLimits,
): Promise<HospitalReportExportProgramRecord[]> {
  const records = await database.patientProgram.findMany({
    where: reportHospitalProgramWhere(hospitalId, cohort),
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: limits.programs + 1,
    select: hospitalReportExportProgramSelect,
  });
  if (records.length > limits.programs) throw programLimitError(limits);
  return records;
}

/** Batched (not per Program) weekly exercise and round report reads, then the shared row projection. */
async function toExportProgramRows(
  database: HospitalReportQueryDatabase,
  records: readonly HospitalReportExportProgramRecord[],
): Promise<HospitalReportProgramRow[]> {
  const [weeklyExercise, roundReports] = await Promise.all([
    loadWeeklyExerciseFacts(database, records),
    loadRoundReports(database, records.map((record) => record.id)),
  ]);
  return records.map((record) =>
    toHospitalReportProgramRow(
      record,
      { goalPlans: record.goalPlans.length, followups: record.followups.length },
      weeklyExercise.get(record.id)!,
      roundReports.get(record.id) ?? [],
    ),
  );
}

async function loadHospitalReportingDataset(
  actor: ActorContext | null | undefined,
  hospitalId: string,
  cohort: HospitalReportCohort,
  database: HospitalReportQueryDatabase,
  operation: ReportScopeOperation,
): Promise<HospitalReportingDataset> {
  const access = await resolveAuthorizedHospitalReportScope(
    actor,
    hospitalId,
    operation,
    "export",
    database,
    cohort,
  );
  const bounds = await countExportSourceRows(database, access.hospital.id, cohort);
  assertExportBounds(bounds);

  const [programRecords, counts] = await Promise.all([
    loadExportProgramRecords(database, access.hospital.id, cohort, HOSPITAL_REPORT_EXPORT_LIMITS),
    loadSummary(database, access.hospital.id, cohort),
  ]);
  const programs = await toExportProgramRows(database, programRecords);

  return {
    hospital: {
      id: access.hospital.id,
      hospitalCode: access.hospital.hospitalCode,
      name: access.hospital.name,
    },
    cohort,
    counts,
    programs,
  };
}

async function getHospitalReportingDatasetForOperation(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
  operation: ReportScopeOperation,
): Promise<HospitalReportingDataset> {
  const parsed = hospitalReportExportRequestSchema.safeParse(input);
  if (!parsed.success) throw new NotFoundError();

  try {
    const database = dependencies.database ?? getPrisma();
    const dataset = await runConsistentRead(database, (transaction) =>
      loadHospitalReportingDataset(actor, parsed.data.hospitalId, parsed.data.cohort ?? "ACTIVE", transaction, operation),
    );
    if (operation === "GLOBAL_ADMIN") {
      await resolveAuthorizedHospitalReportScope(
        actor,
        parsed.data.hospitalId,
        operation,
        "export",
        database,
        parsed.data.cohort ?? "ACTIVE",
      );
    }
    return dataset;
  } catch (error: unknown) {
    if (
      error instanceof ForbiddenError ||
      error instanceof NotFoundError ||
      error instanceof HospitalReportExportLimitError
    ) {
      throw error;
    }
    throw toInfrastructureError("reporting.getHospitalReportingDatasetForOperation", error, "Hospital report source data could not be collected");
  }
}

export async function getHospitalReportingDatasetForExport(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
): Promise<HospitalReportingDataset> {
  return getHospitalReportingDatasetForOperation(actor, input, dependencies, "HOSPITAL_OWNER");
}

export async function getGlobalAdminHospitalReportingDatasetForExport(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
): Promise<HospitalReportingDataset> {
  return getHospitalReportingDatasetForOperation(actor, input, dependencies, "GLOBAL_ADMIN");
}

export type HospitalReportExportPreview = {
  hospital: { id: string; name: string };
  cohort: HospitalReportCohort;
  /** Workbook Program rows: ACTIVE/COMPLETED Programs in the cohort (one row per Program before continuations). */
  programRows: number;
  relationships: number;
  /** Counted in the workbook header only; these Patients have no Program row. */
  relationshipsWithoutProgram: number;
};

/**
 * P1 Part D: the counts an export will contain, read under the export capability with the same cohort filter
 * and summary query the workbook uses, so the page can say what the file holds before it is downloaded.
 */
export async function getHospitalReportExportPreview(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
): Promise<HospitalReportExportPreview> {
  const parsed = hospitalReportExportRequestSchema.safeParse(input);
  if (!parsed.success) throw new NotFoundError();
  const cohort = parsed.data.cohort ?? "ACTIVE";

  try {
    return await runConsistentRead(dependencies.database ?? getPrisma(), async (transaction) => {
      const access = await resolveAuthorizedHospitalReportScope(
        actor,
        parsed.data.hospitalId,
        "HOSPITAL_OWNER",
        "export",
        transaction,
        cohort,
      );
      const summary = await loadRelationshipSummary(transaction, access.hospital.id, cohort);
      return {
        hospital: { id: access.hospital.id, name: access.hospital.name },
        cohort,
        programRows: summary.programs.total,
        relationships: summary.patientHospitalRelationships.value,
        relationshipsWithoutProgram: summary.relationshipsWithoutProgram.value,
      };
    });
  } catch (error: unknown) {
    if (error instanceof ForbiddenError || error instanceof NotFoundError) throw error;
    throw toInfrastructureError("reporting.getHospitalReportExportPreview", error, "Hospital report export preview could not be loaded");
  }
}

function sumReportingSummaries(summaries: readonly HospitalReportingSummary[]): HospitalReportingSummary {
  const total = (value: (summary: HospitalReportingSummary) => number): number =>
    summaries.reduce((sum, summary) => sum + value(summary), 0);
  return {
    patientHospitalRelationships: {
      grain: "PATIENT_HOSPITAL_RELATIONSHIP",
      value: total((summary) => summary.patientHospitalRelationships.value),
    },
    relationshipsWithoutProgram: {
      grain: "PATIENT_HOSPITAL_RELATIONSHIP",
      value: total((summary) => summary.relationshipsWithoutProgram.value),
    },
    programs: {
      grain: "PATIENT_PROGRAM",
      total: total((summary) => summary.programs.total),
      active: total((summary) => summary.programs.active),
      completed: total((summary) => summary.programs.completed),
      careEnded: total((summary) => summary.programs.careEnded),
    },
    // C-D3: per relationship, so a Patient related to two network Hospitals counts once in each.
    classifications: {
      grain: "PATIENT_HOSPITAL_RELATIONSHIP",
      diabetes: total((summary) => summary.classifications.diabetes),
      risk: total((summary) => summary.classifications.risk),
    },
  };
}

async function loadNetworkReportingDataset(
  actor: ActorContext | null | undefined,
  request: NetworkReportExportRequest,
  transaction: Prisma.TransactionClient,
): Promise<NetworkReportingDataset> {
  // Re-resolved in this snapshot immediately before any row is read: an association that ended refuses the export.
  const access = await resolveNetworkReportExportContext(actor, request, transaction);
  const targetIds = access.targets.map(({ id }) => id);
  assertExportBounds(await countExportSourceRows(transaction, targetIds, access.cohort), NETWORK_REPORT_EXPORT_LIMITS);

  // One batch per Hospital (same projection, cohort and order as its single export), then shared batched facts.
  const loaded: Array<{ hospital: NetworkReportingHospital; counts: HospitalReportingSummary; records: HospitalReportExportProgramRecord[] }> = [];
  for (const hospital of access.targets) {
    const [records, counts] = await Promise.all([
      loadExportProgramRecords(transaction, hospital.id, access.cohort, NETWORK_REPORT_EXPORT_LIMITS),
      loadSummary(transaction, hospital.id, access.cohort),
    ]);
    loaded.push({ hospital, counts, records });
  }
  const allRecords = loaded.flatMap(({ records }) => records);
  if (allRecords.length > NETWORK_REPORT_EXPORT_LIMITS.programs) throw programLimitError(NETWORK_REPORT_EXPORT_LIMITS);

  const rows = await toExportProgramRows(transaction, allRecords);
  let offset = 0;
  const hospitals = loaded.map(({ hospital, counts, records }): NetworkReportingSection => {
    const programs = rows.slice(offset, offset + records.length);
    offset += records.length;
    return { hospital, counts, programs };
  });

  return {
    parent: access.parent,
    cohort: access.cohort,
    counts: sumReportingSummaries(hospitals.map(({ counts }) => counts)),
    hospitals,
  };
}

/**
 * ADR-0025: the Parent and the selected network Hospitals as one dataset, read in one RepeatableRead snapshot.
 * The caller builds the workbook, re-checks authority and audits.
 */
export async function getNetworkReportingDatasetForExport(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
): Promise<NetworkReportingDataset> {
  const parsed = networkReportExportRequestSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("ข้อมูลคำขอส่งออกรายงานไม่ถูกต้อง");

  try {
    return await runConsistentRead(
      dependencies.database ?? getPrisma(),
      (transaction) => loadNetworkReportingDataset(actor, parsed.data, transaction),
      NETWORK_REPORT_TRANSACTION_OPTIONS,
    );
  } catch (error: unknown) {
    if (error instanceof ApplicationError && error.code !== "INFRASTRUCTURE") throw error;
    throw toInfrastructureError("reporting.getNetworkReportingDatasetForExport", error, "Network report source data could not be collected");
  }
}

export type NetworkReportExportPreviewHospital = NetworkReportingHospital & {
  relationships: number;
  relationshipsWithoutProgram: number;
  programs: number;
  /** C-D3: relationships whose Patient is currently classified DIABETES (DM) / RISK (Pre-DM). */
  diabetes: number;
  risk: number;
};

type NetworkReportExportPreviewCountKey = "relationships" | "relationshipsWithoutProgram" | "programs" | "diabetes" | "risk";

export type NetworkReportExportPreview = {
  parent: { id: string; hospitalCode: string; name: string };
  cohort: HospitalReportCohort;
  accessBasis: "OWNER" | "MEMBER";
  maxPrograms: number;
  /** Every eligible target: the Parent first, then Children by name. */
  hospitals: NetworkReportExportPreviewHospital[];
  totals: Record<NetworkReportExportPreviewCountKey, number>;
};

/** ADR-0025: per-Hospital counts the network workbook would hold, under the same access as the export. */
export async function getNetworkReportExportPreview(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: HospitalReportQueryDependencies = {},
): Promise<NetworkReportExportPreview> {
  const parsed = networkReportExportPreviewRequestSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("ข้อมูลคำขอส่งออกรายงานไม่ถูกต้อง");

  try {
    return await runConsistentRead(dependencies.database ?? getPrisma(), async (transaction) => {
      const access = await resolveNetworkReportExportContext(actor, { ...parsed.data, hospitalIds: "ALL" }, transaction);
      const hospitals: NetworkReportExportPreviewHospital[] = [];
      for (const hospital of access.targets) {
        const summary = await loadSummary(transaction, hospital.id, access.cohort);
        hospitals.push({
          ...hospital,
          relationships: summary.patientHospitalRelationships.value,
          relationshipsWithoutProgram: summary.relationshipsWithoutProgram.value,
          programs: summary.programs.total,
          diabetes: summary.classifications.diabetes,
          risk: summary.classifications.risk,
        });
      }
      const total = (key: NetworkReportExportPreviewCountKey): number =>
        hospitals.reduce((sum, hospital) => sum + hospital[key], 0);
      return {
        parent: access.parent,
        cohort: access.cohort,
        accessBasis: access.accessBasis,
        maxPrograms: NETWORK_REPORT_EXPORT_MAX_PROGRAMS,
        hospitals,
        totals: {
          relationships: total("relationships"),
          relationshipsWithoutProgram: total("relationshipsWithoutProgram"),
          programs: total("programs"),
          diabetes: total("diabetes"),
          risk: total("risk"),
        },
      };
    });
  } catch (error: unknown) {
    if (error instanceof ApplicationError && error.code !== "INFRASTRUCTURE") throw error;
    throw toInfrastructureError("reporting.getNetworkReportExportPreview", error, "Network report export preview could not be loaded");
  }
}

export const hospitalReportQueryInternals = {
  assertExportBounds,
  NETWORK_REPORT_EXPORT_LIMITS,
  sumReportingSummaries,
  countExportSourceRows,
  countProgramRelatedRows,
  reportCursorWhere,
  reportHospitalProgramWhere,
  toFact,
  averageWeeklyExerciseFact,
  loadWeeklyExerciseFacts,
  toHospitalReportProgramRow,
  weeklyExerciseWindow,
  toMeasurementSet,
  toUnavailable,
  hospitalReportPageProgramSelect,
  hospitalReportExportProgramSelect,
};
