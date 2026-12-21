import "server-only";

import { isAuthError, type SupabaseClient } from "@supabase/supabase-js";
import { headers } from "next/headers";
import { getServerSupabaseClient, type ServerSupabaseClientOptions } from "@/lib/auth/supabase-server";
import { parseSessionClaims } from "./session-claims";
import { hashAccountSessionId, type AccountSessionHash } from "./account-session-identity";
import { authorizeAccountSession } from "./account-session-registry";
import { getPrisma } from "@/lib/db/prisma";
import { ForbiddenError, InfrastructureError, UnauthenticatedError } from "@/shared/errors/application-error";
import { unreconciledAccountRecoveryWhere, unreconciledWorkforceResetWhere } from "./credential-recovery-state";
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

export type ProviderOtherSessionsLogout = "CONFIRMED" | "FAILED";

/**
 * Exact session plus a one-shot provider `others` logout bound to the very JWT that was verified. The SDK's
 * `signOut({ scope: "others" })` treats 401/403/404 as success, so the Auth API endpoint is called through the
 * client's admin interface, which reports every error. No token leaves this closure; call it after local commit.
 */
export async function getLiveExactSessionWithProviderLogout(): Promise<LiveExactSession & {
  sessionHash: AccountSessionHash;
  signOutOtherProviderSessions(): Promise<ProviderOtherSessionsLogout>;
}> {
  const verified = await verifyLiveExactSession({});
  let jwt: string | null = verified.jwt;
  return {
    ...verified.session,
    sessionHash: verified.sessionHash,
    async signOutOtherProviderSessions() {
      const bearer = jwt;
      jwt = null;
      if (!bearer) return "FAILED";
      try {
        const { error } = await verified.client.auth.admin.signOut(bearer, "others");
        return error ? "FAILED" : "CONFIRMED";
      } catch {
        return "FAILED";
      }
    },
  };
}

async function verifyLiveExactSession(
  options: Pick<ServerSupabaseClientOptions, "onResponseHeaders">,
): Promise<{ session: LiveExactSession; sessionHash: AccountSessionHash; jwt: string; client: SupabaseClient }> {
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
      sessionHash, jwt, client,
    };
  } catch (error: unknown) {
    if (error instanceof ForbiddenError || error instanceof UnauthenticatedError || error instanceof InfrastructureError) throw error;
    // No provider payload, token, or replacement JWT escapes this boundary.
    throw toInfrastructureError("auth.getLiveExactSession", error);
  }
}
