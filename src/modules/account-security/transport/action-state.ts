export type PasswordChangeActionState = {
  /** OUTCOME_UNCERTAIN: the provider may already have changed the password; the form must not invite a retry. */
  status: "IDLE" | "SUCCESS" | "ERROR" | "OUTCOME_UNCERTAIN";
  message?: string;
  fieldErrors?: { currentPassword?: string; newPassword?: string; passwordConfirmation?: string };
};

export const initialPasswordChangeActionState: PasswordChangeActionState = {
  status: "IDLE",
};

export type AccountRecoveryIssueActionState = {
  status: "IDLE" | "ISSUED" | "ERROR";
  message?: string;
  handoffUrl?: string;
  expiresAt?: string;
};

export type AccountRecoveryAvailabilityActionState = {
  status: "READY" | "INVALID";
};

export type AccountRecoveryCompletionActionState = {
  /** UNCONFIRMED: the reset was claimed and the password may already have changed. */
  status: "IDLE" | "COMPLETED" | "ERROR" | "UNCONFIRMED";
  message?: string;
  fieldErrors?: { nationalId?: string; platformAdminIdentifier?: string; newPassword?: string; passwordConfirmation?: string };
};

export const initialAccountRecoveryCompletionActionState: AccountRecoveryCompletionActionState = {
  status: "IDLE",
};
