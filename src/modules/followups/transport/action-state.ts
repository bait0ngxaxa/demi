import type { NeedsConfirmationState } from "@/shared/save-warnings/save-warning";

export type FollowupActionState =
  | { status: "IDLE" }
  | NeedsConfirmationState
  | {
      status: "ERROR";
      code: "INVALID_INPUT" | "FORBIDDEN" | "CONFLICT" | "UNAVAILABLE";
      message: string;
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
