/** ADR-0012, REC-2B: a password sign-in this close to the link intent replaces typing the password again. */
export const LINE_LINK_RECENT_SIGN_IN_MS = 10 * 60 * 1000;
const CLOCK_SKEW_MS = 60 * 1000;

export type LineLinkStepUp = "RECENT_SIGN_IN" | "PASSWORD";

/** Compares with the intent's creation, not the current time, so both link requests get the same answer. */
export function isRecentSignInForLineLink(intentCreatedAt: Date, passwordAuthenticatedAt: Date | null | undefined): boolean {
  if (!passwordAuthenticatedAt) return false;
  const elapsed = intentCreatedAt.getTime() - passwordAuthenticatedAt.getTime();
  return elapsed >= -CLOCK_SKEW_MS && elapsed <= LINE_LINK_RECENT_SIGN_IN_MS;
}
