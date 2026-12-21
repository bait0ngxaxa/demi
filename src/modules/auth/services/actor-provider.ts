import "server-only";
import { headers } from "next/headers";
import { unstable_rethrow } from "next/navigation";
import { getServerSupabaseClient } from "@/lib/auth/supabase-server";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";
import type { PasswordAuthenticationProvider } from "./authentication-service";
import { verifiedSessionHash } from "./account-session-identity";
import { observeAccountSession } from "./account-session-registry";

/** One provider per actor resolution. Never used by credential verifiers. */
export async function createActorProvider(source: "LOGIN" | "REQUEST"): Promise<PasswordAuthenticationProvider> {
  let captured = "";
  const { auth } = await getServerSupabaseClient({
    requireWritableCookies: source === "LOGIN",
    captureUserBearer(jwt) { captured = jwt; },
  });
  return {
    signInWithPassword: credentials => auth.signInWithPassword(credentials),
    signOut: options => auth.signOut(options),
    getUser() {
      captured = "";
      return auth.getUser();
    },
    async observe(subject, actor) {
      try {
        const hash = await verifiedSessionHash(captured, subject, auth);
        await observeAccountSession(actor, hash, source, (await headers()).get("user-agent"));
      } catch (error) {
        unstable_rethrow(error);
        reportUnexpectedError("auth.account-session.observation", new Error("Session observation unavailable"));
      } finally {
        captured = "";
      }
    },
  };
}
