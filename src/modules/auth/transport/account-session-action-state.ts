/**
 * Server Action result for account session management. UNAUTHENTICATED covers a revoked current session as well as a
 * missing one; UNAVAILABLE is a temporary failure and never means the session was signed out. SESSION_CHANGED means the
 * request is authenticated, but not as the session the person confirmed with: nothing was changed, and the operation
 * needs a new confirmation.
 */
export type AccountSessionActionResult<T> =
  | { status: "SUCCESS"; data: T }
  | { status: "ERROR"; code: "UNAUTHENTICATED" | "FORBIDDEN" | "SESSION_CHANGED" | "INVALID_INPUT" | "UNAVAILABLE" };

/** `expectedCurrentSessionId` is the id of the `isCurrent` entry on screen when the person confirmed. */
export type RevokeAccountSessionInput = { accountSessionId: string; expectedCurrentSessionId: string };
export type RevokeOtherAccountSessionsInput = { expectedCurrentSessionId: string };
/** The list on screen, so that a page of another current session is never added to it. */
export type ListAccountSessionsInput = { cursor?: string; expectedCurrentSessionId?: string };
