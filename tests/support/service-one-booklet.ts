import type { PatientProgramServiceOneProjection } from "@/modules/patient-program/services/patient-program-service-one-query-service";

const unrecorded = { recorded: false, recordedAt: null, recordedBy: null } as const;

/** G-D2/G-D3/G-D4/G-D13: the booklet records of a round with none of them recorded. */
export function emptyBookletProjection(): Pick<PatientProgramServiceOneProjection, "healthChoice" | "microHabit" | "myChange" | "planReview"> {
  return {
    healthChoice: {
      ...unrecorded,
      choice: null,
      importantNow: null,
      concerns: null,
      helperName: null,
      nextTalkDate: null,
      contactChannels: [],
      evidence: null,
    },
    microHabit: { ...unrecorded, goal: null, targetDate: null, contractMade: null, companionName: null, evidence: null },
    myChange: { ...unrecorded, currentText: null, futureText: null, threeMonthsLaterText: null, evidence: null, roundOne: null },
    planReview: {
      ...unrecorded,
      followedPlan: null,
      whatHappened: null,
      planAdjusted: null,
      adjustmentNote: null,
      evidence: null,
      roundOnePlan: null,
    },
  };
}
