import "server-only";

import {
  PatientProgramStatus,
  Role,
  type PatientProgramRoundToolCode,
  type Prisma,
  type PrismaClient,
} from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { computeFollowupAchievement, type FollowupAchievement } from "@/modules/followups/domain/followup-achievement";
import { getGoalTemplate } from "@/modules/goals/domain/goal-templates";
import {
  decidePatientProgramPolicy,
  hasDirectHospitalProgramManageScope,
  PATIENT_PROGRAM_MANAGE_CAPABILITY,
  PATIENT_PROGRAM_READ_CAPABILITY,
} from "@/modules/patient-program/policies/patient-program-policy";
import { resolvePatientProgramAccessContext } from "@/modules/patient-program/services/patient-program-access-service";
import { patientProgramIdSchema } from "@/modules/patient-program/schemas/patient-program-schemas";
import {
  patientProgramServiceOneSelect,
  toPatientProgramServiceOneProjection,
  withoutPatientProgramServiceOneRecorders,
  type PatientProgramServiceOneProjection,
} from "@/modules/patient-program/services/patient-program-service-one-query-service";
import { ApplicationError, NotFoundError } from "@/shared/errors/application-error";
import type { PreviousServiceDate } from "@/shared/time/service-date-warnings";

import { screeningAnswersInstrument } from "@/modules/screening/domain/screening-outcome";

import { calculateBodyMassIndex } from "../domain/body-mass-index";
import {
  ADJUSTED_PLAN_ROUND,
  GUIDELINE_ROUND_COUNT,
  GUIDELINE_ROUND_NUMBERS,
  MIN_HEALTH_PATH_REVIEW_ROUND,
  isFollowupRound,
  isGuidelineHeightEntryRound,
  isValidRoundNumber,
  roundTitle,
  ROUND_TOOLS,
  SERVICE_ONE_HOME_ROUND,
  toFollowupRoundNumber,
  toProgramRoundNumber,
} from "../domain/round-catalog";
import { latestRoundServiceDate, serviceDatesOfRound } from "../domain/round-service-dates";
import {
  computeRoundStatus,
  followupHoldsVitals,
  ROUND_ITEM_CATALOG,
  roundGuideline,
  roundPlanItemUnavailableReason,
  roundPlan,
  type PerRoundToolCode,
  type ProgramRoundFacts,
  type RoundFollowupFact,
  type RoundPlanFact,
  type RoundState,
  type RoundStatus,
  type RoundStepCode,
  type RoundStepEvidence,
  type RoundVitalsFact,
  VITALS_MEASUREMENTS,
} from "../domain/round-steps";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type PatientProgramRoundQueryDatabase = PrismaClient | Prisma.TransactionClient;

export type PatientProgramRoundQueryDependencies = {
  database?: PatientProgramRoundQueryDatabase;
};

export type RoundSummary = {
  roundNumber: number;
  title: string;
  state: RoundState;
  resolvedItems: number;
  totalItems: number;
  planResolvedItems?: number;
  planTotalItems?: number;
  completedAt: Date | null;
  completedByDisplayName: string | null;
};

export type ProgramRoundsOverview = {
  patientHospitalRelationshipId: string;
  patientProgramId: string;
  programStatus: PatientProgramStatus;
  rounds: readonly RoundSummary[];
  canManage?: boolean;
  addRoundUnavailableReason?: string | null;
  after: {
    /** LOCKED until at least six rounds are opened and every opened round is completed. */
    state: "LOCKED" | "RECORDED" | "NOT_RECORDED";
    date: Date | null;
    recordedByDisplayName: string | null;
  };
};

export type RoundVitalsView = {
  source: "ROUND_VITALS" | "FOLLOWUP";
  byPatient?: boolean;
  serviceDate: Date | null;
  /** When the winning source row was recorded in the system. */
  recordedAt: Date;
  weight: number | null;
  heightCm: number | null;
  waistCircumference: number | null;
  systolicBloodPressure: number | null;
  diastolicBloodPressure: number | null;
  bloodSugar: number | null;
  /** WB-DF-04: value only, from this round's weight and the latest recorded height. */
  bmi: number | null;
  recordedByDisplayName: string | null;
};

/** SR-D9: one row of the health path, derived from a round's vitals. */
export type RoundHealthPathRow = {
  roundNumber: number;
  vitals: RoundVitalsView | null;
};

/** An activity of the round's source Goal Plan with its latest recorded progress up to this round. */
export type RoundPlanItem = {
  activityCode: string;
  activityLabel: string;
  targetDays: number;
  targetValue: number | null;
  targetUnit: string | null;
  progressStatus: "DONE" | "PARTIAL" | "NOT_DONE" | "NOT_APPLICABLE" | null;
  achievedDays: number | null;
  /** Program round (3-12) whose Follow-up recorded the progress shown; null when none was recorded. */
  progressRound: number | null;
};

/**
 * D6: the plan part of "รายการที่ต้องติดตามในครั้งนั้น". Due = latest recorded achievedDays below the
 * target, or no progress recorded yet; met items are listed separately.
 */
export type RoundPlanFollowUp = {
  goalPlanId: string;
  dueItems: readonly RoundPlanItem[];
  metItems: readonly RoundPlanItem[];
};

/** CARE-13: PAM/PROMs reviewed again in a later round, recorded as EXTRA in the ledger. */
export type RoundExtraActivity = {
  toolCode: "PAM" | "PROMS";
  label: string;
  performedAt: Date | null;
  recordedByDisplayName: string | null;
};

export type RoundFollowupSummary = {
  followupId: string;
  /** วันที่ติดตาม (PatientFollowup.serviceDate). */
  serviceDate: Date | null;
  achievement: FollowupAchievement | null;
  planAdjusted: boolean | null;
  hasObstacle: boolean | null;
};

