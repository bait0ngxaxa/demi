import "server-only";

import { createClient, isAuthApiError, isAuthError, type SupabaseClient } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { getServerSupabaseClient, type ServerSupabaseClientOptions } from "@/lib/auth/supabase-server";
import { getServerEnv } from "@/lib/env/server";
import { parseSessionClaims } from "./session-claims";
import { hashAccountSessionId, type AccountSessionHash } from "./account-session-identity";
import { authorizeAccountSession } from "./account-session-registry";
import { getPrisma } from "@/lib/db/prisma";
import { ForbiddenError, InfrastructureError, UnauthenticatedError } from "@/shared/errors/application-error";
import { settledPasswordChangeWhere, unreconciledAccountRecoveryWhere, unreconciledWorkforceResetWhere } from "./credential-recovery-state";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

function denyProviderError(error: unknown): never {
  if (isAuthError(error) && (error.name === "AuthRetryableFetchError" || error.status === 0 || (error.status ?? 0) >= 500)) {
    throw toInfrastructureError("auth.exact-session-service", error);
  }
  throw new UnauthenticatedError();
}

export type LiveExactSession = { userId: string; sessionId: string; authSubject: string; checkedAt: Date };

/** Auth-owned, uncached, same captured JWT signature + provider liveness check.
 * Capture is transport only: no cookie user/decoded payload is authorization.
 * Network work finishes before callers acquire database locks.
 * A session revoked in the DEMI registry is rejected like a provider-invalid one (ADR-0040).
 */
export async function getLiveExactSession(
  options: Pick<ServerSupabaseClientOptions, "onResponseHeaders"> = {},
): Promise<LiveExactSession> {
  return (await verifyLiveExactSession(options)).session;
}

/**
 * Outcome of one provider session-invalidation request. Only an Auth API response without error is CONFIRMED.
 * FAILED: the Auth API rejected it (401/403/404). UNCONFIRMED: no definite answer (5xx, network,
 * timeout, or the request was never sent). Callers treat FAILED and UNCONFIRMED alike: nothing is confirmed.
 */
export type ProviderInvalidationOutcome = "CONFIRMED" | "FAILED" | "UNCONFIRMED";

const PROVIDER_LOGOUT_TIMEOUT_MS = 10_000;

/**
 * Exact session plus a one-shot provider logout bound to the very JWT that was verified. `signOut()` on a client
 * treats 401/403/404 as success and edits cookies, so the Auth API logout endpoint is called through the admin
 * interface of a stateless anon-key client (no service key, no stored session, no cookies), which reports every error.
 * `others` keeps the verified session; `global` ends it too. No token leaves this closure; call it after local commit.
 */
export async function getLiveExactSessionWithProviderLogout(): Promise<LiveExactSession & {
  sessionHash: AccountSessionHash;
  signOutProviderSessions(scope: "others" | "global"): Promise<ProviderInvalidationOutcome>;
}> {
  const verified = await verifyLiveExactSession({});
  let jwt: string | null = verified.jwt;
  return {
    ...verified.session,
    sessionHash: verified.sessionHash,
    async signOutProviderSessions(scope) {
      const bearer = jwt;
      jwt = null;
      if (!bearer) return "UNCONFIRMED";
      try {
        const { error } = await createProviderLogoutClient().auth.admin.signOut(bearer, scope);
        if (!error) return "CONFIRMED";
        return isAuthApiError(error) ? "FAILED" : "UNCONFIRMED";
      } catch {
        return "UNCONFIRMED";
      }
    },
  };
}

function createProviderLogoutClient(): SupabaseClient {
  const env = getServerEnv();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { autoRefreshToken: false, detectSessionInUrl: false, persistSession: false },
    global: {
      fetch: (input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
        fetch(input, { ...init, cache: "no-store", signal: AbortSignal.timeout(PROVIDER_LOGOUT_TIMEOUT_MS) }),
    },
  });
}

async function verifyLiveExactSession(
  options: Pick<ServerSupabaseClientOptions, "onResponseHeaders">,
): Promise<{ session: LiveExactSession; sessionHash: AccountSessionHash; jwt: string }> {
  const deadline = AbortSignal.timeout(10_000);
  try {
    const client = await getServerSupabaseClient({
      requireWritableCookies: true, exactSessionDeadline: deadline, onResponseHeaders: options.onResponseHeaders,
    });
    const captured = await client.auth.getSession();
    const jwt = captured.data.session?.access_token;
    if (captured.error) denyProviderError(captured.error);
    if (!jwt) throw new UnauthenticatedError();
    const result = await client.auth.getClaims(jwt);
    if (result.error) denyProviderError(result.error);
    const claims = parseSessionClaims(result.data?.claims);
    const live = await client.auth.getUser(jwt);
    if (live.error) denyProviderError(live.error);
    if (deadline.aborted) throw new InfrastructureError();
    if (live.data.user?.id !== claims.sub || claims.exp * 1000 <= Date.now()) throw new UnauthenticatedError();
    const owner = await getPrisma().user.findUnique({ where: { authSubject: claims.sub,
      workforceActivations: { none: unreconciledWorkforceResetWhere },
      accountRecoveries: { none: unreconciledAccountRecoveryWhere },
      AND: settledPasswordChangeWhere(new Date()),
    }, select: { id: true, status: true } });
    if (owner?.status !== "ACTIVE") throw new ForbiddenError();
    const sessionHash = hashAccountSessionId(claims.session_id);
    const decision = await authorizeAccountSession(
      { userId: owner.id }, sessionHash, "REQUEST", (await headers()).get("user-agent"),
    );
    if (decision !== "ALLOWED") throw new UnauthenticatedError();
    // authSubject lets callers revalidate the verified mapping inside their own snapshot.
    return {
      session: { userId: owner.id, sessionId: claims.session_id, authSubject: claims.sub, checkedAt: new Date() },
      sessionHash, jwt,
    };
  } catch (error: unknown) {
    if (error instanceof ForbiddenError || error instanceof UnauthenticatedError || error instanceof InfrastructureError) throw error;
    // No provider payload, token, or replacement JWT escapes this boundary.
    throw toInfrastructureError("auth.getLiveExactSession", error);
  }
}
