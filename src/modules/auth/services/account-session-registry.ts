import "server-only";
import type { Prisma, PrismaClient } from "@prisma/client";
import { getPrisma } from "@/lib/db/prisma";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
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
} as const;
export type AccountSessionRevokeReason = (typeof AccountSessionRevokeReason)[keyof typeof AccountSessionRevokeReason];

/** ALLOWED binds the session to the request. REVOKED and CONFLICT are authentication rejections. */
export type AccountSessionDecision = "ALLOWED" | "REVOKED" | "CONFLICT";

type RegistryRow = { userId: string; revokedAt: Date | null; lastSeenAt: Date; hashVersion: number };

/**
 * Lock order for every registry write and sensitive recheck: the owning User row first, then its sessions.
 * Enrollment and revocation take NO KEY UPDATE; sensitive rechecks take SHARE, so they queue behind a
 * revocation that is already running and a later revocation waits for them (ADR-0040).
 */
export async function lockAccountSessionOwner(
  tx: Prisma.TransactionClient,
  userId: string,
  mode: "SHARE" | "NO KEY UPDATE",
): Promise<void> {
  const rows = mode === "SHARE"
    ? await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR SHARE`
    : await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR NO KEY UPDATE`;
  if (rows.length !== 1) throw new UnauthenticatedError();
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
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "AccountSession"
    WHERE "sessionHash" = ${sessionHash} AND "userId" = ${userId}::uuid AND "hashVersion" = 1 AND "revokedAt" IS NULL
    FOR SHARE`;
  if (rows.length !== 1) throw new UnauthenticatedError();
  return rows[0].id;
}

async function hasPendingBoundary(tx: Prisma.TransactionClient, userId: string): Promise<boolean> {
  return (await tx.accountSessionBoundary.findFirst({
    where: { userId, providerConfirmedAt: null },
    select: { id: true },
  })) !== null;
}

/** Inserts the first observation under the owner lock. Returns null when a concurrent insert won. */
async function enroll(
  userId: string,
  sessionHash: AccountSessionHash,
  source: "LOGIN" | "REQUEST",
  userAgent: string | null,
  now: Date,
): Promise<"ALLOWED" | "REVOKED" | null> {
  const device = accountDevice(userAgent);
  return getPrisma().$transaction(async tx => {
    await lockAccountSessionOwner(tx, userId, "NO KEY UPDATE");
    // A pending boundary means some session that existed before it may still be valid at the provider. An unseen
    // session can only prove it is newer by arriving through password login, so ordinary requests are denied.
    const denied = source === "REQUEST" && await hasPendingBoundary(tx, userId);
    const [inserted] = await tx.accountSession.createManyAndReturn({
      data: [{
        userId, sessionHash, ...device, firstSeenAt: now, lastSeenAt: now,
        ...(denied ? { revokedAt: now, revokeReason: AccountSessionRevokeReason.OTHER_SESSIONS_REVOKED } : {}),
      }],
      skipDuplicates: true,
      select: { id: true },
    });
    if (!inserted) return null;
    await recordAuditEvent(denied ? {
      actorUserId: userId, action: "SESSION_REVOKED", resourceType: "AccountSession", resourceId: inserted.id,
      metadata: { reason: AccountSessionRevokeReason.OTHER_SESSIONS_REVOKED, source: "ENROLLMENT_BOUNDARY" },
    } : {
      actorUserId: userId, action: "SESSION_REGISTERED", resourceType: "AccountSession",
      resourceId: inserted.id, metadata: { source },
    }, tx);
    return denied ? "REVOKED" : "ALLOWED";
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
      const enrolled = await enroll(userId, sessionHash, source, userAgent, now);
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

/** Marks every unrevoked session of the owner terminal inside the caller's transaction (credential replacement). */
export async function revokeAllAccountSessionsInTransaction(
  tx: Prisma.TransactionClient,
  userId: string,
  reason: AccountSessionRevokeReason,
  now: Date,
): Promise<number> {
  await lockAccountSessionOwner(tx, userId, "NO KEY UPDATE");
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

/**
 * After a confirmed self-service password change: revoke every other registered session of the owner and keep the
 * verified current one. When the provider did not confirm its `others` logout, a pending boundary also denies sessions
 * DEMI has never seen. Returns true once that commits. Returns false, changing nothing, when the current session cannot
 * be identified or the registry is unavailable, so the caller never reports other devices as signed out.
 */
export async function reconcileAccountSessionsAfterPasswordChange(input: {
  database?: Pick<PrismaClient, "$transaction">;
  userId: string;
  currentSessionHash: AccountSessionHash | null;
  otherProviderSessionsRevoked: boolean;
  now: Date;
}): Promise<boolean> {
  const { userId, currentSessionHash, now } = input;
  if (!currentSessionHash) {
    reportUnexpectedError("auth.account-session.password-change", new Error("Current session is not verified"));
    return false;
  }
  try {
    return await (input.database ?? getPrisma()).$transaction(async tx => {
      await lockAccountSessionOwner(tx, userId, "NO KEY UPDATE");
      const { count } = await tx.accountSession.updateMany({
        where: { userId, revokedAt: null, sessionHash: { not: currentSessionHash } },
        data: { revokedAt: now, revokeReason: AccountSessionRevokeReason.PASSWORD_CHANGED },
      });
      if (!input.otherProviderSessionsRevoked) {
        await tx.accountSessionBoundary.create({ data: { userId, createdAt: now }, select: { id: true } });
      }
      if (count > 0) {
        await recordAuditEvent({
          actorUserId: userId, action: "OTHER_SESSIONS_REVOKED", resourceType: "User", resourceId: userId,
          metadata: { reason: AccountSessionRevokeReason.PASSWORD_CHANGED, revokedCount: count, currentSessionPreserved: true },
        }, tx);
      }
      return true;
    });
  } catch {
    reportUnexpectedError("auth.account-session.password-change", new Error("Session registry could not be reconciled"));
    return false;
  }
}
