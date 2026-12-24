import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { getRequestApplicationActor } from "@/modules/auth/services/request-application-actor";
import { buildLoginReturnHref } from "@/modules/auth/transport/login-return";
import {
  LEGACY_OSM_FOLLOWUP_PATH,
  LEGACY_OSM_SCREENING_PATH,
  LINE_WEB_NAVIGATION_PATHS,
  type LineQuickActionReturnPath,
} from "@/modules/line/domain/line-navigation-intents";
import {
  findAssignedPatientDirectory,
  type PatientAssignedDirectoryPage,
} from "@/modules/patient-directory/services/patient-directory-query-service";
import {
  patientAssignedDirectoryQuerySchema,
  PATIENT_DIRECTORY_HOSPITAL_NUMBER_MAX_LENGTH,
  PATIENT_DIRECTORY_NAME_MAX_LENGTH,
  type PatientDirectoryClassificationFilter,
  type PatientDirectoryLookupType,
} from "@/modules/patient-directory/schemas/patient-directory-schemas";
import { ForbiddenError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";

import { AssignedPatientDirectoryView } from "./assigned-patient-directory-view";

export const metadata: Metadata = {
  title: "ผู้ป่วยที่รับผิดชอบ",
};

type AssignedPatientDirectoryPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstSearchParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function servicesRedirect(params: Record<string, string | string[] | undefined>): string {
  const hospitalId = firstSearchParam(params.hospitalId);
  return hospitalId ? `/app/services?${new URLSearchParams({ hospitalId }).toString()}` : "/app/services";
}

/**
 * LINE messages and rich menus already sent still open two former URLs of this page. Signed in, both open the
 * จัดบริการ workspace with the same Hospital locator (the workspace re-checks it against its scopes): the
 * "รอติดตาม" queue moved there (CT-3), and Program round 1 records the "รอคัดกรอง" screening
 * (OSM-SCREENING-IN-ROUND1, owner, 2026-11-20).
 */
function legacyTaskPath(params: Record<string, string | string[] | undefined>): LineQuickActionReturnPath | null {
  switch (firstSearchParam(params.task)) {
    case "followup":
      return LEGACY_OSM_FOLLOWUP_PATH;
    case "screening":
      return LEGACY_OSM_SCREENING_PATH;
    default:
      return null;
  }
}

/** The layout resolves the session at the same time; `returnTo` must match its login return, in any order. */
async function resolveActor(returnTo: LineQuickActionReturnPath) {
  try {
    return await getRequestApplicationActor();
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) {
      redirect(buildLoginReturnHref(returnTo));
    }

    if (error instanceof ForbiddenError) {
      redirect("/app");
    }

    throw error;
  }
}

function getValidationMessage(error: unknown): string | null {
  return error instanceof ValidationError
    ? "กรุณาตรวจสอบประเภทและความยาวของคำค้นหา แล้วลองใหม่อีกครั้ง"
    : null;
}

export default async function AssignedPatientDirectoryPage({
  searchParams,
}: AssignedPatientDirectoryPageProps): Promise<React.JSX.Element> {
  await connection();
  const params = await searchParams;
  const legacyPath = legacyTaskPath(params);
  const actor = await resolveActor(legacyPath ?? LINE_WEB_NAVIGATION_PATHS.OPEN_OSM_ASSIGNED_PATIENTS);

  if (legacyPath) {
    redirect(servicesRedirect(params));
  }

  const requestedLookupType = firstSearchParam(params.lookupType);
  const lookupType: PatientDirectoryLookupType =
    requestedLookupType === "HOSPITAL_NUMBER" ? "HOSPITAL_NUMBER" : "NAME";
  const requestedValue = firstSearchParam(params.value) ?? "";
  const maxLength =
    lookupType === "HOSPITAL_NUMBER"
      ? PATIENT_DIRECTORY_HOSPITAL_NUMBER_MAX_LENGTH
      : PATIENT_DIRECTORY_NAME_MAX_LENGTH;
  const displayValue = requestedValue.length <= maxLength ? requestedValue : "";
  const requestedClassification = firstSearchParam(params.classification);
  const classificationFilter: PatientDirectoryClassificationFilter =
    requestedClassification === "RISK" || requestedClassification === "DIABETES"
      ? requestedClassification
      : "ALL";

  const requestedHospitalId = firstSearchParam(params.hospitalId);
  let result: PatientAssignedDirectoryPage | null = null;
  let errorMessage: string | null = null;

  try {
    result = await findAssignedPatientDirectory(actor, {
      lookupType,
      value: requestedValue,
      page: firstSearchParam(params.page) ?? "1",
      classification: classificationFilter,
      // Only narrows the assignment predicate inside the service; the bottom tabs never send it.
      hospitalId: requestedHospitalId,
    });
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) {
      redirect("/app");
    }

    errorMessage = getValidationMessage(error);

    if (!errorMessage) {
      throw error;
    }
  }

  // Preserve a valid narrowing locator when recovering from an invalid term or page.
  const recoveryScope = !result && requestedHospitalId
    ? patientAssignedDirectoryQuerySchema.safeParse({ hospitalId: requestedHospitalId, lookupType, page: 1 })
    : null;

  return (
    <AssignedPatientDirectoryView
      errorMessage={errorMessage}
      lookupType={result?.lookupType ?? lookupType}
      result={result}
      requestedHospitalId={recoveryScope?.data?.hospitalId}
      classificationFilter={result?.classificationFilter ?? classificationFilter}
      value={result?.value ?? displayValue}
    />
  );
}
