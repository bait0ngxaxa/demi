import "server-only";

import type {
  PatientProgramHealthChoiceContactChannel,
  PatientProgramHealthChoiceOption,
  Prisma,
} from "@prisma/client";

import {
  DREAM_CARD_ROUND,
  MY_CHANGE_FIRST_ROUND,
  MY_CHANGE_LATER_ROUND,
  PLAN_REVIEW_RECORD_ROUND,
  SERVICE_ONE_HOME_ROUND,
} from "@/modules/patient-program-rounds/domain/round-catalog";
import type { RoundStepCode } from "@/modules/patient-program-rounds/domain/round-steps";
import type { PatientProgramServiceOneFloatingChartScores } from "../schemas/patient-program-service-one-schemas";

const recordedByUserSelect = {
  select: {
    id: true,
    person: {
      select: {
        givenName: true,
        familyName: true,
      },
    },
  },
} as const;

const artifactAssociationSelect = {
  select: {
    createdAt: true,
    patientEvidenceArtifact: {
      select: {
        id: true,
        mediaType: true,
        byteSize: true,
        createdAt: true,
      },
    },
  },
} as const;

/** SR-D8: one result per round; every round's results are loaded in round order. */
export const patientProgramServiceOneSelect = {
  serviceOneRoutines: {
    orderBy: { roundNumber: "asc" },
    select: {
      roundNumber: true,
      recordedAt: true,
      routineDate: true,
      entries: {
        orderBy: { sortOrder: "asc" },
        select: { timeText: true, activity: true, adjustment: true },
      },
      recordedByUser: recordedByUserSelect,
      serviceOneArtifactAssociation: artifactAssociationSelect,
    },
  },
  serviceOneFloatingCharts: {
    orderBy: { roundNumber: "asc" },
    select: {
      roundNumber: true,
      summary: true,
      familyScore: true,
      eatingScore: true,
      workScore: true,
      healthScore: true,
      financeScore: true,
      travelScore: true,
      exerciseScore: true,
      wellbeingScore: true,
      recordedAt: true,
      recordedByUser: recordedByUserSelect,
      serviceOneArtifactAssociation: artifactAssociationSelect,
    },
  },
  serviceOneDreamCards: {
    orderBy: { roundNumber: "asc" },
    select: {
      roundNumber: true,
      description: true,
      dream: true,
      obstacle: true,
      weeklyGoal: true,
      recordedAt: true,
      recordedByUser: recordedByUserSelect,
      serviceOneArtifactAssociation: artifactAssociationSelect,
    },
  },
  serviceOneConfidences: {
    orderBy: { roundNumber: "asc" },
    select: {
      roundNumber: true,
      score: true,
      improvementPlan: true,
      recordedAt: true,
      recordedByUser: recordedByUserSelect,
    },
  },
  // G-D2/G-D3/G-D4 (booklet guideline 2026-12-11).
  serviceOneHealthChoices: {
    orderBy: { roundNumber: "asc" },
    select: {
      roundNumber: true,
      choice: true,
      importantNow: true,
      concerns: true,
      helperName: true,
      nextTalkDate: true,
      contactChannels: true,
      recordedAt: true,
      recordedByUser: recordedByUserSelect,
      serviceOneArtifactAssociation: artifactAssociationSelect,
    },
  },
  serviceOneMicroHabits: {
    orderBy: { roundNumber: "asc" },
    select: {
      roundNumber: true,
      goal: true,
      targetDate: true,
      contractMade: true,
      companionName: true,
      recordedAt: true,
      recordedByUser: recordedByUserSelect,
      serviceOneArtifactAssociation: artifactAssociationSelect,
    },
  },
  // G-D13: การเปลี่ยนแปลงของฉัน (rounds 1 and 5).
  serviceOneMyChanges: {
    orderBy: { roundNumber: "asc" },
    select: {
      roundNumber: true,
      currentText: true,
      futureText: true,
      threeMonthsLaterText: true,
      recordedAt: true,
      recordedByUser: recordedByUserSelect,
      serviceOneArtifactAssociation: artifactAssociationSelect,
    },
  },
  serviceOnePlanReviews: {
    orderBy: { roundNumber: "asc" },
    select: {
      roundNumber: true,
      followedPlan: true,
      whatHappened: true,
      planAdjusted: true,
      adjustmentNote: true,
      recordedAt: true,
      recordedByUser: recordedByUserSelect,
      serviceOneArtifactAssociation: artifactAssociationSelect,
    },
  },
} satisfies Prisma.PatientProgramSelect;

