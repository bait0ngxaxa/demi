import { randomBytes } from "node:crypto";

import { getPrisma } from "@/lib/db/prisma";
import type { AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import { bindVerifiedAccountSession } from "@/modules/auth/services/verified-account-session";
import type { ActorContext } from "@/modules/auth/types/actor-context";

/**
 * Signs a persisted test User in on one more device and returns the same actor object bound to that session, as
 * getProtectedApplicationActor does for a real request. Session-authorized mutations (ADR-0041) reject every actor
 * that has not been through here, including a spread copy of one that has.
 */
export async function signedInActor<T extends ActorContext>(actor: T): Promise<T> {
  const sessionHash = randomBytes(32).toString("hex") as AccountSessionHash;
  await getPrisma().accountSession.create({ data: { userId: actor.userId, sessionHash } });
  bindVerifiedAccountSession(actor, sessionHash);
  return actor;
}
