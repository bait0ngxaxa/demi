import { connection } from "next/server";
import { notFound, redirect } from "next/navigation";

import { patientBackFallback } from "@/components/app-shell/back-target";
import { BackButton } from "@/components/ui/back-control";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { getRequestApplicationActor } from "@/modules/auth/services/request-application-actor";
import { isActiveHospitalAdministrator, isActiveHospitalOperator } from "@/modules/identity/services/hospital-authority";
import { getStaffPatientHospitalProfile } from "@/modules/patient-hospital-profile/services/patient-hospital-profile-service";
import { staffPatientHospitalProfileUpdateSchema } from "@/modules/patient-hospital-profile/schemas/patient-hospital-profile-schemas";
import { patientHealthHistorySchema } from "@/modules/patient-hospital-profile/schemas/patient-health-history-schemas";
import { getPatientHealthHistory } from "@/modules/patient-hospital-profile/services/patient-health-history-service";
import { ForbiddenError, NotFoundError } from "@/shared/errors/application-error";

import { PatientCareEndForm } from "../../patient-care-end-form";
import { PatientNameCorrectionForm } from "../../patient-name-correction-form";
import { HospitalPatientEditForm } from "../hospital-patient-edit-form";

export default async function HospitalPatientProfilePage({ params }: { params: Promise<{ relationshipId: string }> }): Promise<React.JSX.Element> {
  await connection();
  const actor = await getRequestApplicationActor();
  const { relationshipId } = await params;
  let record;
  let health;
  try {
    record = await getStaffPatientHospitalProfile(actor, relationshipId);
    health = await getPatientHealthHistory(actor, relationshipId);
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) redirect("/app");
    if (error instanceof NotFoundError) notFound();
    throw error;
  }
  const profile = record.hospitalProfile ?? record.patientProfile;
  // Presentation only; the services re-check persisted authority. ADR-0026: an OWNER or MEMBER corrects the Patient
  // name (single-hospital rule on the server); ending care stays with the OWNER.
  const canCorrectName = isActiveHospitalOperator(actor, record.hospital.id);
  const canEndCare = isActiveHospitalAdministrator(actor, record.hospital.id);
  const back = patientBackFallback(relationshipId);
  return <div className="max-w-3xl space-y-6">
      <PageHeader
        back={back}
        breadcrumbs={[
          { href: `/app/patients/${relationshipId}`, label: "ข้อมูลผู้ป่วย" },
          { label: "ข้อมูลสำหรับโรงพยาบาล" },
        ]}
        title={`ข้อมูลสำหรับ${record.hospital.name}`}
      />
      {canCorrectName ? <Panel><h2 className="text-lg font-semibold text-text">ชื่อ-สกุลผู้ป่วย</h2>
        <p className="mb-5 mt-2 text-sm leading-6 text-text-muted">หากแก้ชื่อ-สกุลจากหน้านี้ไม่ได้ กรุณาติดต่อผู้ดูแลระบบ DEMI</p>
        <PatientNameCorrectionForm relationshipId={relationshipId} version={record.patientProfile.person.version} givenName={record.patientProfile.person.givenName} familyName={record.patientProfile.person.familyName} />
      </Panel> : <p className="text-text-muted">{record.patientProfile.person.givenName} {record.patientProfile.person.familyName} · ชื่อ-สกุลแก้ไขได้โดยเจ้าหน้าที่โรงพยาบาลที่ดูแลผู้ป่วย</p>}
      <Panel><h2 className="mb-5 text-lg font-semibold text-text">ข้อมูลติดต่อและข้อมูลทั่วไป</h2>
        <HospitalPatientEditForm relationshipId={relationshipId} version={record.hospitalProfile?.version ?? 0} health={false} values={Object.fromEntries(Object.entries(profile).filter((entry): entry is [string, string | number | null] => (entry[0] in staffPatientHospitalProfileUpdateSchema.shape) && (entry[1] === null || typeof entry[1] === "string"))) } />
      </Panel>
      <Panel><h2 className="mb-5 text-lg font-semibold text-text">ประวัติสุขภาพ</h2>
        <HospitalPatientEditForm relationshipId={relationshipId} version={health?.version ?? 0} health values={health ? Object.fromEntries(Object.entries(health).filter((entry): entry is [string, string | number | null] => (entry[0] in patientHealthHistorySchema.shape) && (entry[1] === null || typeof entry[1] === "string" || typeof entry[1] === "number"))) : {}} />
      </Panel>
      {canEndCare ? <Panel><h2 className="text-lg font-semibold text-text">สิ้นสุดการดูแลผู้ป่วย</h2>
        <div className="mt-4"><PatientCareEndForm hospitalId={record.hospital.id} hospitalName={record.hospital.name} relationshipId={relationshipId} /></div>
      </Panel> : null}
      <BackButton {...back} />
    </div>;
}