export type PatientProgramServiceOneRecord = Prisma.PatientProgramGetPayload<{
  select: typeof patientProgramServiceOneSelect;
}>;

export type PatientProgramServiceOneActivityProjection = {
  recorded: boolean;
  recordedAt: Date | null;
  recordedBy: {
    displayName: string;
  } | null;
};

export type PatientProgramServiceOneEvidenceProjection = {
  artifactId: string;
  mediaType: string;
  byteSize: number;
  uploadedAt: Date;
  associatedAt: Date;
};

/** R2-G: one row of ตารางชีวิตของฉัน. */
export type PatientProgramServiceOneRoutineEntryProjection = {
  timeText: string | null;
  activity: string;
  adjustment: string | null;
};

/** The Service 1 results of one round. */
export type PatientProgramServiceOneProjection = {
  routine: PatientProgramServiceOneActivityProjection & {
    /** Null for routines recorded before R2. */
    routineDate: Date | null;
    entries: readonly PatientProgramServiceOneRoutineEntryProjection[];
    evidence: PatientProgramServiceOneEvidenceProjection | null;
  };
  floatingChart: PatientProgramServiceOneActivityProjection & {
    summary: string | null;
    scores: PatientProgramServiceOneFloatingChartScores | null;
    /** Round 1 scores, included only for the round 4 comparison. */
    roundOneScores: PatientProgramServiceOneFloatingChartScores | null;
    evidence: PatientProgramServiceOneEvidenceProjection | null;
  };
  dreamCard: PatientProgramServiceOneActivityProjection & {
    /** Legacy (before R2) free text. */
    description: string | null;
    dream: string | null;
    obstacle: string | null;
    weeklyGoal: string | null;
    evidence: PatientProgramServiceOneEvidenceProjection | null;
  };
  confidence: PatientProgramServiceOneActivityProjection & {
    score: number | null;
    improvementPlan: string | null;
  };
  /** G-D2: ทางเลือกสุขภาพ (rounds 1 and 4 by the guideline). */
  healthChoice: PatientProgramServiceOneActivityProjection & {
    choice: PatientProgramHealthChoiceOption | null;
    importantNow: string | null;
    concerns: string | null;
    helperName: string | null;
    nextTalkDate: Date | null;
    contactChannels: readonly PatientProgramHealthChoiceContactChannel[];
    evidence: PatientProgramServiceOneEvidenceProjection | null;
  };
  /** G-D3: เป้าหมายพฤติกรรมเล็กๆ (rounds 1-4 by the guideline). */
  microHabit: PatientProgramServiceOneActivityProjection & {
    goal: string | null;
    targetDate: Date | null;
    contractMade: boolean | null;
    companionName: string | null;
    evidence: PatientProgramServiceOneEvidenceProjection | null;
  };
  /**
   * G-D13: การเปลี่ยนแปลงของฉัน. Round 1 holds currentText/futureText, round 5 threeMonthsLaterText; round 5 also
   * carries the round-1 texts so the three panels read as one journey.
   */
  myChange: PatientProgramServiceOneActivityProjection & {
    currentText: string | null;
    futureText: string | null;
    threeMonthsLaterText: string | null;
    evidence: PatientProgramServiceOneEvidenceProjection | null;
    roundOne: { currentText: string | null; futureText: string | null } | null;
  };
  /** G-D4: round 2 ทบทวนแผนสุขภาพ, with the round-1 plan it reviews (round 2 only). */
  planReview: PatientProgramServiceOneActivityProjection & {
    followedPlan: boolean | null;
    whatHappened: string | null;
    planAdjusted: boolean | null;
    adjustmentNote: string | null;
    evidence: PatientProgramServiceOneEvidenceProjection | null;
    roundOnePlan: PatientProgramServiceOneRoundOnePlan | null;
  };
};

