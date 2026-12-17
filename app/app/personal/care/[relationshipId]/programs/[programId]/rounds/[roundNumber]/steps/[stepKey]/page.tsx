import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";

import { PageHeader } from "@/components/ui/page-header";
import { canPatientRecordStep } from "@/modules/patient-program-rounds/domain/patient-round-recording";
import { roundStepKey } from "@/modules/patient-program-rounds/domain/round-steps";
import { parsePatientRecordingReturnPath } from "@/modules/patient-self/presentation/patient-recording-path";
import { serviceProgressHref } from "@/modules/patient-self/presentation/service-progress-card";
import { getPatientSelfProgramRoundsPageContext } from "@/modules/patient-self/transport/patient-self-care-page-context";

import { PatientRoundStepForm } from "../../../../../../../../patient-round-step-form";

export const metadata: Metadata = {
  title: "บันทึกรายการบริการ",
};

type PatientRoundStepPageProps = {
  params: Promise<{ relationshipId: string; programId: string; roundNumber: string; stepKey: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
};

/** ADR-0036 flow screen: the patient records one step of their own open round. */
export default async function PatientRoundStepPage({
  params,
  searchParams,
}: PatientRoundStepPageProps): Promise<React.JSX.Element> {
  await connection();
  const [{ relationshipId, programId, roundNumber, stepKey }, { returnTo }] = await Promise.all([params, searchParams]);
  // Proves SELF scope of the relationship and Program; the path and query only select within that result.
  const { relationship, rounds } = await getPatientSelfProgramRoundsPageContext(relationshipId, programId);
  const round = rounds.find((candidate) => String(candidate.roundNumber) === roundNumber);
  const step = round?.status.steps.find((candidate) => roundStepKey(candidate) === stepKey);

  if (!round || !step) {
    notFound();
  }

  const target = {
    relationshipId: round.patientHospitalRelationshipId,
    programId: round.patientProgramId,
    roundNumber: round.roundNumber,
  };
  const hubHref = serviceProgressHref(target.relationshipId, "rounds");
  const returnHref = parsePatientRecordingReturnPath(returnTo, target);

  // Saving revalidates this page before the form can navigate: by then the step is the patient's own record, so the
  // page itself goes back. The browser's Back to a saved step ends up there too, not on "ไม่พบข้อมูล".
  if (step.status === "DONE" && step.evidence?.byPatient) {
    redirect(returnHref);
  }

  if (!canPatientRecordStep(round, step) || !step.planItemId) {
    notFound();
  }

  return (
    <div className="max-w-5xl">
      <PageHeader
        breadcrumbs={[
          { href: "/app/personal", label: "พื้นที่ส่วนตัว" },
          { href: hubHref, label: "บริการ" },
          ...(returnHref === hubHref ? [] : [{ href: returnHref, label: "การรับบริการรายครั้ง" }]),
          { label: step.label },
        ]}
        description={`ครั้งที่ ${round.roundNumber} · ${relationship.hospitalName}`}
        title={step.label}
      />
      <div className="pt-6 max-lg:pt-4">
        <PatientRoundStepForm nextHref={returnHref} relationship={relationship} round={round} step={step} />
      </div>
    </div>
  );
}
