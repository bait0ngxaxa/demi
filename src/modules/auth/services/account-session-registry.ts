import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { getPrisma } from "@/lib/db/prisma";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import { assertIdentityHashKeysMatch } from "@/modules/identity/services/identity-hash-key-state";
import { InfrastructureError, UnauthenticatedError } from "@/shared/errors/application-error";
import { reportUnexpectedError, toInfrastructureError } from "@/shared/errors/unexpected-error-report";
import type { ActorContext } from "../types/actor-context";
import type { AccountSessionHash } from "./account-session-identity";
import { accountDevice } from "./account-device";

const ACTIVITY_INTERVAL_MS = 5 * 60 * 1000;

/** Machine-readable `AccountSession.revokeReason` values (ADR-0040). Never rewritten once set. */
export const AccountSessionRevokeReason = {
  USER_REVOKED: "USER_REVOKED",
  OTHER_SESSIONS_REVOKED: "OTHER_SESSIONS_REVOKED",
  PASSWORD_CHANGED: "PASSWORD_CHANGED",
  CREDENTIAL_RESET: "CREDENTIAL_RESET",
  SIGNED_OUT: "SIGNED_OUT",
} as const;
export type AccountSessionRevokeReason = (typeof AccountSessionRevokeReason)[keyof typeof AccountSessionRevokeReason];

/** ALLOWED binds the session to the request. REVOKED and CONFLICT are authentication rejections. */
export type AccountSessionDecision = "ALLOWED" | "REVOKED" | "CONFLICT";

type RegistryRow = { userId: string; revokedAt: Date | null; lastSeenAt: Date; hashVersion: number };

/**
 * Generation the owner had before a password login sent credentials to the provider. A provider session created by
 * that login can only be newer than every boundary of this generation or lower. Never taken from the client.
 */
export type LoginGenerationCapture = { readonly userId: string; readonly generation: number };

/**
 * Lock order for every registry write and sensitive recheck: the owning User row first, then its sessions.
 * Enrollment and revocation take NO KEY UPDATE; sensitive rechecks take SHARE, so they queue behind a
 * revocation that is already running and a later revocation waits for them (ADR-0040). Returns the owner's
 * current revocation generation as read under that lock.
 */
export async function lockAccountSessionOwner(
  tx: Prisma.TransactionClient,
  userId: string,
  mode: "SHARE" | "NO KEY UPDATE",
): Promise<number> {
  const rows = mode === "SHARE"
    ? await tx.$queryRaw<{ generation: number }[]>`
      SELECT "accountSessionGeneration" AS "generation" FROM "User" WHERE "id" = ${userId}::uuid FOR SHARE`
    : await tx.$queryRaw<{ generation: number }[]>`
      SELECT "accountSessionGeneration" AS "generation" FROM "User" WHERE "id" = ${userId}::uuid FOR NO KEY UPDATE`;
  if (rows.length !== 1) throw new UnauthenticatedError();
  return rows[0].generation;
}

/**
 * Reads the owner generation for a password login, before the provider password grant. Returns null for an unmapped
 * subject (the login is then rejected by the existing mapping checks).
 */
export async function captureLoginGeneration(authSubject: string): Promise<LoginGenerationCapture | null> {
  try {
    const user = await getPrisma().user.findUnique({
      where: { authSubject },
      select: { id: true, accountSessionGeneration: true },
    });
    return user ? { userId: user.id, generation: user.accountSessionGeneration } : null;
  } catch (error: unknown) {
    throw toInfrastructureError("auth.account-session.capture", error, "Account session state could not be loaded");
  }
}

