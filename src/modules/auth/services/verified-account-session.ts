import "server-only";
import { Prisma } from "@prisma/client";
import { ForbiddenError, UnauthenticatedError } from "@/shared/errors/application-error";
import type { ActorContext } from "../types/actor-context";
import type { AccountSessionHash } from "./account-session-identity";
import { assertAccountSessionAllowedInTransaction } from "./account-session-registry";
import { isAccountAccessAllowedInTransaction } from "./credential-recovery-state";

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

/** PostgreSQL serialization failure and deadlock: the transaction rolled back and may be run again from the start. */
const RETRYABLE_SQLSTATES = new Set(["40001", "40P01"]);

/**
 * Prisma reports these from ORM statements as P2034, but from the raw row locks below as P2010. Every transaction
 * runner retries or maps P2034, so the raw form is reported as the same thing. All other errors pass unchanged.
 */
function asTransactionConflict(error: unknown): unknown {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2010" &&
    typeof error.meta?.code === "string" && RETRYABLE_SQLSTATES.has(error.meta.code)
  ) {
    return new Prisma.PrismaClientKnownRequestError("Session authorization conflicted with another transaction", {
      code: "P2034", clientVersion: error.clientVersion,
    });
  }
  return error;
}

/**
 * Session authorization of a sensitive mutation (ADR-0041). Call it as the first statement of the mutation's
 * transaction, with the actor object returned by getProtectedApplicationActor. It locks the actor's User row, then the
 * actor's own AccountSession, both FOR SHARE until commit:
 *
 * - a revocation that commits first makes this throw UnauthenticatedError; one that starts later waits for the commit;
 * - a missing binding (copied, reconstructed or by-id actor) is rejected before any query, never waved through;
 * - an account that is no longer ACTIVE, or is quarantined pending credential recovery, gets ForbiddenError.
 *
 * It does not authorize the operation: the caller still rechecks role, membership and hospital scope in the same
 * transaction. Work that no browser session authorizes needs its own entry point and must not call this.
 */
export async function assertRequiredActorSessionInTransaction(
  tx: Prisma.TransactionClient,
  actor: ActorContext,
): Promise<void> {
  const sessionHash = requireVerifiedAccountSession(actor);
  try {
    await assertAccountSessionAllowedInTransaction(tx, actor.userId, sessionHash, "SHARE");
    if (!await isAccountAccessAllowedInTransaction(tx, actor.userId, new Date())) throw new ForbiddenError();
  } catch (error: unknown) {
    throw asTransactionConflict(error);
  }
}
