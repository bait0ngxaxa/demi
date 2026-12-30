import "server-only";

import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  LineAccountAction,
  LineAccountActionOutcome,
  LineProviderCleanupState,
  LineReachability,
  LineMenuSyncState,
  UserStatus,
  Prisma,
  type PrismaClient,
} from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import type { UniqueConstraint } from "@/lib/db/transaction-error";
import { runSerializableTransaction } from "@/lib/db/serializable-transaction";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import { ForbiddenError, UnauthenticatedError } from "@/shared/errors/application-error";
import { CurrentPasswordRejectedError, verifyAuthenticatedCurrentPassword } from "@/modules/account-security/adapters/supabase-account-security-provider";
import { formatPersonName } from "@/modules/auth/services/actor-display-name-service";
import { createAuthAttemptThrottle, type AuthAttemptThrottle } from "@/modules/auth/services/auth-attempt-throttle-service";
import { assertIdentityHashKeysMatch } from "@/modules/identity/services/identity-hash-key-state";

import { LineFailure } from "../domain/line-errors";
import { isRecentSignInForLineLink, type LineLinkStepUp } from "../domain/line-link-step-up";
import { verifyLineFriendship, verifyLineIdToken, verifyFreshLineIdToken } from "../adapters/line-login-client";
import { createLineSubjectFingerprint } from "./line-identity-fingerprint";
import { assertAccountSessionAllowedInTransaction } from "@/modules/auth/services/account-session-registry";
import { getCurrentLineSession, lineSessionHashMatches, type CurrentLineSession } from "./line-session-service";
import { recordLineFriendshipObservation, type ReachabilityEventState } from "./line-reachability-service";
import { resolveEligibleLineRoles } from "./line-eligibility-service";
import { evaluateLineRelinkEligibility, initializeLineTermination, LINE_LIFECYCLE_UNIQUE_RACES, observeLineAuthorization } from "./line-authorization-lifecycle-service";
import { lineChannelTupleKey, type LineChannelInventory } from "../domain/line-authorization-lifecycle";
import { createLineWorkflowRateLimiter, type LineWorkflowRateLimiter } from "./line-workflow-rate-limit";

/** A binding committed meanwhile: the next attempt answers ALREADY_LINKED, or consumes the intent as a CONFLICT. */
export const LINE_LINK_UNIQUE_RACES: readonly UniqueConstraint[] = [
  { model: "LineAccountBinding", fields: ["userId"] },
  { model: "LineAccountBinding", fields: ["lineSubjectFingerprint"] },
  ...LINE_LIFECYCLE_UNIQUE_RACES,
];

const INTENT_TTL_MS = 5 * 60 * 1000;
const sha256 = (value: string): string => createHash("sha256").update(value).digest("hex");

export type LineAccountDependencies = {
  database?: PrismaClient;
  now?: () => Date;
  verifyCurrentPassword?: (input: { userId: string; currentPassword: string }) => Promise<void>;
  attemptThrottle?: AuthAttemptThrottle;
  clientIpAddress?: string | null;
  verifyIdentity?: typeof verifyLineIdToken;
  verifyFriendship?: typeof verifyLineFriendship;
  currentSession?: () => Promise<CurrentLineSession>;
  /** Server-derived channel inventory; required whenever the Relink policy is enforced. */
  authorizationInventory?: LineChannelInventory;
  /** Installed by the Account transport; Relink then fails closed without an inventory. */
  enforceRelinkPolicy?: boolean;
  /** Server-derived marker for local Unlink committed while readiness failed. */
  disconnectionReadinessUnavailable?: boolean;
};

export class LineCurrentPasswordAttemptThrottledError extends Error {
  constructor() {
    super("LINE linking current-password attempts are temporarily blocked");
    this.name = "LineCurrentPasswordAttemptThrottledError";
  }
}

/** No password was sent and the session has no recent password sign-in. The intent stays usable. */
export class LineCurrentPasswordRequiredError extends Error {
  constructor() {
    super("LINE linking requires the current DEMI password");
    this.name = "LineCurrentPasswordRequiredError";
  }
}

async function verifyCurrentDemiPassword(
  userId: string,
  currentPassword: string,
  dependencies: LineAccountDependencies,
  database: PrismaClient,
  now: Date,
): Promise<void> {
  const user = await database.user.findUnique({
    where: { id: userId },
    select: { person: { select: { identityKeyHash: true } } },
  });
  const identityHash = user?.person.identityKeyHash;
  if (!identityHash) throw new ForbiddenError();
  const attemptThrottle = dependencies.attemptThrottle ?? createAuthAttemptThrottle({ database });
  const throttleInput = {
    scope: "PASSWORD_LOGIN" as const,
    identityHash,
    clientIp: dependencies.clientIpAddress ?? null,
    now,
  };
  if (await attemptThrottle.isBlocked(throttleInput)) throw new LineCurrentPasswordAttemptThrottledError();
  try {
    await (dependencies.verifyCurrentPassword ?? verifyAuthenticatedCurrentPassword)({ userId, currentPassword });
  } catch (error: unknown) {
    if (error instanceof CurrentPasswordRejectedError) {
      await attemptThrottle.recordFailure(throttleInput);
      throw error;
    }
    throw error;
  }
}

