import "server-only";

import { appointmentSource, type AppointmentSource } from "@/modules/appointments/domain/appointment-service-definitions";
import { staffPersonRole, type AppointmentAppointer } from "@/modules/appointments/domain/appointment-people";
import type { PatientServiceCode } from "@prisma/client";
import type { AppointmentContactPhones } from "@/modules/appointments/domain/appointment-contact-phones";
import { loadAppointmentContactPhones } from "@/modules/appointments/services/appointment-contact-phone-service";

import {
  AppointmentCancellationRequestStatus,
  AppointmentInteractionSource,
  Prisma,
  HospitalStatus,
  type AppointmentLocationType,
  AppointmentStatus,
  type AppointmentType,
  type FollowupActivityProgressStatus,
  type PatientProgramStatus,
  type PrismaClient,
  type Profession,
} from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import {
  APPOINTMENT_READ_CAPABILITY,
} from "@/modules/appointments/policies/appointment-policy";
import {
  appointmentIdSchema,
  appointmentRelationshipIdSchema,
} from "@/modules/appointments/schemas/appointment-schemas";
import { computeFollowupAchievement, type FollowupAchievement } from "@/modules/followups/domain/followup-achievement";
import { FOLLOWUP_READ_CAPABILITY } from "@/modules/followups/policies/followup-policy";
import {
  followupIdSchema,
  followupRelationshipIdSchema,
} from "@/modules/followups/schemas/followup-schemas";
import { goalPlanTitle } from "@/modules/goals/domain/goal-plan-horizon";
import { getGoalActivity, getGoalTemplate } from "@/modules/goals/domain/goal-templates";
import { GOAL_READ_CAPABILITY } from "@/modules/goals/policies/goal-policy";
import {
  goalPlanIdSchema,
  goalPlanRelationshipIdSchema,
} from "@/modules/goals/schemas/goal-schemas";
import { PATIENT_READ_CAPABILITY } from "@/modules/patient-directory/policies/patient-directory-policy";
import { patientProgramDisplayState, type PatientProgramDisplayState } from "@/modules/patient-program/domain/patient-program-display-state";
import { PATIENT_PROGRAM_READ_CAPABILITY } from "@/modules/patient-program/policies/patient-program-policy";
import {
  patientProgramIdSchema,
  patientProgramRelationshipIdSchema,
} from "@/modules/patient-program/schemas/patient-program-schemas";
import {
  buildProgramRoundDetail,
  buildProgramRoundsOverview,
  loadProgramRoundRecord,
  type ProgramRoundDetail,
  type ProgramRoundsOverview,
} from "@/modules/patient-program-rounds/services/round-query-service";
import { toProgramRoundNumber } from "@/modules/patient-program-rounds/domain/round-catalog";
import { SCREENING_READ_CAPABILITY } from "@/modules/screening/policies/screening-policy";
import {
  ApplicationError,
  ForbiddenError,
  InfrastructureError,
  NotFoundError,
} from "@/shared/errors/application-error";
import { z } from "zod";

import { assertPatientSelfReadPolicy } from "../policies/patient-self-policy";
import {
  hasOwnPatientAppointmentIdentity,
  listOwnPatientRelationshipNavigation,
  resolveOwnPatientRelationshipContext,
  type PatientSelfQueryDatabase,
  type PatientSelfRelationshipContext,
} from "./patient-self-query-service";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type PatientSelfCareQueryDatabase = PrismaClient | Prisma.TransactionClient;

export type PatientSelfCareQueryDependencies = {
  database?: PatientSelfCareQueryDatabase;
};

export type PatientSelfHomeNextAppointmentDependencies = PatientSelfCareQueryDependencies & {
  now?: Date;
};

export type PatientSelfNextAppointmentProjection = {
  scheduledAt: Date;
  hospitalName: string;
  /** ADR-0033 D1: shown to the Patient on the LINE reply card; nothing else (no notes, no assignee). */
  type: AppointmentType;
  locationType: AppointmentLocationType | null;
};

export type PatientSelfHomeNextAppointment = {
  appointmentId: string;
  scheduledAt: Date;
  /** True when the home should ask the Patient to acknowledge: SCHEDULED, no acknowledgement for the current version, and no PENDING cancellation request (the detail page still shows the button in that last case). */
  needsAcknowledgement: boolean;
};

export type PatientSelfNextAppointmentResult =
  | { status: "INELIGIBLE" }
  | {
      status: "AUTHORIZED";
      appointment: PatientSelfNextAppointmentProjection | null;
    };

const PATIENT_SELF_HISTORY_PAGE_SIZE = 50;

export type PatientSelfHistoryPage = {
  page: number;
  hasMore: boolean;
};

export type PatientSelfCareJourneyPageRequests = {
  screeningPage?: unknown;
  programPage?: unknown;
  goalPlanPage?: unknown;
  followupPage?: unknown;
};

export type PatientSelfProgramDetailPageRequests = {
  goalPlanPage?: unknown;
  followupPage?: unknown;
};

export type PatientSelfMeasurementFacts = {
  weight: number | null;
  waistCircumference: number | null;
  systolicBloodPressure: number | null;
  diastolicBloodPressure: number | null;
};

export type PatientSelfProgramContext = {
  /** ADR-0045: CARE_ENDED when care ended before the Program did; its end date is the relationship's `careEndedAt`. */
  status: PatientProgramDisplayState;
  startedAt: Date;
  completedAt: Date | null;
};

export type PatientSelfProgramHistoryItem = PatientSelfProgramContext & {
  programId: string;
};

export type PatientSelfGoalPlanHistoryItem = {
  goalPlanId: string;
  roundNumber: number;
  createdAt: Date;
  primaryGoalLabel: string;
  program: PatientSelfProgramContext | null;
};

export type PatientSelfFollowupHistoryItem = {
  followupId: string;
  roundNumber: number;
  recordedAt: Date;
  /** วันที่ติดตาม; null only on records made before the date was captured. */
  serviceDate: Date | null;
  program: PatientSelfProgramContext | null;
};

export type PatientSelfCareJourney = {
  relationship: PatientSelfRelationshipContext;
  screenings: Array<{ submittedAt: Date; status: "RECORDED" }>;
  baseline: {
    recordedOn: Date;
    measurements: {
      weight: number | null;
      heightCm: number | null;
      waistCircumference: number | null;
      systolicBloodPressure: number | null;
      diastolicBloodPressure: number | null;
      bloodSugarDtx: number | null;
      hba1c: number | null;
    };
  } | null;
  programs: PatientSelfProgramHistoryItem[];
  goalPlans: PatientSelfGoalPlanHistoryItem[];
  followups: PatientSelfFollowupHistoryItem[];
  historyPages: {
    screenings: PatientSelfHistoryPage;
    programs: PatientSelfHistoryPage;
    goalPlans: PatientSelfHistoryPage;
    followups: PatientSelfHistoryPage;
  };
};

/** SR-D8: Service 1 tools are recorded per round; this shows the latest recorded time of each tool. */
export type PatientSelfServiceOneActivity = {
  label: "Routine" | "Floating Chart" | "Dream Card" | "Confidence" | "ทางเลือกสุขภาพ" | "เป้าหมายพฤติกรรมเล็กๆ" | "การเปลี่ยนแปลงของฉัน" | "ทบทวนแผนสุขภาพ";
  recordedAt: Date | null;
};

