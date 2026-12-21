import "server-only";
import { createHmac } from "node:crypto";
import { getServerEnv } from "@/lib/env/server";
import { z } from "zod";

declare const verified: unique symbol;
export type AccountSessionHash = string & { readonly [verified]: true };

const sessionId = z.string().uuid();

export function hashAccountSessionId(id: string): AccountSessionHash {
  return createHmac("sha256", getServerEnv().IDENTITY_HASH_SECRET)
    .update("DEMI_ACCOUNT_SESSION_V1:" + sessionId.parse(id).toLowerCase())
    .digest("hex") as AccountSessionHash;
}
