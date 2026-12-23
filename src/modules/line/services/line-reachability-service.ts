import "server-only";

import { LineProviderCleanupState, LineReachability, type Prisma, type PrismaClient } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";

import { nextReachabilityObservation } from "../domain/line-projection";

export type ReachabilityEventState = Exclude<LineReachability, "UNKNOWN">;

/**
 * Must run inside an active transaction: the row locks below last only until it ends. The type cannot enforce this,
 * because a root PrismaClient is structurally assignable to TransactionClient. Locks are taken in ascending binding id,
 * the order every LINE account workflow uses. Under Serializable, locking a binding that changed after this snapshot
 * aborts the attempt for a retry; the conditional update rejects a stale decision at any isolation level.
 */
export async function applyLineReachabilityObservation(
  transaction: Prisma.TransactionClient,
  lineUserId: string,
  state: ReachabilityEventState,
  observedAt: Date,
): Promise<readonly string[]> {
  const bindings = await transaction.lineAccountBinding.findMany({
    where: { lineUserId },
    orderBy: { id: "asc" },
    select: { id: true, lifecycleVersion: true, reachability: true, reachabilityObservedAt: true, unlinkedAt: true },
  });
  const changed: string[] = [];
  for (const binding of bindings) {
    await transaction.$queryRaw`SELECT "id" FROM "LineAccountBinding" WHERE "id" = ${binding.id}::uuid FOR UPDATE`;
    const decision = nextReachabilityObservation(
      { state: binding.reachability, observedAt: binding.reachabilityObservedAt },
      { state, observedAt },
    );
    if (decision === "IGNORE") continue;
    const updated = await transaction.lineAccountBinding.updateMany({
      where: {
        id: binding.id,
        lifecycleVersion: binding.lifecycleVersion,
        reachabilityObservedAt: binding.reachabilityObservedAt,
      },
      data: {
        reachability: decision === "CONFLICT" ? LineReachability.UNKNOWN : state,
        reachabilityObservedAt: observedAt,
        ...(state === LineReachability.FRIEND && binding.unlinkedAt
          ? { providerCleanupLastAttemptAt: null }
          : {}),
      },
    });
    if (updated.count) changed.push(binding.id);
  }
  return changed;
}

export async function recordLineFriendshipObservation(
  bindingId: string,
  lifecycleVersion: number,
  state: ReachabilityEventState,
  observedAt = new Date(),
  database: PrismaClient = getPrisma(),
  allowUnlinkedCleanup = false,
): Promise<boolean> {
  return database.$transaction(async (transaction) => {
    await transaction.$queryRaw`SELECT "id" FROM "LineAccountBinding" WHERE "id" = ${bindingId}::uuid FOR UPDATE`;
    const binding = await transaction.lineAccountBinding.findUnique({
      where: { id: bindingId },
      select: { lifecycleVersion: true, reachability: true, reachabilityObservedAt: true, unlinkedAt: true, lineUserId: true, providerCleanupState: true },
    });
    if (!binding || binding.lifecycleVersion !== lifecycleVersion) return false;
    if (binding.unlinkedAt && (!allowUnlinkedCleanup || !binding.lineUserId ||
      !binding.providerCleanupState || binding.providerCleanupState === LineProviderCleanupState.CONFIRMED_CLEAN)) return false;
    const decision = nextReachabilityObservation(
      { state: binding.reachability, observedAt: binding.reachabilityObservedAt },
      { state, observedAt },
    );
    if (decision === "IGNORE") return true;
    await transaction.lineAccountBinding.update({
      where: { id: bindingId },
      data: {
        reachability: decision === "CONFLICT" ? LineReachability.UNKNOWN : state,
        reachabilityObservedAt: observedAt,
        ...(decision !== "CONFLICT" && state === LineReachability.FRIEND && binding.unlinkedAt
          ? { providerCleanupLastAttemptAt: null }
          : {}),
      },
    });
    return true;
  });
}

export function isLinePushReachabilityEligible(state: LineReachability): boolean {
  return state === LineReachability.FRIEND;
}
