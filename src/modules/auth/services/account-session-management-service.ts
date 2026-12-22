import "server-only";
import type { AccountClient, AccountDevice, PrismaClient } from "@prisma/client";
import { z } from "zod";
import { getPrisma } from "@/lib/db/prisma";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import { ConflictError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";
import { reportUnexpectedError, toInfrastructureError } from "@/shared/errors/unexpected-error-report";
import { staleSessionCutoff } from "../domain/account-session-retention";
import type { ActorContext } from "../types/actor-context";
import {
  AccountSessionRevokeReason,
  allocateRevocationBoundaryInTransaction,
  assertAccountSessionAllowedInTransaction,
  confirmRevocationBoundaries,
  hasPendingRevocationBoundary,
  lockAccountSessionOwner,
} from "./account-session-registry";
import { getLiveExactSessionWithProviderLogout, type ProviderInvalidationOutcome } from "./exact-session-service";
import { requireVerifiedAccountSession } from "./verified-account-session";

export const ACCOUNT_SESSION_PAGE_SIZE = 20;

/**
 * Client-safe view of one observed session. Timestamps are DEMI observations, not provider facts: firstObservedAt is
 * when DEMI first saw the session (not necessarily its sign-in), lastObservedAt is throttled to five minutes and is
 * not online presence, and an unrevoked entry does not prove the provider session is still valid.
 */
export type AccountSessionSummary = {
  id: string;
  deviceType: AccountDevice;
  browserName: string;
  osName: string;
  clientType: AccountClient;
  firstObservedAt: string;
  lastObservedAt: string;
  isCurrent: boolean;
};

export type AccountSessionPage = {
  sessions: AccountSessionSummary[];
  nextCursor: string | null;
  /**
   * Sessions last observed before this instant belong to the "not used for a long time" group (ADR-0042). A list keeps
   * the value of its first page while it is extended, so a session cannot change group between pages. Display only.
   */
  staleBefore: string;
  /**
   * An account-wide sign-out still lacks its provider confirmation: not sent yet, in progress, refused, unanswered or
   * not recorded. DEMI already denies the signed-out sessions. Read from the pending boundaries on every request.
   */
  providerConfirmationPending: boolean;
};

export type RevokeAccountSessionResult = { status: "REVOKED" | "NOT_ACTIVE" | "CURRENT_SESSION" };

/**
 * Whether the account, not one operation, still has a sign-out without a recorded provider confirmation. UNKNOWN means
 * that this could not be read: it says nothing about the provider, and it must not be shown as success or as failure.
 */
export type AccountProviderConfirmation = "SETTLED" | "PENDING" | "UNKNOWN";

export type RevokeOtherAccountSessionsResult = {
  /** Registered sessions that this call moved to revoked; 0 when nothing was newly eligible. */
  revokedCount: number;
  /** The provider's answer to this operation only. Anything but CONFIRMED leaves its boundary pending. */
  providerInvalidation: ProviderInvalidationOutcome;
  /** Read after this operation settled, so it covers a failed write of its confirmation and every other operation. */
  accountProviderConfirmation: AccountProviderConfirmation;
};

/**
 * The verified session of this request is not the one the person was looking at when they confirmed: another account,
 * or a new sign-in of the same one. Nothing was changed. It says nothing about who the earlier session belonged to.
 */
export class AccountSessionChangedError extends ConflictError {
  constructor() {
    super("The current account session changed after the operation was confirmed");
    this.name = "AccountSessionChangedError";
  }
}

const sessionReference = z.string().uuid().transform(value => value.toLowerCase());

/**
 * Consistency condition only. `currentId` comes from the verified digest under the owner lock; the client's reference
 * never selects or authorizes a session, it can only make the operation stop before its first write.
 */
function assertConfirmedSession(currentId: string, expectedCurrentSessionId: string): void {
  if (currentId !== expectedCurrentSessionId) throw new AccountSessionChangedError();
}

type Database = Pick<PrismaClient, "$transaction" | "accountSession" | "accountSessionBoundary">;

export type AccountSessionManagementDependencies = {
  database?: Database;
  now?: () => Date;
  liveSession?: typeof getLiveExactSessionWithProviderLogout;
};

const summarySelect = {
  id: true, deviceType: true, browserName: true, osName: true, clientType: true, firstSeenAt: true, lastSeenAt: true,
} as const;

type SummaryRow = {
  id: string; deviceType: AccountDevice; browserName: string; osName: string; clientType: AccountClient;
  firstSeenAt: Date; lastSeenAt: Date;
};

function toSummary(row: SummaryRow, isCurrent: boolean): AccountSessionSummary {
  return {
    id: row.id, deviceType: row.deviceType, browserName: row.browserName, osName: row.osName, clientType: row.clientType,
    firstObservedAt: row.firstSeenAt.toISOString(), lastObservedAt: row.lastSeenAt.toISOString(), isCurrent,
  };
}

const listInputSchema = z.object({
  cursor: sessionReference.optional().catch(undefined),
  expectedCurrentSessionId: sessionReference.optional().catch(undefined),
}).strip();

/**
 * Lists the authenticated account's unrevoked observed sessions: the verified current session first on the first page,
 * then the others by latest observation (id breaks ties). Revoked history stays in the database and is not listed.
 * A cursor page continues the list of one current session, named by expectedCurrentSessionId. When the cursor is
 * unknown or foreign, or this request is another session, the answer is this session's own first page, so a caller
 * never continues a list that belongs to an earlier sign-in. Three bounded queries for a first page and four for a
 * cursor page, no per-row lookups. One order covers recent and stale sessions, so paging does not depend on the
 * stale cutoff: every recent session comes before the first stale one.
 */
export async function listMyAccountSessions(
  actor: ActorContext,
  input: unknown = {},
  dependencies: Pick<AccountSessionManagementDependencies, "database" | "now"> = {},
): Promise<AccountSessionPage> {
  const sessionHash = requireVerifiedAccountSession(actor);
  const { cursor, expectedCurrentSessionId } = listInputSchema.parse(input ?? {});
  const db = dependencies.database ?? getPrisma();
  const owned = { userId: actor.userId, hashVersion: 1, revokedAt: null };
  const staleBefore = staleSessionCutoff(dependencies.now?.() ?? new Date()).toISOString();
  try {
    const readCurrent = () => db.accountSession.findFirst({ where: { ...owned, sessionHash }, select: summarySelect });
    const readOthers = (after: { id: string; lastSeenAt: Date } | null) => db.accountSession.findMany({
      where: {
        ...owned,
        sessionHash: { not: sessionHash },
        ...(after ? { OR: [
          { lastSeenAt: { lt: after.lastSeenAt } },
          { lastSeenAt: after.lastSeenAt, id: { lt: after.id } },
        ] } : {}),
      },
      orderBy: [{ lastSeenAt: "desc" }, { id: "desc" }],
      take: ACCOUNT_SESSION_PAGE_SIZE + 1,
      select: summarySelect,
    });
    let anchor: { id: string; lastSeenAt: Date } | null = null;
    let current: SummaryRow | null;
    let others: SummaryRow[];
    let providerConfirmationPending: boolean;
    // A failed lookup fails the page: an unknown state must never look like a confirmed one.
    const readPending = () => hasPendingRevocationBoundary(db, actor.userId);
    if (cursor) {
      const [verified, found] = await Promise.all([
        readCurrent(),
        db.accountSession.findFirst({
          where: { ...owned, id: cursor, sessionHash: { not: sessionHash } },
          select: { id: true, lastSeenAt: true },
        }),
      ]);
      current = verified;
      anchor = verified && verified.id === expectedCurrentSessionId ? found : null;
      [others, providerConfirmationPending] = await Promise.all([readOthers(anchor), readPending()]);
    } else {
      [current, others, providerConfirmationPending] = await Promise.all([readCurrent(), readOthers(null), readPending()]);
    }
    // The current session was authorized moments ago; if it is gone now it was revoked concurrently.
    if (!current) throw new UnauthenticatedError();
    const page = others.slice(0, ACCOUNT_SESSION_PAGE_SIZE);
    return {
      sessions: [...(anchor ? [] : [toSummary(current, true)]), ...page.map(row => toSummary(row, false))],
      nextCursor: others.length > ACCOUNT_SESSION_PAGE_SIZE ? page[page.length - 1].id : null,
      staleBefore,
      providerConfirmationPending,
    };
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) throw error;
    throw toInfrastructureError("auth.listMyAccountSessions", error, "Account sessions could not be loaded");
  }
}

