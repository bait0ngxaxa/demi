import "server-only";

import { randomUUID } from "node:crypto";
import { MedicationLineReminderItemState, MedicationLineReminderOutcome, MedicationLineReminderState, PersonalMedicationStatus, Prisma, Role, UserStatus, type MedicationLineReminderDispatch, type MedicationLineReminderDispatchItem, type PrismaClient } from "@prisma/client";
import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { isLineFlexMessagesEnabled } from "@/lib/env/server";
import { LineMessagingClient, type LineFlexMessage, type LinePushResult } from "@/modules/line/adapters/line-messaging-client";
import { buildLineNotificationCard } from "@/modules/line/services/line-notification-card";
import { resolveEligibleLineRoles } from "@/modules/line/services/line-eligibility-service";
import { isFreshMedicationReminderFriend, isMedicationLineReminderOccurrenceExpired, MEDICATION_LINE_REMINDER_BATCH_SIZE, MEDICATION_LINE_REMINDER_LEASE_MS, MEDICATION_LINE_REMINDER_MAX_ATTEMPTS, MEDICATION_LINE_REMINDER_MATERIALIZE_LIMIT, MEDICATION_LINE_REMINDER_MAX_LATENESS_MS, MEDICATION_LINE_REMINDER_RETRY_WINDOW_MS, MEDICATION_LINE_REMINDER_TERMINAL_RETENTION_MS, medicationLineReminderCopy, medicationLineReminderRetryDelayMs, orderMedicationReminderNames } from "../domain/medication-line-reminders";
import { fromMedicationTimeCarrier } from "../domain/medication-local-time";
import { createReminderSourceKey, reminderBangkokToUtc } from "../domain/medication-reminder-occurrence";
import { revalidateOwnPersonalMedicationReminderOccurrence } from "./medication-reminder-occurrence-query-service";

type Database = PrismaClient;
type Claim = MedicationLineReminderDispatch;
type ReminderItem = Pick<MedicationLineReminderDispatchItem, "id" | "scheduleId" | "personalMedicationId" | "sourceUpdatedAt">;
type SafeSuppression = "STALE_SOURCE" | "AUTHORITY_CHANGED" | "OPT_IN_REVOKED" | "LINE_INELIGIBLE";
type RecipientEligibility = { eligible: true; lineUserId: string; actor: ActorContext } | { eligible: false; outcome: SafeSuppression };
type CurrentItem = { id: string; scheduleId: string; medicationName: string };
type ItemRevalidation = { current: CurrentItem[]; staleCount: number };
type FrozenCounts = { included: number; excluded: number };
type Attempt = { attemptCount: number; firstAttemptAt: Date; frozen: FrozenCounts };

/**
 * Every count is a dispatch (one Push for one recipient and minute) except `itemsIncluded` / `itemsExcluded`: the
 * medications this drain froze into, or left out of, a first attempt. An undone first attempt counts neither.
 * `quotaExhausted`: claims released because LINE rejected the Push for the monthly quota; the drain stops at the first.
 */
export type MedicationLineReminderDrainResult = { materialized: number; claimed: number; providerAccepted: number; retryScheduled: number; suppressed: number; permanentFailure: number; unknownOutcome: number; quotaExhausted: number; remainingDue: number; deliveryWindowExpired: number; itemsIncluded: number; itemsExcluded: number };
export type MedicationLineReminderDependencies = { database?: Database; now?: () => Date; push?: (lineUserId: string, text: string, retryKey: string) => Promise<LinePushResult>; /** ADR-0033: Flex Push while Flex cards are enabled. */ pushFlex?: (lineUserId: string, message: LineFlexMessage, retryKey: string) => Promise<LinePushResult>; /** Overrides DEMI_LINE_FLEX_MESSAGES_ENABLED for one drain (tests). */ flexMessages?: boolean; random?: () => number; batchSize?: number; prepare?: boolean; materialize?: boolean; shouldContinue?: () => boolean; logSummary?: (result: MedicationLineReminderDrainResult) => void };

function nowOf(input: MedicationLineReminderDependencies): Date {
  const now = new Date((input.now?.() ?? new Date()).getTime());
  if (!Number.isFinite(now.getTime())) throw new Error("Medication reminder worker clock is invalid");
  return now;
}

function occurrenceDueAt(dispatch: Pick<Claim, "localDate" | "localTime">): Date | null {
  try { return new Date(reminderBangkokToUtc(dispatch.localDate.toISOString().slice(0, 10), occurrenceLocalTime(dispatch))); } catch { return null; }
}

function occurrenceLocalTime(dispatch: Pick<Claim, "localTime">): string {
  return `${String(dispatch.localTime.getUTCHours()).padStart(2, "0")}:${String(dispatch.localTime.getUTCMinutes()).padStart(2, "0")}`;
}