/** G-D4: the round-1 behaviour plan round 2 reviews (read only): the micro-habit and the routine adjustments. */
export type PatientProgramServiceOneRoundOnePlan = {
  microHabitGoal: string | null;
  microHabitTargetDate: Date | null;
  routineAdjustments: readonly { timeText: string | null; activity: string; adjustment: string }[];
};

export const SERVICE_ONE_LISTED_TOOLS = [
  ["routine", "ROUTINE"],
  ["floatingChart", "FLOATING_CHART"],
  ["dreamCard", "DREAM_CARD"],
  ["confidence", "CONFIDENCE_RULER"],
  ["healthChoice", "HEALTH_CHOICE"],
  ["microHabit", "MICRO_HABIT"],
  ["myChange", "MY_CHANGE"],
] as const;

export type PatientProgramServiceOneListedTool = (typeof SERVICE_ONE_LISTED_TOOLS)[number][0] | "planReview";

export type PatientProgramServiceOneRoundProjection = PatientProgramServiceOneProjection & {
  roundNumber: number;
  /** Tools this round's checklist lists (SR-D8); planReview = round 2's ทบทวนแผนสุขภาพ (G-D4). */
  listedTools: readonly PatientProgramServiceOneListedTool[];
};

export function withoutPatientProgramServiceOneRecorders<
  T extends PatientProgramServiceOneProjection,
>(projection: T): T {
  return {
    ...projection,
    routine: { ...projection.routine, recordedBy: null },
    floatingChart: { ...projection.floatingChart, recordedBy: null },
    dreamCard: { ...projection.dreamCard, recordedBy: null },
    confidence: { ...projection.confidence, recordedBy: null },
    healthChoice: { ...projection.healthChoice, recordedBy: null },
    microHabit: { ...projection.microHabit, recordedBy: null },
    myChange: { ...projection.myChange, recordedBy: null },
    planReview: { ...projection.planReview, recordedBy: null },
  };
}

function toDisplayName(person: {
  givenName: string | null;
  familyName: string | null;
}): string {
  const nameParts = [person.givenName, person.familyName]
    .map((value) => value?.trim())
    .filter((value): value is string => Boolean(value));

  return nameParts.join(" ") || "ไม่ระบุผู้บันทึก";
}

function toRecordedBy(record: {
  recordedByUser: {
    person: {
      givenName: string | null;
      familyName: string | null;
    };
  };
} | null): { displayName: string } | null {
  return record ? { displayName: toDisplayName(record.recordedByUser.person) } : null;
}

function toEvidenceProjection(record: {
  serviceOneArtifactAssociation: {
    createdAt: Date;
    patientEvidenceArtifact: {
      id: string;
      mediaType: string;
      byteSize: number;
      createdAt: Date;
    };
  } | null;
} | null): PatientProgramServiceOneEvidenceProjection | null {
  const association = record?.serviceOneArtifactAssociation;
  const artifact = association?.patientEvidenceArtifact;

  if (!association || !artifact) {
    return null;
  }

  return {
    artifactId: artifact.id,
    mediaType: artifact.mediaType,
    byteSize: artifact.byteSize,
    uploadedAt: artifact.createdAt,
    associatedAt: association.createdAt,
  };
}

function toActivityProjection(record: {
  recordedAt: Date;
  recordedByUser: {
    person: {
      givenName: string | null;
      familyName: string | null;
    };
  };
} | null): PatientProgramServiceOneActivityProjection {
  return {
    recorded: record !== null,
    recordedAt: record?.recordedAt ?? null,
    recordedBy: toRecordedBy(record),
  };
}

function inRound<T extends { roundNumber: number }>(records: readonly T[] | undefined, roundNumber: number): T | null {
  return records?.find((record) => record.roundNumber === roundNumber) ?? null;
}

function toFloatingChartScores(
  record: PatientProgramServiceOneRecord["serviceOneFloatingCharts"][number] | null,
): PatientProgramServiceOneFloatingChartScores | null {
  if (
    !record ||
    record.familyScore === null ||
    record.eatingScore === null ||
    record.workScore === null ||
    record.healthScore === null ||
    record.financeScore === null ||
    record.travelScore === null ||
    record.exerciseScore === null ||
    record.wellbeingScore === null
  ) {
    return null;
  }

  return {
    familyScore: record.familyScore,
    eatingScore: record.eatingScore,
    workScore: record.workScore,
    healthScore: record.healthScore,
    financeScore: record.financeScore,
    travelScore: record.travelScore,
    exerciseScore: record.exerciseScore,
    wellbeingScore: record.wellbeingScore,
  };
}