const revokeInputSchema = z.object({ accountSessionId: sessionReference, expectedCurrentSessionId: sessionReference }).strict();
const revokeOthersInputSchema = z.object({ expectedCurrentSessionId: sessionReference }).strict();

/**
 * Revokes one other session owned by the authenticated account. Unknown, foreign and already-revoked ids give the same
 * NOT_ACTIVE result, so the call reveals nothing about other accounts. The conditional update makes the terminal
 * transition happen once; the audit event commits with it. The original revokedAt and reason are never rewritten.
 * A confirmation made for another current session is refused before any write (AccountSessionChangedError).
 */
export async function revokeMyAccountSession(
  actor: ActorContext,
  input: unknown,
  dependencies: Pick<AccountSessionManagementDependencies, "database" | "now"> = {},
): Promise<RevokeAccountSessionResult> {
  const sessionHash = requireVerifiedAccountSession(actor);
  const parsed = revokeInputSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("Account session reference is invalid");
  const { accountSessionId: targetId, expectedCurrentSessionId } = parsed.data;
  const db = dependencies.database ?? getPrisma();
  try {
    return await db.$transaction(async tx => {
      await lockAccountSessionOwner(tx, actor.userId, "NO KEY UPDATE");
      const currentId = await assertAccountSessionAllowedInTransaction(tx, actor.userId, sessionHash, "HELD");
      assertConfirmedSession(currentId, expectedCurrentSessionId);
      if (currentId === targetId) return { status: "CURRENT_SESSION" as const };
      const now = dependencies.now?.() ?? new Date();
      const { count } = await tx.accountSession.updateMany({
        where: { id: targetId, userId: actor.userId, revokedAt: null },
        data: { revokedAt: now, revokeReason: AccountSessionRevokeReason.USER_REVOKED },
      });
      if (count !== 1) return { status: "NOT_ACTIVE" as const };
      await recordAuditEvent({
        actorUserId: actor.userId, action: "SESSION_REVOKED", resourceType: "AccountSession", resourceId: targetId,
        metadata: { reason: AccountSessionRevokeReason.USER_REVOKED },
      }, tx);
      return { status: "REVOKED" as const };
    });
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError || error instanceof AccountSessionChangedError) throw error;
    throw toInfrastructureError("auth.revokeMyAccountSession", error, "Account session could not be revoked");
  }
}

