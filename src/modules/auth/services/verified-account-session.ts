import "server-only";
import { UnauthenticatedError } from "@/shared/errors/application-error";
import type { ActorContext } from "../types/actor-context";
import type { AccountSessionHash } from "./account-session-identity";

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