export type PatientSelfProgramDetail = PatientSelfProgramHistoryItem & {
  relationship: PatientSelfRelationshipContext;
  serviceOne: PatientSelfServiceOneActivity[];
  goalPlans: PatientSelfGoalPlanHistoryItem[];
  followups: PatientSelfFollowupHistoryItem[];
  historyPages: {
    goalPlans: PatientSelfHistoryPage;
    followups: PatientSelfHistoryPage;
  };
  finalAssessment: {
    recordedAt: Date;
    measurements: PatientSelfMeasurementFacts;
  } | null;
};

export type PatientSelfGoalPlanDetail = PatientSelfGoalPlanHistoryItem & {
  relationship: PatientSelfRelationshipContext;
  primaryGoalNote: string | null;
  weeklyNote: string | null;
  items: Array<{
    activityLabel: string;
    targetDays: number;
    targetValue: number | null;
    targetUnit: string | null;
  }>;
};

export type PatientSelfFollowupDetail = PatientSelfFollowupHistoryItem & {
  relationship: PatientSelfRelationshipContext;
  planAdjusted: boolean | null;
  hasObstacle: boolean | null;
  measurements: PatientSelfMeasurementFacts;
  activityProgress: Array<{
    activityLabel: string;
    status: FollowupActivityProgressStatus;
    achievedDays: number | null;
    /** The source plan's target for this activity; null when the plan has no such activity. */
    targetDays: number | null;
  }>;
  /** BR-04, computed by the shared domain function; null when the Follow-up cannot be scored. */
  achievement: FollowupAchievement | null;
};

/** One behaviour-practice Follow-up as the patient's services hub lists it. */
export type PatientSelfFollowupSummary = {
  followupId: string;
  /** The Program service round (ครั้งที่, 3-12); null = recorded on the relationship before a Program started. */
  roundNumber: number | null;
  serviceDate: Date | null;
  recordedAt: Date;
  achievement: FollowupAchievement | null;
  planAdjusted: boolean | null;
  hasObstacle: boolean | null;
};

export const PATIENT_SELF_FOLLOWUP_SUMMARY_LIMIT = 24;

export type PatientSelfAppointmentItem = {
  serviceCode: PatientServiceCode | null;
  source: AppointmentSource;
  appointmentId: string;
  type: AppointmentType;
  scheduledAt: Date;
  durationMinutes: number | null;
  locationType: AppointmentLocationType | null;
  locationDetail: string | null;
  status: AppointmentStatus;
  updatedAt: Date;
  responsibleDisplayName: string | null;
  responsibleProfession: Profession | null;
  osmAtCreationDisplayName: string | null;
  /** ADR-0027 (AP-5): the assignee อสม. and "ผู้นัดหมาย"; this projection already shows staff and อสม. names. */
  assignedOsmDisplayName: string | null;
  appointer: AppointmentAppointer;
  acknowledgement: {
    source: AppointmentInteractionSource;
    acknowledgedAt: Date;
  } | null;
  cancellationRequests: Array<{
    source: AppointmentInteractionSource;
    status: AppointmentCancellationRequestStatus;
    submittedAt: Date;
    /** The appointment version the request was made against; equal to `updatedAt` while it is about this schedule. */
    sourceAppointmentUpdatedAt: Date;
  }>;
  /** PATIENT-APPT-DISTILL: a reschedule request is waiting for the Hospital (read in the same select, no extra query). */
  pendingReschedule: boolean;
};

export type PatientSelfAppointmentHistory = {
  relationship: PatientSelfRelationshipContext;
  appointments: PatientSelfAppointmentItem[];
  historyPage: PatientSelfHistoryPage;
};

export type PatientSelfAppointmentDetail = PatientSelfAppointmentItem & {
  relationship: PatientSelfRelationshipContext;
  /** ADR-0015: the Parent of the relationship Hospital's current active service area, read at request time. */
  parentHospitalName: string | null;
  contactPhones: AppointmentContactPhones;
};

export type PatientSelfAppointmentHubTab = "upcoming" | "history";

export type PatientSelfAppointmentHubItem = PatientSelfAppointmentItem & {
  relationshipId: string;
  hospitalName: string;
};

/** AF-4: one list over every own relationship whose care has not ended; ended ones keep their own read-only page. */
export type PatientSelfAppointmentHub = {
  tab: PatientSelfAppointmentHubTab;
  relationships: PatientSelfRelationshipContext[];
  endedRelationships: PatientSelfRelationshipContext[];
  selectedRelationshipId: string | null;
  appointments: PatientSelfAppointmentHubItem[];
  nextCursor: string | null;
};

const screeningPatientSelect = {
  submittedAt: true,
} satisfies Prisma.ScreeningAssessmentSelect;

const baselinePatientSelect = {
  recordedOn: true,
  weight: true,
  heightCm: true,
  waistCircumference: true,
  bloodPressureSystolic: true,
  bloodPressureDiastolic: true,
  bloodSugarDtx: true,
  hba1c: true,
} satisfies Prisma.PatientBaselineSelect;

const programHistorySelect = {
  id: true,
  status: true,
  startedAt: true,
  completedAt: true,
} satisfies Prisma.PatientProgramSelect;

const goalPlanHistorySelect = {
  id: true,
  roundNumber: true,
  createdAt: true,
  primaryGoalCode: true,
  templateKey: true,
  templateVersion: true,
  planHorizon: true,
  patientProgram: {
    select: {
      status: true,
      startedAt: true,
      completedAt: true,
    },
  },
} satisfies Prisma.PatientGoalPlanSelect;

const followupHistorySelect = {
  id: true,
  roundNumber: true,
  recordedAt: true,
  serviceDate: true,
  patientProgram: {
    select: {
      status: true,
      startedAt: true,
      completedAt: true,
    },
  },
} satisfies Prisma.PatientFollowupSelect;

const programDetailSelect = {
  id: true,
  status: true,
  startedAt: true,
  completedAt: true,
  serviceOneRoutines: { orderBy: { roundNumber: "desc" }, take: 1, select: { recordedAt: true } },
  serviceOneFloatingCharts: { orderBy: { roundNumber: "desc" }, take: 1, select: { recordedAt: true } },
  serviceOneDreamCards: { orderBy: { roundNumber: "desc" }, take: 1, select: { recordedAt: true } },
  serviceOneConfidences: { orderBy: { roundNumber: "desc" }, take: 1, select: { recordedAt: true } },
  serviceOneHealthChoices: { orderBy: { roundNumber: "desc" }, take: 1, select: { recordedAt: true } },
  serviceOneMicroHabits: { orderBy: { roundNumber: "desc" }, take: 1, select: { recordedAt: true } },
  serviceOneMyChanges: { orderBy: { roundNumber: "desc" }, take: 1, select: { recordedAt: true } },
  serviceOnePlanReviews: { orderBy: { roundNumber: "desc" }, take: 1, select: { recordedAt: true } },
  finalAssessment: {
    select: {
      recordedAt: true,
      weight: true,
      waistCircumference: true,
      systolicBloodPressure: true,
      diastolicBloodPressure: true,
    },
  },
} satisfies Prisma.PatientProgramSelect;