/**
 * Revokes every other session of the authenticated account and asks the provider to end them (ADR-0040).
 *
 * 1. Re-verify the exact current session (provider liveness and registry) and bind it to the ordinary actor.
 * 2. One transaction under the owner lock: recheck the current session, refuse a confirmation made for another one
 *    (AccountSessionChangedError, before any write or provider call), revoke every other registered session,
 *    allocate the next owner generation with a pending boundary, and audit only when rows were newly revoked.
 * 3. After commit, outside any lock: one provider `others` logout with the verified JWT.
 * 4. Only CONFIRMED closes boundaries, and only up to this operation's generation. FAILED or UNCONFIRMED keeps them
 *    pending and is audited; local denial is unaffected and a repeat call is a new operation with a new generation.
 * 5. Read the account's pending state. Concurrent operations settle in any order, so the outcome of this one does not
 *    tell it: a newer one may still be pending, or may already have confirmed this generation.
 *
 * Provider limitation: `others` ends every session except the caller's at the moment it runs, including a password
 * login that completed after step 2. Nothing is retried automatically, so that can only happen within this request.
 */
export async function revokeAllOtherMyAccountSessions(
  actor: ActorContext,
  input: unknown,
  dependencies: AccountSessionManagementDependencies = {},
): Promise<RevokeOtherAccountSessionsResult> {
  const sessionHash = requireVerifiedAccountSession(actor);
  const parsed = revokeOthersInputSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("Account session reference is invalid");
  const { expectedCurrentSessionId } = parsed.data;
  const live = await (dependencies.liveSession ?? getLiveExactSessionWithProviderLogout)();
  if (live.userId !== actor.userId || live.sessionHash !== sessionHash) throw new UnauthenticatedError();
  const db = dependencies.database ?? getPrisma();
  const clock = (): Date => dependencies.now?.() ?? new Date();
  let local: { revokedCount: number; generation: number };
  try {
    local = await db.$transaction(async tx => {
      await lockAccountSessionOwner(tx, actor.userId, "NO KEY UPDATE");
      const currentId = await assertAccountSessionAllowedInTransaction(tx, actor.userId, sessionHash, "HELD");
      assertConfirmedSession(currentId, expectedCurrentSessionId);
      const now = clock();
      const { count } = await tx.accountSession.updateMany({
        where: { userId: actor.userId, revokedAt: null, id: { not: currentId } },
        data: { revokedAt: now, revokeReason: AccountSessionRevokeReason.OTHER_SESSIONS_REVOKED },
      });
      const generation = await allocateRevocationBoundaryInTransaction(tx, actor.userId, now);
      if (count > 0) {
        await recordAuditEvent({
          actorUserId: actor.userId, action: "OTHER_SESSIONS_REVOKED", resourceType: "AccountSession", resourceId: currentId,
          metadata: { reason: AccountSessionRevokeReason.OTHER_SESSIONS_REVOKED, revokedCount: count, currentSessionPreserved: true, generation },
        }, tx);
      }
      return { revokedCount: count, generation };
    });
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError || error instanceof AccountSessionChangedError) throw error;
    throw toInfrastructureError("auth.revokeAllOtherMyAccountSessions", error, "Account sessions could not be revoked");
  }

  const providerInvalidation = await live.signOutProviderSessions("others");
  await settleProviderInvalidation(db, actor.userId, local.generation, providerInvalidation, "OTHERS", local.revokedCount, clock);
  return {
    revokedCount: local.revokedCount, providerInvalidation,
    accountProviderConfirmation: await readAccountProviderConfirmation(db, actor.userId),
  };
}