export function isLineDisconnectionReadinessUnavailableAudit(metadata: unknown): boolean {
  return Boolean(metadata && typeof metadata === "object" && !Array.isArray(metadata) &&
    "disconnectionReadiness" in metadata && metadata.disconnectionReadiness === "UNAVAILABLE");
}

function databaseOf(dependencies: LineAccountDependencies): PrismaClient {
  return dependencies.database ?? getPrisma();
}

function nowOf(dependencies: LineAccountDependencies): Date {
  return dependencies.now?.() ?? new Date();
}

function randomChallenge(): string {
  return randomBytes(32).toString("base64url");
}

function secureDigestMatch(saved: string, submitted: string): boolean {
  const submittedHash = sha256(submitted);
  const left = Buffer.from(saved, "hex");
  const right = Buffer.from(submittedHash, "hex");
  return left.length === right.length && timingSafeEqual(left, right);
}

export async function createLineAccountIntent(
  action: LineAccountAction,
  dependencies: LineAccountDependencies = {},
): Promise<{ intentId: string; challenge: string; expiresAt: string; passwordRequired?: boolean; demiAccountName?: string | null }> {
  // Recovery requires a separate live exact-session/proof orchestration, not this legacy session check.
  if (action === LineAccountAction.RECOVERY) throw new ForbiddenError();
  const session = await (dependencies.currentSession ?? getCurrentLineSession)();
  const db = databaseOf(dependencies);
  const now = nowOf(dependencies);
  const challenge = randomChallenge();
  const { intent, demiAccountName } = await runSerializableTransaction(db, async (transaction) => {
    await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${session.userId}::uuid FOR UPDATE`;
    const user = await transaction.user.findUnique({
      where: { id: session.userId },
      select: { status: true, person: { select: { givenName: true, familyName: true } } },
    });
    if (!user || user.status !== UserStatus.ACTIVE) throw new ForbiddenError();
    if (action === LineAccountAction.LINK && dependencies.enforceRelinkPolicy) {
      await requireRelinkPolicy(transaction, session.userId, dependencies, now);
    }
    if (action === LineAccountAction.UNLINK) {
      const binding = await transaction.lineAccountBinding.findFirst({ where: { userId: session.userId, unlinkedAt: null }, select: { id: true } });
      if (!binding) throw new ForbiddenError();
    }
    await transaction.lineAccountActionIntent.deleteMany({
      where: { userId: session.userId, expiresAt: { lte: now } },
    });
    const recentCount = await transaction.lineAccountActionIntent.count({
      where: { userId: session.userId, createdAt: { gt: new Date(now.getTime() - INTENT_TTL_MS) } },
    });
    if (recentCount >= 5) throw new LineFailure("LINE_RATE_LIMITED");
    const created = await transaction.lineAccountActionIntent.create({
      data: {
        userId: session.userId,
        action,
        challengeHash: sha256(challenge),
        sessionHash: session.sessionHash,
        createdAt: now,
        expiresAt: new Date(now.getTime() + INTENT_TTL_MS),
      },
      select: { id: true, expiresAt: true },
    });
    return { intent: created, demiAccountName: formatPersonName(user.person) };
  });
  return {
    intentId: intent.id,
    challenge,
    expiresAt: intent.expiresAt.toISOString(),
    // Presentation only: linkLineAccount decides again from its own session and the stored intent. The name belongs
    // to the session that owns this intent, so the confirmation names the account that will really be linked.
    ...(action === LineAccountAction.LINK
      ? { passwordRequired: !isRecentSignInForLineLink(now, session.passwordAuthenticatedAt), demiAccountName }
      : {}),
  };
}

async function validateIntentBeforeProvider(
  input: { intentId: string; challenge: string; action: LineAccountAction },
  session: CurrentLineSession,
  database: PrismaClient,
  now: Date,
): Promise<{ createdAt: Date }> {
  const intent = await database.lineAccountActionIntent.findUnique({ where: { id: input.intentId } });
  const user = await database.user.findUnique({ where: { id: session.userId }, select: { status: true } });
  if (
    !intent || intent.userId !== session.userId || intent.action !== input.action || intent.consumedAt ||
    intent.expiresAt <= now || !user || user.status !== UserStatus.ACTIVE ||
    !secureDigestMatch(intent.challengeHash, input.challenge) ||
    !lineSessionHashMatches(intent.sessionHash, session.sessionHash)
  ) {
    throw new LineFailure("LINK_INTENT_INVALID_EXPIRED_OR_REPLAYED");
  }
  return { createdAt: intent.createdAt };
}

function isUniqueError(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * ADR-0040: the binding change commits only while the verified DEMI session is still unrevoked. Runs after the User
 * lock (lock order: User, then AccountSession). getCurrentLineSession always supplies the digest; an injected test
 * session without one is already trusted wholesale by that seam.
 */
async function recheckAccountSession(transaction: Prisma.TransactionClient, session: CurrentLineSession): Promise<void> {
  if (session.accountSessionHash) {
    await assertAccountSessionAllowedInTransaction(transaction, session.userId, session.accountSessionHash, "HELD");
  }
}

async function lockUserAndIntent(
  transaction: Prisma.TransactionClient,
  userId: string,
  intentId: string,
): Promise<void> {
  await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
  await transaction.$queryRaw`SELECT "id" FROM "LineAccountActionIntent" WHERE "id" = ${intentId}::uuid FOR UPDATE`;
}

function checkIntentInTransaction(
  intent: { userId: string; action: LineAccountAction; challengeHash: string; sessionHash: string; expiresAt: Date; consumedAt: Date | null },
  input: { challenge: string },
  session: CurrentLineSession,
  now: Date,
  action: LineAccountAction,
): boolean {
  return (
    intent.userId === session.userId && intent.action === action && !intent.consumedAt &&
    intent.expiresAt > now && secureDigestMatch(intent.challengeHash, input.challenge) &&
    lineSessionHashMatches(intent.sessionHash, session.sessionHash)
  );
}

export async function linkLineAccount(
  input: { intentId: string; challenge: string; idToken: string; currentPassword?: string; accessToken?: string },
  dependencies: LineAccountDependencies = {},
): Promise<{ status: "LINKED" | "ALREADY_LINKED"; bindingId: string; lifecycleVersion: number }> {
  const session = await (dependencies.currentSession ?? getCurrentLineSession)();
  const now = nowOf(dependencies);
  const database = databaseOf(dependencies);
  const { createdAt } = await validateIntentBeforeProvider({ ...input, action: LineAccountAction.LINK }, session, database, now);
  let stepUp: LineLinkStepUp = "RECENT_SIGN_IN";
  if (input.currentPassword !== undefined) {
    await verifyCurrentDemiPassword(session.userId, input.currentPassword, dependencies, database, now);
    stepUp = "PASSWORD";
  } else if (!isRecentSignInForLineLink(createdAt, session.passwordAuthenticatedAt)) {
    throw new LineCurrentPasswordRequiredError();
  }

  const verified = await (dependencies.verifyIdentity ?? (dependencies.enforceRelinkPolicy ? verifyFreshLineIdToken : verifyLineIdToken))(input.idToken);
  const identity = createLineSubjectFingerprint(verified.subject);
  let friendshipObservation: { state: ReachabilityEventState; checkedAt: Date } | null = null;
  if (input.accessToken) {
    const checkedAt = nowOf(dependencies);
    try {
      const result = await (dependencies.verifyFriendship ?? verifyLineFriendship)(input.accessToken, verified.subject);
      friendshipObservation = {
        state: result.friend ? LineReachability.FRIEND : LineReachability.NOT_FRIEND,
        checkedAt,
      };
    } catch {
      friendshipObservation = null;
    }
  }

  try {
    const result = await runSerializableTransaction(database, async (transaction) => {
      await lockUserAndIntent(transaction, session.userId, input.intentId);
      await recheckAccountSession(transaction, session);
      const user = await transaction.user.findUnique({ where: { id: session.userId }, select: { status: true } });
      const intent = await transaction.lineAccountActionIntent.findUnique({ where: { id: input.intentId } });
      if (!user || user.status !== UserStatus.ACTIVE) throw new LineFailure("DEMI_ACCOUNT_INELIGIBLE");
      if (verified.expiresAt && verified.expiresAt <= nowOf(dependencies)) throw new LineFailure("LINE_TOKEN_INVALID_OR_EXPIRED");
      if (!intent || !checkIntentInTransaction(intent, input, session, nowOf(dependencies), LineAccountAction.LINK)) {
        throw new LineFailure("LINK_INTENT_INVALID_EXPIRED_OR_REPLAYED");
      }

      // Before the lookups: under a wrong key the user's own LINE account looks like a conflict.
      await assertIdentityHashKeysMatch(transaction);
      const userBinding = await transaction.lineAccountBinding.findFirst({ where: { userId: session.userId, unlinkedAt: null } });
      if (userBinding && userBinding.lineSubjectFingerprint !== identity.fingerprint) {
        await consumeIntent(transaction, intent.id, nowOf(dependencies), LineAccountActionOutcome.CONFLICT);
        return { status: "CONFLICT" as const, bindingId: userBinding.id };
      }

      const incompatibleHistory = await transaction.lineAccountBinding.findFirst({
        where: {
          lineSubjectFingerprint: { not: "" },
          lineSubjectFingerprintKeyId: { not: identity.keyId },
        },
        select: { id: true },
      });
      if (incompatibleHistory) {
        await consumeIntent(transaction, intent.id, nowOf(dependencies), LineAccountActionOutcome.CONFLICT);
        return { status: "CONFLICT" as const, bindingId: userBinding?.id ?? "" };
      }
      const subjectHistory = await transaction.lineAccountBinding.findMany({
        where: { lineSubjectFingerprint: identity.fingerprint },
        orderBy: { id: "asc" },
        select: { id: true, userId: true, unlinkedAt: true, reconcileLeaseExpiresAt: true },
      });
      for (const history of subjectHistory) {
        await transaction.$queryRaw`SELECT "id" FROM "LineAccountBinding" WHERE "id" = ${history.id}::uuid FOR UPDATE`;
      }
      const matchingHistory = subjectHistory.find((history) => history.userId === session.userId);
      const otherOwners = subjectHistory.filter((history) => history.userId !== session.userId);
      if (dependencies.enforceRelinkPolicy) {
        // Before both idempotent success and reactivation; serializable retries
        // reread historical obligations rather than carrying a stale permit.
        await requireRelinkPolicy(transaction, session.userId, dependencies, nowOf(dependencies));
      }
      if (userBinding && userBinding.lineSubjectFingerprint === identity.fingerprint) {
        await observeAccountBinding(transaction, userBinding, dependencies, nowOf(dependencies));
        await consumeIntent(transaction, intent.id, nowOf(dependencies), LineAccountActionOutcome.SUCCEEDED);
        return { status: "ALREADY_LINKED" as const, bindingId: userBinding.id, lifecycleVersion: userBinding.lifecycleVersion };
      }
      // Transfer only after the other owner explicitly unlinked; an active foreign
      // binding (including inaccessible-LINE takeover attempts) stays a conflict.
      if (otherOwners.some((history) => !history.unlinkedAt)) {
        await consumeIntent(transaction, intent.id, nowOf(dependencies), LineAccountActionOutcome.CONFLICT);
        return { status: "CONFLICT" as const, bindingId: "" };
      }
      // An in-flight Rich Menu cleanup for the previous owner could otherwise
      // remove the new owner's menu; retry once its bounded lease ends.
      if (otherOwners.some((history) => history.reconcileLeaseExpiresAt && history.reconcileLeaseExpiresAt > nowOf(dependencies))) {
        throw new LineFailure("LINE_PROVIDER_TRANSIENT");
      }
      for (const previous of otherOwners) {
        // The previous owner's lifecycle history stays on its own binding. Only its
        // raw cleanup locator is retired: the new binding now owns this LINE user's menu.
        const retired = await transaction.lineAccountBinding.updateMany({
          where: { id: previous.id, unlinkedAt: { not: null }, lineUserId: { not: null } },
          data: { lineUserId: null, providerCleanupState: LineProviderCleanupState.CONFIRMED_CLEAN },
        });
        if (retired.count) {
          await recordAuditEvent({ actorUserId: session.userId, action: "line.account.cleanup.superseded", resourceType: "LineAccountBinding",
            resourceId: previous.id, metadata: { reason: "LINE_SUBJECT_RELINKED_TO_ANOTHER_ACCOUNT" } }, transaction);
        }
      }
      const binding = matchingHistory
        ? await transaction.lineAccountBinding.update({
            where: { id: matchingHistory.id },
            data: {
              lineUserId: verified.subject,
              lastLinkedAt: nowOf(dependencies),
              unlinkedAt: null,
              lifecycleVersion: { increment: 1 },
              presentationRole: null,
              presentationRoleSelectedAt: null,
              reachability: LineReachability.UNKNOWN,
              reachabilityObservedAt: null,
              menuExpectedKey: null,
              menuSyncState: LineMenuSyncState.UNKNOWN,
              menuSyncedAt: null,
              providerCleanupState: null,
              providerCleanupAttemptCount: 0,
              providerCleanupLastAttemptAt: null,
            },
          })
        : await transaction.lineAccountBinding.create({
            data: {
              userId: session.userId,
              lineUserId: verified.subject,
              lineSubjectFingerprint: identity.fingerprint,
              lineSubjectFingerprintKeyId: identity.keyId,
              reachability: LineReachability.UNKNOWN,
              providerCleanupState: null,
            },
          });
      await consumeIntent(transaction, intent.id, nowOf(dependencies), LineAccountActionOutcome.SUCCEEDED);
      await observeAccountBinding(transaction, binding, dependencies, nowOf(dependencies));
      await recordAuditEvent({ actorUserId: session.userId, action: "line.account.linked", resourceType: "LineAccountBinding", resourceId: binding.id, metadata: { stepUp } }, transaction);
      return {
        status: userBinding ? "ALREADY_LINKED" as const : "LINKED" as const,
        bindingId: binding.id,
        lifecycleVersion: binding.lifecycleVersion,
      };
    }, undefined, { retryUniqueViolations: LINE_LINK_UNIQUE_RACES });
    if (result.status === "CONFLICT") throw new LineFailure("LINE_BINDING_CONFLICT");
    if (friendshipObservation) {
      try {
        await recordLineFriendshipObservation(
          result.bindingId,
          result.lifecycleVersion,
          friendshipObservation.state,
          friendshipObservation.checkedAt,
          database,
        );
      } catch {
        // The verified identity binding is authoritative; failed friendship persistence stays UNKNOWN.
      }
    }
    return result;
  } catch (error: unknown) {
    if (isUniqueError(error)) throw new LineFailure("LINE_BINDING_CONFLICT");
    throw error;
  }
}

/** Full Disconnection is permanent policy: a missing inventory is unavailable
 * configuration, never unrestricted Relink. Legacy revoked bindings without
 * lifecycle rows are blocked until Recovery lazily initializes them.
 */
async function requireRelinkPolicy(transaction: Prisma.TransactionClient, userId: string, dependencies: LineAccountDependencies, now: Date): Promise<void> {
  if (!dependencies.authorizationInventory) throw new LineFailure("LINE_CONFIGURATION_MISSING");
  const bindings = await transaction.lineAccountBinding.findMany({ where: { userId }, orderBy: { id: "asc" } });
  for (const binding of bindings) {
    await transaction.$queryRaw`SELECT "id" FROM "LineAccountBinding" WHERE "id" = ${binding.id}::uuid FOR UPDATE`;
    const eligibility = await evaluateLineRelinkEligibility(transaction, { ownerUserId: binding.userId, bindingId: binding.id, bindingVersion: binding.lifecycleVersion }, now);
    if (!eligibility.eligible) throw new LineFailure("LINE_RECOVERY_REQUIRED");
  }
}

async function consumeIntent(
  transaction: Prisma.TransactionClient,
  intentId: string,
  now: Date,
  outcome: LineAccountActionOutcome,
): Promise<void> {
  await transaction.lineAccountActionIntent.update({
    where: { id: intentId },
    data: { consumedAt: now, outcome },
  });
}

async function observeAccountBinding(
  transaction: Prisma.TransactionClient,
  binding: { id: string; userId: string; lifecycleVersion: number },
  dependencies: LineAccountDependencies,
  now: Date,
): Promise<void> {
  const inventory = dependencies.authorizationInventory;
  if (!inventory) return;
  const account = inventory.channels.find((channel) => channel.kind === "ACCOUNT");
  if (!account) throw new ForbiddenError();
  await observeLineAuthorization(transaction, { ownerUserId: binding.userId, bindingId: binding.id, bindingVersion: binding.lifecycleVersion },
    inventory, lineChannelTupleKey(account), now);
}

/** Local unlink; the menu reconciler performs the queued provider cleanup. */
function lineBindingUnlinkData(now: Date) {
  return {
    unlinkedAt: now,
    presentationRole: null,
    presentationRoleSelectedAt: null,
    lifecycleVersion: { increment: 1 },
    providerCleanupState: LineProviderCleanupState.PENDING,
    providerCleanupAttemptCount: 0,
    providerCleanupLastAttemptAt: null,
    menuExpectedKey: "UNLINKED",
    menuSyncState: LineMenuSyncState.UNKNOWN,
    menuSyncedAt: null,
  } satisfies Prisma.LineAccountBindingUpdateManyMutationInput;
}

/**
 * UM-1 suspected takeover: inside the locking transaction, unlink the User's active LINE binding when it was linked at
 * or after the first credential (unknown credential time unlinks too). Returns the number of bindings unlinked.
 */
export async function unlinkLineBindingForSuspectedTakeover(
  transaction: Prisma.TransactionClient,
  input: { userId: string; actorUserId: string | null; issuerUserId?: string; hospitalId: string; credentialEstablishedAt: Date | null; now: Date },
): Promise<number> {
  const binding = await transaction.lineAccountBinding.findFirst({
    where: { userId: input.userId, unlinkedAt: null, ...(input.credentialEstablishedAt ? { linkedAt: { gte: input.credentialEstablishedAt } } : {}) },
    select: { id: true },
  });
  if (!binding) return 0;
  await transaction.$queryRaw`SELECT "id" FROM "LineAccountBinding" WHERE "id" = ${binding.id}::uuid FOR UPDATE`;
  const updated = await transaction.lineAccountBinding.updateMany({
    where: { id: binding.id, unlinkedAt: null },
    data: lineBindingUnlinkData(input.now),
  });
  if (updated.count !== 1) return 0;
  await recordAuditEvent({
    actorUserId: input.actorUserId,
    action: "line.account.unlinked",
    resourceType: "LineAccountBinding",
    resourceId: binding.id,
    metadata: { reason: "SUSPECTED_TAKEOVER", hospitalId: input.hospitalId, ...(input.issuerUserId ? { issuerUserId: input.issuerUserId } : {}) },
  }, transaction);
  return 1;
}

export async function unlinkLineAccount(
  input: { intentId: string; challenge: string },
  dependencies: LineAccountDependencies = {},
): Promise<{ status: "UNLINKED"; bindingId: string; lifecycleVersion: number }> {
  const session = await (dependencies.currentSession ?? getCurrentLineSession)();
  const now = nowOf(dependencies);
  const database = databaseOf(dependencies);
  await validateIntentBeforeProvider({ ...input, action: LineAccountAction.UNLINK }, session, database, now);
  try {
    return await runSerializableTransaction(database, async (transaction) => {
      await lockUserAndIntent(transaction, session.userId, input.intentId);
      await recheckAccountSession(transaction, session);
      const user = await transaction.user.findUnique({ where: { id: session.userId }, select: { status: true } });
      const intent = await transaction.lineAccountActionIntent.findUnique({ where: { id: input.intentId } });
      if (!user || user.status !== UserStatus.ACTIVE) throw new LineFailure("UNLINK_UNAUTHORIZED");
      if (!intent || !checkIntentInTransaction(intent, input, session, nowOf(dependencies), LineAccountAction.UNLINK)) {
        throw new LineFailure("LINK_INTENT_INVALID_EXPIRED_OR_REPLAYED");
      }
      const binding = await transaction.lineAccountBinding.findFirst({ where: { userId: session.userId, unlinkedAt: null } });
      if (!binding || !binding.lineUserId) throw new LineFailure("UNLINK_UNAUTHORIZED");
      await transaction.$queryRaw`SELECT "id" FROM "LineAccountBinding" WHERE "id" = ${binding.id}::uuid FOR UPDATE`;
      const updated = await transaction.lineAccountBinding.update({
        where: { id: binding.id },
        data: lineBindingUnlinkData(nowOf(dependencies)),
      });
      if (dependencies.authorizationInventory) {
        await initializeLineTermination(transaction, updated, dependencies.authorizationInventory, nowOf(dependencies));
      }
      await consumeIntent(transaction, intent.id, nowOf(dependencies), LineAccountActionOutcome.SUCCEEDED);
      await recordAuditEvent({
        actorUserId: session.userId,
        action: "line.account.unlinked",
        resourceType: "LineAccountBinding",
        resourceId: binding.id,
        ...(dependencies.disconnectionReadinessUnavailable ? { metadata: { disconnectionReadiness: "UNAVAILABLE" } } : {}),
      }, transaction);
      return { status: "UNLINKED" as const, bindingId: updated.id, lifecycleVersion: updated.lifecycleVersion };
    }, undefined, { retryUniqueViolations: LINE_LIFECYCLE_UNIQUE_RACES });
  } catch (error: unknown) {
    if (isUniqueError(error)) throw new LineFailure("UNLINK_UNAUTHORIZED");
    throw error;
  }
}

const UNLINK_COMPLETION_WINDOW_MS = 15 * 60 * 1000;

/** PROOF_EXPIRED: committed long enough ago that it no longer authorizes ending a session. */
export type LineUnlinkCompletion = "COMMITTED" | "NOT_COMMITTED" | "SESSION_CHANGED" | "PROOF_EXPIRED";

/**
 * Server evidence for the Disconnection's final sign-out: whether the UNLINK
 * proven by this challenge committed for the exact current User and session.
 * Read-only; it never unlinks, so a lost Unlink response is resolved without
 * resending it. A changed principal is reported, never signed out.
 */
export async function verifyLineUnlinkCompletion(
  input: { intentId: string; challenge: string },
  dependencies: LineAccountDependencies = {},
): Promise<LineUnlinkCompletion> {
  const session = await (dependencies.currentSession ?? getCurrentLineSession)();
  const now = nowOf(dependencies);
  const intent = await databaseOf(dependencies).lineAccountActionIntent.findUnique({
    where: { id: input.intentId },
    select: { userId: true, action: true, challengeHash: true, sessionHash: true, consumedAt: true, outcome: true },
  });
  if (!intent || intent.action !== LineAccountAction.UNLINK || !secureDigestMatch(intent.challengeHash, input.challenge)) {
    throw new ForbiddenError();
  }
  if (intent.userId !== session.userId || !lineSessionHashMatches(intent.sessionHash, session.sessionHash)) return "SESSION_CHANGED";
  if (!intent.consumedAt || intent.outcome !== LineAccountActionOutcome.SUCCEEDED) return "NOT_COMMITTED";
  if (now.getTime() - intent.consumedAt.getTime() > UNLINK_COMPLETION_WINDOW_MS) return "PROOF_EXPIRED";
  return "COMMITTED";
}

export async function getLineAccountSummary(dependencies: LineAccountDependencies = {}): Promise<{
  status: "UNLINKED" | "LINKED" | "INELIGIBLE";
  canUnlink: boolean;
  reachability: LineReachability | null;
  reachabilityObservedAt: Date | null;
  menuState: "UNKNOWN" | "APPLIED" | "MISMATCH" | "UNAVAILABLE" | null;
  cleanupState: "PENDING" | "CONFIRMED_CLEAN" | "MISMATCH" | "UNAVAILABLE" | "UNKNOWN" | null;
}> {
  const session = await (dependencies.currentSession ?? getCurrentLineSession)();
  const user = await databaseOf(dependencies).user.findUnique({ where: { id: session.userId }, select: { status: true } });
  if (!user || user.status !== UserStatus.ACTIVE) {
    return { status: "INELIGIBLE", canUnlink: false, reachability: null, reachabilityObservedAt: null, menuState: null, cleanupState: null };
  }
  const binding = await databaseOf(dependencies).lineAccountBinding.findFirst({
    where: { userId: session.userId, unlinkedAt: null },
    select: { reachability: true, reachabilityObservedAt: true, menuSyncState: true, providerCleanupState: true },
  });
  if (!binding) {
    const cleanup = await databaseOf(dependencies).lineAccountBinding.findFirst({
      where: {
        userId: session.userId, unlinkedAt: { not: null }, lineUserId: { not: null },
        providerCleanupState: { in: ["PENDING", "UNKNOWN", "UNAVAILABLE", "MISMATCH"] },
      },
      orderBy: [{ unlinkedAt: "desc" }, { id: "desc" }],
      select: { reachability: true, providerCleanupState: true },
    });
    return { status: "UNLINKED", canUnlink: false, reachability: null, reachabilityObservedAt: null, menuState: null, cleanupState: cleanup?.providerCleanupState ?? null };
  }
  const eligibleRoles = await resolveEligibleLineRoles(session.userId, databaseOf(dependencies));
  return {
    status: eligibleRoles.length ? "LINKED" : "INELIGIBLE",
    canUnlink: true,
    reachability: binding.reachability,
    reachabilityObservedAt: binding.reachabilityObservedAt ?? null,
    menuState: binding.menuSyncState,
    cleanupState: binding.providerCleanupState,
  };
}

/** Verifies that the LIFF ID token belongs to the binding's LINE user, then records
 * a provider-verified friendship observation. Returns whether the observation applied
 * to the exact binding lifecycle version that was checked.
 */
async function verifyAndRecordLineFriendship(
  binding: { id: string; lineUserId: string; lifecycleVersion: number },
  input: { idToken: string; accessToken: string },
  dependencies: LineAccountDependencies,
  database: PrismaClient,
  allowUnlinkedCleanup: boolean,
): Promise<boolean> {
  const verified = await (dependencies.verifyIdentity ?? verifyLineIdToken)(input.idToken);
  if (verified.subject !== binding.lineUserId) throw new ForbiddenError();
  const checkStartedAt = nowOf(dependencies);
  const friendship = await (dependencies.verifyFriendship ?? verifyLineFriendship)(input.accessToken, verified.subject);
  return recordLineFriendshipObservation(
    binding.id, binding.lifecycleVersion,
    friendship.friend ? LineReachability.FRIEND : LineReachability.NOT_FRIEND,
    checkStartedAt, database, allowUnlinkedCleanup,
  );
}

export async function refreshLineAccountReachability(
  input: { idToken: string; accessToken: string },
  dependencies: LineAccountDependencies = {},
): Promise<{ bindingId: string }> {
  const session = await (dependencies.currentSession ?? getCurrentLineSession)();
  const database = databaseOf(dependencies);
  const user = await database.user.findUnique({ where: { id: session.userId }, select: { status: true } });
  if (!user || user.status !== UserStatus.ACTIVE) throw new ForbiddenError();
  const select = { id: true, lineUserId: true, lifecycleVersion: true } as const;
  const binding = await database.lineAccountBinding.findFirst({
    where: { userId: session.userId, unlinkedAt: null }, select,
  }) ?? await database.lineAccountBinding.findFirst({
    where: {
      userId: session.userId, unlinkedAt: { not: null }, lineUserId: { not: null },
      providerCleanupState: { in: ["PENDING", "UNKNOWN", "UNAVAILABLE", "MISMATCH"] },
    },
    orderBy: [{ unlinkedAt: "desc" }, { id: "desc" }], select,
  });
  if (!binding?.lineUserId) throw new ForbiddenError();
  const accepted = await verifyAndRecordLineFriendship({ ...binding, lineUserId: binding.lineUserId }, input, dependencies, database, true);
  if (!accepted) throw new ForbiddenError();
  return { bindingId: binding.id };
}

/**
 * A FRIEND observation younger than this is not re-checked by the background
 * refresh. Well inside the 30-day delivery ceiling, so a user who opens DEMI in
 * LINE at least once a month keeps a fresh observation; an explicit check on the
 * LINE account page is never skipped.
 */
export const LINE_REACHABILITY_BACKGROUND_REFRESH_MIN_AGE_MS = 24 * 60 * 60 * 1000;

/** SIGNED_OUT is reported to the transport, which answers 401; nothing is thrown for it. */
export type LineReachabilityBackgroundRefreshStatus = "REFRESHED" | "FRESH" | "NO_BINDING" | "SIGNED_OUT";

function isFreshFriendObservation(binding: { reachability: LineReachability; reachabilityObservedAt: Date | null }, now: Date): boolean {
  if (binding.reachability !== LineReachability.FRIEND || !binding.reachabilityObservedAt) return false;
  const age = now.getTime() - binding.reachabilityObservedAt.getTime();
  return age >= 0 && age < LINE_REACHABILITY_BACKGROUND_REFRESH_MIN_AGE_MS;
}

/**
 * Background refresh from the Workspace LIFF entry. Same verified identity and
 * friendship check as `refreshLineAccountReachability`, for the ACTIVE binding
 * only. It never reconciles the Rich Menu or builds the account summary. A fresh
 * FRIEND observation skips the provider; NOT_FRIEND is recorded like FRIEND.
 * The per-user and global limits are consumed only before a provider call.
 */
export async function refreshLineAccountReachabilityIfStale(
  input: { idToken: string; accessToken: string },
  dependencies: LineAccountDependencies & { rateLimiter?: LineWorkflowRateLimiter } = {},
): Promise<LineReachabilityBackgroundRefreshStatus> {
  let session: CurrentLineSession;
  try {
    session = await (dependencies.currentSession ?? getCurrentLineSession)();
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) return "SIGNED_OUT";
    throw error;
  }
  const database = databaseOf(dependencies);
  const user = await database.user.findUnique({ where: { id: session.userId }, select: { status: true } });
  if (!user || user.status !== UserStatus.ACTIVE) return "NO_BINDING";
  const binding = await database.lineAccountBinding.findFirst({
    where: { userId: session.userId, unlinkedAt: null },
    select: { id: true, lineUserId: true, lifecycleVersion: true, reachability: true, reachabilityObservedAt: true },
  });
  if (!binding?.lineUserId) return "NO_BINDING";
  const now = nowOf(dependencies);
  if (isFreshFriendObservation(binding, now)) return "FRESH";
  const limiter = dependencies.rateLimiter ?? createLineWorkflowRateLimiter(database);
  if (!await limiter.consume("REACHABILITY_REFRESH_USER", session.userId, now) ||
      !await limiter.consume("REACHABILITY_REFRESH_GLOBAL", "GLOBAL", now)) {
    throw new LineFailure("LINE_RATE_LIMITED");
  }
  const accepted = await verifyAndRecordLineFriendship(
    { id: binding.id, lineUserId: binding.lineUserId, lifecycleVersion: binding.lifecycleVersion },
    input, dependencies, database, false,
  );
  // A concurrent Unlink or Relink changed the binding; that lifecycle owns its own observation.
  return accepted ? "REFRESHED" : "NO_BINDING";
}

export const lineAccountInternals = { sha256, secureDigestMatch, randomChallenge, INTENT_TTL_MS };
