import type { FieldErrors } from "@/shared/forms/field-errors";
import type { NeedsConfirmationState } from "@/shared/save-warnings/save-warning";

import type { FinalAssessmentVisibleField } from "../schemas/patient-final-assessment-schemas";

export type PatientFinalAssessmentActionErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "UNAVAILABLE";

export type PatientFinalAssessmentActionState =
  | { status: "IDLE" }
  | NeedsConfirmationState
  | {
      status: "ERROR";
      code: PatientFinalAssessmentActionErrorCode;
      message: string;
      fieldErrors?: FieldErrors<FinalAssessmentVisibleField>;
    }
  | {
      status: "SUCCESS";
      result: {
        patientFinalAssessmentId: string;
        patientProgramId: string;
        patientHospitalRelationshipId: string;
      };
    };

export const initialPatientFinalAssessmentActionState: PatientFinalAssessmentActionState = {
  status: "IDLE",
};