export type ProgramRoundDetail = {
  patientHospitalRelationshipId: string;
  patientProgramId: string;
  programStatus: PatientProgramStatus;
  roundNumber: number;
  title: string;
  /** The actor may record, skip and complete (same policy as every round write; the server re-checks). */
  canManage: boolean;
  canSelfRecord?: boolean;
  patient: {
    displayName: string;
    occupation: string | null;
    /** SR-D12: "รู้จักตัวฉันเอง". */
    preferredName: string | null;
    /** Optimistic concurrency token of the hospital profile; null when no profile row exists yet. */
    profileVersion: number | null;
    /** D10: shown as age in full years in the vitals header; null hides it. */
    dateOfBirth: Date | null;
  };
  status: RoundStatus;
  planChoices?: readonly { code: keyof typeof ROUND_ITEM_CATALOG; label: string; unavailableReason: string | null; recommended: boolean }[];
  vitals: RoundVitalsView | null;
  /** The service dates (YYYY-MM-DD) that ending this round freezes, and the latest one of the rounds before it. */
  serviceDates: { recorded: readonly string[]; previous: PreviousServiceDate | null };
  /**
   * FR-7: steps whose record of this round (its vitals row or per-round tool row, complete or not) was made
   * by someone other than the patient. The patient cannot replace such a record.
   */
  staffRecordedSteps: readonly RoundStepCode[];
  vitalsForm: {
    /** WB-DF-05: editable in rounds 1-2, display-only afterwards. */
    heightEditable: boolean;
    latestHeightCm: number | null;
  };
  /** Rounds 3-12: Follow-up this round maps to, if recorded (PatientFollowup.roundNumber = round - 2). */
  followupId: string | null;
  /** Rounds 3-12: the round is writable and its Follow-up is the next one to record. */
  canStartFollowup: boolean;
  /**
   * Rounds 3-12: overview of the round's recorded Follow-up (the round's main record, workbook AH-BM);
   * null when none is recorded yet. `achievement` is null when the Follow-up cannot be scored (BR-04).
   */
  followupSummary: RoundFollowupSummary | null;
  serviceOne: PatientProgramServiceOneProjection;
  /** R2-C: the Program screening answering each step; a legacy combined screening answers both. */
  screenings: Readonly<Record<"PAM" | "PROMS", { id: string; combined: boolean } | null>>;
  /** Rounds 3-12: the round's Follow-up plan review answers (R2-F), when recorded. */
  planReview: {
    followedPlan: boolean | null;
    reflectionNote: string | null;
    expertAdvice: string | null;
  } | null;
  goalPlan: {
    /** Round 2: the Program's first Goal Plan. */
    firstGoalPlanId: string | null;
    /** The latest Goal Plan of the Program (source of the next Follow-up). */
    currentGoalPlanId: string | null;
    /** Round 4: the round's Follow-up planAdjusted answer, and the plan adjusted from it. */
    roundPlanAdjusted: boolean | null;
    adjustedGoalPlanId: string | null;
  };
  /** Rounds 3-12 only, when the round has a source Goal Plan (D6). */
  planFollowUp: RoundPlanFollowUp | null;
  /** Round 1: the starting point; round n >= 6: rounds 1..n (SR-D9). Empty otherwise. */
  healthPath: readonly RoundHealthPathRow[];
  extraActivities: readonly RoundExtraActivity[];
  /** Extra PAM/PROMs reviews still available in this round (rounds 2-12, screening recorded). */
  extraOptions: readonly ("PAM" | "PROMS")[];
  /**
   * AS-1: the hospital's Achieve score of this opened round. Only for a direct Hospital OWNER/MEMBER (a
   * staff-only metric); null for everyone else and for a round that is not opened yet.
   */
  achieveScore: RoundAchieveScoreView | null;
};

export type RoundAchieveScoreView = {
  /** % 0-100 with one decimal; null when not recorded or cleared. */
  score: number | null;
  /** While the Program is ACTIVE, also after the round ended (the server re-checks). */
  editable: boolean;
  /** BR-04 rate of the round's Follow-up, shown as a hint; null without a scorable Follow-up. */
  computedRatePercent: number | null;
};

type RecorderName = {
  id?: string;
  person: { givenName: string | null; familyName: string | null };
} | null;

const recorderSelect = {
  select: { id: true, person: { select: { givenName: true, familyName: true } } },
} as const;

