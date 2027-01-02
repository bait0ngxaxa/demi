import type { FieldErrors } from "@/shared/forms/field-errors";

import type { RoundToolVisibleField } from "../schemas/patient-program-round-tool-schemas";
import type {
  PatientProgramRoundToolArtifactAssociationResult,
  PatientProgramRoundToolActivity,
  PatientProgramRoundToolMutationResult,
} from "../services/patient-program-round-tool-service";

export type PatientProgramRoundToolActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      code: "INVALID_INPUT" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "UNAVAILABLE";
      message: string;
      fieldErrors?: FieldErrors<RoundToolVisibleField>;
    }
  | {
      status: "SUCCESS";
      result: {
        activity: PatientProgramRoundToolActivity;
        operation: PatientProgramRoundToolMutationResult["operation"];
        patientProgramId: string;
        patientHospitalRelationshipId: string;
        recordedAt: string;
      };
    };

export const initialPatientProgramRoundToolActionState: PatientProgramRoundToolActionState = {
  status: "IDLE",
};

export type PatientProgramRoundToolEvidenceActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      code: "INVALID_INPUT" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "UNAVAILABLE";
      message: string;
    }
  | {
      status: "SUCCESS";
      result: Pick<
        PatientProgramRoundToolArtifactAssociationResult,
        "activity" | "operation" | "patientProgramId" | "patientHospitalRelationshipId" | "artifactId"
      > & {
        associatedAt: string;
      };
    };
