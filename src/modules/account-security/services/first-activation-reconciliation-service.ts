import "server-only";

import {
  PatientActivationPurpose,
  Prisma,
  UserStatus,
  WorkforceActivationOperationState,
  WorkforceActivationPurpose,
  type PrismaClient,
} from "@prisma/client";
import { z } from "zod";

import { getPrisma } from "@/lib/db/prisma";
import { runSerializableTransaction } from "@/lib/db/serializable-transaction";
import { isTransactionConflictError } from "@/lib/db/transaction-error";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import { createProviderLoginAlias } from "@/modules/auth/services/provider-login-alias";
import { assertRequiredActorSessionInTransaction } from "@/modules/auth/services/verified-account-session";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { assertPlatformAdminInDatabase } from "@/modules/hospital-governance/services/hospital-governance-service";
import { lockFirstCredentialOperation } from "@/modules/identity/services/first-credential-serialization";
import { ApplicationError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/shared/errors/application-error";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

import {
  deleteReplacedProviderIdentity,
  findProviderIdentityByLoginAlias,
  providerIdentityExists,
} from "../adapters/supabase-account-security-provider";
import {
  firstActivationReconcilableUserWhere,
  firstActivationRows,
  firstActivationSettlesAt,
  firstActivationStateSelect,
  isFirstActivationStuck,
  isHeldFirstActivation,
  isStuckFirstActivationRow,
  stuckFirstActivationWhere,
  stuckPatientActivationWhere,
  stuckProviderMappingWhere,
  stuckWorkforceActivationWhere,
  type FirstActivationRow,
  type FirstActivationState,
} from "../policies/stuck-first-activation-policy";

export type FirstActivationReconciliationDependencies = {
  database?: PrismaClient;
  now?: () => Date;
  findProviderIdentityByLoginAlias?: (providerLoginAlias: string) => Promise<{ authSubject: string } | null>;
  providerIdentityExists?: (authSubject: string) => Promise<boolean>;
  deleteProviderIdentity?: (authSubject: string) => Promise<void>;
};

/** The person may still be setting the password; nothing was changed. */
export class FirstActivationNotSettledError extends ConflictError {
  constructor(readonly retryAt: Date) {
    super("The first activation is still inside its settlement window");
    this.name = "FirstActivationNotSettledError";
  }
}

/** The provider and DEMI disagree in a way that no automatic release covers; the account stays closed. */
export class FirstActivationUnresolvedError extends ConflictError {
  constructor() {
    super("The provider state does not match a releasable first activation");
    this.name = "FirstActivationUnresolvedError";
  }
}

export const STUCK_FIRST_ACTIVATION_LIST_LIMIT = 50;

export type StuckFirstActivationKind = "STAFF" | "OSM" | "PATIENT" | "CHILD_OWNER" | "PARENT_OWNER" | "SELF_REGISTRATION";

export type StuckFirstActivation = {
  userId: string;
  displayName: string;
  hospitalName: string | null;
  kind: StuckFirstActivationKind;
  since: Date;
};

function kindOf(activation: FirstActivationRow): StuckFirstActivationKind {
  if (activation.storage === "PATIENT") {
    return activation.row.purpose === PatientActivationPurpose.SELF_REGISTRATION ? "SELF_REGISTRATION" : "PATIENT";
  }
  switch (activation.row.purpose) {
    case WorkforceActivationPurpose.SELF_REGISTRATION: return "SELF_REGISTRATION";
    case WorkforceActivationPurpose.CHILD_OWNER_ONBOARDING: return "CHILD_OWNER";
    case WorkforceActivationPurpose.PARENT_OWNER_ONBOARDING: return "PARENT_OWNER";
    default: return activation.row.relationshipKind === "OSM" ? "OSM" : "STAFF";
  }
}

const startedAt = ({ row }: FirstActivationRow): Date => row.claimedAt ?? row.reconciliationRequiredAt ?? row.createdAt;

function toListRow(
  user: FirstActivationState & { person: { givenName: string | null; familyName: string | null } },
  now: Date,
): StuckFirstActivation | null {
  if (!isFirstActivationStuck(user, now)) return null;
  const rows = firstActivationRows(user);
  const [oldestStuck] = rows.filter((activation) => isStuckFirstActivationRow(activation, now))
    .sort((left, right) => startedAt(left).getTime() - startedAt(right).getTime());
  const [newest] = rows.sort((left, right) => right.row.createdAt.getTime() - left.row.createdAt.getTime());
  const activation = oldestStuck ?? newest;
  if (!activation) return null;
  const kind = kindOf(activation);
  return {
    userId: user.id,
    displayName: `${user.person.givenName ?? ""} ${user.person.familyName ?? ""}`.trim() || "ไม่พบชื่อผู้ใช้",
    hospitalName: kind === "SELF_REGISTRATION" ? null : activation.row.hospital?.name ?? null,
    kind,
    // Without a claim, the last change of the User is when the provider identity was mapped.
    since: oldestStuck ? startedAt(oldestStuck) : user.updatedAt,
  };
}

/** Oldest first. Each source is read oldest first up to the limit, so their merge contains the oldest Users overall. */
export async function listStuckFirstActivations(
  actor: ActorContext | null | undefined,
  dependencies: Pick<FirstActivationReconciliationDependencies, "database" | "now"> = {},
): Promise<{ items: StuckFirstActivation[]; hasMore: boolean }> {
  if (!actor?.userId) throw new ForbiddenError();
  const database = dependencies.database ?? getPrisma();
  const now = dependencies.now?.() ?? new Date();
  const user = firstActivationReconcilableUserWhere;
  const take = STUCK_FIRST_ACTIVATION_LIST_LIMIT + 1;

  try {
    return await database.$transaction(async (transaction) => {
      await assertPlatformAdminInDatabase(transaction, actor.userId);
      const [workforce, patients, patientsWithoutClaim, mapped, total] = await Promise.all([
        transaction.workforceActivation.findMany({
          where: { ...stuckWorkforceActivationWhere(now), user }, orderBy: { claimedAt: "asc" }, take, select: { userId: true },
        }),
        transaction.patientActivation.findMany({
          where: { AND: [stuckPatientActivationWhere(now), { claimedAt: { not: null } }], user },
          orderBy: { claimedAt: "asc" }, take, select: { userId: true },
        }),
        transaction.patientActivation.findMany({
          where: { AND: [stuckPatientActivationWhere(now), { claimedAt: null }], user },
          orderBy: { reconciliationRequiredAt: "asc" }, take, select: { userId: true },
        }),
        transaction.user.findMany({
          where: {
            AND: [
              user, stuckProviderMappingWhere(now),
              { workforceActivations: { none: stuckWorkforceActivationWhere(now) } },
              { patientActivations: { none: stuckPatientActivationWhere(now) } },
            ],
          },
          orderBy: { updatedAt: "asc" }, take, select: { id: true },
        }),
        transaction.user.count({ where: stuckFirstActivationWhere(now) }),
      ]);
      const userIds = new Set([
        ...[...workforce, ...patients, ...patientsWithoutClaim].map(({ userId }) => userId),
        ...mapped.map(({ id }) => id),
      ]);
      const users = await transaction.user.findMany({
        where: { id: { in: [...userIds] } },
        select: { ...firstActivationStateSelect, person: { select: { givenName: true, familyName: true } } },
      });
      const items = users
        .flatMap((candidate) => toListRow(candidate, now) ?? [])
        .sort((left, right) => left.since.getTime() - right.since.getTime() || left.userId.localeCompare(right.userId))
        .slice(0, STUCK_FIRST_ACTIVATION_LIST_LIMIT);
      return { items, hasMore: total > items.length };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    throw toInfrastructureError("account-security.listStuckFirstActivations", error, "Stuck first activations could not be loaded");
  }
}

type FencedRow = {
  storage: FirstActivationRow["storage"];
  id: string;
  claimedAt: Date | null;
  previousState: string;
};

/** What the ADMIN decided on. Everything after the provider calls must still match it. */
type Fence = { userId: string; authSubject: string | null; rows: readonly FencedRow[] };

type Outcome = "RELEASED" | "PROVIDER_UNCONFIRMED" | "UNRESOLVED";

function stateNameOf(activation: FirstActivationRow): string {
  if (activation.storage === "WORKFORCE") return activation.row.operationState;
  if (activation.row.reconciliationRequiredAt) return "RECONCILIATION_REQUIRED";
  return activation.row.providerStartedAt ? "PROVIDER_STARTED" : "CLAIMED";
}

async function loadAuthorizedState(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  userId: string,
): Promise<FirstActivationState | null> {
  await assertRequiredActorSessionInTransaction(transaction, actor);
  await assertPlatformAdminInDatabase(transaction, actor.userId);
  await lockFirstCredentialOperation(transaction, userId);
  return transaction.user.findUnique({ where: { id: userId }, select: firstActivationStateSelect });
}

function changedDuringReconciliation(): ConflictError {
  return new ConflictError("The first activation changed during reconciliation");
}

function assertChangedOne(result: { count: number }): void {
  if (result.count !== 1) throw changedDuringReconciliation();
}

async function markHeldActivation(
  transaction: Prisma.TransactionClient,
  activation: FirstActivationRow,
  input: { actorUserId: string; userId: string; now: Date },
): Promise<void> {
  const { row } = activation;
  if (row.reconciliationRequiredAt) return;
  const where = { id: row.id, claimedAt: row.claimedAt, usedAt: null, reconciliationRequiredAt: null };

  if (activation.storage === "WORKFORCE") {
    assertChangedOne(await transaction.workforceActivation.updateMany({
      where,
      data: { reconciliationRequiredAt: input.now, operationState: WorkforceActivationOperationState.RECONCILIATION_REQUIRED },
    }));
    await recordAuditEvent({
      actorUserId: input.actorUserId, action: "workforce_activation.reconciliation_required",
      resourceType: "WorkforceActivation", resourceId: row.id, metadata: { targetUserId: input.userId },
    }, transaction);
    return;
  }

  assertChangedOne(await transaction.patientActivation.updateMany({
    where, data: { reconciliationRequiredAt: input.now, claimExpiresAt: null },
  }));
  await recordAuditEvent({
    actorUserId: input.actorUserId, action: "patient_activation.reconciliation_required",
    resourceType: "PatientActivation", resourceId: row.id,
    metadata: { hospitalId: activation.row.hospitalId, reason: "admin_reconciliation" },
  }, transaction);
}

/** Step 1. After the commit no late request can finalize, because finalization refuses a marked activation. */
async function fenceFirstActivation(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  userId: string,
  now: Date,
): Promise<Fence | "UNRESOLVED"> {
  const state = await loadAuthorizedState(transaction, actor, userId);
  if (!state || !isFirstActivationStuck(state, now)) throw new NotFoundError("The first activation is not stuck");
  const settlesAt = firstActivationSettlesAt(state, now);
  if (settlesAt) throw new FirstActivationNotSettledError(settlesAt);

  const rows = firstActivationRows(state);
  if (rows.some(({ row }) => row.usedAt !== null)) return "UNRESOLVED";
  const held = rows.filter(isHeldFirstActivation);
  for (const activation of held) await markHeldActivation(transaction, activation, { actorUserId: actor.userId, userId, now });
  return {
    userId,
    authSubject: state.authSubject,
    rows: held.map((activation) => ({
      storage: activation.storage, id: activation.row.id, claimedAt: activation.row.claimedAt, previousState: stateNameOf(activation),
    })),
  };
}

/** The same attempt is still the one that is held: not released, claimed again, completed or mapped to another subject. */
async function assertFenceHolds(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  fence: Fence,
  now: Date,
): Promise<FirstActivationState> {
  const state = await loadAuthorizedState(transaction, actor, fence.userId);
  if (!state || !isFirstActivationStuck(state, now)) throw new NotFoundError("The first activation is not stuck");
  const rows = firstActivationRows(state);
  const held = rows.filter(isHeldFirstActivation);
  const fenced = new Map(fence.rows.map((row) => [row.id, row]));
  if (
    (state.authSubject !== null && state.authSubject !== fence.authSubject) ||
    rows.some(({ row }) => row.usedAt !== null) ||
    held.length !== fenced.size ||
    !held.every(({ row }) => row.reconciliationRequiredAt !== null && fenced.has(row.id) &&
      fenced.get(row.id)?.claimedAt?.getTime() === row.claimedAt?.getTime())
  ) throw changedDuringReconciliation();
  return state;
}

/** Step 2. The identity the failed attempt may have left behind; `null` when the provider has none. */
async function probeProvider(
  fence: Fence,
  dependencies: FirstActivationReconciliationDependencies,
): Promise<{ authSubject: string; present: boolean } | null | "UNRESOLVED"> {
  const findByAlias = dependencies.findProviderIdentityByLoginAlias ?? findProviderIdentityByLoginAlias;
  const exists = dependencies.providerIdentityExists ?? providerIdentityExists;
  const aliased = await findByAlias(createProviderLoginAlias(fence.userId));
  if (fence.authSubject === null) return aliased ? { authSubject: aliased.authSubject, present: true } : null;
  if (aliased && aliased.authSubject !== fence.authSubject) return "UNRESOLVED";
  return { authSubject: fence.authSubject, present: await exists(fence.authSubject) };
}

/** Step 3. Only a confirmed absence lets the fixed login alias be used again. */
async function deleteAndConfirmAbsent(
  authSubject: string,
  dependencies: FirstActivationReconciliationDependencies,
): Promise<void> {
  await (dependencies.deleteProviderIdentity ?? deleteReplacedProviderIdentity)(authSubject);
  if (await (dependencies.providerIdentityExists ?? providerIdentityExists)(authSubject)) {
    throw new Error("The provider identity is still present after its deletion");
  }
}

/** Step 4. Everything that would block a new link is cleared, and every older link is closed. */
async function releaseFirstActivation(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  fence: Fence,
  input: { now: Date; providerIdentityDeleted: boolean },
): Promise<void> {
  const state = await assertFenceHolds(transaction, actor, fence, input.now);
  const { now } = input;

  if (state.authSubject !== null) {
    assertChangedOne(await transaction.user.updateMany({
      where: { id: fence.userId, status: UserStatus.PROVISIONED, authSubject: state.authSubject },
      data: { authSubject: null },
    }));
  }

  const fenced = new Map(fence.rows.map((row) => [row.id, row]));
  for (const activation of firstActivationRows(state)) {
    const { row, storage } = activation;
    const heldRow = fenced.get(row.id);
    if (!heldRow) {
      if (row.revokedAt === null) await revokeOpenActivation(transaction, activation, actor.userId, now);
      continue;
    }
    const where = { id: row.id, claimedAt: row.claimedAt, usedAt: null, reconciliationRequiredAt: row.reconciliationRequiredAt };
    const released = { revokedAt: row.revokedAt ?? now, claimedAt: null, reconciliationRequiredAt: null };
    assertChangedOne(storage === "WORKFORCE"
      ? await transaction.workforceActivation.updateMany({
          where, data: { ...released, operationState: WorkforceActivationOperationState.NOT_STARTED },
        })
      : await transaction.patientActivation.updateMany({
          where, data: { ...released, claimExpiresAt: null, providerStartedAt: null },
        }));
    await recordReconciliation(transaction, actor, "RELEASED", {
      resourceType: storage === "WORKFORCE" ? "WorkforceActivation" : "PatientActivation", resourceId: row.id,
      previousState: heldRow.previousState, previousClaimedAt: heldRow.claimedAt, providerIdentityDeleted: input.providerIdentityDeleted,
    });
  }

  if (fence.rows.length === 0) {
    await recordReconciliation(transaction, actor, "RELEASED", {
      resourceType: "User", resourceId: fence.userId,
      previousState: "PROVIDER_MAPPED", previousClaimedAt: null, providerIdentityDeleted: input.providerIdentityDeleted,
    });
  }
}

/** A link nobody used yet. The ADMIN is told that every earlier link is closed, so it may not stay open. */
async function revokeOpenActivation(
  transaction: Prisma.TransactionClient,
  { storage, row }: FirstActivationRow,
  actorUserId: string,
  now: Date,
): Promise<void> {
  const where = { id: row.id, claimedAt: null, usedAt: null, revokedAt: null, reconciliationRequiredAt: null };
  assertChangedOne(storage === "WORKFORCE"
    ? await transaction.workforceActivation.updateMany({ where, data: { revokedAt: now } })
    : await transaction.patientActivation.updateMany({ where, data: { revokedAt: now } }));
  await recordAuditEvent({
    actorUserId,
    action: storage === "WORKFORCE" ? "workforce_activation.revoked" : "patient_activation.revoked",
    resourceType: storage === "WORKFORCE" ? "WorkforceActivation" : "PatientActivation",
    resourceId: row.id,
    metadata: { source: "first_activation_reconciliation" },
  }, transaction);
}

async function recordReconciliation(
  database: PrismaClient | Prisma.TransactionClient,
  actor: ActorContext,
  outcome: Outcome,
  input: {
    resourceType: "WorkforceActivation" | "PatientActivation" | "User";
    resourceId: string;
    previousState: string | null;
    previousClaimedAt: Date | null;
    providerIdentityDeleted: boolean;
  },
): Promise<void> {
  await recordAuditEvent({
    actorUserId: actor.userId,
    action: "first_activation.reconciled",
    resourceType: input.resourceType,
    resourceId: input.resourceId,
    metadata: {
      outcome,
      previousState: input.previousState,
      previousClaimedAt: input.previousClaimedAt?.toISOString() ?? null,
      providerIdentityDeleted: input.providerIdentityDeleted,
    },
  }, database);
}

/**
 * ADR-0044: releases a stuck first activation. The provider identity of the failed attempt is confirmed absent, then
 * the old links are closed and the User is a clean `PROVISIONED` account again, so the normal flows can issue a new
 * link. It never activates the account and grants nothing. Every failure leaves the account closed and listed, and
 * running it again is safe.
 */
export async function reconcileFirstActivation(
  actor: ActorContext | null | undefined,
  input: { userId: string },
  dependencies: FirstActivationReconciliationDependencies = {},
): Promise<{ outcome: "RELEASED" }> {
  if (!actor?.userId) throw new ForbiddenError();
  const parsedUserId = z.uuid().safeParse(input.userId);
  if (!parsedUserId.success) throw new ValidationError("First activation reconciliation data is invalid");
  const userId = parsedUserId.data;
  const database = dependencies.database ?? getPrisma();
  const currentTime = (): Date => dependencies.now?.() ?? new Date();
  const recordFailure = (outcome: Outcome, fence: Fence | null, providerIdentityDeleted = false): Promise<void> =>
    recordReconciliation(database, actor, outcome, {
      resourceType: "User", resourceId: userId, previousState: fence?.rows[0]?.previousState ?? null,
      previousClaimedAt: fence?.rows[0]?.claimedAt ?? null, providerIdentityDeleted,
    });

  try {
    const fence = await runSerializableTransaction(database, (transaction) =>
      fenceFirstActivation(transaction, actor, userId, currentTime()));
    if (fence === "UNRESOLVED") {
      await recordFailure("UNRESOLVED", null);
      throw new FirstActivationUnresolvedError();
    }

    const target = await probeProvider(fence, dependencies).catch(async (error: unknown) => {
      await recordFailure("PROVIDER_UNCONFIRMED", fence);
      throw toInfrastructureError("account-security.reconcileFirstActivation", error, "The provider outcome could not be confirmed");
    });

    // The probe may have been slow. While the fence still holds, no newer attempt exists, so the subject that was found
    // belongs to the failed one; a later attempt gets another subject and cannot be deleted by mistake.
    const deletable = target !== "UNRESOLVED" && await runSerializableTransaction(database, async (transaction) => {
      await assertFenceHolds(transaction, actor, fence, currentTime());
      return target === null || await transaction.user.findFirst({
        where: { authSubject: target.authSubject, id: { not: userId } }, select: { id: true },
      }) === null;
    });
    if (target === "UNRESOLVED" || !deletable) {
      await recordFailure("UNRESOLVED", fence);
      throw new FirstActivationUnresolvedError();
    }

    if (target?.present) {
      await deleteAndConfirmAbsent(target.authSubject, dependencies).catch(async (error: unknown) => {
        await recordFailure("PROVIDER_UNCONFIRMED", fence);
        throw toInfrastructureError("account-security.reconcileFirstActivation", error, "The provider deletion could not be confirmed");
      });
    }

    await runSerializableTransaction(database, (transaction) =>
      releaseFirstActivation(transaction, actor, fence, { now: currentTime(), providerIdentityDeleted: target?.present ?? false }));
    return { outcome: "RELEASED" };
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    if (isTransactionConflictError(error)) throw changedDuringReconciliation();
    throw toInfrastructureError("account-security.reconcileFirstActivation", error, "The first activation could not be reconciled");
  }
}