export const programRoundSelect = {
  id: true,
  patientHospitalRelationshipId: true,
  status: true,
  patientHospitalRelationship: {
    select: { hospitalProfile: { select: { occupation: true, preferredName: true, version: true } }, patientProfile: { select: { person: { select: { user: { select: { id: true } } } } } } },
  },
  initialBaseline: { select: { heightCm: true } },
  roundVitals: {
    orderBy: { roundNumber: "asc" },
    select: {
      id: true,
      roundNumber: true,
      serviceDate: true,
      recordedAt: true,
      weight: true,
      heightCm: true,
      waistCircumference: true,
      systolicBloodPressure: true,
      diastolicBloodPressure: true,
      bloodSugar: true,
      recordedByUser: recorderSelect,
    },
  },
  roundActivities: {
    orderBy: [{ roundNumber: "asc" }, { performedAt: "asc" }],
    select: {
      id: true,
      roundNumber: true,
      toolCode: true,
      linkedRecordId: true,
      source: true,
      mode: true,
      performedAt: true,
      recordedByUser: recorderSelect,
    },
  },
  roundCompletions: {
    orderBy: { roundNumber: "asc" },
    select: { roundNumber: true, completedAt: true, completedByUser: recorderSelect },
  },
  // ADR-0022: opened rounds with every plan item (removed ones too), loaded once with the Program.
  rounds: {
    orderBy: { roundNumber: "asc" },
    select: {
      roundNumber: true,
      planItems: {
        orderBy: [{ position: "asc" }, { createdAt: "asc" }],
        select: {
          id: true,
          stepCode: true,
          customTitle: true,
          origin: true,
          doneNote: true,
          position: true,
          removedAt: true,
          doneAt: true,
          doneByUser: recorderSelect,
        },
      },
    },
  },
  roundStepSkips: {
    orderBy: [{ roundNumber: "asc" }, { createdAt: "asc" }],
    select: {
      roundNumber: true,
      planItemId: true,
      stepCode: true,
      reasonCode: true,
      note: true,
      createdAt: true,
      skippedByUser: recorderSelect,
    },
  },
  screeningAssessments: {
    orderBy: { submittedAt: "asc" },
    select: { id: true, instrument: true, submittedAt: true, conductedByUser: recorderSelect },
  },
  ...patientProgramServiceOneSelect,
  goalPlans: {
    orderBy: { roundNumber: "asc" },
    take: 50,
    select: {
      id: true,
      roundNumber: true,
      createdAt: true,
      templateKey: true,
      templateVersion: true,
      sourceFollowupId: true,
      createdByUser: recorderSelect,
      items: {
        orderBy: { sortOrder: "asc" },
        select: {
          activityCode: true,
          targetDays: true,
          targetValue: true,
          targetUnit: true,
        },
      },
    },
  },
  followups: {
    orderBy: { roundNumber: "asc" },
    select: {
      id: true,
      roundNumber: true,
      serviceDate: true,
      recordedAt: true,
      sourceGoalPlanId: true,
      planAdjusted: true,
      hasObstacle: true,
      followedPlan: true,
      reflectionNote: true,
      expertAdvice: true,
      weight: true,
      heightCm: true,
      waistCircumference: true,
      systolicBloodPressure: true,
      diastolicBloodPressure: true,
      bloodSugar: true,
      createdByUser: recorderSelect,
      activityProgress: {
        select: { goalActivityCode: true, status: true, achievedDays: true },
      },
    },
  },
  finalAssessment: {
    select: { serviceDate: true, recordedAt: true, recordedBy: recorderSelect },
  },
} satisfies Prisma.PatientProgramSelect;

export type ProgramRoundRecord = Prisma.PatientProgramGetPayload<{
  select: typeof programRoundSelect;
}>;

/** Patient SELF views hide recorder names; staff views show them. */
export type RoundReadOptions = { recorderNames: boolean };

const STAFF_READ: RoundReadOptions = { recorderNames: true };
const PATIENT_SELF_READ: RoundReadOptions = { recorderNames: false };

/** The recorder provenance an actor may see on round reads: a Patient reading their own Program sees no staff names. */
export function roundReadOptionsFor(actor: Pick<ActorContext, "roles">): RoundReadOptions {
  return actor.roles.includes(Role.PATIENT) ? PATIENT_SELF_READ : STAFF_READ;
}

function getDatabase(
  dependencies: PatientProgramRoundQueryDependencies,
): PatientProgramRoundQueryDatabase {
  return dependencies.database ?? getPrisma();
}

function toDisplayName(user: RecorderName): string | null {
  if (!user) {
    return null;
  }

  const name = [user.person.givenName, user.person.familyName]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value))
    .join(" ");

  return name || null;
}

function findFollowupForRound(program: ProgramRoundRecord, roundNumber: number) {
  return isFollowupRound(roundNumber)
    ? (program.followups.find(
        (followup) => followup.roundNumber === toFollowupRoundNumber(roundNumber),
      ) ?? null)
    : null;
}

/**
 * BR-04 rate of the round's Program Follow-up (rounds 3-12): null when the round has no Follow-up,
 * otherwise its rate, or null when it cannot be scored (no source Goal Plan or missing achieved days).
 */
export function roundFollowupAchievementRate(
  program: ProgramRoundRecord,
  roundNumber: number,
): { ratePercent: number | null } | null {
  const summary = roundFollowupSummary(program, roundNumber);

  return summary ? { ratePercent: summary.achievement?.ratePercent ?? null } : null;
}

/** Rounds 3-12: the round's Follow-up with its BR-04 achievement against its source plan; null without one. */
export function roundFollowupSummary(program: ProgramRoundRecord, roundNumber: number): RoundFollowupSummary | null {
  const followup = findFollowupForRound(program, roundNumber);

  if (!followup) {
    return null;
  }

  const plan = program.goalPlans.find((candidate) => candidate.id === followup.sourceGoalPlanId);

  return {
    followupId: followup.id,
    serviceDate: followup.serviceDate,
    achievement: plan ? computeFollowupAchievement(followup.activityProgress, plan.items) : null,
    planAdjusted: followup.planAdjusted,
    hasObstacle: followup.hasObstacle,
  };
}

function adjustedPlanFor(program: ProgramRoundRecord, followupId: string) {
  return program.goalPlans.find((plan) => plan.sourceFollowupId === followupId) ?? null;
}

const PER_ROUND_TOOL_RECORDS = {
  CONFIDENCE_RULER: "serviceOneConfidences",
  ROUTINE: "serviceOneRoutines",
  FLOATING_CHART: "serviceOneFloatingCharts",
  DREAM_CARD: "serviceOneDreamCards",
  HEALTH_CHOICE: "serviceOneHealthChoices",
  MICRO_HABIT: "serviceOneMicroHabits",
  MY_CHANGE: "serviceOneMyChanges",
} as const satisfies Record<PerRoundToolCode, keyof ProgramRoundRecord>;

/** Which vitals measurements of a record hold a value. */
function recordedMeasurements(values: Partial<Record<(typeof VITALS_MEASUREMENTS)[number], number | null>>) {
  return VITALS_MEASUREMENTS.filter((measurement) => values[measurement] != null);
}

