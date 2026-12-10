import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import type { ActorContext } from "@/modules/auth/types/actor-context";
import { getRequestApplicationActor } from "@/modules/auth/services/request-application-actor";
import {
  decidePatientOsmAssignmentPolicy,
  PATIENT_ASSIGN_OSM_CAPABILITY,
} from "@/modules/patient-assignment/policies/patient-osm-assignment-policy";
import {
  PATIENT_DIRECTORY_HOSPITAL_NUMBER_MAX_LENGTH,
  PATIENT_DIRECTORY_NAME_MAX_LENGTH,
  type PatientDirectoryClassificationFilter,
  type PatientDirectoryLookupType,
} from "@/modules/patient-directory/schemas/patient-directory-schemas";
import {
  findPatientDirectory,
  listPatientDirectoryScopes,
  type PatientDirectoryPage,
} from "@/modules/patient-directory/services/patient-directory-query-service";
import {
  getPatientClassificationCounts,
  type PatientClassificationCounts,
} from "@/modules/patient-classification/services/patient-classification-query-service";
import {
  ForbiddenError,
  UnauthenticatedError,
  ValidationError,
} from "@/shared/errors/application-error";

import { PatientDirectoryView } from "./patient-directory-view";

export const metadata: Metadata = {
  title: "รายชื่อผู้ป่วย",
};

type PatientDirectoryPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

function firstSearchParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** CT-2: the former "จัดบริการ" task mode of the directory is the /app/services workspace. */
function legacyServiceTaskRedirect(params: Record<string, string | string[] | undefined>): string | null {
  if (firstSearchParam(params.task) !== "service") return null;
  const hospitalId = firstSearchParam(params.hospitalId);
  return hospitalId ? `/app/services?${new URLSearchParams({ hospitalId }).toString()}` : "/app/services";
}

async function resolveActor(): Promise<ActorContext> {
  try {
    return await getRequestApplicationActor();
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) {
      redirect("/login");
    }

    if (error instanceof ForbiddenError) {
      redirect("/app");
    }

    throw error;
  }
}

function getValidationMessage(error: unknown): string | null {
  if (error instanceof ValidationError) {
    return "กรุณาตรวจสอบประเภทและความยาวของคำค้นหา แล้วลองใหม่อีกครั้ง";
  }

  return null;
}

export default async function PatientDirectoryPage({
  searchParams,
}: PatientDirectoryPageProps): Promise<React.JSX.Element> {
  await connection();
  const params = await searchParams;
  const legacyRedirect = legacyServiceTaskRedirect(params);

  if (legacyRedirect) {
    redirect(legacyRedirect);
  }

  const actor = await resolveActor();
  let scopes;

  try {
    scopes = await listPatientDirectoryScopes(actor);
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) {
      redirect("/app");
    }

    throw error;
  }

  if (scopes.length === 0) {
    redirect("/app");
  }

  const requestedHospitalId = firstSearchParam(params.hospitalId);
  const selectedScope =
    requestedHospitalId === undefined
      ? scopes[0]
      : scopes.find(({ hospitalId }) => hospitalId === requestedHospitalId);

  if (!selectedScope) {
    redirect("/app/patients");
  }

  const requestedLookupType = firstSearchParam(params.lookupType);
  const lookupType: PatientDirectoryLookupType =
    requestedLookupType === "HOSPITAL_NUMBER" ? "HOSPITAL_NUMBER" : "NAME";
  const requestedValue = firstSearchParam(params.value) ?? "";
  const maxLength = lookupType === "HOSPITAL_NUMBER"
    ? PATIENT_DIRECTORY_HOSPITAL_NUMBER_MAX_LENGTH
    : PATIENT_DIRECTORY_NAME_MAX_LENGTH;
  const displayValue = requestedValue.length <= maxLength ? requestedValue : "";
  const requestedClassification = firstSearchParam(params.classification);
  const classificationFilter: PatientDirectoryClassificationFilter =
    requestedClassification === "RISK" || requestedClassification === "DIABETES"
      ? requestedClassification
      : "ALL";
  const selfRegistrationFilter = firstSearchParam(params.selfRegistration) === "SELF_REGISTERED"
    ? "SELF_REGISTERED"
    : "ALL";
  const queryInput = {
    targetHospitalId: selectedScope.hospitalId,
    lookupType: requestedLookupType ?? "NAME",
    value: requestedValue,
    page: firstSearchParam(params.page) ?? "1",
    classification: classificationFilter,
    selfRegistration: selfRegistrationFilter,
  };

  let result: PatientDirectoryPage | null = null;
  let classificationCounts: PatientClassificationCounts | null = null;
  let errorMessage: string | null = null;

  try {
    result = await findPatientDirectory(actor, queryInput);
    classificationCounts = await getPatientClassificationCounts(actor, selectedScope.hospitalId);
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) {
      redirect("/app");
    }

    errorMessage = getValidationMessage(error);

    if (!errorMessage) {
      throw error;
    }
  }

  return (
    <PatientDirectoryView
      key={selectedScope.hospitalId}
      errorMessage={errorMessage}
      classificationFilter={result?.classificationFilter ?? classificationFilter}
      selfRegistrationFilter={result?.selfRegistrationFilter ?? selfRegistrationFilter}
      lookupType={result?.lookupType ?? lookupType}
      result={result}
      classificationCounts={classificationCounts}
      canAssignOsm={
        decidePatientOsmAssignmentPolicy({
          actor,
          capability: PATIENT_ASSIGN_OSM_CAPABILITY,
          targetHospitalId: selectedScope.hospitalId,
        }).allowed
      }
      scopes={scopes}
      selectedScope={selectedScope}
      value={result?.value ?? displayValue}
    />
  );
}