/** G-D4: what round 2 reviews; null outside round 2. */
function toRoundOnePlan(
  record: PatientProgramServiceOneRecord | null | undefined,
  roundNumber: number,
): PatientProgramServiceOneRoundOnePlan | null {
  if (roundNumber !== PLAN_REVIEW_RECORD_ROUND) {
    return null;
  }

  const microHabit = inRound(record?.serviceOneMicroHabits, SERVICE_ONE_HOME_ROUND);
  const routine = inRound(record?.serviceOneRoutines, SERVICE_ONE_HOME_ROUND);

  return {
    microHabitGoal: microHabit?.goal ?? null,
    microHabitTargetDate: microHabit?.targetDate ?? null,
    routineAdjustments: (routine?.entries ?? []).flatMap((entry) =>
      entry.adjustment ? [{ timeText: entry.timeText, activity: entry.activity, adjustment: entry.adjustment }] : [],
    ),
  };
}

export function toPatientProgramServiceOneProjection(
  record: PatientProgramServiceOneRecord | null | undefined,
  roundNumber: number,
): PatientProgramServiceOneProjection {
  const routine = inRound(record?.serviceOneRoutines, roundNumber);
  const floatingChart = inRound(record?.serviceOneFloatingCharts, roundNumber);
  const roundOneFloatingChart = inRound(record?.serviceOneFloatingCharts, 1);
  const dreamCard = inRound(record?.serviceOneDreamCards, roundNumber);
  const confidence = inRound(record?.serviceOneConfidences, roundNumber);
  const healthChoice = inRound(record?.serviceOneHealthChoices, roundNumber);
  const microHabit = inRound(record?.serviceOneMicroHabits, roundNumber);
  const planReview = inRound(record?.serviceOnePlanReviews, roundNumber);
  const myChange = inRound(record?.serviceOneMyChanges, roundNumber);
  const roundOneMyChange = roundNumber === MY_CHANGE_LATER_ROUND ? inRound(record?.serviceOneMyChanges, MY_CHANGE_FIRST_ROUND) : null;

  return {
    routine: {
      ...toActivityProjection(routine),
      routineDate: routine?.routineDate ?? null,
      entries: routine?.entries ?? [],
      evidence: toEvidenceProjection(routine),
    },
    floatingChart: {
      ...toActivityProjection(floatingChart),
      summary: floatingChart?.summary ?? null,
      scores: toFloatingChartScores(floatingChart),
      roundOneScores: roundNumber === 4 ? toFloatingChartScores(roundOneFloatingChart) : null,
      evidence: toEvidenceProjection(floatingChart),
    },
    dreamCard: {
      ...toActivityProjection(dreamCard),
      description: dreamCard?.description ?? null,
      dream: dreamCard?.dream ?? null,
      obstacle: dreamCard?.obstacle ?? null,
      weeklyGoal: dreamCard?.weeklyGoal ?? null,
      evidence: toEvidenceProjection(dreamCard),
    },
    confidence: {
      ...toActivityProjection(confidence),
      score: confidence?.score ?? null,
      improvementPlan: confidence?.improvementPlan ?? null,
    },
    healthChoice: {
      ...toActivityProjection(healthChoice),
      choice: healthChoice?.choice ?? null,
      importantNow: healthChoice?.importantNow ?? null,
      concerns: healthChoice?.concerns ?? null,
      helperName: healthChoice?.helperName ?? null,
      nextTalkDate: healthChoice?.nextTalkDate ?? null,
      contactChannels: healthChoice?.contactChannels ?? [],
      evidence: toEvidenceProjection(healthChoice),
    },
    microHabit: {
      ...toActivityProjection(microHabit),
      goal: microHabit?.goal ?? null,
      targetDate: microHabit?.targetDate ?? null,
      contractMade: microHabit?.contractMade ?? null,
      companionName: microHabit?.companionName ?? null,
      evidence: toEvidenceProjection(microHabit),
    },
    myChange: {
      ...toActivityProjection(myChange),
      currentText: myChange?.currentText ?? null,
      futureText: myChange?.futureText ?? null,
      threeMonthsLaterText: myChange?.threeMonthsLaterText ?? null,
      evidence: toEvidenceProjection(myChange),
      roundOne: roundNumber === MY_CHANGE_LATER_ROUND
        ? { currentText: roundOneMyChange?.currentText ?? null, futureText: roundOneMyChange?.futureText ?? null }
        : null,
    },
    planReview: {
      ...toActivityProjection(planReview),
      followedPlan: planReview?.followedPlan ?? null,
      whatHappened: planReview?.whatHappened ?? null,
      planAdjusted: planReview?.planAdjusted ?? null,
      adjustmentNote: planReview?.adjustmentNote ?? null,
      evidence: toEvidenceProjection(planReview),
      roundOnePlan: toRoundOnePlan(record, roundNumber),
    },
  };
}

