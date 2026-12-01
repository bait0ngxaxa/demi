import { randomUUID } from "node:crypto";

import { classNames } from "@/components/ui/class-names";
import { CURRENT_INSTRUMENT_QUESTION_SETS } from "@/modules/screening/domain/question-sets";
import { ROUND_ITEM_CATALOG, type RoundStepState } from "@/modules/patient-program-rounds/domain/round-steps";
import type { ProgramRoundDetail } from "@/modules/patient-program-rounds/services/round-query-service";
import type { PatientSelfRelationshipContext } from "@/modules/patient-self/services/patient-self-query-service";
import { toServiceDateOnly } from "@/shared/time/service-date";
import { ScreeningForm } from "../patients/[relationshipId]/screenings/new/screening-form";
import {
  ServiceOneToolStep,
  type ServiceOneToolKey,
} from "../patients/[relationshipId]/programs/[programId]/service-one-workspace";
import { RoundVitalsForm } from "../patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]/round-vitals-form";
import { RoundProfileForm } from "../patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]/round-step-controls";
import { CustomItemDoneForm } from "../patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]/round-plan-editor";

const TOOL_KEYS: Partial<Record<RoundStepState["code"], ServiceOneToolKey>> = {
  CONFIDENCE_RULER: "confidence",
  ROUTINE: "routine",
  FLOATING_CHART: "floatingChart",
  DREAM_CARD: "dreamCard",
};

/** FR-7: a record of this round made by staff/อสม. (complete or partial) is theirs; the patient sees no form. */
export function isRecordedByStaff(round: ProgramRoundDetail, step: RoundStepState): boolean {
  return (
    round.staffRecordedSteps.includes(step.code) ||
    (step.status === "DONE" && step.evidence !== null && !step.evidence.byPatient)
  );
}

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
  if (
    !round.canSelfRecord ||
    !step.planItemId ||
    step.status === "DONE" ||
    !ROUND_ITEM_CATALOG[step.code].patientRecordable ||
    isRecordedByStaff(round, step)
  ) {
    return null;
  }

  const nonce = randomUUID();
  const target = {
    patientHospitalRelationshipId: round.patientHospitalRelationshipId,
    patientProgramId: round.patientProgramId,
    roundNumber: round.roundNumber,
  };
  const nextHref = returnHref ?? `/app/personal/care/${encodeURIComponent(target.patientHospitalRelationshipId)}/programs/${encodeURIComponent(target.patientProgramId)}/rounds#round-${round.roundNumber}`;
  const tool = TOOL_KEYS[step.code];
  let form: React.JSX.Element;

  if (tool) {
    form = (
      <ServiceOneToolStep
        canManage
        patientMode
        submissionNonce={nonce}
        nextHref={nextHref}
        programId={target.patientProgramId}
        relationshipId={target.patientHospitalRelationshipId}
        roundNumber={round.roundNumber}
        serviceOne={round.serviceOne}
        tool={tool}
      />
    );
  } else if (step.code === "VITALS") {
    form = (
      <RoundVitalsForm
        patientMode
        heightEditable
        latestHeightCm={round.vitalsForm.latestHeightCm}
        nextHref={nextHref}
        occupation={round.patient.occupation}
        patientDisplayName="คุณ"
        patientHospitalRelationshipId={target.patientHospitalRelationshipId}
        patientProgramId={target.patientProgramId}
        profile={null}
        roundNumber={round.roundNumber}
        submissionNonce={nonce}
        todayServiceDate={toServiceDateOnly(new Date())}
      />
    );
  } else if (step.code === "KNOW_SELF") {
    form = (
      <RoundProfileForm
        patientMode
        nextHref={nextHref}
        occupation={round.patient.occupation}
        preferredName={round.patient.preferredName}
        profileVersion={round.patient.profileVersion}
        submissionNonce={nonce}
        target={target}
      />
    );
  } else if (step.code === "PAM" || step.code === "PROMS") {
    const questionSet = CURRENT_INSTRUMENT_QUESTION_SETS[step.code];

    form = (
      <ScreeningForm
        embedded
        patientMode
        nextHref={nextHref}
        relationshipId={target.patientHospitalRelationshipId}
        programId={target.patientProgramId}
        programRoundNumber={round.roundNumber}
        submissionNonce={nonce}
        questionSet={{
          ...questionSet,
          intro: ["เลือกคำตอบที่ตรงกับความรู้สึกและประสบการณ์ของคุณในตอนนี้"],
          questions: questionSet.questions.map((question) => ({ ...question, guidance: undefined })),
        }}
        patient={{
          displayName: "คุณ",
          hospitalNumber: relationship.hospitalNumber,
          hospital: { name: relationship.hospitalName },
        }}
      />
    );
  } else if (step.code === "CUSTOM") {
    form = <CustomItemDoneForm target={target} submissionNonce={nonce} planItemId={step.planItemId} nextHref={returnHref} />;
  } else {
    return null;
  }

  // On the services hub (returnHref), below lg the summary is a compact secondary button at the end of the item
  // row (ServiceProgressCard positions the row); the step label stays in its accessible name.
  const hubSummary = returnHref !== undefined;

  return (
    <details className={hubSummary ? "group/record mt-3 max-lg:mt-0" : "mt-3"}>
      <summary
        className={classNames(
          "min-h-11 cursor-pointer rounded-control py-3 text-sm font-semibold text-brand-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2",
          hubSummary && "max-lg:absolute max-lg:end-0 max-lg:top-0.5 max-lg:flex max-lg:list-none max-lg:items-center max-lg:justify-center max-lg:border max-lg:border-border-strong max-lg:bg-surface max-lg:px-3.5 max-lg:py-2 max-lg:font-medium max-lg:text-text max-lg:transition-colors max-lg:hover:border-action-primary max-lg:hover:bg-brand-soft max-lg:hover:text-brand-strong max-lg:group-open/record:border-action-primary max-lg:group-open/record:bg-brand-soft max-lg:group-open/record:text-brand-strong max-lg:[&::-webkit-details-marker]:hidden",
        )}
      >
        {hubSummary ? <>บันทึก<span className="max-lg:sr-only"> · {step.label}</span></> : <>บันทึกด้วยตนเอง · {step.label}</>}
      </summary>
      <div className="pt-3" key={nonce}>
        {form}
      </div>
    </details>
  );
}
