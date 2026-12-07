import { isAuthError } from "@supabase/supabase-js";

import { InfrastructureError } from "@/shared/errors/application-error";

export type SupabaseAuthRateLimitedOperation = "PASSWORD_LOGIN" | "PASSWORD_CHANGE_VERIFY";

const SUPABASE_AUTH_RATE_LIMIT_CODE = "over_request_rate_limit";
const HTTP_TOO_MANY_REQUESTS = 429;

/**
 * All provider requests leave from one server address, so Supabase Auth's per-IP limit is shared by every User.
 * The condition is provider-wide: it says nothing about any identity or credential.
 */
export class AuthProviderRateLimitedError extends InfrastructureError {
  constructor() {
    super("Authentication provider is rate limited");
    this.name = "AuthProviderRateLimitedError";
  }
}

export function isSupabaseAuthRateLimited(error: unknown): boolean {
  return (
    isAuthError(error) &&
    (error.code === SUPABASE_AUTH_RATE_LIMIT_CODE || error.status === HTTP_TOO_MANY_REQUESTS)
  );
}

/** Records the one operational signal for the condition, without identifiers or the provider response body. */
export function supabaseAuthRateLimited(operation: SupabaseAuthRateLimitedOperation): AuthProviderRateLimitedError {
  console.warn("supabase_auth_rate_limited", { operation });
  return new AuthProviderRateLimitedError();
}
