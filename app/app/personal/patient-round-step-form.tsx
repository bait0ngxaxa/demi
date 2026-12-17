import { randomUUID } from "node:crypto";

import { Panel, PANEL_COMPACT_BELOW_LG_CLASS_NAME } from "@/components/ui/panel";
import { CURRENT_INSTRUMENT_QUESTION_SETS } from "@/modules/screening/domain/question-sets";
import { canPatientRecordStep } from "@/modules/patient-program-rounds/domain/patient-round-recording";
import type { RoundStepState } from "@/modules/patient-program-rounds/domain/round-steps";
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
  HEALTH_CHOICE: "healthChoice",
  MICRO_HABIT: "microHabit",
  MY_CHANGE: "myChange",
};

/**
 * The form that records one step of the patient's own open round; null when the patient cannot record it now.
 * Every write service independently proves SELF scope. The tools and the questionnaires draw their own card, the
 * other forms get a Panel here, so each form sits on exactly one bordered surface.
 */
export function PatientRoundStepForm({
  round,
  step,
  relationship,
  nextHref,
}: {
  round: ProgramRoundDetail;
  step: RoundStepState;
  relationship: PatientSelfRelationshipContext;
  /** Where a successful save goes. */
  nextHref: string;
}): React.JSX.Element | null {
  if (!canPatientRecordStep(round, step) || !step.planItemId) {
    return null;
  }

  const nonce = randomUUID();
  const target = {
    patientHospitalRelationshipId: round.patientHospitalRelationshipId,
    patientProgramId: round.patientProgramId,
    roundNumber: round.roundNumber,
  };
  const tool = TOOL_KEYS[step.code];

  if (tool) {
    return (
      <ServiceOneToolStep
        canManage
        patientMode
        stickySubmit
        submissionNonce={nonce}
        nextHref={nextHref}
        programId={target.patientProgramId}
        relationshipId={target.patientHospitalRelationshipId}
        roundNumber={round.roundNumber}
        serviceOne={round.serviceOne}
        tool={tool}
      />
    );
  }

  if (step.code === "VITALS") {
    return (
      <Panel className={PANEL_COMPACT_BELOW_LG_CLASS_NAME}>
        <RoundVitalsForm
          patientMode
          stickySubmit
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
      </Panel>
    );
  }

  if (step.code === "KNOW_SELF") {
    return (
      <Panel className={PANEL_COMPACT_BELOW_LG_CLASS_NAME}>
        <RoundProfileForm
          patientMode
          stickySubmit
          nextHref={nextHref}
          occupation={round.patient.occupation}
          preferredName={round.patient.preferredName}
          profileVersion={round.patient.profileVersion}
          submissionNonce={nonce}
          target={target}
        />
      </Panel>
    );
  }

  if (step.code === "PAM" || step.code === "PROMS") {
    const questionSet = CURRENT_INSTRUMENT_QUESTION_SETS[step.code];

    return (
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
  }

  if (step.code === "CUSTOM") {
    return (
      <Panel className={PANEL_COMPACT_BELOW_LG_CLASS_NAME}>
        <CustomItemDoneForm target={target} submissionNonce={nonce} planItemId={step.planItemId} nextHref={nextHref} />
      </Panel>
    );
  }

  return null;
}