/** R2-C: the screening answering a step; a legacy combined screening answers both PAM and PROMs. */
function screeningFor(program: ProgramRoundRecord, step: "PAM" | "PROMS") {
  return program.screeningAssessments.find((screening) => screeningAnswersInstrument(screening.instrument, step)) ?? null;
}

/**
 * R2-G: ตารางชีวิตของฉัน is done with at least one row or a photo of the paper page. A routine recorded
 * before R2 (no date) stays done as recorded.
 */
function routineIsComplete(routine: ProgramRoundRecord["serviceOneRoutines"][number]): boolean {
  return routine.routineDate === null || routine.entries.length > 0 || routine.serviceOneArtifactAssociation !== null;
}

/** Plain facts for the shared status computation (SR-D1); every view and the completion guard use it. */
export function buildProgramRoundFacts(
  program: ProgramRoundRecord,
  options: RoundReadOptions = STAFF_READ,
): ProgramRoundFacts {
  const name = (user: RecorderName) => (options.recorderNames ? toDisplayName(user) : null);
  const patientUserId = program.patientHospitalRelationship.patientProfile?.person.user?.id ?? null;
  const evidence = (at: Date | null, user: RecorderName): RoundStepEvidence => ({
    byPatient: Boolean(user?.id && user.id === patientUserId),
    at,
    byDisplayName: name(user),
  });
  const tools = Object.fromEntries(
    Object.entries(PER_ROUND_TOOL_RECORDS).map(([tool, key]) => [
      tool,
      Object.fromEntries(
        program[key]
          .filter((record) => key !== "serviceOneRoutines" || routineIsComplete(record as ProgramRoundRecord["serviceOneRoutines"][number]))
          .map((record) => [record.roundNumber, evidence(record.recordedAt, record.recordedByUser)]),
      ),
    ]),
  ) as ProgramRoundFacts["tools"];
  const followups: Partial<Record<number, RoundFollowupFact>> = {};

  for (const followup of program.followups) {
    const roundNumber = toProgramRoundNumber(followup.roundNumber);

    if (!isValidRoundNumber(roundNumber)) {
      continue;
    }

    const adjusted = adjustedPlanFor(program, followup.id);
    followups[roundNumber] = {
      ...evidence(followup.serviceDate ?? followup.recordedAt, followup.createdByUser),
      measurements: recordedMeasurements(followup),
      recordedAt: followup.recordedAt,
      goalPlanLinked: followup.sourceGoalPlanId !== null,
      planAdjusted: followup.planAdjusted,
      followedPlan: followup.followedPlan,
      reflectionAnswered: Boolean(followup.reflectionNote?.trim()),
      adjustedPlan: adjusted ? evidence(adjusted.createdAt, adjusted.createdByUser) : null,
    };
  }

  const firstGoalPlan = program.goalPlans[0] ?? null;
  const roundTwoPlanReview = program.serviceOnePlanReviews[0] ?? null;
  const pathReview = program.roundActivities.find(
    (entry) => entry.roundNumber >= MIN_HEALTH_PATH_REVIEW_ROUND && entry.toolCode === "HEALTH_PATH",
  );

  return {
    healthPathReviews: Object.fromEntries(program.roundActivities.filter((entry) => entry.toolCode === "HEALTH_PATH" && entry.roundNumber >= MIN_HEALTH_PATH_REVIEW_ROUND).map((entry) => [entry.roundNumber, evidence(entry.performedAt, entry.recordedByUser)])),
    programActive: program.status === PatientProgramStatus.ACTIVE,
    preferredName: program.patientHospitalRelationship.hospitalProfile?.preferredName ?? null,
    preferredNameEvidence: program.roundActivities.filter((entry) => entry.toolCode === "KNOW_SELF").sort((left, right) => right.performedAt.getTime() - left.performedAt.getTime()).map((entry) => ({ ...evidence(entry.performedAt, entry.recordedByUser), recordedRoundNumber: entry.roundNumber }))[0] ?? null,
    screenings: Object.fromEntries(
      (["PAM", "PROMS"] as const).map((step) => {
        const screening = screeningFor(program, step);

        return [step, screening ? { ...evidence(screening.submittedAt, screening.conductedByUser), recordedRoundNumber: program.roundActivities.find((entry) => entry.toolCode === step && entry.linkedRecordId === screening.id)?.roundNumber ?? SERVICE_ONE_HOME_ROUND } : null];
      }),
    ) as ProgramRoundFacts["screenings"],
    roundVitals: Object.fromEntries(
      program.roundVitals.map((vitals): [number, RoundVitalsFact] => [
        vitals.roundNumber,
        {
          ...evidence(vitals.serviceDate, vitals.recordedByUser),
          measurements: recordedMeasurements(vitals),
          recordedAt: vitals.recordedAt,
        },
      ]),
    ),
    followups,
    tools,
    firstGoalPlan: firstGoalPlan ? evidence(firstGoalPlan.createdAt, firstGoalPlan.createdByUser) : null,
    roundTwoPlanReview: roundTwoPlanReview ? evidence(roundTwoPlanReview.recordedAt, roundTwoPlanReview.recordedByUser) : null,
    healthPathReviewed: pathReview ? evidence(pathReview.performedAt, pathReview.recordedByUser) : null,
    completions: Object.fromEntries(
      program.roundCompletions.map((completion) => [
        completion.roundNumber,
        { completedAt: completion.completedAt, completedByDisplayName: name(completion.completedByUser) },
      ]),
    ),
    skips: program.roundStepSkips.reduce<Partial<Record<number, ProgramRoundFacts["skips"][1]>>>(
      (byRound, skip) => {
        if (!isValidRoundNumber(skip.roundNumber)) {
          return byRound;
        }

        byRound[skip.roundNumber] = [
          ...(byRound[skip.roundNumber] ?? []),
          {
            planItemId: skip.planItemId,
            stepCode: skip.stepCode,
            reasonCode: skip.reasonCode,
            note: skip.note,
            at: skip.createdAt,
            byDisplayName: name(skip.skippedByUser),
          },
        ];
        return byRound;
      },
      {},
    ),
    rounds: Object.fromEntries(
      program.rounds.map((round): [number, RoundPlanFact] => [
        round.roundNumber,
        {
          planItems: round.planItems.map((item) => ({
            id: item.id,
            stepCode: item.stepCode,
            customTitle: item.customTitle,
            origin: item.origin,
            doneNote: item.doneNote,
            position: item.position,
            removed: item.removedAt !== null,
            done: item.doneAt ? evidence(item.doneAt, item.doneByUser) : null,
          })),
        },
      ]),
    ),
  };
}

