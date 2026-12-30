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
import {
  captureLoginGeneration,
  revokeCurrentAccountSessionOnSignOut,
  type LoginGenerationCapture,
} from "./account-session-registry";
import { getPrisma } from "@/lib/db/prisma";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";
import { unstable_rethrow } from "next/navigation";
import { isSupabaseAuthRateLimited, supabaseAuthRateLimited } from "./supabase-auth-rate-limit";

type SupabaseSignOutOptions = Parameters<SupabaseClient["auth"]["signOut"]>[0];

export type PasswordAuthenticationProvider = ActorAuthenticationProvider & {
  signInWithPassword(credentials: { email: string; password: string }): Promise<{
    data: { user: { id: string } | null };
    error: unknown;
  }>;
  signOut(options?: SupabaseSignOutOptions): Promise<{ error: unknown }>;
  /** Password login only (ADR-0040): the owner generation captured before the password grant. */
  bindLoginGeneration?(generation: LoginGenerationCapture | null): void;
};

export type AuthenticationResult =
  | { status: "AUTHORIZED"; actor: ActorContext }
  | { status: "INVALID_CREDENTIALS" }
  /** Too many failures for this identity or network; the same with and without an account. */
  | { status: "THROTTLED" }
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
  captureLoginGeneration?: (authSubject: string) => Promise<LoginGenerationCapture | null>;
};

const DECOY_PROVIDER_LOGIN_ALIAS = "invalid-login@auth.demi.internal";
/** Never a provider subject; keeps the generation read identical for unknown identities. */
const DECOY_AUTH_SUBJECT = "00000000-0000-0000-0000-000000000000";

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

export type CurrentDeviceSignOut = {
  /** REVOKED: the verified session left the device list. UNCHANGED: nothing to mark (already terminal, expired or
   * unmapped). UNAVAILABLE: registry or evidence unavailable; the session may stay listed until it expires. */
  registry: "REVOKED" | "UNCHANGED" | "UNAVAILABLE";
};

/**
 * Explicit sign-out of this device (ADR-0040). One bounded provider GET verifies the session, its registry row is
 * marked SIGNED_OUT, then the existing local provider sign-out runs. Registry reconciliation is best effort: an
 * outage never blocks the sign-out, and unverified cookie contents never reach a registry mutation.
 */
export async function signOutCurrentDevice(): Promise<CurrentDeviceSignOut> {
  let provider: PasswordAuthenticationProvider;
  try {
    provider = await createActorProvider("LOGOUT");
  } catch (error: unknown) {
    throw toInfrastructureError("auth.signOutCurrentDevice", error, "Authentication service could not be reached");
  }
  const registry = await reconcileSignedOutSession(provider);
  await signOutCurrentSession(provider);
  return { registry };
}

async function reconcileSignedOutSession(provider: PasswordAuthenticationProvider): Promise<CurrentDeviceSignOut["registry"]> {
  try {
    const verified = await provider.getUser();
    const subject = verified.data.user?.id;
    if (verified.error || !subject) return "UNCHANGED";
    if (!verified.verifiedSessionHash) return "UNAVAILABLE";
    const sessionHash = verified.verifiedSessionHash();
    const owner = await getPrisma().user.findUnique({ where: { authSubject: subject }, select: { id: true } });
    if (!owner) return "UNCHANGED";
    return await revokeCurrentAccountSessionOnSignOut(owner.id, sessionHash) ? "REVOKED" : "UNCHANGED";
  } catch (error: unknown) {
    unstable_rethrow(error);
    reportUnexpectedError("auth.account-session.sign-out", new Error("Signed-out session could not be reconciled"));
    return "UNAVAILABLE";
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
  if (await attemptThrottle.isBlocked(throttleInput)) return { status: "THROTTLED" };
  const resolveLoginIdentity =
    dependencies.resolveLoginIdentity ?? resolvePasswordLoginIdentity;
  const loginIdentity = await resolveLoginIdentity(parsed.data.nationalId);
  // Read before any provider side effect: a session the grant creates is newer than every boundary seen here.
  const capture = await (dependencies.captureLoginGeneration ?? captureLoginGeneration)(
    loginIdentity?.authSubject ?? DECOY_AUTH_SUBJECT,
  );
  const provider = dependencies.provider ?? (await getPasswordAuthenticationProvider(true));
  provider.bindLoginGeneration?.(loginIdentity ? capture : null);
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
    // Includes a login that started before a revocation committed: its registry row is already terminal. End only
    // this new provider session so the browser keeps no cookie for it; the User can simply sign in again.
    await signOutCurrentSession(provider).catch(() => undefined);
    throw new InfrastructureError("Authenticated identity could not be validated");
  }

  if (access.status === "APPLICATION_ACCESS_DENIED") {
    await signOutCurrentSession(provider);
    return access;
  }

  return access;
}
