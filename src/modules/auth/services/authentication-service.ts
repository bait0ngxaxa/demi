import "server-only";

import { isAuthError } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createActorProvider } from "./actor-provider";
import { getServerSupabaseClient } from "@/lib/auth/supabase-server";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import { createAuthAttemptThrottle, type AuthAttemptThrottle } from "./auth-attempt-throttle-service";
import { InfrastructureError, ValidationError } from "@/shared/errors/application-error";

import { loginInputSchema, type LoginInput } from "../schemas/login-schema";
import type { ActorContext } from "../types/actor-context";
import {
  isUnauthenticatedAuthError,
  resolveCurrentActorAccess,
  type ActorAuthenticationProvider,
  type ActorContextStore,
} from "./actor-context-service";
import {
  resolvePasswordLoginIdentity,
  type ResolvedPasswordLoginIdentity,
} from "./password-login-identity-service";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";
import { isSupabaseAuthRateLimited, supabaseAuthRateLimited } from "./supabase-auth-rate-limit";

type SupabaseSignOutOptions = Parameters<SupabaseClient["auth"]["signOut"]>[0];

export type PasswordAuthenticationProvider = ActorAuthenticationProvider & {
  signInWithPassword(credentials: { email: string; password: string }): Promise<{
    data: { user: { id: string } | null };
    error: unknown;
  }>;
  signOut(options?: SupabaseSignOutOptions): Promise<{ error: unknown }>;
};

export type AuthenticationResult =
  | { status: "AUTHORIZED"; actor: ActorContext }
  | { status: "INVALID_CREDENTIALS" }
  | {
      status: "APPLICATION_ACCESS_DENIED";
      reason: "UNMAPPED" | "ACCOUNT_NOT_ACTIVE" | "SUBJECT_MISMATCH";
    };

export type PasswordLoginIdentityResolver = (
  nationalId: string,
) => Promise<ResolvedPasswordLoginIdentity | null>;

export type AuthenticationDependencies = {
  provider?: PasswordAuthenticationProvider;
  actorStore?: ActorContextStore;
  resolveLoginIdentity?: PasswordLoginIdentityResolver;
  attemptThrottle?: AuthAttemptThrottle;
  clientIpAddress?: string | null;
  now?: () => Date;
};

const DECOY_PROVIDER_LOGIN_ALIAS = "invalid-login@auth.demi.internal";

const invalidCredentialErrorCodes = new Set([
  "email_not_confirmed",
  "invalid_credentials",
  "user_not_found",
]);

function isInvalidCredentialsError(error: unknown): boolean {
  return (
    isAuthError(error) &&
    typeof error.code === "string" &&
    invalidCredentialErrorCodes.has(error.code)
  );
}

async function getPasswordAuthenticationProvider(login = false): Promise<PasswordAuthenticationProvider> {
  try {
    if (login) return await createActorProvider("LOGIN");
    return (await getServerSupabaseClient({ requireWritableCookies: true })).auth;
  } catch (error: unknown) {
    throw toInfrastructureError("auth.getPasswordAuthenticationProvider", error, "Authentication service could not be reached");
  }
}

export async function signOutCurrentSession(
  provider?: PasswordAuthenticationProvider,
): Promise<void> {
  const authProvider = provider ?? (await getPasswordAuthenticationProvider());

  try {
    const { error } = await authProvider.signOut({ scope: "local" });

    if (error && !isUnauthenticatedAuthError(error)) {
      throw new InfrastructureError("Authentication session could not be invalidated");
    }
  } catch (error) {
    if (error instanceof InfrastructureError) {
      throw error;
    }

    if (isUnauthenticatedAuthError(error)) {
      return;
    }

    throw toInfrastructureError("auth.signOutCurrentSession", error, "Authentication session could not be invalidated");
  }
}

export async function authenticateWithPassword(
  input: LoginInput,
  dependencies: AuthenticationDependencies = {},
): Promise<AuthenticationResult> {
  const parsed = loginInputSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Login data is invalid");
  }

  const attemptThrottle = dependencies.attemptThrottle ?? createAuthAttemptThrottle();
  const throttleInput = {
    scope: "PASSWORD_LOGIN" as const,
    identityHash: hashIdentityReference({ namespace: THAI_NATIONAL_IDENTITY_NAMESPACE, value: parsed.data.nationalId }),
    clientIp: dependencies.clientIpAddress ?? null,
    now: dependencies.now?.() ?? new Date(),
  };
  if (await attemptThrottle.isBlocked(throttleInput)) return { status: "INVALID_CREDENTIALS" };
  const resolveLoginIdentity =
    dependencies.resolveLoginIdentity ?? resolvePasswordLoginIdentity;
  const loginIdentity = await resolveLoginIdentity(parsed.data.nationalId);
  const provider = dependencies.provider ?? (await getPasswordAuthenticationProvider(true));
  let response: Awaited<ReturnType<PasswordAuthenticationProvider["signInWithPassword"]>>;

  try {
    response = await provider.signInWithPassword({
      email: loginIdentity?.providerLoginAlias ?? DECOY_PROVIDER_LOGIN_ALIAS,
      password: parsed.data.password,
    });
  } catch (error) {
    if (isInvalidCredentialsError(error)) {
      await attemptThrottle.recordFailure(throttleInput);
      return { status: "INVALID_CREDENTIALS" };
    }

    // Provider-wide limit, not a credential failure: never counted against the throttle.
    if (isSupabaseAuthRateLimited(error)) throw supabaseAuthRateLimited("PASSWORD_LOGIN");

    throw toInfrastructureError("auth.authenticateWithPassword", error, "Authentication service could not be reached");
  }

  if (response.error) {
    if (isInvalidCredentialsError(response.error)) {
      await attemptThrottle.recordFailure(throttleInput);
      return { status: "INVALID_CREDENTIALS" };
    }

    if (isSupabaseAuthRateLimited(response.error)) throw supabaseAuthRateLimited("PASSWORD_LOGIN");

    throw new InfrastructureError("Authentication service could not be reached");
  }

  if (!response.data.user) {
    throw new InfrastructureError("Authentication service returned an invalid response");
  }

  if (!loginIdentity) {
    await signOutCurrentSession(provider);
    await attemptThrottle.recordFailure(throttleInput);
    return { status: "INVALID_CREDENTIALS" };
  }

  const access = await resolveCurrentActorAccess(
    dependencies.actorStore,
    provider,
    loginIdentity.authSubject,
  );

  if (access.status === "UNAUTHENTICATED") {
    throw new InfrastructureError("Authenticated identity could not be validated");
  }

  if (access.status === "APPLICATION_ACCESS_DENIED") {
    await signOutCurrentSession(provider);
    return access;
  }

  return access;
}