/** Rounds that list at least one Service 1 tool, each with its own results. */
export function toPatientProgramServiceOneRounds(
  record: PatientProgramServiceOneRecord | null | undefined,
  rounds: readonly { roundNumber: number; planItems: readonly { stepCode: RoundStepCode }[] }[] = [],
): PatientProgramServiceOneRoundProjection[] {
  return rounds.map(({ roundNumber, planItems }) => ({
    roundNumber,
    listedTools: [
      ...SERVICE_ONE_LISTED_TOOLS
        .filter(([, code]) => planItems.some((item) => item.stepCode === code))
        .map(([key]) => key),
      ...(roundNumber === PLAN_REVIEW_RECORD_ROUND && planItems.some((item) => item.stepCode === "HEALTH_PLAN_REVIEW")
        ? (["planReview"] as const)
        : []),
    ],
    ...toPatientProgramServiceOneProjection(record, roundNumber),
  })).filter((round) => round.listedTools.length > 0);
}

/**
 * G-D7: the round of the Program's earliest ไม้บรรทัดวัดใจ (round 2 by the booklet guideline, round 1 for older
 * Programs); null without one. The report's Before value and its coverage counts use this one rule.
 */
export function earliestConfidenceRound(record: Pick<PatientProgramServiceOneRecord, "serviceOneConfidences"> | null | undefined): number | null {
  const rounds = (record?.serviceOneConfidences ?? []).map((confidence) => confidence.roundNumber);

  return rounds.length === 0 ? null : Math.min(...rounds);
}

/**
 * R1-E: the report's Service 1 "Before" view: routine, floating chart, ทางเลือกสุขภาพ and เป้าหมายพฤติกรรมเล็กๆ
 * from round 1, the ruler from its earliest round (G-D7), the round-2 plan review (G-D4) and the dream card from
 * round 3 (SR-D11). A skipped tool has no record and so reports as not done.
 */
export function toPatientProgramServiceOneReportProjection(
  record: PatientProgramServiceOneRecord | null | undefined,
): PatientProgramServiceOneProjection {
  const rulerRound = earliestConfidenceRound(record);

  return {
    ...toPatientProgramServiceOneProjection(record, SERVICE_ONE_HOME_ROUND),
    dreamCard: toPatientProgramServiceOneProjection(record, DREAM_CARD_ROUND).dreamCard,
    confidence: toPatientProgramServiceOneProjection(record, rulerRound ?? SERVICE_ONE_HOME_ROUND).confidence,
    planReview: toPatientProgramServiceOneProjection(record, PLAN_REVIEW_RECORD_ROUND).planReview,
  };
}

export const patientProgramServiceOneQueryInternals = {
  earliestConfidenceRound,
  toRoundOnePlan,
  patientProgramServiceOneSelect,
  toActivityProjection,
  toDisplayName,
  toEvidenceProjection,
  toFloatingChartScores,
  toPatientProgramServiceOneProjection,
  toPatientProgramServiceOneReportProjection,
  toPatientProgramServiceOneRounds,
  toRecordedBy,
  withoutPatientProgramServiceOneRecorders,
};
