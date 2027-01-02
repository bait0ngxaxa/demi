import type { FieldErrors } from "@/shared/forms/field-errors";
import type { NeedsConfirmationState } from "@/shared/save-warnings/save-warning";

import type { RoundVitalsVisibleField } from "../schemas/round-schemas";

export type PatientProgramRoundActionErrorCode =
  | "INVALID_INPUT"
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "UNAVAILABLE";

export type PatientProgramRoundActionState =
  | { status: "IDLE" }
  | NeedsConfirmationState
  | {
      status: "ERROR";
      code: PatientProgramRoundActionErrorCode;
      message: string;
      fieldErrors?: FieldErrors<RoundVitalsVisibleField>;
    }
  | {
      status: "SUCCESS";
      result: {
        operation: "RECORDED" | "ALREADY_RECORDED";
        patientProgramId: string;
        patientHospitalRelationshipId: string;
        roundNumber: number;
        done?: number;
        skipped?: number;
        notDone?: number;
      };
    };

export const initialPatientProgramRoundActionState: PatientProgramRoundActionState = {
  status: "IDLE",
};