// Due schedules of currently eligible recipients. Only occurrences due within [now - MAX_LATENESS, now] qualify;
// the window may span the Bangkok midnight.
function dueScheduleSource(now: Date): Prisma.Sql {
  const earliest = new Date(now.getTime() - MEDICATION_LINE_REMINDER_MAX_LATENESS_MS);
  return Prisma.sql`
    SELECT s."id" AS "scheduleId", m."id" AS "personalMedicationId", m."updatedAt" AS "sourceUpdatedAt",
      occurrence."localDate", s."localTime", due."dueAt",
      u."id" AS "recipientUserId", b."id" AS "bindingId", b."lifecycleVersion" AS "bindingLifecycleVersion", p."preferenceVersion"
    FROM "MedicationSchedule" s
    JOIN "PersonalMedication" m ON m."id" = s."personalMedicationId" AND m."status" = 'ACTIVE'::"PersonalMedicationStatus"
    JOIN "PatientProfile" pp ON pp."id" = m."patientProfileId"
    JOIN "Person" person ON person."id" = pp."personId"
    JOIN "User" u ON u."personId" = person."id" AND u."status" = 'ACTIVE'::"UserStatus"
    JOIN "UserRole" role ON role."userId" = u."id" AND role."role" = 'PATIENT'::"Role"
    JOIN "LineMedicationReminderPreference" p ON p."userId" = u."id" AND p."enabled" = TRUE
    JOIN "LineAccountBinding" b ON b."id" = p."bindingId" AND b."userId" = u."id" AND b."unlinkedAt" IS NULL AND b."lineUserId" IS NOT NULL AND b."lifecycleVersion" = p."bindingLifecycleVersion"
    CROSS JOIN LATERAL (SELECT DISTINCT timezone('Asia/Bangkok', instant)::date AS "localDate" FROM unnest(ARRAY[${earliest}::timestamptz, ${now}::timestamptz]) AS instant) occurrence
    CROSS JOIN LATERAL (SELECT ((occurrence."localDate" + s."localTime") AT TIME ZONE 'Asia/Bangkok') AS "dueAt") due
    WHERE due."dueAt" >= ${earliest}::timestamptz AND due."dueAt" <= ${now}::timestamptz
      AND NOT EXISTS (SELECT 1 FROM "LineAccountBinding" extra WHERE extra."userId" = u."id" AND extra."unlinkedAt" IS NULL AND extra."id" <> b."id")
  `;
}

/**
 * ADR-0038: one dispatch per (recipient, localDate, localTime) and one item per due schedule, committed together so
 * no worker claims a dispatch without its items. Returns the number of dispatches inserted. Read Committed lets the
 * item statement see a dispatch that a concurrent materialization just committed.
 */