const goalPlanDetailSelect = {
  id: true,
  roundNumber: true,
  createdAt: true,
  primaryGoalCode: true,
  primaryGoalNote: true,
  weeklyNote: true,
  templateKey: true,
  templateVersion: true,
  planHorizon: true,
  patientProgram: {
    select: {
      status: true,
      startedAt: true,
      completedAt: true,
    },
  },
  items: {
    orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    select: {
      activityCode: true,
      targetDays: true,
      targetValue: true,
      targetUnit: true,
    },
  },
} satisfies Prisma.PatientGoalPlanSelect;

/** The source plan's targets, with its relationship so a plan outside the exact SELF scope is never scored. */
const followupSourcePlanTargetsSelect = {
  patientHospitalRelationshipId: true,
  items: { select: { activityCode: true, targetDays: true } },
} satisfies Prisma.PatientGoalPlanSelect;

const followupSummarySelect = {
  id: true,
  roundNumber: true,
  patientProgramId: true,
  serviceDate: true,
  recordedAt: true,
  planAdjusted: true,
  hasObstacle: true,
  sourceGoalPlan: { select: followupSourcePlanTargetsSelect },
  activityProgress: { select: { goalActivityCode: true, status: true, achievedDays: true } },
} satisfies Prisma.PatientFollowupSelect;

const followupDetailSelect = {
  id: true,
  roundNumber: true,
  recordedAt: true,
  serviceDate: true,
  planAdjusted: true,
  hasObstacle: true,
  weight: true,
  waistCircumference: true,
  systolicBloodPressure: true,
  diastolicBloodPressure: true,
  patientProgram: {
    select: {
      status: true,
      startedAt: true,
      completedAt: true,
    },
  },
  sourceGoalPlan: {
    select: {
      templateKey: true,
      templateVersion: true,
      ...followupSourcePlanTargetsSelect,
    },
  },
  activityProgress: {
    orderBy: [{ goalActivityCode: "asc" }, { id: "asc" }],
    select: {
      goalActivityCode: true,
      status: true,
      achievedDays: true,
    },
  },
} satisfies Prisma.PatientFollowupSelect;

function appointmentPatientSelect(relationshipId: string) {
  return appointmentSelect(
    {
      hospital: {
        is: {
          patientRelationships: { some: { id: relationshipId } },
        },
      },
    },
    { profession: true },
    { id: true },
  );
}

/** The responsible person's profession comes from their membership at the appointment's Hospital only. */
function appointmentSelect<
  TMembershipSelect extends Prisma.HospitalMembershipSelect,
  TOsmRelationshipSelect extends Prisma.OsmHospitalRelationshipSelect,
>(
  membershipWhere: Prisma.HospitalMembershipWhereInput,
  membershipSelect: TMembershipSelect,
  osmRelationshipSelect: TOsmRelationshipSelect,
) {
  // ADR-0027 (AP-5): the appointer's role is read from the same Hospital filter as the responsible person.
  const osmRelationshipWhere = membershipWhere.hospital
    ? ({ hospital: membershipWhere.hospital } satisfies Prisma.OsmHospitalRelationshipWhereInput)
    : {};
  return {
  id: true,
  type: true,
  serviceCode: true,
  sourceServiceRequestId: true,
  scheduledAt: true,
  durationMinutes: true,
  locationType: true,
  locationDetail: true,
  status: true,
  updatedAt: true,
  responsibleUser: {
    select: {
      person: { select: { givenName: true, familyName: true } },
      memberships: {
        where: membershipWhere,
        select: membershipSelect,
      },
    },
  },
  osmAssignmentAtCreation: {
    select: {
      osmUser: { select: { person: { select: { givenName: true, familyName: true } } } },
    },
  },
  assignedOsmUser: { select: { person: { select: { givenName: true, familyName: true } } } },
  createdByUser: {
    select: {
      person: { select: { givenName: true, familyName: true } },
      memberships: { where: membershipWhere, select: membershipSelect },
      osmHospitalRelationships: { where: osmRelationshipWhere, select: osmRelationshipSelect },
    },
  },
  acknowledgements: {
    orderBy: [{ sourceAppointmentUpdatedAt: "desc" }, { id: "desc" }],
    take: 1,
    select: {
      sourceAppointmentUpdatedAt: true,
      source: true,
      acknowledgedAt: true,
    },
  },
  cancellationRequests: {
    orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
    take: 5,
    select: {
      source: true,
      status: true,
      submittedAt: true,
      sourceAppointmentUpdatedAt: true,
    },
  },
  rescheduleRequests: {
    where: { status: AppointmentCancellationRequestStatus.PENDING },
    take: 1,
    select: { id: true },
  },
  } satisfies Prisma.PatientAppointmentSelect;
}

type GoalPlanHistoryRecord = Prisma.PatientGoalPlanGetPayload<{
  select: typeof goalPlanHistorySelect;
}>;

type FollowupHistoryRecord = Prisma.PatientFollowupGetPayload<{
  select: typeof followupHistorySelect;
}>;

type AppointmentRecord = Prisma.PatientAppointmentGetPayload<{
  select: ReturnType<typeof appointmentPatientSelect>;
}>;

function parseHistoryPage(value: unknown): { page: number; skip: number } {
  const parsed = z
    .union([
      z.number().int().positive(),
      z.string().regex(/^[1-9]\d*$/).transform(Number),
    ])
    .safeParse(value === undefined ? 1 : value);

  if (!parsed.success || !Number.isSafeInteger(parsed.data)) {
    throw new NotFoundError();
  }

  const skip = (parsed.data - 1) * PATIENT_SELF_HISTORY_PAGE_SIZE;

  if (!Number.isSafeInteger(skip)) {
    throw new NotFoundError();
  }

  return { page: parsed.data, skip };
}

function getHistoryPage<T>(
  records: T[],
  page: number,
): { items: T[]; page: PatientSelfHistoryPage } {
  return {
    items: records.slice(0, PATIENT_SELF_HISTORY_PAGE_SIZE),
    page: {
      page,
      hasMore: records.length > PATIENT_SELF_HISTORY_PAGE_SIZE,
    },
  };
}

function getDatabase(dependencies: PatientSelfCareQueryDependencies): PatientSelfCareQueryDatabase {
  return dependencies.database ?? getPrisma();
}

function getProgramContext(record: {
  status: PatientProgramStatus;
  startedAt: Date;
  completedAt: Date | null;
} | null, careEndedAt: Date | null): PatientSelfProgramContext | null {
  return record
    ? { status: patientProgramDisplayState({ status: record.status, careEndedAt }), startedAt: record.startedAt, completedAt: record.completedAt }
    : null;
}

function getHistoricalTemplate(key: string, version: string) {
  const template = getGoalTemplate(key, version);

  if (!template) {
    throw new InfrastructureError("The historical Goal Plan template is unavailable");
  }

  return template;
}

function toGoalPlanHistoryItem(record: GoalPlanHistoryRecord, careEndedAt: Date | null): PatientSelfGoalPlanHistoryItem {
  const template = getHistoricalTemplate(record.templateKey, record.templateVersion);
  const primaryGoal = template.primaryGoals.find((goal) => goal.code === record.primaryGoalCode);

  if (!primaryGoal) {
    throw new InfrastructureError("The historical primary Goal is unavailable");
  }

  return {
    goalPlanId: record.id,
    roundNumber: record.roundNumber,
    createdAt: record.createdAt,
    primaryGoalLabel: goalPlanTitle(template, primaryGoal.label, record.planHorizon),
    program: getProgramContext(record.patientProgram, careEndedAt),
  };
}

