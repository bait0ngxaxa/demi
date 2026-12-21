import "server-only";
import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { getServerSupabaseClient } from "@/lib/auth/supabase-server";
import { InfrastructureError, UnauthenticatedError } from "@/shared/errors/application-error";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";
import type { ActorContext } from "../types/actor-context";
import type { PasswordAuthenticationProvider } from "./authentication-service";
import { hashAccountSessionId } from "./account-session-identity";
import { authorizeAccountSession, type AccountSessionDecision } from "./account-session-registry";
import { parseSessionClaims } from "./session-claims";
import { bindVerifiedAccountSession } from "./verified-account-session";

/** Private to the successful provider response. Never decode a cookie or getSession result. */
function hashVerifiedBearer(jwt: string | null, subject: string) {
  const parts = jwt?.split(".");
  // Missing or ambiguous transport evidence is our failure, not a logout: deny without clearing credentials.
  if (!parts || parts.length !== 3 || !parts.every(part => /^[A-Za-z0-9_-]+$/.test(part))) {
    throw new InfrastructureError("Verified session evidence is unavailable");
  }
  let payload: unknown;
  try {
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  } catch {
    throw new InfrastructureError("Verified session evidence is unavailable");
  }
  const claims = parseSessionClaims(payload);
  if (claims.sub !== subject) throw new UnauthenticatedError();
  return hashAccountSessionId(claims.session_id);
}

/** One client per resolution. Overlapping calls or multiple responses are ambiguous. */
export async function createActorProvider(source: "LOGIN" | "REQUEST"): Promise<PasswordAuthenticationProvider> {
  let active = 0;
  let capture: ((jwt: string | null) => void) | undefined;
  const { auth } = await getServerSupabaseClient({
    requireWritableCookies: source === "LOGIN",
    captureUserBearer(jwt) { capture?.(jwt); },
  });
  return {
    signInWithPassword: credentials => auth.signInWithPassword(credentials),
    signOut: options => auth.signOut(options),
    async getUser() {
      let token: string | null = null;
      let responses = 0;
      active++;
      capture = active === 1 ? jwt => { token = ++responses === 1 ? jwt : null; } : undefined;
      try {
        const result = await auth.getUser();
        const subject = result.data.user?.id;
        if (result.error || !subject) return result;
        if (!capture) token = null;
        return {
          ...result,
          /** Fail closed: throws UnauthenticatedError or InfrastructureError, never grants on failure. */
          async authorizeSession(actor: ActorContext): Promise<AccountSessionDecision> {
            try {
              const hash = hashVerifiedBearer(token, subject);
              token = null;
              const decision = await authorizeAccountSession(actor, hash, source, (await headers()).get("user-agent"));
              if (decision === "ALLOWED") bindVerifiedAccountSession(actor, hash);
              return decision;
            } catch (error) {
              unstable_rethrow(error);
              if (error instanceof UnauthenticatedError || error instanceof InfrastructureError) throw error;
              throw toInfrastructureError("auth.account-session.authorization", error, "Account session could not be verified");
            } finally {
              token = null;
            }
          },
        };
      } finally {
        active--;
        capture = undefined;
      }
    },
  };
}
