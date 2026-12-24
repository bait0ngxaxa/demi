import "server-only";
import { z } from "zod";
import { persistentHash } from "@/modules/identity/services/persistent-hash";

declare const verified: unique symbol;
export type AccountSessionHash = string & { readonly [verified]: true };

const sessionId = z.string().uuid();

export function hashAccountSessionId(id: string): AccountSessionHash {
  return persistentHash("DEMI_ACCOUNT_SESSION_V1:" + sessionId.parse(id).toLowerCase()) as AccountSessionHash;
}
