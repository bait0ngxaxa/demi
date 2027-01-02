import type { FieldErrors } from "@/shared/forms/field-errors";

import type { PatientBaselineVisibleField } from "../schemas/patient-baseline-schemas";

export type PatientBaselineActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      code: "INVALID_INPUT" | "FORBIDDEN" | "CONFLICT" | "UNAVAILABLE";
      message: string;
      fieldErrors?: FieldErrors<PatientBaselineVisibleField>;
    }
  | {
      status: "SUCCESS";
      result: {
        patientBaselineId: string;
        patientHospitalRelationshipId: string;
        recordedOn: string;
      };
    };

export const initialPatientBaselineActionState: PatientBaselineActionState = { status: "IDLE" };
