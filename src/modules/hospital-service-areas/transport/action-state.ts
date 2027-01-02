import type { FieldErrors } from "@/shared/forms/field-errors";

export type HospitalNetworkActionState =
  | { status: "IDLE" }
  | { status: "SUCCESS"; message: string; completedAt: number }
  | {
      status: "ERROR";
      code: "INVALID_INPUT" | "FORBIDDEN" | "CONFLICT" | "NOT_FOUND" | "UNAVAILABLE";
      message: string;
    };

export const initialHospitalNetworkActionState: HospitalNetworkActionState = { status: "IDLE" };

/** What an owner invitation form asks for; `name` only when it also creates the facility. */
export const OWNER_INVITATION_VISIBLE_FIELDS = ["name", "nationalId", "givenName", "familyName"] as const;
export type OwnerInvitationField = (typeof OWNER_INVITATION_VISIBLE_FIELDS)[number];

/** ADR-0018: the plaintext link exists only in this one response; it is never stored or shown again. */
export type ChildOwnerInvitationActionState =
  | { status: "IDLE" }
  | {
      status: "SUCCESS";
      message: string;
      completedAt: number;
      invitation:
        | { kind: "ACTIVATION_LINK"; activationToken: string; activationUrl: string; activationExpiresAt: string; activationMode: "REMOTE" | "ASSISTED" }
        | { kind: "AWAITING_ACCEPTANCE" }
        | { kind: "ADMIN_RESET_REQUIRED" }
        | { kind: "ALREADY_ISSUED" };
    }
  | (Extract<HospitalNetworkActionState, { status: "ERROR" }> & { fieldErrors?: FieldErrors<OwnerInvitationField> });

export const initialChildOwnerInvitationActionState: ChildOwnerInvitationActionState = { status: "IDLE" };

export type HospitalBulkRegistrationPreviewRowState = {
  rowNumber: number;
  name: string;
  status: "OK" | "INVALID" | "SIMILAR_NAME";
  similarTo: { source: "EXISTING" | "FILE"; name: string; hospitalCode: string | null; status: string | null }[];
};

export type HospitalBulkRegistrationActionState =
  | { status: "IDLE" }
  /** UNAVAILABLE, from a registration: the Hospitals may have been saved. */
  | { status: "ERROR"; message: string; code?: Extract<HospitalNetworkActionState, { status: "ERROR" }>["code"] }
  | { status: "PREVIEW"; csvText: string; submissionNonce: string; rows: HospitalBulkRegistrationPreviewRowState[]; message: string | null }
  /** `refreshFailed`: saved, but the page may still show the old list and nonce. */
  | { status: "APPLIED"; submissionNonce: string; count: number; replayed: boolean; completedAt: number; refreshFailed?: true };

export const initialHospitalBulkRegistrationActionState: HospitalBulkRegistrationActionState = { status: "IDLE" };
