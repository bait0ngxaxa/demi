import "server-only";
import type { Prisma } from "@prisma/client";
import { UnauthenticatedError } from "@/shared/errors/application-error";
import type { ActorContext } from "../types/actor-context";
import type { AccountSessionHash } from "./account-session-identity";
import { assertAccountSessionAllowedInTransaction } from "./account-session-registry";

/**
 * Associates an actor object with the session digest that authorized it in this process, without adding the digest
 * to ActorContext (which can cross a Server Action boundary). Only the actor provider binds, and only after
 * authorizeAccountSession returned ALLOWED for that exact object. A copied or fabricated actor has no binding and is
 * rejected. This is an association, not a cache: revocation is always re-read from PostgreSQL by the callers.
 */
const verifiedSessions = new WeakMap<ActorContext, AccountSessionHash>();

export function bindVerifiedAccountSession(actor: ActorContext, sessionHash: AccountSessionHash): void {
  verifiedSessions.set(actor, sessionHash);
}

export function verifiedAccountSessionOf(actor: ActorContext): AccountSessionHash | null {
  return verifiedSessions.get(actor) ?? null;
}

export function requireVerifiedAccountSession(actor: ActorContext): AccountSessionHash {
  const sessionHash = verifiedAccountSessionOf(actor);
  if (!sessionHash) throw new UnauthenticatedError();
  return sessionHash;
}

/**
 * Sensitive-mutation recheck (ADR-0040): call first inside the mutation's transaction, before any other row lock, so
 * the lock order stays actor User, then its AccountSession, then domain rows. An actor authorized by a browser session
 * must still hold that unrevoked session; a revocation that commits first makes the mutation roll back, and one that
 * starts later waits for it. Actors that no session authorized (scheduler, CLI, internal jobs) carry no binding and
 * are not session-scoped; every session-authorized actor comes from getProtectedApplicationActor, which binds it.
 */
export async function assertActorSessionInTransaction(tx: Prisma.TransactionClient, actor: ActorContext): Promise<void> {
  const sessionHash = verifiedAccountSessionOf(actor);
  if (!sessionHash) return;
  await assertAccountSessionAllowedInTransaction(tx, actor.userId, sessionHash, "SHARE");
}