/** The height recorded in the latest round up to `upToRound` (round vitals or Follow-ups through any opened round). */
function latestHeightCm(program: ProgramRoundRecord, upToRound: number): number | null {
  for (let round = upToRound; round >= 1; round -= 1) {
    const sources = [program.roundVitals.find((vitals) => vitals.roundNumber === round), findFollowupForRound(program, round)]
      .filter((source) => source?.heightCm != null)
      .sort((left, right) => (right?.recordedAt.getTime() ?? 0) - (left?.recordedAt.getTime() ?? 0));
    const height = sources[0]?.heightCm;

    if (height != null) {
      return height;
    }
  }

  return program.initialBaseline?.heightCm ?? null;
}

/** FR-7: the same recorder rule the round writes enforce on the patient self-recording path. */
function staffRecordedRoundSteps(program: ProgramRoundRecord, roundNumber: number): RoundStepCode[] {
  const patientUserId = program.patientHospitalRelationship.patientProfile?.person.user?.id ?? null;
  const byOther = (user: RecorderName): boolean => !patientUserId || user?.id !== patientUserId;
  const vitals = program.roundVitals.find((record) => record.roundNumber === roundNumber);
  // FR-7b: Follow-up measurements of the round are staff vitals evidence the patient cannot out-rank.
  const staffVitals =
    (vitals !== undefined && byOther(vitals.recordedByUser)) ||
    followupHoldsVitals(findFollowupForRound(program, roundNumber));
  const tools = (Object.keys(PER_ROUND_TOOL_RECORDS) as PerRoundToolCode[]).filter((tool) =>
    program[PER_ROUND_TOOL_RECORDS[tool]].some(
      (record) => record.roundNumber === roundNumber && byOther(record.recordedByUser),
    ),
  );

  return [...(staffVitals ? (["VITALS"] as const) : []), ...tools];
}

/** A round's vitals: its round vitals or its Follow-up measurements, whichever was recorded last. */
export function buildRoundVitalsView(
  program: ProgramRoundRecord,
  roundNumber: number,
  options: RoundReadOptions,
): RoundVitalsView | null {
  const name = (user: RecorderName) => (options.recorderNames ? toDisplayName(user) : null);
  const roundVitals = program.roundVitals.find((vitals) => vitals.roundNumber === roundNumber);
  const followup = findFollowupForRound(program, roundNumber);
  const heightCm = latestHeightCm(program, roundNumber);

  if (roundVitals && (!followup || roundVitals.recordedAt.getTime() >= followup.recordedAt.getTime())) {
    return {
      source: "ROUND_VITALS",
      byPatient: Boolean(roundVitals.recordedByUser?.id && roundVitals.recordedByUser.id === program.patientHospitalRelationship.patientProfile?.person.user?.id),
      serviceDate: roundVitals.serviceDate,
      recordedAt: roundVitals.recordedAt,
      weight: roundVitals.weight,
      heightCm,
      waistCircumference: roundVitals.waistCircumference,
      systolicBloodPressure: roundVitals.systolicBloodPressure,
      diastolicBloodPressure: roundVitals.diastolicBloodPressure,
      bloodSugar: roundVitals.bloodSugar,
      bmi: calculateBodyMassIndex(roundVitals.weight, heightCm),
      recordedByDisplayName: name(roundVitals.recordedByUser),
    };
  }

  if (followup) {
    return {
      source: "FOLLOWUP",
      byPatient: Boolean(followup.createdByUser?.id && followup.createdByUser.id === program.patientHospitalRelationship.patientProfile?.person.user?.id),
      serviceDate: followup.serviceDate ?? followup.recordedAt,
      recordedAt: followup.recordedAt,
      weight: followup.weight,
      heightCm,
      waistCircumference: followup.waistCircumference,
      systolicBloodPressure: followup.systolicBloodPressure,
      diastolicBloodPressure: followup.diastolicBloodPressure,
      bloodSugar: followup.bloodSugar,
      bmi: calculateBodyMassIndex(followup.weight, heightCm),
      recordedByDisplayName: name(followup.createdByUser),
    };
  }

  return null;
}

/**
 * Latest recorded progress per activity of `goalPlanId`, from the Follow-ups that used that plan up to
 * and including this round. Progress without achieved days counts as not recorded.
 */
function latestPlanProgress(
  program: ProgramRoundRecord,
  goalPlanId: string,
  roundNumber: number,
) {
  const latest = new Map<
    string,
    { status: RoundPlanItem["progressStatus"]; achievedDays: number; followupRoundNumber: number }
  >();

  for (const followup of program.followups) {
    if (followup.sourceGoalPlanId !== goalPlanId || followup.roundNumber > toFollowupRoundNumber(roundNumber)) {
      continue;
    }

    for (const progress of followup.activityProgress) {
      const current = latest.get(progress.goalActivityCode);

      if (progress.achievedDays !== null && (!current || current.followupRoundNumber < followup.roundNumber)) {
        latest.set(progress.goalActivityCode, {
          status: progress.status,
          achievedDays: progress.achievedDays,
          followupRoundNumber: followup.roundNumber,
        });
      }
    }
  }

  return latest;
}