/** BR-04 through the shared domain function; a source plan outside the exact relationship is never scored. */
function scoreOwnFollowup(
  relationshipId: string,
  record: {
    activityProgress: Parameters<typeof computeFollowupAchievement>[0];
    sourceGoalPlan: { patientHospitalRelationshipId: string; items: Parameters<typeof computeFollowupAchievement>[1] } | null;
  },
): FollowupAchievement | null {
  const plan = record.sourceGoalPlan;
  return plan && plan.patientHospitalRelationshipId === relationshipId
    ? computeFollowupAchievement(record.activityProgress, plan.items)
    : null;
}

function toFollowupHistoryItem(record: FollowupHistoryRecord, careEndedAt: Date | null): PatientSelfFollowupHistoryItem {
  return {
    followupId: record.id,
    roundNumber: record.roundNumber,
    recordedAt: record.recordedAt,
    serviceDate: record.serviceDate,
    program: getProgramContext(record.patientProgram, careEndedAt),
  };
}

/** The hub selects each person's relationships with their Hospital and filters them to the row's Hospital first. */
type AppointmentItemSource = Omit<AppointmentRecord, "createdByUser"> & {
  createdByUser: Omit<AppointmentRecord["createdByUser"], "osmHospitalRelationships"> & {
    osmHospitalRelationships: readonly unknown[];
  };
};

/** An acknowledgement counts only for the appointment version it was given for (its updatedAt). */
export function findCurrentAppointmentAcknowledgement<T extends { sourceAppointmentUpdatedAt: Date }>(record: {
  updatedAt: Date;
  acknowledgements: readonly T[];
}): T | null {
  return record.acknowledgements.find(
    (item) => item.sourceAppointmentUpdatedAt.getTime() === record.updatedAt.getTime(),
  ) ?? null;
}

/**
 * A SCHEDULED appointment with no acknowledgement for its current version and no PENDING cancellation
 * request. A pending reschedule request does not change this (the detail page keeps the button then).
 */
export function patientAppointmentNeedsAcknowledgement(record: {
  status: AppointmentStatus;
  updatedAt: Date;
  acknowledgements: readonly { sourceAppointmentUpdatedAt: Date }[];
  cancellationRequests: readonly { status: AppointmentCancellationRequestStatus }[];
}): boolean {
  return record.status === AppointmentStatus.SCHEDULED
    && findCurrentAppointmentAcknowledgement(record) === null
    && !record.cancellationRequests.some(({ status }) => status === AppointmentCancellationRequestStatus.PENDING);
}

function toAppointmentItem(record: AppointmentItemSource): PatientSelfAppointmentItem {
  const acknowledgement = findCurrentAppointmentAcknowledgement(record);

  return {
    appointmentId: record.id,
    serviceCode: record.serviceCode,
    source: appointmentSource(record.sourceServiceRequestId),
    type: record.type,
    scheduledAt: record.scheduledAt,
    durationMinutes: record.durationMinutes,
    locationType: record.locationType,
    locationDetail: record.locationDetail,
    status: record.status,
    updatedAt: record.updatedAt,
    responsibleDisplayName: record.responsibleUser
      ? patientAppointmentDisplayName(record.responsibleUser.person)
      : null,
    responsibleProfession: record.responsibleUser?.memberships[0]?.profession ?? null,
    osmAtCreationDisplayName: record.osmAssignmentAtCreation
      ? patientAppointmentDisplayName(record.osmAssignmentAtCreation.osmUser.person)
      : null,
    assignedOsmDisplayName: record.assignedOsmUser ? patientAppointmentDisplayName(record.assignedOsmUser.person) : null,
    appointer: {
      displayName: patientAppointmentDisplayName(record.createdByUser.person),
      role: record.createdByUser.memberships[0]
        ? staffPersonRole(record.createdByUser.memberships[0].profession ?? null)
        : record.createdByUser.osmHospitalRelationships.length > 0 ? "OSM" : null,
    },
    acknowledgement: acknowledgement
      ? { source: acknowledgement.source, acknowledgedAt: acknowledgement.acknowledgedAt }
      : null,
    cancellationRequests: record.cancellationRequests.map((request) => ({
      source: request.source,
      status: request.status,
      submittedAt: request.submittedAt,
      sourceAppointmentUpdatedAt: request.sourceAppointmentUpdatedAt,
    })),
    pendingReschedule: record.rescheduleRequests.length > 0,
  };
}

function patientAppointmentDisplayName(person: {
  givenName: string | null;
  familyName: string | null;
}): string {
  const nameParts = [person.givenName, person.familyName]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));

  return nameParts.join(" ") || "ไม่ระบุชื่อ";
}

function toMeasurements(record: {
  weight: number | null;
  waistCircumference: number | null;
  systolicBloodPressure: number | null;
  diastolicBloodPressure: number | null;
}): PatientSelfMeasurementFacts {
  return {
    weight: record.weight,
    waistCircumference: record.waistCircumference,
    systolicBloodPressure: record.systolicBloodPressure,
    diastolicBloodPressure: record.diastolicBloodPressure,
  };
}

async function resolveAuthorizedRelationship(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  capability: Parameters<typeof assertPatientSelfReadPolicy>[0]["capability"],
  database: PatientSelfQueryDatabase,
): Promise<PatientSelfRelationshipContext> {
  assertPatientSelfReadPolicy({ actor, capability });

  return resolveOwnPatientRelationshipContext(actor, relationshipId, { database });
}

