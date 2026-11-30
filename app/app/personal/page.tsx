import type { Metadata } from "next";
import { connection } from "next/server";
import { HospitalContentCategory } from "@prisma/client";

import { projectApplicationNavigation } from "@/components/app-shell/application-navigation";
import { loadHomeSection } from "@/components/home/load-home-section";
import { projectHomeTopMenu } from "@/components/home/home-top-menu";
import { getOwnNextAppointmentForRelationship } from "@/modules/patient-self/services/patient-self-care-query-service";
import { listPatientHospitalContent } from "@/modules/hospital-content/services/hospital-content-patient-query-service";
import { getActivePatientHospitals, selectPatientPersonalHomeHospital } from "@/modules/patient-self/transport/patient-personal-home-selection";
import { getPatientPersonalHomePageContext } from "@/modules/patient-self/transport/patient-self-page-context";
import { scheduleCurrentLineAccountReconciliation } from "@/modules/line/transport/line-reconciliation-scheduler";
import { LINE_WEB_NAVIGATION_PATHS } from "@/modules/line/domain/line-navigation-intents";
import { isPatientAccessUnavailable } from "@/modules/patient-self/transport/patient-access-unavailable";
import { canSubmitSupportReport } from "@/modules/support/domain/support-report";
import { listOwnActiveMedicationSummaries } from "@/modules/medications/services/personal-medication-query-service";
import { nextMedicationDoseToday } from "@/modules/medications/domain/medication-next-dose";

import { PatientAccessUnavailableState } from "./patient-access-unavailable-state";
import { PatientPersonalHome } from "./patient-personal-home";
import { getOwnServiceProgress } from "@/modules/patient-self/services/patient-service-progress-query-service";

export const metadata: Metadata = {
  title: "พื้นที่ส่วนตัว",
};

export default async function PatientPersonalPage(
  { searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> } = {},
): Promise<React.JSX.Element> {
  await connection();
  const paramsPromise: Promise<Record<string, string | string[] | undefined>> =
    searchParams ?? Promise.resolve({});
  const [patient, params] = await Promise.all([
    getPatientPersonalHomePageContext(LINE_WEB_NAVIGATION_PATHS.OPEN_PATIENT_WORKSPACE),
    paramsPromise,
  ]);
  if (isPatientAccessUnavailable(patient)) {
    return <PatientAccessUnavailableState title="พื้นที่ส่วนตัว" />;
  }
  await scheduleCurrentLineAccountReconciliation();

  if (patient === null) {
    return <PatientPersonalHome patient={null} />;
  }

  const activeHospitals = getActivePatientHospitals(patient);
  const [serviceProgress, medications] = await Promise.all([
    loadHomeSection(() => getOwnServiceProgress(patient.actor)),
    loadHomeSection(() => listOwnActiveMedicationSummaries(patient.actor)),
  ]);
  const selectedHospital = selectPatientPersonalHomeHospital(patient, params.hospital);
  const progressEntries = serviceProgress.status === "LOADED" ? serviceProgress.value : [];
  // The home follows the selected Hospital; only a home without one falls back to the first ongoing program.
  const selectedServiceProgress = progressEntries.find(({ relationshipId, programId }) => programId !== null
    && (selectedHospital === null || relationshipId === selectedHospital.relationshipId)) ?? null;
  // Each section fails on its own: an infrastructure error renders that section's fallback only.
  const [nextAppointment, newsPage, knowledgePage] = selectedHospital
    ? await Promise.all([
        loadHomeSection(() => getOwnNextAppointmentForRelationship(patient.actor, selectedHospital.relationshipId)),
        loadHomeSection(() => listPatientHospitalContent(patient.actor, {
          category: HospitalContentCategory.NEWS,
          hospitalId: selectedHospital.hospitalId,
          limit: 3,
        })),
        loadHomeSection(() => listPatientHospitalContent(patient.actor, {
          hospitalId: selectedHospital.hospitalId,
          limit: 3,
        })),
      ])
    : [null, null, null];
  const nextAppointmentValue = nextAppointment?.status === "LOADED" ? nextAppointment.value : null;
  const patientPresentation = {
    person: patient.person,
  };
  const activeHospitalOptions = activeHospitals.map(({ relationshipId, hospitalName }) => ({
    relationshipId,
    hospitalName,
  }));
  const selectedHospitalPresentation = selectedHospital
    ? {
        relationshipId: selectedHospital.relationshipId,
        hospitalName: selectedHospital.hospitalName,
        hospitalContact: selectedHospital.hospitalContact,
      }
    : null;

  return (
    <PatientPersonalHome
      serviceProgress={selectedServiceProgress}
      serviceProgressFailed={serviceProgress.status === "FAILED"}
      nextMedicationDose={medications.status === "LOADED" ? nextMedicationDoseToday(medications.value.items, new Date()) : "UNAVAILABLE"}
      activeHospitals={activeHospitalOptions}
      // Hospital workspaces only gate the Work areas entry; the Personal top menu never reads them.
      menu={projectHomeTopMenu(projectApplicationNavigation(patient.actor, []), "personal")}
      knowledgeFailed={knowledgePage?.status === "FAILED"}
      knowledgeItems={knowledgePage?.status === "LOADED" ? knowledgePage.value.items : []}
      newsFailed={newsPage?.status === "FAILED"}
      newsItems={newsPage?.status === "LOADED" ? newsPage.value.items : []}
      patient={patientPresentation}
      selectedHospital={selectedHospitalPresentation}
      showSupportLink={canSubmitSupportReport(patient.actor.roles)}
      nextAppointment={nextAppointment?.status === "FAILED"
        ? "UNAVAILABLE"
        : nextAppointmentValue && selectedHospital
          ? {
              href: `/app/personal/appointments/${encodeURIComponent(selectedHospital.relationshipId)}/${encodeURIComponent(nextAppointmentValue.appointmentId)}`,
              scheduledAt: nextAppointmentValue.scheduledAt,
              needsAcknowledgement: nextAppointmentValue.needsAcknowledgement,
            }
          : null}
    />
  );
}
