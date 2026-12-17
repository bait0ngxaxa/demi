import Link from "next/link";

import { buttonClassName } from "@/components/ui/button";
import { canPatientRecordStep } from "@/modules/patient-program-rounds/domain/patient-round-recording";
import { roundStepKey, type RoundStepState } from "@/modules/patient-program-rounds/domain/round-steps";
import type { ProgramRoundDetail } from "@/modules/patient-program-rounds/services/round-query-service";
import { patientRecordingHref } from "@/modules/patient-self/presentation/patient-recording-path";

/** "บันทึก" on a step the patient can record now: opens its flow screen, which comes back to `returnTo`. */
export function PatientRoundRecordLink({ round, step, returnTo }: {
  round: ProgramRoundDetail;
  step: RoundStepState;
  returnTo: string;
}): React.JSX.Element | null {
  if (!canPatientRecordStep(round, step)) {
    return null;
  }

  const href = patientRecordingHref({
    relationshipId: round.patientHospitalRelationshipId,
    programId: round.patientProgramId,
    roundNumber: round.roundNumber,
    stepKey: roundStepKey(step),
  }, returnTo);

  return (
    <Link className={buttonClassName({ variant: "secondary", size: "compact", className: "relative mt-2" })} href={href}>
      บันทึก<span className="sr-only"> · {step.label}</span>
    </Link>
  );
}