function buildPlanFollowUp(
  program: ProgramRoundRecord,
  roundNumber: number,
): RoundPlanFollowUp | null {
  if (!isFollowupRound(roundNumber)) {
    return null;
  }

  const followup = findFollowupForRound(program, roundNumber);
  // Before the Follow-up exists the source plan is the Program's latest Goal Plan.
  const plan = followup
    ? (program.goalPlans.find((candidate) => candidate.id === followup.sourceGoalPlanId) ?? null)
    : (program.goalPlans[program.goalPlans.length - 1] ?? null);

  if (!plan) {
    return null;
  }

  const template = getGoalTemplate(plan.templateKey, plan.templateVersion);
  const progressByCode = latestPlanProgress(program, plan.id, roundNumber);
  const dueItems: RoundPlanItem[] = [];
  const metItems: RoundPlanItem[] = [];

  for (const item of plan.items) {
    const progress = progressByCode.get(item.activityCode);
    const planItem: RoundPlanItem = {
      activityCode: item.activityCode,
      activityLabel:
        template?.activities.find((activity) => activity.code === item.activityCode)?.label ??
        item.activityCode,
      targetDays: item.targetDays,
      targetValue: item.targetValue,
      targetUnit: item.targetUnit,
      progressStatus: progress?.status ?? null,
      achievedDays: progress?.achievedDays ?? null,
      progressRound: progress ? toProgramRoundNumber(progress.followupRoundNumber) : null,
    };

    if (progress && progress.achievedDays >= item.targetDays) {
      metItems.push(planItem);
    } else {
      dueItems.push(planItem);
    }
  }

  return { goalPlanId: plan.id, dueItems, metItems };
}

function buildHealthPath(
  program: ProgramRoundRecord,
  roundNumber: number,
  options: RoundReadOptions,
): RoundHealthPathRow[] {
  const rounds =
    roundNumber === SERVICE_ONE_HOME_ROUND
      ? [SERVICE_ONE_HOME_ROUND]
      : roundNumber >= MIN_HEALTH_PATH_REVIEW_ROUND
        ? Array.from({ length: roundNumber }, (_, index) => index + 1)
        : [];

  return rounds.map((round) => ({
    roundNumber: round,
    vitals: buildRoundVitalsView(program, round, options),
  }));
}

const EXTRA_TOOLS = ["PAM", "PROMS"] as const;

function buildExtras(
  program: ProgramRoundRecord,
  roundNumber: number,
  options: RoundReadOptions,
): { extraActivities: RoundExtraActivity[]; extraOptions: ("PAM" | "PROMS")[] } {
  if (roundNumber === SERVICE_ONE_HOME_ROUND) {
    return { extraActivities: [], extraOptions: [] };
  }

  const extraActivities: RoundExtraActivity[] = [];
  const extraOptions: ("PAM" | "PROMS")[] = [];

  for (const toolCode of EXTRA_TOOLS) {
    const entry = program.roundActivities.find(
      (candidate) => candidate.roundNumber === roundNumber && candidate.toolCode === (toolCode as PatientProgramRoundToolCode),
    );

    if (entry) {
      extraActivities.push({
        toolCode,
        label: ROUND_TOOLS[toolCode].label,
        performedAt: entry.performedAt,
        recordedByDisplayName: options.recorderNames ? toDisplayName(entry.recordedByUser) : null,
      });
    } else if (screeningFor(program, toolCode)) {
      extraOptions.push(toolCode);
    }
  }

  return { extraActivities, extraOptions };
}

/** The guideline rounds 1-6 (previews until opened), then every opened round after them. */
function listedRoundNumbers(facts: ProgramRoundFacts): number[] {
  const opened = Object.keys(facts.rounds).map((value) => Number(value));

  return [...new Set([...GUIDELINE_ROUND_NUMBERS, ...opened])].sort((left, right) => left - right);
}

export function buildProgramRoundsOverview(
  program: ProgramRoundRecord,
  options: RoundReadOptions = STAFF_READ,
): ProgramRoundsOverview {
  const facts = buildProgramRoundFacts(program, options);
  const final = program.finalAssessment;
  const rounds = listedRoundNumbers(facts).map((roundNumber): RoundSummary => {
    const status = computeRoundStatus(facts, roundNumber, roundPlan(facts, roundNumber));

    return {
      roundNumber,
      title: roundTitle(roundNumber),
      state: status.state,
      resolvedItems: status.resolvedItems,
      totalItems: status.totalItems,
      planResolvedItems: status.steps.filter((step) => step.status === "DONE" || step.status === "SKIPPED").length,
      planTotalItems: status.steps.length,
      completedAt: status.completion?.completedAt ?? null,
      completedByDisplayName: status.completion?.completedByDisplayName ?? null,
    };
  });

  return {
    patientHospitalRelationshipId: program.patientHospitalRelationshipId,
    patientProgramId: program.id,
    programStatus: program.status,
    rounds,
    addRoundUnavailableReason: program.status !== PatientProgramStatus.ACTIVE ? "โปรแกรมนี้จบแล้ว"
      : final ? "บันทึกการประเมินสุดท้ายแล้ว"
      : program.rounds.length >= 12 ? "ครบ 12 ครั้งแล้ว"
      : program.rounds.length < GUIDELINE_ROUND_COUNT || program.rounds.some((round) => !facts.completions[round.roundNumber]) ? "ยังมีครั้งบริการที่ต้องจบก่อน" : null,
    after: {
      state: final ? "RECORDED" : program.rounds.length >= GUIDELINE_ROUND_COUNT && program.rounds.every((round) => facts.completions[round.roundNumber]) ? "NOT_RECORDED" : "LOCKED",
      date: final ? (final.serviceDate ?? final.recordedAt) : null,
      recordedByDisplayName: final && options.recorderNames ? toDisplayName(final.recordedBy) : null,
    },
  };
}

