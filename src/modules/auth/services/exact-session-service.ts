import "server-only";

import { isAuthError } from "@supabase/supabase-js";
import { getServerSupabaseClient, type ServerSupabaseClientOptions } from "@/lib/auth/supabase-server";
import { parseSessionClaims } from "./session-claims";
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

/** Auth-owned, uncached, same captured JWT signature + provider liveness check.
 * Capture is transport only: no cookie user/decoded payload is authorization.
 * Network work finishes before callers acquire database locks.
 */
export async function getLiveExactSession(
  options: Pick<ServerSupabaseClientOptions, "onResponseHeaders"> = {},
): Promise<{ userId: string; sessionId: string; authSubject: string; checkedAt: Date }> {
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
    // authSubject lets callers revalidate the verified mapping inside their own snapshot.
    return { userId: owner.id, sessionId: claims.session_id, authSubject: claims.sub, checkedAt: new Date() };
  } catch (error: unknown) {
    if (error instanceof ForbiddenError || error instanceof UnauthenticatedError || error instanceof InfrastructureError) throw error;
    // No provider payload, token, or replacement JWT escapes this boundary.
    throw toInfrastructureError("auth.getLiveExactSession", error);
  }
}