/** The owner's unrevoked, version-1 session with this digest, share-locked; null when there is none. */
async function findAllowedAccountSessionInTransaction(
  tx: Prisma.TransactionClient,
  userId: string,
  sessionHash: AccountSessionHash,
): Promise<string | null> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "AccountSession"
    WHERE "sessionHash" = ${sessionHash} AND "userId" = ${userId}::uuid AND "hashVersion" = 1 AND "revokedAt" IS NULL
    FOR SHARE`;
  return rows.length === 1 ? rows[0].id : null;
}

/**
 * Rechecks, inside the caller's transaction, that the verified session is still registered to this owner and not
 * revoked. Returns the internal AccountSession id. Throws UnauthenticatedError when it is not.
 */
export async function assertAccountSessionAllowedInTransaction(
  tx: Prisma.TransactionClient,
  userId: string,
  sessionHash: AccountSessionHash,
  ownerLock: "SHARE" | "NO KEY UPDATE" | "HELD" = "SHARE",
): Promise<string> {
  if (ownerLock !== "HELD") await lockAccountSessionOwner(tx, userId, ownerLock);
  const id = await findAllowedAccountSessionInTransaction(tx, userId, sessionHash);
  if (!id) throw new UnauthenticatedError();
  return id;
}

/**
 * Allocates the next owner generation and its pending boundary. The owner lock must be held, so the generation is
 * ordered by PostgreSQL across every process; timestamps are kept for audit and display only.
 */
export async function allocateRevocationBoundaryInTransaction(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date,
): Promise<number> {
  const [{ generation }] = await tx.$queryRaw<{ generation: number }[]>`
    UPDATE "User" SET "accountSessionGeneration" = "accountSessionGeneration" + 1
    WHERE "id" = ${userId}::uuid RETURNING "accountSessionGeneration" AS "generation"`;
  await tx.accountSessionBoundary.create({ data: { userId, generation, createdAt: now }, select: { id: true } });
  return generation;
}

/**
 * Records that a provider `others`/`global` logout which ran after boundary `generation` committed succeeded. Every
 * boundary up to that generation was committed before the call, so every session it protects against existed when the
 * provider ended all other sessions. Later generations stay pending. Never touches AccountSession rows, so it cannot
 * authorize a session that is already revoked.
 */
export async function confirmRevocationBoundaries(
  database: Pick<PrismaClient, "accountSessionBoundary">,
  userId: string,
  generation: number,
  now: Date,
): Promise<void> {
  await database.accountSessionBoundary.updateMany({
    where: { userId, providerConfirmedAt: null, generation: { lte: generation } },
    data: { providerConfirmedAt: now },
  });
}

/**
 * Whether any account-wide sign-out of this owner still lacks its provider confirmation. This one fact both denies
 * unseen sessions at enrollment and keeps the warning on the owner's device page (ADR-0042).
 */
export async function hasPendingRevocationBoundary(
  database: Pick<PrismaClient, "accountSessionBoundary">,
  userId: string,
): Promise<boolean> {
  return (await database.accountSessionBoundary.findFirst({
    where: { userId, providerConfirmedAt: null },
    select: { id: true },
  })) !== null;
}

/**
 * Inserts the first observation under the owner lock. Returns null when a concurrent insert won.
 * - Password login with a capture: admitted only if no boundary was committed since the capture (a stale login whose
 *   provider session may predate the boundary is recorded revoked, whatever the provider outcome).
 * - Anything else (ordinary request, login without capture): denied while any boundary is pending, because DEMI
 *   cannot tell whether the provider session predates it.
 */
async function enroll(
  userId: string,
  sessionHash: AccountSessionHash,
  source: "LOGIN" | "REQUEST",
  userAgent: string | null,
  now: Date,
  login: LoginGenerationCapture | undefined,
): Promise<"ALLOWED" | "REVOKED" | "CONFLICT" | null> {
  if (source === "LOGIN" && login && login.userId !== userId) {
    reportUnexpectedError("auth.account-session.integrity", new Error("Login capture owner conflict"));
    return "CONFLICT";
  }
  const device = accountDevice(userAgent);
  return getPrisma().$transaction(async tx => {
    const generation = await lockAccountSessionOwner(tx, userId, "NO KEY UPDATE");
    const denial = source === "LOGIN" && login
      ? (generation > login.generation ? "STALE_LOGIN" : null)
      : (await hasPendingRevocationBoundary(tx, userId) ? "ENROLLMENT_BOUNDARY" : null);
    // ADR-0046: under a wrong key a revoked session is unknown and would be enrolled as a new one.
    await assertIdentityHashKeysMatch(tx);
    const [inserted] = await tx.accountSession.createManyAndReturn({
      data: [{
        userId, sessionHash, ...device, firstSeenAt: now, lastSeenAt: now,
        ...(denial ? { revokedAt: now, revokeReason: AccountSessionRevokeReason.OTHER_SESSIONS_REVOKED } : {}),
      }],
      skipDuplicates: true,
      select: { id: true },
    });
    if (!inserted) return null;
    await recordAuditEvent(denial ? {
      actorUserId: userId, action: "SESSION_REVOKED", resourceType: "AccountSession", resourceId: inserted.id,
      metadata: { reason: AccountSessionRevokeReason.OTHER_SESSIONS_REVOKED, source: denial },
    } : {
      actorUserId: userId, action: "SESSION_REGISTERED", resourceType: "AccountSession",
      resourceId: inserted.id, metadata: { source },
    }, tx);
    return denial ? "REVOKED" : "ALLOWED";
  });
}

/**
 * Security decision for one verified provider session (ADR-0040). Lookup, enrollment and boundary checks fail closed:
 * any failure throws InfrastructureError and never grants access. Only the throttled activity write is best effort.
 */
export async function authorizeAccountSession(
  { userId }: Pick<ActorContext, "userId">,
  sessionHash: AccountSessionHash,
  source: "LOGIN" | "REQUEST",
  userAgent: string | null,
  now = new Date(),
  login?: LoginGenerationCapture,
): Promise<AccountSessionDecision> {
  const db = getPrisma();
  const read = (): Promise<RegistryRow | null> => db.accountSession.findUnique({
    where: { sessionHash },
    select: { userId: true, revokedAt: true, lastSeenAt: true, hashVersion: true },
  });
  let row: RegistryRow | null;
  try {
    row = await read();
    if (!row) {
      const enrolled = await enroll(userId, sessionHash, source, userAgent, now, login);
      if (enrolled) return enrolled;
      // A concurrent insert won. Check its owner and state even if the session is terminal.
      row = await read();
    }
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) throw error;
    throw toInfrastructureError("auth.account-session.authorize", error, "Account session could not be verified");
  }
  if (!row) throw new InfrastructureError("Account session could not be verified");
  if (row.userId !== userId || row.hashVersion !== 1) {
    reportUnexpectedError("auth.account-session.integrity", new Error("Registry identity conflict"));
    return "CONFLICT";
  }
  if (row.revokedAt) return "REVOKED";

  const cutoff = new Date(now.getTime() - ACTIVITY_INTERVAL_MS);
  if (row.lastSeenAt > cutoff) return "ALLOWED";
  try {
    // Never touches terminal rows, so it cannot resurrect a revocation that commits concurrently.
    await db.accountSession.updateMany({
      where: { sessionHash, userId, hashVersion: 1, revokedAt: null, lastSeenAt: { lte: cutoff } },
      data: { lastSeenAt: now },
    });
  } catch {
    reportUnexpectedError("auth.account-session.activity", new Error("Session activity could not be recorded"));
  }
  return "ALLOWED";
}

/**
 * Marks every unrevoked session of the owner terminal inside the caller's transaction (credential replacement) and
 * advances the owner generation, so a password login that started against the old credential cannot enroll.
 */
export async function revokeAllAccountSessionsInTransaction(
  tx: Prisma.TransactionClient,
  userId: string,
  reason: AccountSessionRevokeReason,
  now: Date,
): Promise<number> {
  await lockAccountSessionOwner(tx, userId, "NO KEY UPDATE");
  await tx.$executeRaw`
    UPDATE "User" SET "accountSessionGeneration" = "accountSessionGeneration" + 1 WHERE "id" = ${userId}::uuid`;
  const { count } = await tx.accountSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: now, revokeReason: reason },
  });
  if (count > 0) {
    await recordAuditEvent({
      actorUserId: null, action: "OTHER_SESSIONS_REVOKED", resourceType: "User", resourceId: userId,
      metadata: { reason, revokedCount: count, currentSessionPreserved: false },
    }, tx);
  }
  return count;
}

export type PasswordChangeSessionReconciliation = {
  generation: number;
  currentSessionPreserved: boolean;
  revokedCount: number;
};

/**
 * Mandatory session reconciliation for a credential that was, or may have been, replaced by a password change. Runs in
 * the caller's transaction (never its own), so it commits or rolls back with the credential operation it finalizes,
 * and every failure propagates to roll that transaction back (ADR-0040, review F-09). Never a fresh authorization:
 * - under the owner lock, recheck the session that started the change; it is kept only while it is still this owner's
 *   unrevoked version-1 session. `null` (manual reconciliation, no verified session) keeps nothing. A terminal row is
 *   never reopened and keeps its original revokedAt and reason;
 * - revoke every other unrevoked session (PASSWORD_CHANGED) and allocate a pending boundary for unseen sessions.
 * After commit the caller may ask the provider to end the other sessions and confirm the boundary only on explicit
 * success. The caller must already hold any credential-operation lock it needs (that lock comes before the owner lock).
 */
export async function reconcileAccountSessionsAfterPasswordChangeInTransaction(
  tx: Prisma.TransactionClient,
  input: { userId: string; currentSessionHash: AccountSessionHash | null; now: Date; actorUserId: string | null },
): Promise<PasswordChangeSessionReconciliation> {
  const { userId, currentSessionHash, now } = input;
  await lockAccountSessionOwner(tx, userId, "NO KEY UPDATE");
  const currentId = currentSessionHash
    ? await findAllowedAccountSessionInTransaction(tx, userId, currentSessionHash)
    : null;
  const { count } = await tx.accountSession.updateMany({
    where: { userId, revokedAt: null, ...(currentId ? { id: { not: currentId } } : {}) },
    data: { revokedAt: now, revokeReason: AccountSessionRevokeReason.PASSWORD_CHANGED },
  });
  const generation = await allocateRevocationBoundaryInTransaction(tx, userId, now);
  if (count > 0) {
    await recordAuditEvent({
      actorUserId: input.actorUserId, action: "OTHER_SESSIONS_REVOKED", resourceType: "User", resourceId: userId,
      metadata: {
        reason: AccountSessionRevokeReason.PASSWORD_CHANGED, revokedCount: count,
        currentSessionPreserved: currentId !== null, generation,
      },
    }, tx);
  }
  return { generation, currentSessionPreserved: currentId !== null, revokedCount: count };
}

/**
 * Explicit local logout: marks only the owner's matching unrevoked session SIGNED_OUT, with its audit event in the same
 * transaction. Returns false when there was nothing to change (already terminal, unknown or another owner's).
 */
export async function revokeCurrentAccountSessionOnSignOut(
  userId: string,
  sessionHash: AccountSessionHash,
  now = new Date(),
): Promise<boolean> {
  return getPrisma().$transaction(async tx => {
    await lockAccountSessionOwner(tx, userId, "NO KEY UPDATE");
    const [revoked] = await tx.accountSession.updateManyAndReturn({
      where: { userId, sessionHash, hashVersion: 1, revokedAt: null },
      data: { revokedAt: now, revokeReason: AccountSessionRevokeReason.SIGNED_OUT },
      select: { id: true },
    });
    if (!revoked) return false;
    await recordAuditEvent({
      actorUserId: userId, action: "SESSION_REVOKED", resourceType: "AccountSession", resourceId: revoked.id,
      metadata: { reason: AccountSessionRevokeReason.SIGNED_OUT },
    }, tx);
    return true;
  });
}