function toScreeningLink(screening: ReturnType<typeof screeningFor>) {
  return screening ? { id: screening.id, combined: screening.instrument === "COMBINED" } : null;
}

export type RoundPatientContext = {
  displayName: string;
  dateOfBirth?: Date | null;
};

export function buildProgramRoundDetail(
  program: ProgramRoundRecord,
  roundNumber: number,
  patient: RoundPatientContext,
  input: { canManage: boolean; canSelfRecord?: boolean; options?: RoundReadOptions },
): ProgramRoundDetail {
  const options = input.options ?? STAFF_READ;
  const facts = buildProgramRoundFacts(program, options);

  // Rounds after the guideline exist only once added (FR-D3).
  if (roundNumber > GUIDELINE_ROUND_COUNT && !facts.rounds[roundNumber]) {
    throw new NotFoundError();
  }

  const status = computeRoundStatus(facts, roundNumber, roundPlan(facts, roundNumber));
  const followup = findFollowupForRound(program, roundNumber);
  const roundFollowup = roundNumber === ADJUSTED_PLAN_ROUND ? followup : null;
  const profile = program.patientHospitalRelationship.hospitalProfile;

  return {
    patientHospitalRelationshipId: program.patientHospitalRelationshipId,
    patientProgramId: program.id,
    programStatus: program.status,
    roundNumber,
    title: roundTitle(roundNumber),
    canManage: input.canManage,
    canSelfRecord: Boolean(input.canSelfRecord && status.writable),
    patient: {
      displayName: patient.displayName,
      occupation: profile?.occupation ?? null,
      preferredName: profile?.preferredName ?? null,
      profileVersion: profile?.version ?? null,
      dateOfBirth: patient.dateOfBirth ?? null,
    },
    status,
    planChoices: Object.values(ROUND_ITEM_CATALOG).filter((item) => !item.retired).map((item) => ({ code: item.code, label: item.code === "CUSTOM" ? "อื่น ๆ (กำหนดเอง)" : item.label, unavailableReason: roundPlanItemUnavailableReason(facts, roundNumber, item.code), recommended: roundGuideline(roundNumber).some((step) => step.code === item.code) && !status.steps.some((step) => step.code === item.code) })),
    vitals: buildRoundVitalsView(program, roundNumber, options),
    serviceDates: {
      recorded: serviceDatesOfRound(program, roundNumber),
      previous: latestRoundServiceDate(program, roundNumber),
    },
    staffRecordedSteps: staffRecordedRoundSteps(program, roundNumber),
    vitalsForm: {
      heightEditable: isGuidelineHeightEntryRound(roundNumber),
      latestHeightCm: latestHeightCm(program, roundNumber),
    },
    followupId: followup?.id ?? null,
    followupSummary: roundFollowupSummary(program, roundNumber),
    canStartFollowup:
      isFollowupRound(roundNumber) &&
      status.writable &&
      followup === null &&
      status.steps.some((step) => step.code === "VITALS" || step.code === "HEALTH_PLAN_REVIEW"),
    serviceOne: options.recorderNames
      ? toPatientProgramServiceOneProjection(program, roundNumber)
      : withoutPatientProgramServiceOneRecorders(toPatientProgramServiceOneProjection(program, roundNumber)),
    screenings: {
      PAM: toScreeningLink(screeningFor(program, "PAM")),
      PROMS: toScreeningLink(screeningFor(program, "PROMS")),
    },
    planReview: followup
      ? {
          followedPlan: followup.followedPlan,
          reflectionNote: followup.reflectionNote,
          expertAdvice: followup.expertAdvice,
        }
      : null,
    goalPlan: {
      firstGoalPlanId: program.goalPlans[0]?.id ?? null,
      currentGoalPlanId: program.goalPlans[program.goalPlans.length - 1]?.id ?? null,
      roundPlanAdjusted: roundFollowup?.planAdjusted ?? null,
      adjustedGoalPlanId: roundFollowup ? (adjustedPlanFor(program, roundFollowup.id)?.id ?? null) : null,
    },
    planFollowUp: buildPlanFollowUp(program, roundNumber),
    healthPath: buildHealthPath(program, roundNumber, options),
    ...buildExtras(program, roundNumber, options),
    achieveScore: null,
  };
}

/** AS-1: staff path only; the caller has proven the direct Hospital OWNER/MEMBER scope. */
async function loadRoundAchieveScoreView(
  database: PatientProgramRoundQueryDatabase,
  program: ProgramRoundRecord,
  roundNumber: number,
): Promise<RoundAchieveScoreView | null> {
  if (!program.rounds.some((round) => round.roundNumber === roundNumber)) {
    return null;
  }

  const record = await database.patientProgramRoundAchieveScore.findUnique({
    where: { patientProgramId_roundNumber: { patientProgramId: program.id, roundNumber } },
    select: { score: true },
  });

  return {
    score: record?.score?.toNumber() ?? null,
    editable: program.status === PatientProgramStatus.ACTIVE,
    computedRatePercent: roundFollowupAchievementRate(program, roundNumber)?.ratePercent ?? null,
  };
}

export async function loadProgramRoundRecord(
  database: PatientProgramRoundQueryDatabase,
  programId: string,
  relationshipId: string,
): Promise<ProgramRoundRecord> {
  const program = await database.patientProgram.findFirst({
    where: { id: programId, patientHospitalRelationshipId: relationshipId },
    select: programRoundSelect,
  });

  if (!program) {
    throw new NotFoundError();
  }

  return program;
}

function parseProgramId(programId: unknown): string {
  const parsed = patientProgramIdSchema.safeParse(programId);

  if (!parsed.success) {
    throw new NotFoundError();
  }

  return parsed.data.toLowerCase();
}

