import "server-only";
import { createHmac } from "node:crypto";
import { getServerEnv } from "@/lib/env/server";
import { parseSessionClaims } from "./session-claims";

declare const verified: unique symbol;
export type AccountSessionHash = string & { readonly [verified]: true };

/** Called after getUser succeeded on the captured bearer and the actor was mapped. */
export async function verifiedSessionHash(
  jwt: string, subject: string,
  provider: { getClaims(jwt: string): Promise<{ data: { claims: unknown } | null; error: unknown }> },
): Promise<AccountSessionHash> {
  if (!jwt) throw new Error("Missing session evidence");
  const result = await provider.getClaims(jwt);
  if (result.error) throw new Error("Invalid session evidence");
  const claims = parseSessionClaims(result.data?.claims);
  if (claims.sub !== subject) throw new Error("Session subject mismatch");
  return createHmac("sha256", getServerEnv().IDENTITY_HASH_SECRET)
    .update("DEMI_ACCOUNT_SESSION_V1:" + claims.session_id.toLowerCase())
    .digest("hex") as AccountSessionHash;
}
