import type { NeedsConfirmationState } from "@/shared/save-warnings/save-warning";

export type PatientServiceMutationActionState =
  | { status: "IDLE" }
  | NeedsConfirmationState
  | { status: "SUCCESS"; message?: string; appointment?: { relationshipId: string; appointmentId: string } }
  | { status: "ERROR"; message: string; conflict?: boolean };

export const initialPatientServiceMutationActionState: PatientServiceMutationActionState = {
  status: "IDLE",
};
