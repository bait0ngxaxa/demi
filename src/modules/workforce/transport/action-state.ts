import type { WorkforceActivationMode, WorkforceKind } from "../schemas/workforce-schemas";
import type { HospitalMemberProvisionInput } from "../schemas/workforce-person-schemas";

export type WorkforceProvisionResultState = {
  kind: WorkforceKind;
  userId: string;
  hospitalId: string;
  relationshipId: string;
  accountStatus: "PROVISIONED" | "INVITED" | "ACTIVE" | "SUSPENDED";
  relationshipStatus: "PROVISIONED" | "INVITED" | "ACTIVE" | "SUSPENDED" | "ENDED";
  activationRequired: boolean;
  activationToken: string | null;
  activationUrl: string | null;
  activationExpiresAt: string | null;
  activationMode: WorkforceActivationMode | null;
  reusedExistingUser: boolean;
  idempotent: boolean;
};

export type WorkforceActivationResultState = {
  userId: string;
  hospitalId: string;
  kind: WorkforceKind;
  activationToken: string;
  activationUrl: string;
  activationExpiresAt: string;
  activationMode: WorkforceActivationMode;
};

export type WorkforcePasswordResetResultState = {
  userId: string;
  hospitalId: string;
  activationToken: string;
  activationExpiresAt: string;
};

export type WorkforceBulkRowResultState =
  | {
      rowNumber: number;
      status: "created" | "existing";
      activationRequired: boolean;
    }
  | {
      rowNumber: number;
      status: "invalid";
      reason: "INVALID_ROW" | "CONFLICT" | "ROLE_INCOMPATIBLE" | "UNAVAILABLE";
      /** One reason for each wrong field of an INVALID_ROW; empty when the row itself is valid. */
      fieldReasons?: string[];
    };

export type WorkforceBulkResultState = {
  kind: WorkforceKind;
  hospitalId: string;
  rows: WorkforceBulkRowResultState[];
};

export type WorkforceMembershipMutationResultState = {
  relationshipId: string;
  hospitalId: string;
  membershipStatus: "ACTIVE" | "SUSPENDED";
  profession: HospitalMemberProvisionInput["profession"] | null;
  updatedAt: string;
};

export type WorkforceOsmRelationshipMutationResultState = {
  relationshipId: string;
  hospitalId: string;
  relationshipStatus: "ACTIVE" | "SUSPENDED";
  updatedAt: string;
};

export type WorkforceOwnerGovernanceMutationResultState = {
  relationshipId: string;
  hospitalId: string;
  membershipType: "OWNER" | "MEMBER";
  updatedAt: string;
};

export type WorkforceField =
  | "contactPhone"
  | "nationalId"
  | "givenName"
  | "familyName"
  | "targetHospitalId"
  | "profession"
  | "userId"
  | "relationshipId"
  | "expectedUpdatedAt";

export type WorkforceErrorCode =
  | "INVALID_INPUT"
  | "FORBIDDEN"
  | "CONFLICT"
  | "CONFIGURATION"
  | "UNAVAILABLE";

/** The answer of the check before the delivery step; it saves nothing, so a failure is always safe to repeat. */
export type WorkforceExistingCheckState =
  | { status: "CLEAR" }
  | {
      status: "EXISTS";
      kind: WorkforceKind;
      relationshipId: string;
      displayName: string;
      accountStatus: WorkforceProvisionResultState["accountStatus"];
      relationshipStatus: WorkforceProvisionResultState["relationshipStatus"];
    }
  | { status: "ERROR"; code: WorkforceErrorCode; message: string; fieldErrors?: Partial<Record<WorkforceField, string>> };

export type WorkforceProvisionActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      code: WorkforceErrorCode;
      message: string;
      fieldErrors?: Partial<Record<WorkforceField, string>>;
    }
  | { status: "SUCCESS"; result: WorkforceProvisionResultState };