/** Never throws: the revocation is committed, so a failed read must not look like a failed operation. */
async function readAccountProviderConfirmation(
  db: Pick<PrismaClient, "accountSessionBoundary">,
  userId: string,
): Promise<AccountProviderConfirmation> {
  try {
    return await hasPendingRevocationBoundary(db, userId) ? "PENDING" : "SETTLED";
  } catch (error: unknown) {
    reportUnexpectedError("auth.account-session.provider-state", error);
    return "UNKNOWN";
  }
}

/** Confirms boundaries up to `generation` on CONFIRMED; otherwise records a sanitized failure. Never throws. */
export async function settleProviderInvalidation(
  db: Pick<PrismaClient, "accountSessionBoundary">,
  userId: string,
  generation: number,
  outcome: ProviderInvalidationOutcome,
  scope: "OTHERS" | "GLOBAL",
  revokedCount: number,
  clock: () => Date = () => new Date(),
): Promise<void> {
  if (outcome === "CONFIRMED") {
    try {
      await confirmRevocationBoundaries(db, userId, generation, clock());
    } catch {
      // Fail safe: the boundary stays pending, so unseen sessions keep being denied until a later confirmation.
      reportUnexpectedError("auth.account-session.boundary", new Error("Provider confirmation could not be recorded"));
    }
    return;
  }
  try {
    await recordAuditEvent({
      actorUserId: userId, action: "SESSION_PROVIDER_INVALIDATION_FAILED", resourceType: "User",
      resourceId: userId, metadata: { scope, outcome, revokedCount, generation },
    });
  } catch {
    reportUnexpectedError("auth.account-session.provider-audit", new Error("Provider failure audit could not be stored"));
  }
}
