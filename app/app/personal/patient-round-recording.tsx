import { randomUUID } from "node:crypto";

import { classNames } from "@/components/ui/class-names";
import { canPatientRecordStep } from "@/modules/patient-program-rounds/domain/patient-round-recording";
import type { RoundStepState } from "@/modules/patient-program-rounds/domain/round-steps";
import type { ProgramRoundDetail } from "@/modules/patient-program-rounds/services/round-query-service";
import type { PatientSelfRelationshipContext } from "@/modules/patient-self/services/patient-self-query-service";

import { PatientRoundStepForm } from "./patient-round-step-form";

/** Only record forms are composed here; every service independently proves SELF scope. */
export function PatientRoundRecording({
  round,
  step,
  relationship,
  returnHref,
}: {
  round: ProgramRoundDetail;
  step: RoundStepState;
  relationship: PatientSelfRelationshipContext;
  returnHref?: string;
}): React.JSX.Element | null {
  if (!canPatientRecordStep(round, step) || !step.planItemId) {
    return null;
  }

  const nonce = randomUUID();
  const nextHref = returnHref ?? `/app/personal/care/${encodeURIComponent(round.patientHospitalRelationshipId)}/programs/${encodeURIComponent(round.patientProgramId)}/rounds#round-${round.roundNumber}`;

  // On the services hub (returnHref), below lg the summary is a compact secondary button under the step's meta
  // line in the timeline row; the step label stays in its accessible name.
  const hubSummary = returnHref !== undefined;

  return (
    <details className={hubSummary ? "group/record mt-2 max-lg:mt-0" : "mt-3"}>
      <summary
        className={classNames(
          "min-h-11 cursor-pointer rounded-control py-3 text-sm font-semibold text-brand-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2",
          hubSummary && "max-lg:mt-2 max-lg:inline-flex max-lg:list-none max-lg:items-center max-lg:justify-center max-lg:border max-lg:border-border-strong max-lg:bg-surface max-lg:px-3.5 max-lg:py-2 max-lg:font-medium max-lg:text-text max-lg:transition-colors max-lg:hover:border-action-primary max-lg:hover:bg-brand-soft max-lg:hover:text-brand-strong max-lg:group-open/record:border-action-primary max-lg:group-open/record:bg-brand-soft max-lg:group-open/record:text-brand-strong max-lg:[&::-webkit-details-marker]:hidden",
        )}
      >
        {hubSummary ? <>บันทึก<span className="max-lg:sr-only"> · {step.label}</span></> : <>บันทึกด้วยตนเอง · {step.label}</>}
      </summary>
      <div className="pt-3" key={nonce}>
        <PatientRoundStepForm nextHref={nextHref} relationship={relationship} round={round} step={step} />
      </div>
    </details>
  );
}