export type WorkforceActivationActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      code: WorkforceErrorCode;
      message: string;
      fieldErrors?: Partial<Record<WorkforceField, string>>;
    }
  | { status: "SUCCESS"; result: WorkforceActivationResultState };

export type WorkforceCompletionActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      /** LEGAL_VERSION_CHANGED is recoverable: the screen reloads the current versions and asks again. */
      code: WorkforceErrorCode | "LEGAL_VERSION_CHANGED";
      message: string;
      fieldErrors?: { nationalId?: string; password?: string; passwordConfirmation?: string; acceptLegal?: string };
    }
  | { status: "SUCCESS" };

export type WorkforcePasswordResetActionState =
  | { status: "IDLE" }
  | { status: "ERROR"; code: WorkforceErrorCode; message: string }
  | { status: "SUCCESS"; result: WorkforcePasswordResetResultState };

export type WorkforceBulkActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      code: WorkforceErrorCode;
      message: string;
      duplicateRowNumbers?: number[];
    }
  | { status: "SUCCESS"; result: WorkforceBulkResultState };

export type WorkforceActivationPreviewPurpose = "ACTIVATION" | "RESET" | "CHILD_OWNER_ONBOARDING" | "PARENT_OWNER_ONBOARDING";

export type WorkforceActivationPreviewState =
  | { status: "SUCCESS"; maskedName: string; purpose: WorkforceActivationPreviewPurpose; hospitalName: string | null }
  | { status: "ERROR"; message: string }
  /** The link could not be checked; it may still be valid. */
  | { status: "UNAVAILABLE" };

export type WorkforceMembershipMutationActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      code: WorkforceErrorCode;
      message: string;
    }
  | { status: "SUCCESS"; result: WorkforceMembershipMutationResultState };

export type WorkforceOsmRelationshipMutationActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      code: WorkforceErrorCode;
      message: string;
    }
  | { status: "SUCCESS"; result: WorkforceOsmRelationshipMutationResultState };

export type WorkforceOwnerGovernanceMutationActionState =
  | { status: "IDLE" }
  | {
      status: "ERROR";
      code: WorkforceErrorCode;
      message: string;
    }
  | { status: "SUCCESS"; result: WorkforceOwnerGovernanceMutationResultState };

/**
 * `outcome` says what the server proved, which `success: false` alone cannot: `UNAVAILABLE` may follow a
 * committed release, so only the other failure outcomes are confirmed refusals.
 */
export type WorkforceReleaseOutcome =
  | "RELEASED"
  | "INVALID_CONFIRMATION"
  | "CONFLICT"
  | "FORBIDDEN"
  | "UNAVAILABLE";

export type WorkforceReleaseActionState = {
  message: string;
  success: boolean;
  outcome: WorkforceReleaseOutcome | null;
  /** Set on RELEASED: the Hospital's future appointments that now need a new assignee. */
  unassignedAppointmentCount?: number;
};

export const initialWorkforceReleaseActionState: WorkforceReleaseActionState = {
  message: "",
  success: false,
  outcome: null,
};

export const initialWorkforceProvisionActionState: WorkforceProvisionActionState = {
  status: "IDLE",
};

export const initialWorkforceActivationActionState: WorkforceActivationActionState = {
  status: "IDLE",
};

export const initialWorkforceCompletionActionState: WorkforceCompletionActionState = {
  status: "IDLE",
};

export const initialWorkforceMembershipMutationActionState: WorkforceMembershipMutationActionState = {
  status: "IDLE",
};

export const initialWorkforceOsmRelationshipMutationActionState: WorkforceOsmRelationshipMutationActionState = {
  status: "IDLE",
};

export const initialWorkforceOwnerGovernanceMutationActionState: WorkforceOwnerGovernanceMutationActionState = {
  status: "IDLE",
};

export const initialWorkforceBulkActionState: WorkforceBulkActionState = {
  status: "IDLE",
};
