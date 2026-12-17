import { serviceProgressHref } from "./service-progress-card";

type PatientRecordingRoundTarget = {
  relationshipId: string;
  programId: string;
  roundNumber: number;
};

/** The patient's round-by-round page, scrolled to one round. */
export function patientRoundHref({ relationshipId, programId, roundNumber }: PatientRecordingRoundTarget): string {
  return `/app/personal/care/${encodeURIComponent(relationshipId)}/programs/${encodeURIComponent(programId)}/rounds#round-${roundNumber}`;
}

/** The flow screen that records one step; `stepKey` is `roundStepKey(step)`. */
export function patientRecordingHref(
  target: PatientRecordingRoundTarget & { stepKey: string },
  returnTo: string,
): string {
  const care = `/app/personal/care/${encodeURIComponent(target.relationshipId)}`;
  return `${care}/programs/${encodeURIComponent(target.programId)}/rounds/${target.roundNumber}/steps/${encodeURIComponent(target.stepKey)}?returnTo=${encodeURIComponent(returnTo)}`;
}

/**
 * Where the flow screen's Close, cancel and successful save go. The query value is only compared with the two
 * destinations built here from the authorized round, so nothing else can be reached; anything else is the hub.
 */
export function parsePatientRecordingReturnPath(value: unknown, target: PatientRecordingRoundTarget): string {
  const roundHref = patientRoundHref(target);
  return value === roundHref ? roundHref : serviceProgressHref(target.relationshipId, "rounds");
}