function parseRoundNumber(roundNumber: unknown): number {
  const value = typeof roundNumber === "string" && /^[1-9][0-9]?$/u.test(roundNumber) ? Number(roundNumber) : roundNumber;

  if (!isValidRoundNumber(value)) {
    throw new NotFoundError();
  }

  return value;
}

/** Shared by the staff and Patient SELF read paths; the caller has already authorized the relationship. */
export async function loadProgramRoundsOverview(
  database: PatientProgramRoundQueryDatabase,
  relationshipId: string,
  programId: string,
  options: RoundReadOptions = STAFF_READ,
): Promise<ProgramRoundsOverview> {
  return buildProgramRoundsOverview(await loadProgramRoundRecord(database, programId, relationshipId), options);
}

export async function getProgramRoundsOverview(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  programId: unknown,
  dependencies: PatientProgramRoundQueryDependencies = {},
): Promise<ProgramRoundsOverview & { patientDisplayName: string }> {
  const normalizedProgramId = parseProgramId(programId);

  try {
    const database = getDatabase(dependencies);
    const access = await resolvePatientProgramAccessContext(
      actor,
      relationshipId,
      PATIENT_PROGRAM_READ_CAPABILITY,
      database,
    );
    const overview = await loadProgramRoundsOverview(
      database,
      access.patient.patientHospitalRelationshipId,
      normalizedProgramId,
      roundReadOptionsFor(access.actor),
    );

    return { ...overview, canManage: decidePatientProgramPolicy({ actor: access.actor, capability: PATIENT_PROGRAM_MANAGE_CAPABILITY, target: access.target }).allowed, patientDisplayName: access.patient.displayName };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-program-rounds.getProgramRoundsOverview", error, "Program rounds could not be loaded");
  }
}

export type RoundOneScreeningGap = {
  patientProgramId: string;
  /** Round-1 screening steps with no linked screening yet, in step order. */
  missing: readonly ("PAM" | "PROMS")[];
};

/**
 * OSM-SCREENING-IN-ROUND1 (owner, 2026-11-20): a screening counts for a Program only when it is linked to it.
 * The ACTIVE Program whose round 1 is not completed and still lacks a screening for `instrument` (either one
 * when null), or null. Uses the same facts as the round view; no new rule. Requires Program read.
 */
export async function getRoundOneScreeningGap(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  instrument: "PAM" | "PROMS" | null,
  dependencies: PatientProgramRoundQueryDependencies = {},
): Promise<RoundOneScreeningGap | null> {
  try {
    const database = getDatabase(dependencies);
    const access = await resolvePatientProgramAccessContext(
      actor,
      relationshipId,
      PATIENT_PROGRAM_READ_CAPABILITY,
      database,
    );
    const relationship = access.patient.patientHospitalRelationshipId;
    const active = await database.patientProgram.findFirst({
      where: { patientHospitalRelationshipId: relationship, status: PatientProgramStatus.ACTIVE },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      select: { id: true },
    });

    if (!active) {
      return null;
    }

    const record = await loadProgramRoundRecord(database, active.id, relationship);
    const options = roundReadOptionsFor(access.actor);
    const roundOne = buildProgramRoundsOverview(record, options).rounds.find(({ roundNumber }) => roundNumber === 1);

    if (!roundOne || roundOne.state === "COMPLETED") {
      return null;
    }

    const { screenings } = buildProgramRoundFacts(record, options);
    const missing = (["PAM", "PROMS"] as const).filter((step) => screenings[step] === null);
    const relevant = instrument === null ? missing : missing.filter((step) => step === instrument);

    return relevant.length > 0 ? { patientProgramId: active.id, missing: relevant } : null;
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-program-rounds.getRoundOneScreeningGap", error, "Program round 1 could not be loaded");
  }
}

export async function getProgramRoundDetail(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  programId: unknown,
  roundNumber: unknown,
  dependencies: PatientProgramRoundQueryDependencies = {},
): Promise<ProgramRoundDetail> {
  const normalizedProgramId = parseProgramId(programId);
  const parsedRound = parseRoundNumber(roundNumber);

  try {
    const database = getDatabase(dependencies);
    const access = await resolvePatientProgramAccessContext(
      actor,
      relationshipId,
      PATIENT_PROGRAM_READ_CAPABILITY,
      database,
    );
    const relationship = await database.patientHospitalRelationship.findUnique({
      where: { id: access.patient.patientHospitalRelationshipId },
      select: { patientProfile: { select: { dateOfBirth: true } } },
    });
    const program = await loadProgramRoundRecord(
      database,
      normalizedProgramId,
      access.patient.patientHospitalRelationshipId,
    );

    const detail = buildProgramRoundDetail(
      program,
      parsedRound,
      {
        displayName: access.patient.displayName,
        dateOfBirth: relationship?.patientProfile.dateOfBirth ?? null,
      },
      {
        canManage: decidePatientProgramPolicy({
          actor: access.actor,
          capability: PATIENT_PROGRAM_MANAGE_CAPABILITY,
          target: access.target,
        }).allowed,
        options: roundReadOptionsFor(access.actor),
      },
    );

    return hasDirectHospitalProgramManageScope({ actor: access.actor, target: access.target })
      ? { ...detail, achieveScore: await loadRoundAchieveScoreView(database, program, parsedRound) }
      : detail;
  } catch (error: unknown) {
    if (error instanceof ApplicationError) {
      throw error;
    }

    throw toInfrastructureError("patient-program-rounds.getProgramRoundDetail", error, "Program round could not be loaded");
  }
}

export const patientProgramRoundQueryInternals = {
  buildExtras,
  buildHealthPath,
  buildPlanFollowUp,
  latestHeightCm,
  parseRoundNumber,
};