export async function getOwnPatientCareJourney(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  dependencies: PatientSelfCareQueryDependencies = {},
  pageRequests: PatientSelfCareJourneyPageRequests = {},
): Promise<PatientSelfCareJourney> {
  const database = getDatabase(dependencies);

  try {
    const relationship = await resolveAuthorizedRelationship(
      actor,
      relationshipId,
      PATIENT_READ_CAPABILITY,
      database,
    );
    assertPatientSelfReadPolicy({ actor, capability: SCREENING_READ_CAPABILITY });
    assertPatientSelfReadPolicy({ actor, capability: PATIENT_PROGRAM_READ_CAPABILITY });
    assertPatientSelfReadPolicy({ actor, capability: GOAL_READ_CAPABILITY });
    assertPatientSelfReadPolicy({ actor, capability: FOLLOWUP_READ_CAPABILITY });

    const screeningPage = parseHistoryPage(pageRequests.screeningPage);
    const programPage = parseHistoryPage(pageRequests.programPage);
    const goalPlanPage = parseHistoryPage(pageRequests.goalPlanPage);
    const followupPage = parseHistoryPage(pageRequests.followupPage);
    const scope = { patientHospitalRelationshipId: relationship.relationshipId };
    const [screenings, baseline, programs, goalPlans, followups] = await Promise.all([
      database.screeningAssessment.findMany({
        where: scope,
        orderBy: [{ submittedAt: "desc" }, { id: "desc" }],
        skip: screeningPage.skip,
        take: PATIENT_SELF_HISTORY_PAGE_SIZE + 1,
        select: screeningPatientSelect,
      }),
      database.patientBaseline.findUnique({
        where: { patientHospitalRelationshipId: relationship.relationshipId },
        select: baselinePatientSelect,
      }),
      database.patientProgram.findMany({
        where: scope,
        orderBy: [{ startedAt: "desc" }, { id: "desc" }],
        skip: programPage.skip,
        take: PATIENT_SELF_HISTORY_PAGE_SIZE + 1,
        select: programHistorySelect,
      }),
      database.patientGoalPlan.findMany({
        where: scope,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: goalPlanPage.skip,
        take: PATIENT_SELF_HISTORY_PAGE_SIZE + 1,
        select: goalPlanHistorySelect,
      }),
      database.patientFollowup.findMany({
        where: scope,
        orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
        skip: followupPage.skip,
        take: PATIENT_SELF_HISTORY_PAGE_SIZE + 1,
        select: followupHistorySelect,
      }),
    ]);
    const screeningResults = getHistoryPage(screenings, screeningPage.page);
    const programResults = getHistoryPage(programs, programPage.page);
    const goalPlanResults = getHistoryPage(goalPlans, goalPlanPage.page);
    const followupResults = getHistoryPage(followups, followupPage.page);

    return {
      relationship,
      screenings: screeningResults.items.map(({ submittedAt }) => ({
        submittedAt,
        status: "RECORDED",
      })),
      baseline: baseline
        ? {
            recordedOn: baseline.recordedOn,
            measurements: {
              weight: baseline.weight,
              heightCm: baseline.heightCm,
              waistCircumference: baseline.waistCircumference,
              systolicBloodPressure: baseline.bloodPressureSystolic,
              diastolicBloodPressure: baseline.bloodPressureDiastolic,
              bloodSugarDtx: baseline.bloodSugarDtx,
              hba1c: baseline.hba1c,
            },
          }
        : null,
      programs: programResults.items.map((program) => ({
        programId: program.id,
        status: patientProgramDisplayState({ status: program.status, careEndedAt: relationship.careEndedAt }),
        startedAt: program.startedAt,
        completedAt: program.completedAt,
      })),
      goalPlans: goalPlanResults.items.map((plan) => toGoalPlanHistoryItem(plan, relationship.careEndedAt)),
      followups: followupResults.items.map((followup) => toFollowupHistoryItem(followup, relationship.careEndedAt)),
      historyPages: {
        screenings: screeningResults.page,
        programs: programResults.page,
        goalPlans: goalPlanResults.page,
        followups: followupResults.page,
      },
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-self.getOwnPatientCareJourney", error, "Patient care history could not be loaded");
  }
}

export async function getOwnPatientProgramDetail(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  programId: unknown,
  dependencies: PatientSelfCareQueryDependencies = {},
  pageRequests: PatientSelfProgramDetailPageRequests = {},
): Promise<PatientSelfProgramDetail> {
  const parsedRelationshipId = patientProgramRelationshipIdSchema.safeParse(relationshipId);
  const parsedProgramId = patientProgramIdSchema.safeParse(programId);

  if (!parsedRelationshipId.success || !parsedProgramId.success) {
    throw new NotFoundError();
  }

  const database = getDatabase(dependencies);

  try {
    const relationship = await resolveAuthorizedRelationship(
      actor,
      parsedRelationshipId.data,
      PATIENT_PROGRAM_READ_CAPABILITY,
      database,
    );
    assertPatientSelfReadPolicy({ actor, capability: GOAL_READ_CAPABILITY });
    assertPatientSelfReadPolicy({ actor, capability: FOLLOWUP_READ_CAPABILITY });

    const program = await database.patientProgram.findFirst({
      where: {
        id: parsedProgramId.data,
        patientHospitalRelationshipId: relationship.relationshipId,
      },
      select: programDetailSelect,
    });

    if (!program) {
      throw new NotFoundError();
    }

    const goalPlanPage = parseHistoryPage(pageRequests.goalPlanPage);
    const followupPage = parseHistoryPage(pageRequests.followupPage);
    const scope = {
      patientProgramId: program.id,
      patientHospitalRelationshipId: relationship.relationshipId,
    };
    const [goalPlanRecords, followupRecords] = await Promise.all([
      database.patientGoalPlan.findMany({
        where: scope,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        skip: goalPlanPage.skip,
        take: PATIENT_SELF_HISTORY_PAGE_SIZE + 1,
        select: goalPlanHistorySelect,
      }),
      database.patientFollowup.findMany({
        where: scope,
        orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
        skip: followupPage.skip,
        take: PATIENT_SELF_HISTORY_PAGE_SIZE + 1,
        select: followupHistorySelect,
      }),
    ]);
    const goalPlanResults = getHistoryPage(goalPlanRecords, goalPlanPage.page);
    const followupResults = getHistoryPage(followupRecords, followupPage.page);

    return {
      relationship,
      programId: program.id,
      status: patientProgramDisplayState({ status: program.status, careEndedAt: relationship.careEndedAt }),
      startedAt: program.startedAt,
      completedAt: program.completedAt,
      serviceOne: [
        { label: "Routine", recordedAt: program.serviceOneRoutines[0]?.recordedAt ?? null },
        { label: "Floating Chart", recordedAt: program.serviceOneFloatingCharts[0]?.recordedAt ?? null },
        { label: "Dream Card", recordedAt: program.serviceOneDreamCards[0]?.recordedAt ?? null },
        { label: "Confidence", recordedAt: program.serviceOneConfidences[0]?.recordedAt ?? null },
        { label: "ทางเลือกสุขภาพ", recordedAt: program.serviceOneHealthChoices[0]?.recordedAt ?? null },
        { label: "เป้าหมายพฤติกรรมเล็กๆ", recordedAt: program.serviceOneMicroHabits[0]?.recordedAt ?? null },
        { label: "การเปลี่ยนแปลงของฉัน", recordedAt: program.serviceOneMyChanges[0]?.recordedAt ?? null },
        { label: "ทบทวนแผนสุขภาพ", recordedAt: program.serviceOnePlanReviews[0]?.recordedAt ?? null },
      ],
      goalPlans: goalPlanResults.items.map((plan) => toGoalPlanHistoryItem(plan, relationship.careEndedAt)),
      followups: followupResults.items.map((followup) => toFollowupHistoryItem(followup, relationship.careEndedAt)),
      historyPages: {
        goalPlans: goalPlanResults.page,
        followups: followupResults.page,
      },
      finalAssessment: program.finalAssessment
        ? {
            recordedAt: program.finalAssessment.recordedAt,
            measurements: toMeasurements(program.finalAssessment),
          }
        : null,
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-self.getOwnPatientProgramDetail", error, "Patient Program history could not be loaded");
  }
}

export type PatientSelfProgramRounds = {
  relationship: PatientSelfRelationshipContext;
  overview: ProgramRoundsOverview;
  rounds: readonly ProgramRoundDetail[];
};

/** Read-only round history for the Patient's own Program; recorder names are not exposed. */
export async function getOwnPatientProgramRounds(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  programId: unknown,
  dependencies: PatientSelfCareQueryDependencies = {},
): Promise<PatientSelfProgramRounds> {
  const parsedRelationshipId = patientProgramRelationshipIdSchema.safeParse(relationshipId);
  const parsedProgramId = patientProgramIdSchema.safeParse(programId);

  if (!parsedRelationshipId.success || !parsedProgramId.success) {
    throw new NotFoundError();
  }

  const database = getDatabase(dependencies);

  try {
    const relationship = await resolveAuthorizedRelationship(
      actor,
      parsedRelationshipId.data,
      PATIENT_PROGRAM_READ_CAPABILITY,
      database,
    );
    assertPatientSelfReadPolicy({ actor, capability: GOAL_READ_CAPABILITY });
    assertPatientSelfReadPolicy({ actor, capability: FOLLOWUP_READ_CAPABILITY });

    const program = await loadProgramRoundRecord(
      database,
      parsedProgramId.data.toLowerCase(),
      relationship.relationshipId,
    );
    // The same status rule as the staff views, without recorder names (read-only, SR-D3 skips visible).
    const options = { recorderNames: false };
    const overview = buildProgramRoundsOverview(program, options);

    return {
      relationship,
      overview,
      rounds: overview.rounds.map(({ roundNumber }) =>
        buildProgramRoundDetail(program, roundNumber, { displayName: "" }, { canManage: false, canSelfRecord: relationship.careEndedAt === null && relationship.hospitalStatus === HospitalStatus.ACTIVE, options }),
      ),
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-self.getOwnPatientProgramRounds", error, "Patient Program rounds could not be loaded");
  }
}

/** Latest immutable plan for the exact SELF relationship; detail keeps the existing Goal read boundary. */
export async function getOwnLatestPatientGoalPlan(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  dependencies: PatientSelfCareQueryDependencies = {},
): Promise<PatientSelfGoalPlanDetail | null> {
  const database = getDatabase(dependencies);
  try {
    const relationship = await resolveAuthorizedRelationship(actor, relationshipId, GOAL_READ_CAPABILITY, database);
    const plan = await database.patientGoalPlan.findFirst({
      where: { patientHospitalRelationshipId: relationship.relationshipId },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }], select: { id: true },
    });
    return plan ? await getOwnPatientGoalPlanDetail(actor, relationship.relationshipId, plan.id, { database }) : null;
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    throw toInfrastructureError("patient-self.getOwnLatestPatientGoalPlan", error, "ไม่สามารถโหลดแผนสุขภาพล่าสุดได้");
  }
}

export async function getOwnPatientGoalPlanDetail(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  goalPlanId: unknown,
  dependencies: PatientSelfCareQueryDependencies = {},
): Promise<PatientSelfGoalPlanDetail> {
  const parsedRelationshipId = goalPlanRelationshipIdSchema.safeParse(relationshipId);
  const parsedGoalPlanId = goalPlanIdSchema.safeParse(goalPlanId);

  if (!parsedRelationshipId.success || !parsedGoalPlanId.success) {
    throw new NotFoundError();
  }

  const database = getDatabase(dependencies);

  try {
    const relationship = await resolveAuthorizedRelationship(
      actor,
      parsedRelationshipId.data,
      GOAL_READ_CAPABILITY,
      database,
    );
    const record = await database.patientGoalPlan.findFirst({
      where: {
        id: parsedGoalPlanId.data,
        patientHospitalRelationshipId: relationship.relationshipId,
      },
      select: goalPlanDetailSelect,
    });

    if (!record) {
      throw new NotFoundError();
    }

    const template = getHistoricalTemplate(record.templateKey, record.templateVersion);
    const primaryGoal = template.primaryGoals.find((goal) => goal.code === record.primaryGoalCode);

    if (!primaryGoal) {
      throw new InfrastructureError("The historical primary Goal is unavailable");
    }

    return {
      goalPlanId: record.id,
      relationship,
      roundNumber: record.roundNumber,
      createdAt: record.createdAt,
      primaryGoalLabel: goalPlanTitle(template, primaryGoal.label, record.planHorizon),
      program: getProgramContext(record.patientProgram, relationship.careEndedAt),
      primaryGoalNote: record.primaryGoalNote,
      weeklyNote: record.weeklyNote,
      items: record.items.map((item) => {
        const activity = getGoalActivity(template, item.activityCode);

        if (!activity) {
          throw new InfrastructureError("The historical Goal activity is unavailable");
        }

        return {
          activityLabel: activity.label,
          targetDays: item.targetDays,
          targetValue: item.targetValue,
          targetUnit: item.targetUnit,
        };
      }),
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-self.getOwnPatientGoalPlanDetail", error, "Patient Goal Plan could not be loaded");
  }
}

export async function getOwnPatientFollowupDetail(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  followupId: unknown,
  dependencies: PatientSelfCareQueryDependencies = {},
): Promise<PatientSelfFollowupDetail> {
  const parsedRelationshipId = followupRelationshipIdSchema.safeParse(relationshipId);
  const parsedFollowupId = followupIdSchema.safeParse(followupId);

  if (!parsedRelationshipId.success || !parsedFollowupId.success) {
    throw new NotFoundError();
  }

  const database = getDatabase(dependencies);

  try {
    const relationship = await resolveAuthorizedRelationship(
      actor,
      parsedRelationshipId.data,
      FOLLOWUP_READ_CAPABILITY,
      database,
    );
    const record = await database.patientFollowup.findFirst({
      where: {
        id: parsedFollowupId.data,
        patientHospitalRelationshipId: relationship.relationshipId,
      },
      select: followupDetailSelect,
    });

    if (!record) {
      throw new NotFoundError();
    }

    const template = record.sourceGoalPlan
      ? getHistoricalTemplate(
          record.sourceGoalPlan.templateKey,
          record.sourceGoalPlan.templateVersion,
        )
      : null;

    if (!template && record.activityProgress.length > 0) {
      throw new InfrastructureError("Follow-up activities have no source Goal Plan");
    }

    const ownSourcePlan = record.sourceGoalPlan?.patientHospitalRelationshipId === relationship.relationshipId
      ? record.sourceGoalPlan
      : null;
    const targetDaysByActivity = new Map(ownSourcePlan?.items.map((item) => [item.activityCode, item.targetDays]) ?? []);

    const activityProgress = record.activityProgress.map((progress) => {
      if (!template) {
        throw new InfrastructureError("Follow-up activity template is unavailable");
      }

      const activity = getGoalActivity(template, progress.goalActivityCode);

      if (!activity) {
        throw new InfrastructureError("The historical Goal activity is unavailable");
      }

      return {
        activityLabel: activity.label,
        status: progress.status,
        achievedDays: progress.achievedDays,
        targetDays: targetDaysByActivity.get(progress.goalActivityCode) ?? null,
      };
    });

    return {
      followupId: record.id,
      relationship,
      roundNumber: record.roundNumber,
      recordedAt: record.recordedAt,
      program: getProgramContext(record.patientProgram, relationship.careEndedAt),
      serviceDate: record.serviceDate,
      planAdjusted: record.planAdjusted,
      hasObstacle: record.hasObstacle,
      measurements: toMeasurements(record),
      activityProgress,
      achievement: scoreOwnFollowup(relationship.relationshipId, record),
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-self.getOwnPatientFollowupDetail", error, "Patient Follow-up could not be loaded");
  }
}

/**
 * Services hub "การติดตาม": the latest Program's Follow-ups plus the relationship-only ones recorded before a
 * Program, newest first and bounded. Every row is scoped to the exact SELF relationship on the server.
 */
export async function listOwnFollowupSummaries(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  dependencies: PatientSelfCareQueryDependencies = {},
): Promise<PatientSelfFollowupSummary[]> {
  const parsedRelationshipId = followupRelationshipIdSchema.safeParse(relationshipId);

  if (!parsedRelationshipId.success) {
    throw new NotFoundError();
  }

  const database = getDatabase(dependencies);

  try {
    const relationship = await resolveAuthorizedRelationship(
      actor,
      parsedRelationshipId.data,
      FOLLOWUP_READ_CAPABILITY,
      database,
    );
    assertPatientSelfReadPolicy({ actor, capability: PATIENT_PROGRAM_READ_CAPABILITY });
    assertPatientSelfReadPolicy({ actor, capability: GOAL_READ_CAPABILITY });
    const scope = { patientHospitalRelationshipId: relationship.relationshipId };
    const latestProgram = await database.patientProgram.findFirst({
      where: scope,
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: { id: true },
    });
    const records = await database.patientFollowup.findMany({
      where: {
        ...scope,
        OR: [{ patientProgramId: null }, ...(latestProgram ? [{ patientProgramId: latestProgram.id }] : [])],
      },
      orderBy: [{ recordedAt: "desc" }, { id: "desc" }],
      take: PATIENT_SELF_FOLLOWUP_SUMMARY_LIMIT,
      select: followupSummarySelect,
    });

    return records.map((record) => ({
      followupId: record.id,
      roundNumber: record.patientProgramId === null ? null : toProgramRoundNumber(record.roundNumber),
      serviceDate: record.serviceDate,
      recordedAt: record.recordedAt,
      achievement: scoreOwnFollowup(relationship.relationshipId, record),
      planAdjusted: record.planAdjusted,
      hasObstacle: record.hasObstacle,
    }));
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-self.listOwnFollowupSummaries", error, "Patient Follow-ups could not be loaded");
  }
}

const patientSelfNextAppointmentSelect = {
  scheduledAt: true,
  type: true,
  locationType: true,
  patientHospitalRelationship: {
    select: {
      hospital: {
        select: { name: true },
      },
    },
  },
} satisfies Prisma.PatientAppointmentSelect;

export async function getOwnNextAppointment(
  actor: ActorContext | null | undefined,
  captureAsOf: () => Date,
  dependencies: { database: Prisma.TransactionClient },
): Promise<PatientSelfNextAppointmentResult> {
  try {
    assertPatientSelfReadPolicy({ actor, capability: APPOINTMENT_READ_CAPABILITY });
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) {
      return { status: "INELIGIBLE" };
    }
    throw error;
  }

  if (!actor) {
    return { status: "INELIGIBLE" };
  }

  if (!(await hasOwnPatientAppointmentIdentity(actor, dependencies.database))) {
    return { status: "INELIGIBLE" };
  }

  try {
    const asOf = captureAsOf();
    if (!(asOf instanceof Date) || Number.isNaN(asOf.getTime())) {
      throw new InfrastructureError("Current appointment time could not be captured");
    }

    const appointments = await dependencies.database.patientAppointment.findMany({
      where: {
        status: "SCHEDULED",
        scheduledAt: { gte: asOf },
        patientHospitalRelationship: {
          is: {
            patientProfile: {
              is: { personId: actor.personId },
            },
          },
        },
      },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
      take: 1,
      select: patientSelfNextAppointmentSelect,
    });
    const appointment = appointments[0];

    return {
      status: "AUTHORIZED",
      appointment: appointment
        ? {
            scheduledAt: appointment.scheduledAt,
            hospitalName: appointment.patientHospitalRelationship.hospital.name,
            type: appointment.type,
            locationType: appointment.locationType,
          }
        : null,
    };
  } catch (error: unknown) {
    if (error instanceof InfrastructureError) {
      throw error;
    }
    throw toInfrastructureError("patient-self.getOwnNextAppointment", error, "Next Patient appointment could not be loaded");
  }
}

/** Only what the home row needs: the latest acknowledgement's version and any PENDING cancellation request. */
const patientSelfHomeNextAppointmentSelect = {
  id: true,
  scheduledAt: true,
  status: true,
  updatedAt: true,
  acknowledgements: {
    orderBy: [{ sourceAppointmentUpdatedAt: "desc" }, { id: "desc" }],
    take: 1,
    select: { sourceAppointmentUpdatedAt: true },
  },
  cancellationRequests: {
    where: { status: AppointmentCancellationRequestStatus.PENDING },
    take: 1,
    select: { id: true, status: true },
  },
} satisfies Prisma.PatientAppointmentSelect;

export async function getOwnNextAppointmentForRelationship(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  dependencies: PatientSelfHomeNextAppointmentDependencies = {},
): Promise<PatientSelfHomeNextAppointment | null> {
  const database = getDatabase(dependencies);

  try {
    const relationship = await resolveAuthorizedRelationship(
      actor,
      relationshipId,
      APPOINTMENT_READ_CAPABILITY,
      database,
    );

    if (relationship.hospitalStatus !== "ACTIVE" || relationship.careEndedAt !== null) {
      throw new NotFoundError();
    }

    const now = dependencies.now ?? new Date();
    if (Number.isNaN(now.getTime())) {
      throw new InfrastructureError("Current appointment time could not be captured");
    }

    const appointment = await database.patientAppointment.findFirst({
      where: {
        patientHospitalRelationshipId: relationship.relationshipId,
        scheduledAt: { gte: now },
        status: "SCHEDULED",
      },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
      take: 1,
      select: patientSelfHomeNextAppointmentSelect,
    });

    return appointment
      ? {
          appointmentId: appointment.id,
          scheduledAt: appointment.scheduledAt,
          needsAcknowledgement: patientAppointmentNeedsAcknowledgement(appointment),
        }
      : null;
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-self.getOwnNextAppointmentForRelationship", error, "Next Patient appointment could not be loaded");
  }
}

export async function getOwnPatientAppointmentHistory(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  dependencies: PatientSelfCareQueryDependencies = {},
  requestedPage?: unknown,
): Promise<PatientSelfAppointmentHistory> {
  const parsedRelationshipId = appointmentRelationshipIdSchema.safeParse(relationshipId);

  if (!parsedRelationshipId.success) {
    throw new NotFoundError();
  }

  const database = getDatabase(dependencies);

  try {
    const relationship = await resolveAuthorizedRelationship(
      actor,
      parsedRelationshipId.data,
      APPOINTMENT_READ_CAPABILITY,
      database,
    );
    const page = parseHistoryPage(requestedPage);
    const records = await database.patientAppointment.findMany({
      where: { patientHospitalRelationshipId: relationship.relationshipId },
      orderBy: [{ scheduledAt: "desc" }, { id: "desc" }],
      skip: page.skip,
      take: PATIENT_SELF_HISTORY_PAGE_SIZE + 1,
      select: appointmentPatientSelect(relationship.relationshipId),
    });
    const appointmentResults = getHistoryPage(records, page.page);

    return {
      relationship,
      appointments: appointmentResults.items.map(toAppointmentItem),
      historyPage: appointmentResults.page,
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-self.getOwnPatientAppointmentHistory", error, "Patient appointments could not be loaded");
  }
}

export async function getOwnPatientAppointmentDetail(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  appointmentId: unknown,
  dependencies: PatientSelfCareQueryDependencies = {},
): Promise<PatientSelfAppointmentDetail> {
  const parsedRelationshipId = appointmentRelationshipIdSchema.safeParse(relationshipId);
  const parsedAppointmentId = appointmentIdSchema.safeParse(appointmentId);

  if (!parsedRelationshipId.success || !parsedAppointmentId.success) {
    throw new NotFoundError();
  }

  const database = getDatabase(dependencies);

  try {
    const relationship = await resolveAuthorizedRelationship(
      actor,
      parsedRelationshipId.data,
      APPOINTMENT_READ_CAPABILITY,
      database,
    );
    const record = await database.patientAppointment.findFirst({
      where: {
        id: parsedAppointmentId.data,
        patientHospitalRelationshipId: relationship.relationshipId,
      },
      select: appointmentPatientSelect(relationship.relationshipId),
    });

    if (!record) {
      throw new NotFoundError();
    }

    const serviceArea = await database.hospitalServiceArea.findFirst({
      where: {
        endedAt: null,
        child: { is: { patientRelationships: { some: { id: relationship.relationshipId } } } },
      },
      select: { parent: { select: { name: true } } },
    });

    return {
      ...toAppointmentItem(record),
      relationship,
      parentHospitalName: serviceArea?.parent.name ?? null,
      contactPhones: await loadAppointmentContactPhones(database, relationship.relationshipId, "PATIENT_SELF"),
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-self.getOwnPatientAppointmentDetail", error, "Patient appointment could not be loaded");
  }
}

const appointmentHubInputSchema = z.object({
  tab: z.enum(["upcoming", "history"]).catch("upcoming"),
  hospital: z.string().uuid().transform((value) => value.toLowerCase()).optional().catch(undefined),
  cursor: z.string().uuid().transform((value) => value.toLowerCase()).optional().catch(undefined),
});

function appointmentHubTabWhere(
  tab: PatientSelfAppointmentHubTab,
  now: Date,
): Prisma.PatientAppointmentWhereInput {
  return tab === "upcoming"
    ? { status: "SCHEDULED", scheduledAt: { gte: now } }
    : { OR: [{ status: { not: "SCHEDULED" } }, { scheduledAt: { lt: now } }] };
}

/**
 * Invalid tab or Hospital values fall back to the default selection; an unknown or out-of-scope cursor
 * restarts from the first page. Ownership comes only from the actor's own relationships.
 */
export async function listOwnPatientAppointmentHub(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientSelfHomeNextAppointmentDependencies = {},
): Promise<PatientSelfAppointmentHub> {
  assertPatientSelfReadPolicy({ actor, capability: APPOINTMENT_READ_CAPABILITY });
  const database = getDatabase(dependencies);
  const parsed = appointmentHubInputSchema.parse(typeof input === "object" && input !== null ? input : {});
  const now = dependencies.now ?? new Date();

  if (Number.isNaN(now.getTime())) {
    throw new InfrastructureError("Current appointment time could not be captured");
  }

  try {
    const ownRelationships = await listOwnPatientRelationshipNavigation(actor, { database });
    const relationships = ownRelationships.filter(({ careEndedAt }) => careEndedAt === null);
    const endedRelationships = ownRelationships.filter(({ careEndedAt }) => careEndedAt !== null);
    const selectedRelationshipId = relationships.some(({ relationshipId }) => relationshipId === parsed.hospital)
      ? parsed.hospital ?? null
      : null;
    const scopeIds = selectedRelationshipId
      ? [selectedRelationshipId]
      : relationships.map(({ relationshipId }) => relationshipId);
    const empty = {
      tab: parsed.tab,
      relationships,
      endedRelationships,
      selectedRelationshipId,
      appointments: [],
      nextCursor: null,
    };

    if (scopeIds.length === 0) {
      return empty;
    }

    const where: Prisma.PatientAppointmentWhereInput = {
      AND: [
        { patientHospitalRelationshipId: { in: scopeIds } },
        appointmentHubTabWhere(parsed.tab, now),
      ],
    };
    const ascending = parsed.tab === "upcoming";
    const anchor = parsed.cursor
      ? await database.patientAppointment.findFirst({
          where: { AND: [where, { id: parsed.cursor }] },
          select: { id: true, scheduledAt: true },
        })
      : null;
    const records = await database.patientAppointment.findMany({
      where: anchor
        ? {
            AND: [
              where,
              {
                OR: [
                  { scheduledAt: ascending ? { gt: anchor.scheduledAt } : { lt: anchor.scheduledAt } },
                  { scheduledAt: anchor.scheduledAt, id: ascending ? { gt: anchor.id } : { lt: anchor.id } },
                ],
              },
            ],
          }
        : where,
      orderBy: [{ scheduledAt: ascending ? "asc" : "desc" }, { id: ascending ? "asc" : "desc" }],
      take: PATIENT_SELF_HISTORY_PAGE_SIZE + 1,
      select: {
        // Several Hospitals in one list: memberships carry hospitalId so each row keeps its own Hospital's profession.
        ...appointmentSelect(
          { hospital: { is: { patientRelationships: { some: { id: { in: scopeIds } } } } } },
          { hospitalId: true, profession: true },
          { hospitalId: true },
        ),
        patientHospitalRelationshipId: true,
        patientHospitalRelationship: { select: { hospitalId: true } },
      },
    });
    const relationshipById = new Map(relationships.map((relationship) => [relationship.relationshipId, relationship]));
    const pageRecords = records.slice(0, PATIENT_SELF_HISTORY_PAGE_SIZE);

    return {
      ...empty,
      appointments: pageRecords.map((record) => {
        const hospitalId = record.patientHospitalRelationship.hospitalId;
        const item = toAppointmentItem({
          ...record,
          responsibleUser: record.responsibleUser
            ? {
                ...record.responsibleUser,
                memberships: record.responsibleUser.memberships.filter((membership) => membership.hospitalId === hospitalId),
              }
            : null,
          createdByUser: {
            ...record.createdByUser,
            memberships: record.createdByUser.memberships.filter((membership) => membership.hospitalId === hospitalId),
            osmHospitalRelationships: record.createdByUser.osmHospitalRelationships.filter((relationship) => relationship.hospitalId === hospitalId),
          },
        });

        return {
          ...item,
          relationshipId: record.patientHospitalRelationshipId,
          hospitalName: relationshipById.get(record.patientHospitalRelationshipId)?.hospitalName ?? "",
        };
      }),
      nextCursor: records.length > PATIENT_SELF_HISTORY_PAGE_SIZE
        ? pageRecords[pageRecords.length - 1]?.id ?? null
        : null,
    };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-self.listOwnPatientAppointmentHub", error, "Patient appointments could not be loaded");
  }
}

export const patientSelfCareQueryInternals = {
  appointmentPatientSelect,
  baselinePatientSelect,
  followupDetailSelect,
  followupHistorySelect,
  goalPlanDetailSelect,
  goalPlanHistorySelect,
  programDetailSelect,
  programHistorySelect,
  screeningPatientSelect,
  toAppointmentItem,
  toFollowupHistoryItem,
  toGoalPlanHistoryItem,
  toMeasurements,
};
