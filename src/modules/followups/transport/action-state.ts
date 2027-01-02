import type { FieldErrors } from "@/shared/forms/field-errors";
import type { NeedsConfirmationState } from "@/shared/save-warnings/save-warning";

import type { FollowupVisibleField } from "../schemas/followup-schemas";

export type FollowupActionState =
  | { status: "IDLE" }
  | NeedsConfirmationState
  | {
      status: "ERROR";
      code: "INVALID_INPUT" | "FORBIDDEN" | "CONFLICT" | "UNAVAILABLE";
      message: string;
      fieldErrors?: FieldErrors<FollowupVisibleField>;
    }
  | {
      status: "SUCCESS";
      result: {
        followupId: string;
        patientHospitalRelationshipId: string;
        roundNumber: number;
      };
    };

export const initialFollowupActionState: FollowupActionState = { status: "IDLE" };
