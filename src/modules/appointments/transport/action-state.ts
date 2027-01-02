import type { FieldErrors } from "@/shared/forms/field-errors";
import type { NeedsConfirmationState } from "@/shared/save-warnings/save-warning";

import type { AppointmentVisibleField } from "../schemas/appointment-schemas";
import type { AppointmentMutationResult } from "../services/appointment-service";

export type AppointmentActionState =
  | { status: "IDLE" }
  | NeedsConfirmationState
  | {
      status: "ERROR";
      code: "INVALID_INPUT" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "UNAVAILABLE";
      message: string;
      /** From the create and reschedule forms only. */
      fieldErrors?: FieldErrors<AppointmentVisibleField>;
    }
  | {
      status: "SUCCESS";
      result: {
        appointmentId: AppointmentMutationResult["appointmentId"];
        patientHospitalRelationshipId: AppointmentMutationResult["patientHospitalRelationshipId"];
        status: AppointmentMutationResult["status"];
        updatedAt: string;
      };
    };

export type AppointmentInteractionActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      code: "INVALID_INPUT" | "UNAUTHENTICATED" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "UNAVAILABLE";
      message: string;
      loginHref?: string;
    }
  | {
      status: "SUCCESS";
      operation:
        | "ACKNOWLEDGED"
        | "ASSIGNMENT_ACCEPTED"
        | "CANCELLATION_REQUESTED"
        | "COORDINATION_RECORDED"
        | "CANCELLATION_APPROVED"
        | "CANCELLATION_REJECTED"
        | "CANCELLATION_SUPERSEDED";
      appointmentId: string;
      patientHospitalRelationshipId: string;
      appointmentStatus?: AppointmentMutationResult["status"];
      updatedAt?: string;
    };

export const initialAppointmentActionState: AppointmentActionState = { status: "IDLE" };
export const initialAppointmentInteractionActionState: AppointmentInteractionActionState = { status: "IDLE" };

