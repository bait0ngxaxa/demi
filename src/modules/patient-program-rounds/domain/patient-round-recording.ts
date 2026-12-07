import { ROUND_ITEM_CATALOG, type RoundStepCode, type RoundStepState } from "./round-steps";

/** The round facts that decide patient recording; `ProgramRoundDetail` satisfies it. */
export type PatientRecordingRound = {
  canSelfRecord?: boolean;
  staffRecordedSteps: readonly RoundStepCode[];
};

type RecordingStep = Pick<RoundStepState, "code" | "planItemId" | "status" | "evidence">;

/** FR-7: a record of this round made by staff/อสม. (complete or partial) is theirs; the patient sees no form. */
export function isRecordedByStaff(round: PatientRecordingRound, step: RecordingStep): boolean {
  return (
    round.staffRecordedSteps.includes(step.code) ||
    (step.status === "DONE" && step.evidence !== null && !step.evidence.byPatient)
  );
}

/**
 * The one rule for "the patient can record this step now": the services hub's "บันทึก", the patient's round
 * page and the "ต่อไป" line all use it. Every write service still proves SELF scope on its own.
 */
export function canPatientRecordStep(round: PatientRecordingRound, step: RecordingStep): boolean {
  return (
    round.canSelfRecord === true &&
    step.planItemId !== null &&
    step.status !== "DONE" &&
    ROUND_ITEM_CATALOG[step.code].patientRecordable &&
    !isRecordedByStaff(round, step)
  );
}
