/**
 * Server Action result for account session management. UNAUTHENTICATED covers a revoked current session as well as a
 * missing one; UNAVAILABLE is a temporary failure and never means the session was signed out.
 */
export type AccountSessionActionResult<T> =
  | { status: "SUCCESS"; data: T }
  | { status: "ERROR"; code: "UNAUTHENTICATED" | "FORBIDDEN" | "INVALID_INPUT" | "UNAVAILABLE" };
