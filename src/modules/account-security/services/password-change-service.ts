import "server-only";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { WorkforceActivationOperationState, type Prisma, type PrismaClient } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { runSerializableTransaction } from "@/lib/db/serializable-transaction";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import type { AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import {
  reconcileAccountSessionsAfterPasswordChangeInTransaction,
  type PasswordChangeSessionReconciliation,
} from "@/modules/auth/services/account-session-registry";
import { settleProviderInvalidation } from "@/modules/auth/services/account-session-management-service";
import {
  getLiveExactSessionWithProviderLogout,
  type ProviderInvalidationOutcome,
} from "@/modules/auth/services/exact-session-service";
import { verifiedAccountSessionOf } from "@/modules/auth/services/verified-account-session";
import type { AuditEventInput } from "@/modules/audit/schemas/audit-schemas";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { createAuthAttemptThrottle, type AuthAttemptThrottle } from "@/modules/auth/services/auth-attempt-throttle-service";
import {
  PASSWORD_CHANGE_SETTLEMENT_WINDOW_MS,
  unreconciledAccountRecoveryWhere,
  unreconciledLinePasswordRecoveryWhere,
  unreconciledWorkforceResetWhere,
} from "@/modules/auth/services/credential-recovery-state";
import { lockCredentialOperation } from "@/modules/identity/services/first-credential-serialization";
import { notifyPasswordChangeLineBindings } from "./password-change-notification";
import { ConflictError, ForbiddenError, InfrastructureError, NotFoundError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";

import { authenticatedPasswordChangeSchema } from "../schemas/account-security-schemas";
import { throwIfPasswordPolicyIssue } from "@/modules/auth/domain/password-policy";
import { assertUserPasswordNotPersonal } from "@/modules/auth/services/password-personal-context-service";
import { AuthProviderRateLimitedError } from "@/modules/auth/services/supabase-auth-rate-limit";
import {
  CurrentPasswordRejectedError,
  PasswordChangeProviderNotStartedError,
  PasswordChangeProviderRejectedError,
  updateAuthenticatedPassword,
} from "../adapters/supabase-account-security-provider";

export type AuthenticatedPasswordChangeProvider = (input: {
  userId: string;
  currentPassword: string;
  newPassword: string;
  /** Epoch ms after which the provider must not send, and must abort, the password update. */
  deadline: number;
  signal: AbortSignal;
}) => Promise<void>;

/** The exact current session, re-verified before the provider effect, and its one-shot provider logout (ADR-0040). */
export type PasswordChangeSessionAuthority = {
  userId: string;
  sessionHash: AccountSessionHash;
  signOutProviderSessions(scope: "others" | "global"): Promise<ProviderInvalidationOutcome>;
};

/** Hard bound on the provider request, enforced by the provider adapter. */
export const PASSWORD_CHANGE_PROVIDER_DEADLINE_MS = 60 * 1000;
/**
 * The lease spans fence reservation, the provider request and the fence resolution. It equals the settlement window
 * after which an unresolved operation quarantines application access, so a healthy request is never quarantined.
 */
const PASSWORD_CHANGE_LEASE_TIMEOUT_MS = PASSWORD_CHANGE_SETTLEMENT_WINDOW_MS;
/** Serialization retries of the local finalization; the callback has no external effect, so a retry is safe. */
const PASSWORD_CHANGE_FINALIZATION_RETRIES = 4;

/** Writes the required password-change audit event inside the finalization transaction. */
export type PasswordChangeAuditWriter = (input: AuditEventInput, transaction: Prisma.TransactionClient) => Promise<void>;

export type PasswordChangeDependencies = {
  provider?: AuthenticatedPasswordChangeProvider;
  audit?: PasswordChangeAuditWriter;
  database?: PrismaClient;
  attemptThrottle?: AuthAttemptThrottle;
  clientIpAddress?: string | null;
  now?: () => Date;
  sendLineMessage?: (lineUserId: string, message: string, retryKey: string) => Promise<{ kind: string }>;
  liveSession?: () => Promise<PasswordChangeSessionAuthority>;
};

export class PasswordChangeAttemptThrottledError extends Error {
  constructor() {
    super("Password change attempts are temporarily blocked");
    this.name = "PasswordChangeAttemptThrottledError";
  }
}

export class PasswordChangeRecoveryPendingError extends ConflictError {
  constructor() {
    super("An account recovery operation is already in progress");
    this.name = "PasswordChangeRecoveryPendingError";
  }
}

export class PasswordChangeOutcomeUncertainError extends InfrastructureError {
  constructor() {
    super("The password change outcome requires reconciliation");
    this.name = "PasswordChangeOutcomeUncertainError";
  }
}

async function hasUnresolvedReset(
  transaction: Prisma.TransactionClient,
  userId: string,
): Promise<boolean> {
  const inFlightStates = {
    in: [
      WorkforceActivationOperationState.CLAIMED,
      WorkforceActivationOperationState.PROVIDER_STARTED,
      WorkforceActivationOperationState.PROVIDER_CONFIRMED,
      WorkforceActivationOperationState.RECONCILIATION_REQUIRED,
    ],
  };
  const [workforce, patient, line] = await Promise.all([
    transaction.workforceActivation.findFirst({
      where: {
        userId,
        purpose: "RESET",
        OR: [
          { ...unreconciledWorkforceResetWhere },
          { operationState: inFlightStates },
          { reconciliationRequiredAt: { not: null } },
        ],
      },
      select: { id: true },
    }),
    transaction.accountRecovery.findFirst({
      where: {
        targetUserId: userId,
        OR: [
          { ...unreconciledAccountRecoveryWhere },
          { operationState: inFlightStates },
          { reconciliationRequiredAt: { not: null } },
        ],
      },
      select: { id: true },
    }),
    transaction.linePasswordRecoveryCapability.findFirst({
      where: {
        targetUserId: userId,
        OR: [
          { ...unreconciledLinePasswordRecoveryWhere },
          { operationState: inFlightStates },
          { reconciliationRequiredAt: { not: null } },
        ],
      },
      select: { id: true },
    }),
  ]);
  return Boolean(workforce || patient || line);
}

/** Non-blocking: a held lease means a password-change process for this User is still connected and running. */
async function tryAcquirePasswordChangeLease(transaction: Prisma.TransactionClient, userId: string): Promise<boolean> {
  const [row] = await transaction.$queryRaw<{ acquired: boolean }[]>`SELECT pg_try_advisory_xact_lock(hashtext(${userId}), hashtext('DEMI_PASSWORD_CHANGE_LEASE')) AS acquired`;
  return row?.acquired === true;
}

/**
 * Holds a per-User lease in an open transaction while the password change runs. PostgreSQL releases it when the
 * process finishes or its connection dies, so reconciliation can tell a running request from an abandoned fence.
 * The operation's own result wins over a lease that closed early; the provider deadline still bounds the request.
 */
async function withPasswordChangeLease<T>(
  database: PrismaClient,
  userId: string,
  operation: () => Promise<T>,
): Promise<T> {
  let outcome: { value: T } | { error: unknown } | undefined;
  try {
    await database.$transaction(async (lease) => {
      if (!await tryAcquirePasswordChangeLease(lease, userId)) throw new PasswordChangeRecoveryPendingError();
      try {
        outcome = { value: await operation() };
      } catch (error: unknown) {
        outcome = { error };
      }
    }, { timeout: PASSWORD_CHANGE_LEASE_TIMEOUT_MS });
  } catch (error: unknown) {
    if (!outcome) throw error;
  }
  if (!outcome) throw new InfrastructureError("Password change lease did not complete");
  if ("error" in outcome) throw outcome.error;
  return outcome.value;
}

async function beginPasswordChangeOperation(
  database: PrismaClient,
  userId: string,
  operationId: string,
  now: Date,
): Promise<void> {
  await runSerializableTransaction(database, async (transaction) => {
    await lockCredentialOperation(transaction, userId);
    const user = await transaction.user.findUnique({
      where: { id: userId },
      select: { passwordChangeOperationId: true },
    });
    if (!user) throw new InfrastructureError("Account identity could not be confirmed");
    if (user.passwordChangeOperationId || await hasUnresolvedReset(transaction, userId)) {
      throw new PasswordChangeRecoveryPendingError();
    }
    const started = await transaction.user.updateMany({
      where: { id: userId, passwordChangeOperationId: null },
      data: {
        passwordChangeOperationId: operationId,
        passwordChangeStartedAt: now,
        passwordChangeReconciliationRequiredAt: null,
      },
    });
    if (started.count !== 1) throw new PasswordChangeRecoveryPendingError();
  });
}

async function clearPasswordChangeOperation(
  database: PrismaClient,
  userId: string,
  operationId: string,
): Promise<void> {
  await runSerializableTransaction(database, async (transaction) => {
    await lockCredentialOperation(transaction, userId);
    if (await hasUnresolvedReset(transaction, userId)) throw new PasswordChangeRecoveryPendingError();
    const cleared = await transaction.user.updateMany({
      where: { id: userId, passwordChangeOperationId: operationId },
      data: {
        passwordChangeOperationId: null,
        passwordChangeStartedAt: null,
        passwordChangeReconciliationRequiredAt: null,
      },
    });
    if (cleared.count !== 1) throw new PasswordChangeOutcomeUncertainError();
  });
}

async function markPasswordChangeReconciliationRequired(
  database: PrismaClient,
  userId: string,
  operationId: string,
  now: Date,
): Promise<void> {
  await runSerializableTransaction(database, async (transaction) => {
    await lockCredentialOperation(transaction, userId);
    await transaction.user.updateMany({
      where: { id: userId, passwordChangeOperationId: operationId },
      data: { passwordChangeReconciliationRequiredAt: now },
    });
  });
}

/** Earlier unclaimed links must not survive a credential the provider may already have replaced. */
async function revokeUnclaimedRecoveryCapabilities(
  transaction: Prisma.TransactionClient,
  userId: string,
  now: Date,
): Promise<{ workforce: number; patient: number; line: number }> {
  const [workforce, patient, line] = await Promise.all([
    transaction.workforceActivation.updateMany({
      where: {
        userId,
        purpose: "RESET",
        claimedAt: null,
        usedAt: null,
        revokedAt: null,
        operationState: WorkforceActivationOperationState.NOT_STARTED,
        reconciliationRequiredAt: null,
      },
      data: { revokedAt: now },
    }),
    transaction.accountRecovery.updateMany({
      where: {
        targetUserId: userId,
        claimedAt: null,
        completedAt: null,
        revokedAt: null,
        operationState: WorkforceActivationOperationState.NOT_STARTED,
        reconciliationRequiredAt: null,
      },
      data: { revokedAt: now },
    }),
    transaction.linePasswordRecoveryCapability.updateMany({
      where: {
        targetUserId: userId,
        claimedAt: null,
        completedAt: null,
        revokedAt: null,
        operationState: WorkforceActivationOperationState.NOT_STARTED,
        reconciliationRequiredAt: null,
      },
      data: { revokedAt: now },
    }),
  ]);
  return { workforce: workforce.count, patient: patient.count, line: line.count };
}

/**
 * The one local security transition of a confirmed password change (ADR-0040, review F-09). In one Serializable
 * transaction, under the credential-operation lock and then the owner lock: revalidate the operation and the recovery
 * fences, revoke earlier unclaimed recovery capabilities, reconcile account sessions (recheck the current session,
 * revoke the others, allocate generation G and its pending boundary), write the required audit, and only then clear the
 * operation. Any failure rolls all of it back and leaves the operation outstanding for reconciliation. The callback has
 * no provider or notification effect, so a serialization retry repeats only local work.
 */
async function finalizePasswordChangeOperation(
  database: PrismaClient,
  input: {
    userId: string;
    operationId: string;
    currentSessionHash: AccountSessionHash;
    now: Date;
    audit: PasswordChangeAuditWriter;
  },
): Promise<PasswordChangeSessionReconciliation> {
  const { userId, operationId, now } = input;
  return runSerializableTransaction(database, async (transaction) => {
    await lockCredentialOperation(transaction, userId);
    const user = await transaction.user.findUnique({
      where: { id: userId },
      select: { passwordChangeOperationId: true, passwordChangeReconciliationRequiredAt: true },
    });
    if (
      !user || user.passwordChangeOperationId !== operationId ||
      user.passwordChangeReconciliationRequiredAt || await hasUnresolvedReset(transaction, userId)
    ) {
      throw new PasswordChangeOutcomeUncertainError();
    }

    await revokeUnclaimedRecoveryCapabilities(transaction, userId, now);
    const sessions = await reconcileAccountSessionsAfterPasswordChangeInTransaction(transaction, {
      userId, currentSessionHash: input.currentSessionHash, now, actorUserId: userId,
    });
    await input.audit({
      actorUserId: userId,
      action: "ACCOUNT_PASSWORD_CHANGED",
      resourceType: "USER",
      resourceId: userId,
      metadata: {
        operationId,
        sessionGeneration: sessions.generation,
        currentSessionPreserved: sessions.currentSessionPreserved,
        revokedSessionCount: sessions.revokedCount,
      },
    }, transaction);
    const cleared = await transaction.user.updateMany({
      where: { id: userId, passwordChangeOperationId: operationId, passwordChangeReconciliationRequiredAt: null },
      data: {
        passwordChangeOperationId: null,
        passwordChangeStartedAt: null,
        passwordChangeReconciliationRequiredAt: null,
      },
    });
    if (cleared.count !== 1) throw new PasswordChangeOutcomeUncertainError();
    return sessions;
  }, PASSWORD_CHANGE_FINALIZATION_RETRIES);
}

/**
 * The credential may have changed but local finalization did not commit: the account is quarantined until
 * reconciliation (settledPasswordChangeWhere). As defence in depth, spend the one verified provider logout on `global`.
 * Nothing is confirmed or reported from it: no boundary exists for this operation yet.
 */
async function endProviderSessionsAfterUnsettledChange(live: PasswordChangeSessionAuthority): Promise<void> {
  if (await live.signOutProviderSessions("global") !== "CONFIRMED") {
    console.error("Password change is unsettled and provider sessions could not be ended");
  }
}

export async function changeAuthenticatedUserPassword(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PasswordChangeDependencies = {},
): Promise<{ otherSessionsRevoked: boolean }> {
  if (!actor || !actor.userId.trim()) {
    throw new ForbiddenError();
  }

  const parsed = authenticatedPasswordChangeSchema.safeParse(input);

  if (!parsed.success) {
    throwIfPasswordPolicyIssue(parsed.error.issues, ["newPassword"]);
    throw new ValidationError("Password change data is invalid");
  }

  const updatePassword = dependencies.provider ?? updateAuthenticatedPassword;
  const database = dependencies.database ?? getPrisma();
  const user = await database.user.findUnique({
    where: { id: actor.userId },
    select: { person: { select: { identityKeyHash: true } } },
  });
  const identityHash = user?.person.identityKeyHash;
  if (!identityHash) throw new InfrastructureError("Account identity could not be confirmed");
  const attemptThrottle = dependencies.attemptThrottle ?? createAuthAttemptThrottle({ database });
  const now = dependencies.now?.() ?? new Date();
  const throttleInput = {
    scope: "PASSWORD_CHANGE" as const,
    identityHash,
    clientIp: dependencies.clientIpAddress ?? null,
    now,
  };
  if (await attemptThrottle.isBlocked(throttleInput)) throw new PasswordChangeAttemptThrottledError();
  // ADR-0030: before any provider effect; a rejection can only reveal the signed-in User's own data.
  await assertUserPasswordNotPersonal(database, actor.userId, parsed.data.newPassword);
  // ADR-0040: a fresh exact-session decision before the provider effect, bound to the session that authorized this
  // request. A revoked or replaced session stops here with nothing changed. Network work ends before the lease.
  const authorizedSessionHash = verifiedAccountSessionOf(actor);
  const live = await (dependencies.liveSession ?? getLiveExactSessionWithProviderLogout)();
  if (!authorizedSessionHash || live.userId !== actor.userId || live.sessionHash !== authorizedSessionHash) {
    throw new UnauthenticatedError();
  }

  const operationId = randomUUID();
  const clock = (): Date => dependencies.now?.() ?? new Date();
  const audit = dependencies.audit ?? recordAuditEvent;
  // Fixed before the fence exists, so the deadline never ends later than the fence start plus the bound.
  const deadline = Date.now() + PASSWORD_CHANGE_PROVIDER_DEADLINE_MS;
  const signal = AbortSignal.timeout(PASSWORD_CHANGE_PROVIDER_DEADLINE_MS);
  // Set once the provider may have replaced the credential while the operation is still outstanding.
  let credentialMayHaveChanged = false;
  let finalized: PasswordChangeSessionReconciliation | undefined;
  try {
    await withPasswordChangeLease(database, actor.userId, async () => {
      // Started now, not at request start, so the settlement window measures only the leased operation.
      await beginPasswordChangeOperation(database, actor.userId, operationId, clock());

      try {
        await updatePassword({
          userId: actor.userId,
          currentPassword: parsed.data.currentPassword,
          newPassword: parsed.data.newPassword,
          deadline,
          signal,
        });
      } catch (error: unknown) {
        if (
          error instanceof CurrentPasswordRejectedError ||
          error instanceof PasswordChangeProviderRejectedError ||
          error instanceof PasswordChangeProviderNotStartedError ||
          error instanceof AuthProviderRateLimitedError
        ) {
          try {
            await clearPasswordChangeOperation(database, actor.userId, operationId);
          } catch {
            throw new PasswordChangeOutcomeUncertainError();
          }
          if (error instanceof CurrentPasswordRejectedError) await attemptThrottle.recordFailure(throttleInput);
          throw error;
        }
        credentialMayHaveChanged = true;
        await markPasswordChangeReconciliationRequired(database, actor.userId, operationId, clock()).catch(() => {
          console.error("Password change outcome is unknown; credential recovery remains fenced");
        });
        throw new PasswordChangeOutcomeUncertainError();
      }

      // Confirmed provider update. From here the operation is cleared only by the transaction that also commits the
      // session revocation, generation, boundary and audit; on failure it stays outstanding (and quarantining).
      credentialMayHaveChanged = true;
      try {
        finalized = await finalizePasswordChangeOperation(database, {
          userId: actor.userId, operationId, currentSessionHash: live.sessionHash, now: clock(), audit,
        });
      } catch {
        await markPasswordChangeReconciliationRequired(database, actor.userId, operationId, clock()).catch(() => {
          console.error("Password change outcome is unknown; credential recovery remains fenced");
        });
        throw new PasswordChangeOutcomeUncertainError();
      }
    });
  } catch (error: unknown) {
    // Never a database retry: the lease callback above ran exactly once, and so does this provider request.
    if (credentialMayHaveChanged && !finalized) await endProviderSessionsAfterUnsettledChange(live);
    throw error;
  }
  if (!finalized) throw new PasswordChangeOutcomeUncertainError();

  // Local security state is durable. One provider request, after commit: `others` keeps the current session; `global`
  // when it may not be kept. Only CONFIRMED closes boundaries up to this operation's generation.
  const scope = finalized.currentSessionPreserved ? "OTHERS" : "GLOBAL";
  const providerInvalidation = await live.signOutProviderSessions(scope === "OTHERS" ? "others" : "global");
  await settleProviderInvalidation(
    database, actor.userId, finalized.generation, providerInvalidation, scope, finalized.revokedCount,
  );
  await notifyPasswordChangeLineBindings(database, actor.userId, now, dependencies.sendLineMessage);
  // Committed local reconciliation plus explicit provider confirmation is the only "other devices signed out" report.
  return { otherSessionsRevoked: providerInvalidation === "CONFIRMED" };
}

/**
 * Well past the provider deadline and the lease timeout, so even a process whose lease connection dropped can no longer
 * send or hold open the update. Age is one of two conditions and never releases a fence by itself: the lease must also
 * be free, proving no connected process still owns the operation.
 */
export const PASSWORD_CHANGE_RECONCILIATION_MIN_AGE_MS = 15 * 60 * 1000;

const passwordChangeReconciliationSchema = z.object({
  userId: z.uuid(),
  operationId: z.uuid(),
  operatorNote: z.string().trim().min(5).max(256)
    .refine((note) => !/\d{13}/.test(note.replace(/[\s-]/g, "")), "The operator note must not contain a National ID"),
}).strict();

export type PasswordChangeReconciliationResult =
  | {
    outcome: "RELEASED";
    revoked: { workforce: number; patient: number; line: number };
    sessions: { revokedCount: number; generation: number };
  }
  | { outcome: "ALREADY_RELEASED" }
  | { outcome: "RETAINED"; reason: "OPERATION_TOO_RECENT" | "OPERATION_IN_FLIGHT" | "RECOVERY_UNRESOLVED" };

export type PasswordChangeReconciliationDependencies = {
  database?: PrismaClient;
  now?: () => Date;
};

type UnresolvedPasswordChangeOperation = {
  userId: string; operationId: string; startedAt: Date; reconciliationRequiredAt: Date | null;
};

/**
 * Read-only CLI traversal in immutable User ID order, without offset skips when fences are released.
 * This is a live inventory, not a completion claim: operations created/changed behind the cursor
 * require another scan. Reconciliation always revalidates the exact operation ID under its lock.
 */
export async function* iterateUnresolvedPasswordChangeOperations(
  dependencies: Pick<PasswordChangeReconciliationDependencies, "database"> = {},
): AsyncGenerator<UnresolvedPasswordChangeOperation, void, unknown> {
  const database = dependencies.database ?? getPrisma();
  const batchSize = 100;
  let afterId: string | undefined;
  while (true) {
    const users = await database.user.findMany({
      where: { passwordChangeOperationId: { not: null }, ...(afterId ? { id: { gt: afterId } } : {}) },
      select: { id: true, passwordChangeOperationId: true, passwordChangeStartedAt: true, passwordChangeReconciliationRequiredAt: true },
      orderBy: { id: "asc" },
      take: batchSize,
    });
    for (const user of users) {
      if (!user.passwordChangeOperationId || !user.passwordChangeStartedAt) continue;
      yield {
        userId: user.id,
        operationId: user.passwordChangeOperationId,
        startedAt: user.passwordChangeStartedAt,
        reconciliationRequiredAt: user.passwordChangeReconciliationRequiredAt,
      };
    }
    if (users.length < batchSize) return;
    afterId = users[users.length - 1]?.id;
  }
}

/** Complete chronological inventory for existing service consumers; the CLI streams the iterator. */
export async function listUnresolvedPasswordChangeOperations(
  dependencies: Pick<PasswordChangeReconciliationDependencies, "database"> = {},
): Promise<UnresolvedPasswordChangeOperation[]> {
  const operations: UnresolvedPasswordChangeOperation[] = [];
  for await (const operation of iterateUnresolvedPasswordChangeOperations(dependencies)) operations.push(operation);
  return operations.sort((left, right) => left.startedAt.getTime() - right.startedAt.getTime() || left.userId.localeCompare(right.userId));
}

/**
 * Resolves one unresolved authenticated password change. The provider outcome cannot be proven either way, so the
 * operation is always reconciled as possibly changed. In the same Serializable transaction that releases the fence:
 * every earlier unclaimed capability is revoked, every registered account session is revoked (no session is kept: no
 * verified session exists here and none is reconstructed from operator input), a new generation with a pending
 * boundary denies unseen sessions, and the release is audited. No provider request is made: DEMI keeps no token for it.
 * The account owner then signs in again with whichever password is valid, or uses an existing recovery ceremony.
 * Claimed or reconciliation-required resets keep the fence; their own reconciliation runs first.
 * Idempotent per operation: a repeat finds the release audit and returns ALREADY_RELEASED without new effects.
 */
export async function reconcileUnresolvedPasswordChange(
  input: unknown,
  dependencies: PasswordChangeReconciliationDependencies = {},
): Promise<PasswordChangeReconciliationResult> {
  const parsed = passwordChangeReconciliationSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("Password change reconciliation data is invalid");
  const { userId, operationId, operatorNote } = parsed.data;
  const database = dependencies.database ?? getPrisma();
  const now = dependencies.now?.() ?? new Date();

  return runSerializableTransaction(database, async (transaction) => {
    await lockCredentialOperation(transaction, userId);
    const user = await transaction.user.findUnique({
      where: { id: userId },
      select: { passwordChangeOperationId: true, passwordChangeStartedAt: true, passwordChangeReconciliationRequiredAt: true },
    });
    if (!user) throw new NotFoundError("No User matches the password change operation");
    if (user.passwordChangeOperationId !== operationId || !user.passwordChangeStartedAt) {
      const released = await transaction.auditEvent.findFirst({
        where: {
          action: "account.password_change.reconciled",
          resourceType: "User",
          resourceId: userId,
          metadata: { path: ["operationId"], equals: operationId },
        },
        select: { id: true },
      });
      if (released) return { outcome: "ALREADY_RELEASED" };
      throw new NotFoundError("The password change operation is not outstanding for this User");
    }

    const evidence = {
      operationId,
      operationStartedAt: user.passwordChangeStartedAt.toISOString(),
      reconciliationRequiredAt: user.passwordChangeReconciliationRequiredAt?.toISOString() ?? null,
      fenceReason: user.passwordChangeReconciliationRequiredAt ? "OUTCOME_UNCERTAIN" : "PROCESS_INTERRUPTED",
      providerOutcome: "UNVERIFIED",
      procedure: "REVOKE_UNCLAIMED_AND_SESSIONS_AND_RELEASE",
      providerDeadlineMs: PASSWORD_CHANGE_PROVIDER_DEADLINE_MS,
      operatorNote,
    };
    const retainedReason = now.getTime() - user.passwordChangeStartedAt.getTime() < PASSWORD_CHANGE_RECONCILIATION_MIN_AGE_MS
      ? "OPERATION_TOO_RECENT" as const
      : !await tryAcquirePasswordChangeLease(transaction, userId) ? "OPERATION_IN_FLIGHT" as const
      : await hasUnresolvedReset(transaction, userId) ? "RECOVERY_UNRESOLVED" as const : null;
    if (retainedReason) {
      await recordAuditEvent({
        actorUserId: null,
        action: "account.password_change.reconciliation_retained",
        resourceType: "User",
        resourceId: userId,
        metadata: { ...evidence, outcome: "RETAINED", retainedReason },
      }, transaction);
      return { outcome: "RETAINED", reason: retainedReason };
    }

    const revoked = await revokeUnclaimedRecoveryCapabilities(transaction, userId, now);
    // Credential lock (held) before the owner lock, as in finalization and mediated reset.
    const sessions = await reconcileAccountSessionsAfterPasswordChangeInTransaction(transaction, {
      userId, currentSessionHash: null, now, actorUserId: null,
    });
    const cleared = await transaction.user.updateMany({
      where: { id: userId, passwordChangeOperationId: operationId },
      data: {
        passwordChangeOperationId: null,
        passwordChangeStartedAt: null,
        passwordChangeReconciliationRequiredAt: null,
      },
    });
    if (cleared.count !== 1) throw new InfrastructureError("The password change fence could not be released");
    await recordAuditEvent({
      actorUserId: null,
      action: "account.password_change.reconciled",
      resourceType: "User",
      resourceId: userId,
      metadata: {
        ...evidence,
        outcome: "RELEASED",
        processLeaseFree: true,
        revokedWorkforceResets: revoked.workforce,
        revokedPatientRecoveries: revoked.patient,
        revokedLineCapabilities: revoked.line,
        revokedAccountSessions: sessions.revokedCount,
        sessionGeneration: sessions.generation,
      },
    }, transaction);
    return {
      outcome: "RELEASED",
      revoked,
      sessions: { revokedCount: sessions.revokedCount, generation: sessions.generation },
    };
  });
}