async function materializeDueOccurrences(database: Database, now: Date): Promise<number> {
  return database.$transaction(async (transaction) => {
    const dispatches = await transaction.$executeRaw(Prisma.sql`
      INSERT INTO "MedicationLineReminderDispatch" (
        "id", "localDate", "localTime", "dueAt", "recipientUserId", "bindingId", "bindingLifecycleVersion", "preferenceVersion", "state", "createdAt", "updatedAt"
      )
      SELECT gen_random_uuid(), grouped."localDate", grouped."localTime", grouped."dueAt", grouped."recipientUserId", grouped."bindingId",
        grouped."bindingLifecycleVersion", grouped."preferenceVersion", 'PENDING'::"MedicationLineReminderState", ${now}, ${now}
      FROM (
        SELECT DISTINCT source."localDate", source."localTime", source."dueAt", source."recipientUserId", source."bindingId",
          source."bindingLifecycleVersion", source."preferenceVersion"
        FROM (${dueScheduleSource(now)}) source
      ) grouped
      WHERE NOT EXISTS (
        SELECT 1 FROM "MedicationLineReminderDispatch" d
        WHERE d."recipientUserId" = grouped."recipientUserId" AND d."localDate" = grouped."localDate" AND d."localTime" = grouped."localTime"
      )
      ORDER BY grouped."dueAt" ASC, grouped."recipientUserId" ASC
      LIMIT ${MEDICATION_LINE_REMINDER_MATERIALIZE_LIMIT}
      ON CONFLICT ("recipientUserId", "localDate", "localTime") DO NOTHING
    `);
    // A schedule materialized after its dispatch was frozen or settled is recorded as EXCLUDED (D5). The share lock
    // waits for a concurrent freeze, so an item never stays CANDIDATE behind a freeze it did not see.
    await transaction.$executeRaw(Prisma.sql`
      INSERT INTO "MedicationLineReminderDispatchItem" (
        "id", "dispatchId", "scheduleId", "personalMedicationId", "localDate", "localTime", "sourceUpdatedAt", "state", "createdAt", "updatedAt"
      )
      SELECT gen_random_uuid(), d."id", source."scheduleId", source."personalMedicationId", d."localDate", d."localTime", source."sourceUpdatedAt",
        (CASE WHEN d."itemsFrozenAt" IS NULL AND d."terminalAt" IS NULL THEN 'CANDIDATE' ELSE 'EXCLUDED' END)::"MedicationLineReminderItemState", ${now}, ${now}
      FROM (${dueScheduleSource(now)}) source
      JOIN "MedicationLineReminderDispatch" d
        ON d."recipientUserId" = source."recipientUserId" AND d."localDate" = source."localDate" AND d."localTime" = source."localTime"
      WHERE NOT EXISTS (
        SELECT 1 FROM "MedicationLineReminderDispatchItem" i
        WHERE i."scheduleId" = source."scheduleId" AND i."localDate" = source."localDate" AND i."localTime" = source."localTime"
      )
      ORDER BY source."dueAt" ASC, source."recipientUserId" ASC, source."scheduleId" ASC
      FOR SHARE OF d
      ON CONFLICT ("scheduleId", "localDate", "localTime") DO NOTHING
    `);
    return dispatches;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
}

async function closeExhausted(database: Database, now: Date): Promise<number> {
  return database.medicationLineReminderDispatch.updateMany({ where: { state: MedicationLineReminderState.CLAIMED, attemptCount: { gte: MEDICATION_LINE_REMINDER_MAX_ATTEMPTS }, leaseExpiresAt: { lte: now } }, data: { state: MedicationLineReminderState.OUTCOME_UNKNOWN, leaseToken: null, leaseExpiresAt: null, safeOutcome: MedicationLineReminderOutcome.PROCESS_OUTCOME_UNKNOWN, terminalAt: now, updatedAt: now } }).then(({ count }) => count);
}

// Never-attempted rows (e.g. after a worker outage or backlog) are suppressed in bulk so they neither reach LINE
// late nor consume claim slots ahead of current occurrences. Attempted rows keep the retry-window semantics.
async function expireLateFirstAttempts(database: Database, now: Date): Promise<number> {
  const earliest = new Date(now.getTime() - MEDICATION_LINE_REMINDER_MAX_LATENESS_MS);
  return database.$executeRaw(Prisma.sql`
    UPDATE "MedicationLineReminderDispatch" SET "state" = 'SUPPRESSED'::"MedicationLineReminderState",
      "safeOutcome" = 'DELIVERY_WINDOW_EXPIRED'::"MedicationLineReminderOutcome", "leaseToken" = NULL, "leaseExpiresAt" = NULL, "terminalAt" = ${now}, "updatedAt" = ${now}
    WHERE "attemptCount" = 0 AND "firstAttemptAt" IS NULL
      AND ("state" = 'PENDING'::"MedicationLineReminderState" OR ("state" = 'CLAIMED'::"MedicationLineReminderState" AND "leaseExpiresAt" <= ${now}))
      AND (("localDate" + "localTime") AT TIME ZONE 'Asia/Bangkok') < ${earliest}::timestamptz
  `);
}

async function claim(database: Database, now: Date): Promise<Claim | null> {
  const leaseToken = randomUUID();
  const leaseExpiresAt = new Date(now.getTime() + MEDICATION_LINE_REMINDER_LEASE_MS);
  const rows = await database.$transaction((tx) => tx.$queryRaw<Claim[]>(Prisma.sql`
    WITH candidate AS (
      SELECT "id" FROM "MedicationLineReminderDispatch"
      WHERE "attemptCount" < ${MEDICATION_LINE_REMINDER_MAX_ATTEMPTS}
        AND (("state" IN ('PENDING'::"MedicationLineReminderState", 'RETRY_SCHEDULED'::"MedicationLineReminderState") AND "dueAt" <= ${now})
          OR ("state" = 'CLAIMED'::"MedicationLineReminderState" AND "leaseExpiresAt" <= ${now}))
      ORDER BY ("firstAttemptAt" IS NULL) DESC, "dueAt" ASC, "createdAt" ASC, "id" ASC FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE "MedicationLineReminderDispatch" n SET "state" = 'CLAIMED'::"MedicationLineReminderState", "leaseToken" = ${leaseToken}::uuid,
      "leaseExpiresAt" = ${leaseExpiresAt}, "terminalAt" = NULL, "updatedAt" = ${now}
    FROM candidate WHERE n."id" = candidate."id" RETURNING n.*
  `), { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  return rows[0] ?? null;
}

/** The recipient-level checks: account, role, binding, opt-in and friendship. Never reads a medication. */
async function recipientEligibility(database: Database, dispatch: Claim, now: Date): Promise<RecipientEligibility> {
  if (!dispatch.bindingId || dispatch.bindingLifecycleVersion === null || dispatch.preferenceVersion === null) return { eligible: false, outcome: MedicationLineReminderOutcome.AUTHORITY_CHANGED };
  return database.$transaction(async (transaction): Promise<RecipientEligibility> => {
    const user = await transaction.user.findUnique({ where: { id: dispatch.recipientUserId }, select: { id: true, personId: true, status: true, roles: { select: { role: true } } } });
    if (!user || user.status !== UserStatus.ACTIVE || !user.roles.some(({ role }) => role === Role.PATIENT) || !((await resolveEligibleLineRoles(user.id, transaction)).includes(Role.PATIENT))) return { eligible: false, outcome: MedicationLineReminderOutcome.AUTHORITY_CHANGED };
    const actor: ActorContext = { userId: user.id, personId: user.personId, roles: [Role.PATIENT], hospitalMemberships: [], osmHospitalRelationships: [] };
    const [allBindings, preference] = await Promise.all([
      transaction.lineAccountBinding.findMany({ where: { userId: user.id, unlinkedAt: null }, orderBy: { id: "asc" }, take: 2, select: { id: true, lifecycleVersion: true, lineUserId: true, reachability: true, reachabilityObservedAt: true } }),
      transaction.lineMedicationReminderPreference.findUnique({ where: { userId: user.id }, select: { enabled: true, bindingId: true, bindingLifecycleVersion: true, preferenceVersion: true } }),
    ]);
    const binding = allBindings[0];
    if (allBindings.length !== 1 || binding?.id !== dispatch.bindingId || binding.lifecycleVersion !== dispatch.bindingLifecycleVersion || !binding.lineUserId) return { eligible: false, outcome: MedicationLineReminderOutcome.LINE_INELIGIBLE };
    if (!preference?.enabled || preference.bindingId !== dispatch.bindingId || preference.bindingLifecycleVersion !== dispatch.bindingLifecycleVersion || preference.preferenceVersion !== dispatch.preferenceVersion) return { eligible: false, outcome: MedicationLineReminderOutcome.OPT_IN_REVOKED };
    if (!isFreshMedicationReminderFriend({ reachability: binding.reachability, observedAt: binding.reachabilityObservedAt, now })) return { eligible: false, outcome: MedicationLineReminderOutcome.LINE_INELIGIBLE };
    return { eligible: true, lineUserId: binding.lineUserId, actor };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

/** Before the freeze the candidates are checked; afterwards only the frozen items are (D2, D4). */
async function attemptItems(database: Database, dispatch: Claim): Promise<ReminderItem[]> {
  return database.medicationLineReminderDispatchItem.findMany({
    where: { dispatchId: dispatch.id, state: dispatch.itemsFrozenAt ? MedicationLineReminderItemState.INCLUDED : MedicationLineReminderItemState.CANDIDATE },
    orderBy: { scheduleId: "asc" },
    select: { id: true, scheduleId: true, personalMedicationId: true, sourceUpdatedAt: true },
  });
}

/** The medication-level checks, one item at a time. A failing item is stale; the caller decides what that means. */
async function itemRevalidation(database: Database, dispatch: Claim, actor: ActorContext, items: readonly ReminderItem[]): Promise<ItemRevalidation> {
  // The dueAt column becomes the next-attempt time after a retry; the occurrence instant comes from its immutable key.
  const dueAt = occurrenceDueAt(dispatch);
  if (!dueAt || items.length === 0) return { current: [], staleCount: items.length };
  const localDate = dispatch.localDate.toISOString().slice(0, 10);
  const localTime = occurrenceLocalTime(dispatch);
  const schedules = await database.medicationSchedule.findMany({
    where: { id: { in: items.map(({ scheduleId }) => scheduleId) } },
    select: { id: true, localTime: true, personalMedication: { select: { id: true, status: true, updatedAt: true, medicationName: true, patientProfile: { select: { personId: true } } } } },
  });
  const scheduleById = new Map(schedules.map((schedule) => [schedule.id, schedule]));
  const current: CurrentItem[] = [];
  for (const item of items) {
    const schedule = scheduleById.get(item.scheduleId);
    if (!schedule) continue;
    const medication = schedule.personalMedication;
    if (medication.id !== item.personalMedicationId || medication.status !== PersonalMedicationStatus.ACTIVE
      || medication.updatedAt.getTime() !== item.sourceUpdatedAt.getTime() || medication.patientProfile.personId !== actor.personId) continue;
    let scheduleTime: string;
    try { scheduleTime = fromMedicationTimeCarrier(schedule.localTime); } catch { continue; }
    if (scheduleTime !== localTime) continue;
    const aggregateVersion = item.sourceUpdatedAt.toISOString();
    const source = await revalidateOwnPersonalMedicationReminderOccurrence(actor, {
      sourceKey: createReminderSourceKey(item.scheduleId, localDate),
      sourceVersion: 1,
      kind: "PERSONAL_MEDICATION_DAILY",
      personalMedicationId: item.personalMedicationId,
      localDate,
      localTime,
      dueAt: dueAt.toISOString(),
      aggregateVersion,
    }, { database });
    // ADR-0033: the name is part of the medication's version (updatedAt), so a rename makes the item stale.
    if (source.status === "CURRENT" && source.aggregateVersion === aggregateVersion) current.push({ id: item.id, scheduleId: item.scheduleId, medicationName: medication.medicationName });
  }
  return { current, staleCount: items.length - current.length };
}

async function settle(database: Database | Prisma.TransactionClient, dispatch: Claim, input: { state: MedicationLineReminderState; outcome: MedicationLineReminderOutcome | null; now: Date; dueAt?: Date; terminal: boolean }): Promise<boolean> {
  const result = await database.medicationLineReminderDispatch.updateMany({ where: { id: dispatch.id, state: MedicationLineReminderState.CLAIMED, leaseToken: dispatch.leaseToken }, data: { state: input.state, safeOutcome: input.outcome, dueAt: input.dueAt ?? dispatch.dueAt, leaseToken: null, leaseExpiresAt: null, terminalAt: input.terminal ? input.now : null, updatedAt: input.now } });
  return result.count === 1;
}

// A first attempt (never reserved before this claim) must start within the lateness tolerance of the occurrence
// instant; genuine retries are governed by the retry window instead.
function firstAttemptDeadlinePassed(dispatch: Claim, now: Date): boolean {
  if (dispatch.firstAttemptAt) return false;
  const dueAt = occurrenceDueAt(dispatch);
  return !dueAt || isMedicationLineReminderOccurrenceExpired(dueAt, now);
}

// Puts every item of an undone first attempt back, so the next claim freezes again from current data.
async function unfreezeItems(transaction: Prisma.TransactionClient, dispatchId: string, now: Date): Promise<void> {
  await transaction.medicationLineReminderDispatchItem.updateMany({ where: { dispatchId }, data: { state: MedicationLineReminderItemState.CANDIDATE, updatedAt: now } });
}

/** Reserves one attempt. The first one also freezes the items: `current` is INCLUDED, every other item EXCLUDED. */
async function reserveAttempt(database: Database, dispatch: Claim, current: readonly CurrentItem[], now: Date): Promise<Attempt | "DEADLINE_PASSED" | null> {
  if (firstAttemptDeadlinePassed(dispatch, now)) return "DEADLINE_PASSED";
  const firstAttemptAt = dispatch.firstAttemptAt ?? now;
  return database.$transaction(async (transaction): Promise<Attempt | null> => {
    const result = await transaction.medicationLineReminderDispatch.updateMany({ where: { id: dispatch.id, state: MedicationLineReminderState.CLAIMED, leaseToken: dispatch.leaseToken, leaseExpiresAt: { gt: now }, attemptCount: dispatch.attemptCount, firstAttemptAt: dispatch.firstAttemptAt }, data: { attemptCount: { increment: 1 }, firstAttemptAt, itemsFrozenAt: dispatch.itemsFrozenAt ?? now, lastAttemptAt: now, leaseExpiresAt: new Date(now.getTime() + MEDICATION_LINE_REMINDER_LEASE_MS), safeOutcome: MedicationLineReminderOutcome.PROCESS_OUTCOME_UNKNOWN, updatedAt: now } });
    if (result.count !== 1) return null;
    const attempt = { attemptCount: dispatch.attemptCount + 1, firstAttemptAt };
    if (dispatch.itemsFrozenAt) return { ...attempt, frozen: { included: 0, excluded: 0 } };
    const candidates = { dispatchId: dispatch.id, state: MedicationLineReminderItemState.CANDIDATE };
    const included = await transaction.medicationLineReminderDispatchItem.updateMany({ where: { ...candidates, id: { in: current.map(({ id }) => id) } }, data: { state: MedicationLineReminderItemState.INCLUDED, updatedAt: now } });
    const excluded = await transaction.medicationLineReminderDispatchItem.updateMany({ where: candidates, data: { state: MedicationLineReminderItemState.EXCLUDED, updatedAt: now } });
    return { ...attempt, frozen: { included: included.count, excluded: excluded.count } };
  });
}

// Suppresses an unreserved claim whose items are stale, without calling LINE. Returns the number of candidates it
// excluded (none once the items are frozen), or null when this worker no longer owns the claim.
async function suppressStale(database: Database, dispatch: Claim, now: Date): Promise<number | null> {
  return database.$transaction(async (transaction) => {
    if (!await settle(transaction, dispatch, { state: MedicationLineReminderState.SUPPRESSED, outcome: MedicationLineReminderOutcome.STALE_SOURCE, now, terminal: true })) return null;
    const excluded = await transaction.medicationLineReminderDispatchItem.updateMany({ where: { dispatchId: dispatch.id, state: MedicationLineReminderItemState.CANDIDATE }, data: { state: MedicationLineReminderItemState.EXCLUDED, updatedAt: now } });
    return excluded.count;
  });
}

// Suppresses a reserved attempt before LINE was invoked when its first-attempt deadline has passed,
// restoring the attempt fields so the row does not record a provider attempt that never happened.
async function cancelReservedAttempt(database: Database, dispatch: Claim, outcome: MedicationLineReminderOutcome, now: Date): Promise<boolean> {
  return database.$transaction(async (transaction) => {
    const result = await transaction.medicationLineReminderDispatch.updateMany({ where: { id: dispatch.id, state: MedicationLineReminderState.CLAIMED, leaseToken: dispatch.leaseToken, attemptCount: dispatch.attemptCount + 1 }, data: { state: MedicationLineReminderState.SUPPRESSED, safeOutcome: outcome, attemptCount: dispatch.attemptCount, firstAttemptAt: dispatch.firstAttemptAt, itemsFrozenAt: dispatch.itemsFrozenAt, lastAttemptAt: dispatch.lastAttemptAt, leaseToken: null, leaseExpiresAt: null, terminalAt: now, updatedAt: now } });
    if (result.count !== 1) return false;
    if (!dispatch.firstAttemptAt) await unfreezeItems(transaction, dispatch.id, now);
    return true;
  });
}

/**
 * ADR-0033, ADR-0038: renders the frozen items at send time. The time is the dispatch's immutable key and an edit of
 * any frozen medication makes the dispatch stale, so every attempt sends one payload with one retry key. A card that
 * cannot be built (no Workspace LIFF) is a permanent failure without a provider call, never a degraded link.
 */
async function dispatchReminder(final: { lineUserId: string; localTime: string; medicationNames: readonly string[] }, retryKey: string, flexMessages: boolean, dependencies: MedicationLineReminderDependencies): Promise<LinePushResult> {
  const copy = medicationLineReminderCopy({ localTime: final.localTime, medicationNames: final.medicationNames });
  if (!flexMessages) return (dependencies.push ?? ((lineUserId, text, key) => new LineMessagingClient().pushText(lineUserId, text, key)))(final.lineUserId, copy.text, retryKey);
  let message: LineFlexMessage;
  try { message = buildLineNotificationCard(copy.card); }
  catch (error: unknown) {
    console.error("medication_line_reminder_card_unavailable", { cause: error instanceof Error ? error.name : "unknown" });
    return { kind: "PERMANENT_FAILURE" };
  }
  return (dependencies.pushFlex ?? ((lineUserId, flex, key) => new LineMessagingClient().pushMessages(lineUserId, [flex], key)))(final.lineUserId, message, retryKey);
}
function countOutcome(result: MedicationLineReminderDrainResult, state: MedicationLineReminderState | null): void {
  if (state === MedicationLineReminderState.PROVIDER_ACCEPTED) result.providerAccepted += 1;
  else if (state === MedicationLineReminderState.RETRY_SCHEDULED) result.retryScheduled += 1;
  else if (state === MedicationLineReminderState.SUPPRESSED) result.suppressed += 1;
  else if (state === MedicationLineReminderState.PERMANENT_FAILURE) result.permanentFailure += 1;
  else if (state === MedicationLineReminderState.OUTCOME_UNKNOWN) result.unknownOutcome += 1;
}

async function finish(database: Database, dispatch: Claim, attempt: Pick<Attempt, "attemptCount" | "firstAttemptAt">, outcome: Exclude<LinePushResult, { kind: "QUOTA_EXHAUSTED" }>, dependencies: MedicationLineReminderDependencies): Promise<MedicationLineReminderState | null> {
  const now = nowOf(dependencies);
  if (outcome.kind === "ACCEPTED" || outcome.kind === "DUPLICATE_ACCEPTED") {
    const state = await settle(database, dispatch, { state: MedicationLineReminderState.PROVIDER_ACCEPTED, outcome: null, now, terminal: true });
    return state ? MedicationLineReminderState.PROVIDER_ACCEPTED : null;
  }
  if (outcome.kind === "PERMANENT_FAILURE") {
    const state = await settle(database, dispatch, { state: MedicationLineReminderState.PERMANENT_FAILURE, outcome: MedicationLineReminderOutcome.PERMANENT_HTTP_FAILURE, now, terminal: true });
    return state ? MedicationLineReminderState.PERMANENT_FAILURE : null;
  }
  const insideWindow = now.getTime() - attempt.firstAttemptAt.getTime() < MEDICATION_LINE_REMINDER_RETRY_WINDOW_MS;
  if (attempt.attemptCount < MEDICATION_LINE_REMINDER_MAX_ATTEMPTS && insideWindow) {
    const retryAt = new Date(now.getTime() + medicationLineReminderRetryDelayMs(attempt.attemptCount, dependencies.random));
    const safe = outcome.kind === "RETRYABLE_HTTP_FAILURE" ? MedicationLineReminderOutcome.TRANSIENT_HTTP_FAILURE : MedicationLineReminderOutcome.AMBIGUOUS_TRANSPORT_FAILURE;
    if (retryAt.getTime() - attempt.firstAttemptAt.getTime() < MEDICATION_LINE_REMINDER_RETRY_WINDOW_MS) {
      const saved = await settle(database, dispatch, { state: MedicationLineReminderState.RETRY_SCHEDULED, outcome: safe, now, dueAt: retryAt, terminal: false });
      return saved ? MedicationLineReminderState.RETRY_SCHEDULED : null;
    }
  }
  const unknown = outcome.kind === "AMBIGUOUS_TRANSPORT_FAILURE";
  const state = unknown ? MedicationLineReminderState.OUTCOME_UNKNOWN : MedicationLineReminderState.PERMANENT_FAILURE;
  const safe = unknown ? MedicationLineReminderOutcome.AMBIGUOUS_TRANSPORT_FAILURE : MedicationLineReminderOutcome.RETRY_WINDOW_EXPIRED;
  const saved = await settle(database, dispatch, { state, outcome: safe, now, terminal: true });
  return saved ? state : null;
}

// A budget stop before dispatch, or a monthly-quota 429 that LINE did not accept, must release only this
// worker's lease and undo the reservation, so no attempt is consumed and dueAt is unchanged. A released
// never-attempted row still expires through the first-attempt lateness (DELIVERY_WINDOW_EXPIRED).
async function releaseUndispatchedClaim(database: Database, dispatch: Claim, reserved: boolean, now: Date): Promise<void> {
  await database.$transaction(async (transaction) => {
    const result = await transaction.medicationLineReminderDispatch.updateMany({
      where: { id: dispatch.id, state: MedicationLineReminderState.CLAIMED, leaseToken: dispatch.leaseToken, attemptCount: dispatch.attemptCount + (reserved ? 1 : 0) },
      data: { state: dispatch.firstAttemptAt ? MedicationLineReminderState.RETRY_SCHEDULED : MedicationLineReminderState.PENDING,
        attemptCount: dispatch.attemptCount, firstAttemptAt: dispatch.firstAttemptAt, itemsFrozenAt: dispatch.itemsFrozenAt, lastAttemptAt: dispatch.lastAttemptAt,
        safeOutcome: dispatch.safeOutcome, leaseToken: null, leaseExpiresAt: null, updatedAt: now },
    });
    if (result.count === 1 && reserved && !dispatch.firstAttemptAt) await unfreezeItems(transaction, dispatch.id, now);
  });
}

function countFrozenItems(result: MedicationLineReminderDrainResult, { included, excluded }: FrozenCounts): void {
  result.itemsIncluded += included;
  result.itemsExcluded += excluded;
}

export async function drainMedicationLineReminderOutbox(dependencies: MedicationLineReminderDependencies = {}): Promise<MedicationLineReminderDrainResult> {
  const database = dependencies.database ?? getPrisma();
  const batchSize = dependencies.batchSize ?? MEDICATION_LINE_REMINDER_BATCH_SIZE;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MEDICATION_LINE_REMINDER_BATCH_SIZE) throw new RangeError("Medication reminder batch exceeds its bound");
  const materialized = dependencies.materialize === false ? 0 : await materializeDueOccurrences(database, nowOf(dependencies));
  const expired = dependencies.prepare === false ? 0 : await expireLateFirstAttempts(database, nowOf(dependencies));
  const result: MedicationLineReminderDrainResult = { materialized, claimed: 0, providerAccepted: 0, retryScheduled: 0, suppressed: expired, deliveryWindowExpired: expired, remainingDue: 0, permanentFailure: 0, quotaExhausted: 0, itemsIncluded: 0, itemsExcluded: 0, unknownOutcome: dependencies.prepare === false ? 0 : await closeExhausted(database, nowOf(dependencies)) };
  const flexMessages = dependencies.flexMessages ?? isLineFlexMessagesEnabled();
  for (let index = 0; index < batchSize; index += 1) {
    if (dependencies.shouldContinue && !dependencies.shouldContinue()) break;
    const dispatch = await claim(database, nowOf(dependencies));
    if (!dispatch) break;
    result.claimed += 1;
    const checkedAt = nowOf(dependencies);
    if (dispatch.firstAttemptAt && checkedAt.getTime() - dispatch.firstAttemptAt.getTime() >= MEDICATION_LINE_REMINDER_RETRY_WINDOW_MS) {
      const isAmbiguous = dispatch.safeOutcome === MedicationLineReminderOutcome.AMBIGUOUS_TRANSPORT_FAILURE || dispatch.safeOutcome === MedicationLineReminderOutcome.PROCESS_OUTCOME_UNKNOWN;
      const state = isAmbiguous ? MedicationLineReminderState.OUTCOME_UNKNOWN : MedicationLineReminderState.PERMANENT_FAILURE;
      const settled = await settle(database, dispatch, { state, outcome: isAmbiguous ? MedicationLineReminderOutcome.AMBIGUOUS_TRANSPORT_FAILURE : MedicationLineReminderOutcome.RETRY_WINDOW_EXPIRED, now: checkedAt, terminal: true });
      if (settled) countOutcome(result, state);
      continue;
    }
    if (!dispatch.firstAttemptAt) {
      const dueAt = occurrenceDueAt(dispatch);
      if (!dueAt || isMedicationLineReminderOccurrenceExpired(dueAt, checkedAt)) {
        const settled = await settle(database, dispatch, { state: MedicationLineReminderState.SUPPRESSED, outcome: dueAt ? MedicationLineReminderOutcome.DELIVERY_WINDOW_EXPIRED : MedicationLineReminderOutcome.STALE_SOURCE, now: checkedAt, terminal: true });
        if (settled) {
          countOutcome(result, MedicationLineReminderState.SUPPRESSED);
          if (dueAt) result.deliveryWindowExpired += 1;
        }
        continue;
      }
    }
    const recipient = await recipientEligibility(database, dispatch, checkedAt);
    if (!recipient.eligible) {
      const settled = await settle(database, dispatch, { state: MedicationLineReminderState.SUPPRESSED, outcome: recipient.outcome, now: nowOf(dependencies), terminal: true });
      if (settled) countOutcome(result, MedicationLineReminderState.SUPPRESSED);
      continue;
    }
    const checked = await itemRevalidation(database, dispatch, recipient.actor, await attemptItems(database, dispatch));
    // Before the freeze a stale item is only left out (D3); a stale frozen item stops the whole dispatch (D4).
    if (checked.current.length === 0 || (dispatch.itemsFrozenAt && checked.staleCount > 0)) {
      const excluded = await suppressStale(database, dispatch, nowOf(dependencies));
      if (excluded !== null) { countOutcome(result, MedicationLineReminderState.SUPPRESSED); countFrozenItems(result, { included: 0, excluded }); }
      continue;
    }
    if (dependencies.shouldContinue && !dependencies.shouldContinue()) {
      await releaseUndispatchedClaim(database, dispatch, false, nowOf(dependencies));
      break;
    }
    const attempt = await reserveAttempt(database, dispatch, checked.current, nowOf(dependencies));
    if (attempt === "DEADLINE_PASSED") {
      const settled = await settle(database, dispatch, { state: MedicationLineReminderState.SUPPRESSED, outcome: MedicationLineReminderOutcome.DELIVERY_WINDOW_EXPIRED, now: nowOf(dependencies), terminal: true });
      if (settled) { countOutcome(result, MedicationLineReminderState.SUPPRESSED); result.deliveryWindowExpired += 1; }
      continue;
    }
    if (!attempt) continue;
    const frozen: Claim = { ...dispatch, itemsFrozenAt: dispatch.itemsFrozenAt ?? attempt.firstAttemptAt };
    const finalRecipient = await recipientEligibility(database, frozen, nowOf(dependencies));
    const finalItems = finalRecipient.eligible ? await itemRevalidation(database, frozen, finalRecipient.actor, await attemptItems(database, frozen)) : null;
    if (!finalRecipient.eligible || !finalItems || finalItems.current.length === 0 || finalItems.staleCount > 0) {
      const outcome = finalRecipient.eligible ? MedicationLineReminderOutcome.STALE_SOURCE : finalRecipient.outcome;
      const settled = await settle(database, dispatch, { state: MedicationLineReminderState.SUPPRESSED, outcome, now: nowOf(dependencies), terminal: true });
      if (settled) { countOutcome(result, MedicationLineReminderState.SUPPRESSED); countFrozenItems(result, attempt.frozen); }
      continue;
    }
    const dispatchAt = nowOf(dependencies);
    if (firstAttemptDeadlinePassed(dispatch, dispatchAt)) {
      if (await cancelReservedAttempt(database, dispatch, MedicationLineReminderOutcome.DELIVERY_WINDOW_EXPIRED, dispatchAt)) { countOutcome(result, MedicationLineReminderState.SUPPRESSED); result.deliveryWindowExpired += 1; }
      continue;
    }
    if (dependencies.shouldContinue && !dependencies.shouldContinue()) {
      await releaseUndispatchedClaim(database, dispatch, true, nowOf(dependencies));
      break;
    }
    let provider: LinePushResult;
    try { provider = await dispatchReminder({ lineUserId: finalRecipient.lineUserId, localTime: occurrenceLocalTime(dispatch), medicationNames: orderMedicationReminderNames(finalItems.current) }, dispatch.retryKey, flexMessages, dependencies); }
    catch { provider = { kind: "AMBIGUOUS_TRANSPORT_FAILURE" }; }
    if (provider.kind === "QUOTA_EXHAUSTED") {
      // The channel's monthly quota is shared by every recipient: wait for quota instead of spending attempts.
      await releaseUndispatchedClaim(database, dispatch, true, nowOf(dependencies));
      result.quotaExhausted += 1;
      break;
    }
    countFrozenItems(result, attempt.frozen);
    countOutcome(result, await finish(database, dispatch, attempt, provider, dependencies));
  }
  const checkedAt = nowOf(dependencies);
  result.remainingDue = await database.medicationLineReminderDispatch.count({ where: {
    attemptCount: { lt: MEDICATION_LINE_REMINDER_MAX_ATTEMPTS },
    OR: [
      { state: { in: [MedicationLineReminderState.PENDING, MedicationLineReminderState.RETRY_SCHEDULED] }, dueAt: { lte: checkedAt } },
      { state: MedicationLineReminderState.CLAIMED, leaseExpiresAt: { lte: checkedAt } },
    ],
  } });
  (dependencies.logSummary ?? ((summary) => console.info("medication_line_reminder_drain", summary)))(result);
  return result;
}

export async function purgeTerminalMedicationLineReminderNotifications(input: { database?: Database; now?: Date; batchSize?: number } = {}): Promise<number> {
  const batchSize = input.batchSize ?? 100;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) throw new RangeError("Reminder purge batch exceeds its bound");
  const database = input.database ?? getPrisma();
  const now = new Date((input.now ?? new Date()).getTime());
  const cutoff = new Date(now.getTime() - MEDICATION_LINE_REMINDER_TERMINAL_RETENTION_MS);
  return database.$executeRaw`WITH expired AS (
    SELECT "id" FROM "MedicationLineReminderDispatch" WHERE "terminalAt" < ${cutoff}
      AND "state" IN ('PROVIDER_ACCEPTED'::"MedicationLineReminderState", 'SUPPRESSED'::"MedicationLineReminderState", 'PERMANENT_FAILURE'::"MedicationLineReminderState", 'OUTCOME_UNKNOWN'::"MedicationLineReminderState")
    ORDER BY "terminalAt" ASC, "id" ASC FOR UPDATE SKIP LOCKED LIMIT ${batchSize}
  ) DELETE FROM "MedicationLineReminderDispatch" n USING expired WHERE n."id" = expired."id"`;
}

export const medicationLineReminderDeliveryInternals = { materializeDueOccurrences, nowOf, finish };
