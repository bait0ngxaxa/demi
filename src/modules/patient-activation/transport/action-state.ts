import type {
  PatientActivationIssueOutcome,
} from "../services/patient-activation-service";
import type {
  PatientActivationCandidate,
} from "../services/patient-activation-query-service";

export type PatientActivationIssueResultState = {
  outcome: PatientActivationIssueOutcome;
  userId: string;
  patientProfileId: string | null;
  hospitalId: string;
  activationToken: string | null;
  activationUrl: string | null;
  activationExpiresAt: string | null;
};

export type PatientActivationIssueActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      code:
        | "INVALID_INPUT"
        | "FORBIDDEN"
        | "CONFLICT"
        | "RECONCILIATION_REQUIRED"
        | "UNAVAILABLE";
      message: string;
    }
  | { status: "SUCCESS"; result: PatientActivationIssueResultState };

export type PatientActivationCandidateState = Omit<
  PatientActivationCandidate,
  "activationExpiresAt"
> & {
  activationExpiresAt: string | null;
};

export type PatientActivationLookupActionState =
  | { status: "IDLE" }
  | { status: "SUCCESS"; candidates: PatientActivationCandidateState[] }
  | {
      status: "ERROR";
      code: "INVALID_INPUT" | "FORBIDDEN" | "TOO_MANY_RESULTS" | "UNAVAILABLE";
      message: string;
    };

export type PatientActivationDetailsActionState =
  | {
      status: "AVAILABLE";
      displayName: string;
      hospitalName: string;
      activationExpiresAt: string;
    }
  | { status: "INVALID"; message: string }
  /** The link could not be checked; it may still be valid. */
  | { status: "UNAVAILABLE" };

export type PatientActivationCompletionActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      /** LEGAL_VERSION_CHANGED is recoverable: the screen reloads the current versions and asks again. */
      code: "INVALID_INPUT" | "CONFLICT" | "UNAVAILABLE" | "LEGAL_VERSION_CHANGED";
      message: string;
      fieldErrors?: { password?: string; passwordConfirmation?: string; acceptLegal?: string };
    }
  | { status: "SUCCESS" };

export const initialPatientActivationIssueActionState: PatientActivationIssueActionState = {
  status: "IDLE",
};

export const initialPatientActivationLookupActionState: PatientActivationLookupActionState = {
  status: "IDLE",
};

export const initialPatientActivationCompletionActionState: PatientActivationCompletionActionState = {
  status: "IDLE",
};
