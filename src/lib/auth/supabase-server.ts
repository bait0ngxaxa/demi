import "server-only";

import { createServerClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import { SUPABASE_AUTH_COOKIE_OPTIONS } from "./auth-cookie-options";
import { getServerEnv } from "@/lib/env/server";

export type ServerSupabaseClientOptions = {
  requireWritableCookies?: boolean;
  /** Actor clients only. Transport evidence for the SDK's own getUser request. */
  captureUserBearer?: (jwt: string) => void;
  /** Sensitive exact-session checks must not replace the captured session. */
  exactSessionDeadline?: AbortSignal;
  /**
   * Receives the SSR cache headers that accompany cookie writes, so a writable
   * Route Handler can merge them onto its own response. Cookie semantics are
   * unchanged; Next.js applies the cookie writes themselves.
   */
  onResponseHeaders?: (headers: Record<string, string>) => void;
};

export async function getServerSupabaseClient(
  clientOptions: ServerSupabaseClientOptions = {},
): Promise<SupabaseClient> {
  const cookieStore = await cookies();
  const env = getServerEnv();

  return createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookieOptions: SUPABASE_AUTH_COOKIE_OPTIONS,
    ...(clientOptions.exactSessionDeadline ? { global: { fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      // getSession may otherwise refresh an expired/near-expiry cookie before capture.
      if (url.pathname.endsWith("/token")) return Response.json({ error: "invalid_grant", error_description: "Session verification required" }, { status: 401 });
      return fetch(input, { ...init, cache: "no-store", signal: clientOptions.exactSessionDeadline });
    } } } : {}),
    ...(!clientOptions.exactSessionDeadline && clientOptions.captureUserBearer ? { global: { fetch: async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = input instanceof Request ? input.url : String(input);
      if (url === env.NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/u, "") + "/auth/v1/user" && init?.method === "GET") {
        const bearer = new Headers(init.headers).get("authorization");
        if (bearer?.startsWith("Bearer ")) clientOptions.captureUserBearer?.(bearer.slice(7));
      }
      return fetch(input, init);
    } } } : {}),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet, headers) {
        try {
          cookiesToSet.forEach(({ name, value, options: cookieOptions }) => {
            cookieStore.set(name, value, cookieOptions);
          });
          clientOptions.onResponseHeaders?.(headers);
        } catch (error) {
          if (clientOptions.requireWritableCookies) {
            throw error;
          }

          // Cookie writes are unavailable in read-only server components.
        }
      },
    },
  });
}
