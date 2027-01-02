import type { FieldErrors } from "@/shared/forms/field-errors";
import type { NeedsConfirmationState } from "@/shared/save-warnings/save-warning";

import type { PatientServiceRequestConfirmField } from "../schemas/patient-service-request-schemas";

export type PatientServiceMutationActionState =
  | { status: "IDLE" }
  | NeedsConfirmationState
  | { status: "SUCCESS"; message?: string; appointment?: { relationshipId: string; appointmentId: string } }
  | { status: "ERROR"; message: string; conflict?: boolean; fieldErrors?: FieldErrors<PatientServiceRequestConfirmField> };

export const initialPatientServiceMutationActionState: PatientServiceMutationActionState = {
  status: "IDLE",
};
