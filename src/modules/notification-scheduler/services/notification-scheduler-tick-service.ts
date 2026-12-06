import "server-only";

import { performance } from "node:perf_hooks";
import { Prisma, type PrismaClient } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { APPOINTMENT_LINE_NOTIFICATION_BATCH_SIZE } from "@/modules/appointments/domain/appointment-line-notifications";
import {
  drainAppointmentLineNotificationOutbox,
  purgeTerminalAppointmentLineNotifications,
} from "@/modules/appointments/services/appointment-line-notification-delivery-service";
import { LineMessagingClient } from "@/modules/line/adapters/line-messaging-client";
import { MEDICATION_LINE_REMINDER_BATCH_SIZE, MEDICATION_LINE_REMINDER_MATERIALIZE_LIMIT } from "@/modules/medications/domain/medication-line-reminders";
import {
  drainMedicationLineReminderOutbox,
  purgeTerminalMedicationLineReminderNotifications,
} from "@/modules/medications/services/medication-line-reminder-delivery-service";
import { InfrastructureError } from "@/shared/errors/application-error";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";

/** Ticks closer than this to the last completed tick are skipped. */
export const NOTIFICATION_SCHEDULER_MIN_INTERVAL_MS = 60_000;
/** Stop launching work at 180 s; every owned provider attempt settles before the tick returns. */
export const NOTIFICATION_SCHEDULER_LAUNCH_BUDGET_MS = 180_000;
/** Small sequential turns bound the wait before the other queue gets an opportunity. */
export const NOTIFICATION_SCHEDULER_DRAIN_BATCH_SIZE = Math.min(
  5,
  APPOINTMENT_LINE_NOTIFICATION_BATCH_SIZE,
  MEDICATION_LINE_REMINDER_BATCH_SIZE,
);
/** At most 400 claims per queue / 800 globally, with one provider request in flight. */
export const NOTIFICATION_SCHEDULER_MAX_BATCHES_PER_QUEUE = 80;
/** The tick reads LINE's message quota at most this often; readiness only reads the stored snapshot. */
export const LINE_QUOTA_SNAPSHOT_MIN_INTERVAL_MS = 15 * 60_000;
// Bounds the lock-holding callback below the route metadata limit and the self-hosted systemd caller deadline.
const LOCK_TRANSACTION_TIMEOUT_MS = 290_000;
// Arbitrary application-wide key reserved for the notification scheduler tick (pg_try_advisory_xact_lock).
const NOTIFICATION_SCHEDULER_LOCK_KEY = 4_201_028_001;

export type NotificationSchedulerStepName = "medicationDrain" | "appointmentDrain" | "appointmentPurge" | "medicationPurge";

/** Aggregate counts only; never user, binding, appointment or medication identifiers. */
export type NotificationSchedulerStepReport = {
  status: "COMPLETED" | "FAILED" | "DEFERRED" | "NOT_STARTED";
  deferredReason?: "EXECUTION_BUDGET" | "BATCH_LIMIT" | "LINE_QUOTA_EXHAUSTED";
  batches: number;
  counts: Record<string, number>;
};

/** Telemetry only: never a step and never part of the tick status. */
export type LineQuotaSnapshotOutcome = "REFRESHED" | "SKIPPED_FRESH" | "SKIPPED_BUDGET" | "UNAVAILABLE";

export type NotificationSchedulerTickResult =
  | { status: "SKIPPED"; reason: "LOCK_BUSY" | "TOO_SOON" }
  | {
    status: "COMPLETED" | "FAILED" | "DEFERRED";
    durationMs: number;
    steps: Record<NotificationSchedulerStepName, NotificationSchedulerStepReport>;
    lineQuotaSnapshot: LineQuotaSnapshotOutcome;
  };

type LineQuotaReader = Pick<LineMessagingClient, "getMessageQuota" | "getMessageQuotaConsumption">;

type DrainCounts = { claimed: number } & Record<string, number>;

export type NotificationSchedulerTickDependencies = {
  database?: PrismaClient;
  now?: () => Date;
  monotonicNow?: () => number;
  launchBudgetMs?: number;
  drainMedication?: (batchSize: number) => Promise<DrainCounts>;
  drainAppointment?: (batchSize: number) => Promise<DrainCounts>;
  purgeAppointment?: () => Promise<number>;
  purgeMedication?: () => Promise<number>;
  /** Reads the LINE message quota for the snapshot; defaults to the Messaging API client. */
  lineQuotaReader?: LineQuotaReader;
  logSummary?: (summary: NotificationSchedulerTickResult | { status: "FAILED" }) => void;
  /** Records the cause of a failed step or tick: scope, class, codes and stack frames only. */
  reportError?: (scope: string, error: unknown) => void;
};

/** Scope of a failure in the unexpected-error log, e.g. `notification-scheduler.medicationDrain`. */
export function notificationSchedulerErrorScope(step: NotificationSchedulerStepName | "lineQuotaSnapshot" | "tick"): string {
  return `notification-scheduler.${step}`;
}

type Drain = { name: NotificationSchedulerStepName; batchSize: number; run: (batchSize: number) => Promise<DrainCounts> };

function emptyReport(): NotificationSchedulerStepReport {
  return { status: "NOT_STARTED", batches: 0, counts: {} };
}

function addCounts(report: NotificationSchedulerStepReport, counts: Record<string, number>): void {
  for (const [key, value] of Object.entries(counts)) {
    if (Number.isFinite(value)) {
      report.counts[key] = key === "remainingDue" ? value : (report.counts[key] ?? 0) + value;
    }
  }
}

async function runSteps(
  dependencies: NotificationSchedulerTickDependencies,
  database: PrismaClient,
  withinBudget: () => boolean,
): Promise<Record<NotificationSchedulerStepName, NotificationSchedulerStepReport>> {
  const reportError = dependencies.reportError ?? reportUnexpectedError;
  const steps: Record<NotificationSchedulerStepName, NotificationSchedulerStepReport> = {
    medicationDrain: emptyReport(),
    appointmentDrain: emptyReport(),
    appointmentPurge: emptyReport(),
    medicationPurge: emptyReport(),
  };

  // Fair repeated rounds, medication first for its first-attempt deadline. No concurrency is added: the
  // scheduler still needs only its lock connection plus one delivery connection. Empty queues leave the rotation.
  let prepareMedication = true;
  let materializeMedication = true;
  let materialized = 0;
  const drains: Drain[] = [
    {
      name: "medicationDrain",
      batchSize: NOTIFICATION_SCHEDULER_DRAIN_BATCH_SIZE,
      run: (batchSize) => dependencies.drainMedication
        ? dependencies.drainMedication(batchSize)
        : (async () => {
          const counts = await drainMedicationLineReminderOutbox({
            database, batchSize, now: dependencies.now, prepare: prepareMedication, materialize: materializeMedication, shouldContinue: withinBudget,
          });
          prepareMedication = false;
          materialized += counts.materialized;
          materializeMedication = counts.materialized >= MEDICATION_LINE_REMINDER_MATERIALIZE_LIMIT
            && materialized < 2 * MEDICATION_LINE_REMINDER_MATERIALIZE_LIMIT;
          return counts;
        })(),
    },
    {
      name: "appointmentDrain",
      batchSize: NOTIFICATION_SCHEDULER_DRAIN_BATCH_SIZE,
      run: (batchSize) => dependencies.drainAppointment
        ? dependencies.drainAppointment(batchSize)
        : drainAppointmentLineNotificationOutbox({ database, batchSize, now: dependencies.now, shouldContinue: withinBudget }),
    },
  ];
  const active = new Set(drains);
  // Both queues share one LINE channel quota: after a monthly-quota 429 no further batch is launched this
  // tick, so an exhausted quota costs at most one probe Push per tick.
  let lineQuotaExhausted = false;
  for (let round = 0; round < NOTIFICATION_SCHEDULER_MAX_BATCHES_PER_QUEUE && active.size > 0 && !lineQuotaExhausted; round += 1) {
    for (const drain of active) {
      if (lineQuotaExhausted) break;
      const report = steps[drain.name];
      if (!withinBudget()) {
        report.status = "DEFERRED";
        report.deferredReason = "EXECUTION_BUDGET";
        active.delete(drain);
        continue;
      }
      try {
        const counts = await drain.run(drain.batchSize);
        report.batches += 1;
        addCounts(report, counts);
        if ((counts.quotaExhausted ?? 0) > 0) lineQuotaExhausted = true;
        // Real drains inspect eligible work; exactly filling a batch alone does not prove backlog.
        const remaining = counts.remainingDue ?? (counts.claimed >= drain.batchSize ? 1 : 0);
        if (remaining > 0) {
          report.status = "DEFERRED";
          report.deferredReason = withinBudget() ? "BATCH_LIMIT" : "EXECUTION_BUDGET";
        } else {
          report.status = "COMPLETED";
          delete report.deferredReason;
          active.delete(drain);
        }
      } catch (error: unknown) {
        reportError(notificationSchedulerErrorScope(drain.name), error);
        report.status = "FAILED";
        delete report.deferredReason;
        active.delete(drain);
      }
    }
  }

  if (lineQuotaExhausted) {
    for (const drain of drains) {
      const report = steps[drain.name];
      if (report.status === "COMPLETED" || report.status === "FAILED") continue;
      report.status = "DEFERRED";
      report.deferredReason = "LINE_QUOTA_EXHAUSTED";
    }
  }

  const purges: Array<{ name: NotificationSchedulerStepName; run: () => Promise<number> }> = [
    { name: "appointmentPurge", run: dependencies.purgeAppointment ?? (() => purgeTerminalAppointmentLineNotifications({ database })) },
    { name: "medicationPurge", run: dependencies.purgeMedication ?? (() => purgeTerminalMedicationLineReminderNotifications({ database })) },
  ];
  for (const purge of purges) {
    const report = steps[purge.name];
    if (!withinBudget()) {
      report.status = "DEFERRED";
      report.deferredReason = "EXECUTION_BUDGET";
      continue;
    }
    try {
      const deleted = await purge.run();
      report.status = "COMPLETED";
      report.batches = 1;
      addCounts(report, { deleted });
    } catch (error: unknown) {
      reportError(notificationSchedulerErrorScope(purge.name), error);
      report.status = "FAILED";
    }
  }
  return steps;
}

/**
 * Reads both LINE quota endpoints sequentially when the stored snapshot is older than the minimum interval and
 * the launch budget allows, and stores all four columns only when both reads succeed. It writes on its own
 * connection before the lock transaction updates the same row, so a failed write cannot abort the tick; it
 * never affects the tick status.
 */
async function refreshLineQuotaSnapshot(input: {
  database: PrismaClient;
  reader: LineQuotaReader;
  observedAt: Date | null;
  now: Date;
  withinBudget: boolean;
  reportError: (scope: string, error: unknown) => void;
}): Promise<LineQuotaSnapshotOutcome> {
  if (input.observedAt) {
    const age = input.now.getTime() - input.observedAt.getTime();
    // A snapshot time in the future (clock moved back) counts as stale.
    if (age >= 0 && age < LINE_QUOTA_SNAPSHOT_MIN_INTERVAL_MS) return "SKIPPED_FRESH";
  }
  if (!input.withinBudget) return "SKIPPED_BUDGET";
  const quota = await input.reader.getMessageQuota();
  if (quota.kind === "UNAVAILABLE") return "UNAVAILABLE";
  const consumption = await input.reader.getMessageQuotaConsumption();
  if (consumption.kind === "UNAVAILABLE") return "UNAVAILABLE";
  const limit = quota.type === "LIMITED" ? quota.limit : null;
  try {
    await input.database.$executeRaw`
      UPDATE "NotificationSchedulerState"
      SET "lineQuotaType" = CAST(${quota.type} AS "LineMessageQuotaType"),
          "lineQuotaLimit" = CAST(${limit} AS INTEGER),
          "lineQuotaUsage" = CAST(${consumption.totalUsage} AS INTEGER),
          "lineQuotaObservedAt" = CAST(${input.now} AS TIMESTAMPTZ(3))
      WHERE "id" = 1
    `;
  } catch (error: unknown) {
    input.reportError(notificationSchedulerErrorScope("lineQuotaSnapshot"), error);
    return "UNAVAILABLE";
  }
  return "REFRESHED";
}

/**
 * How this tick moves `lineQuotaExhaustedAt`: a monthly-quota 429 sets it (keeping the first time), otherwise an
 * accepted Push clears it, otherwise it is unchanged. Only the tick maintains it: the signed internal drain
 * routes call the drains directly and report `quotaExhausted` in their response without touching this marker.
 */
function lineQuotaMarker(steps: Record<NotificationSchedulerStepName, NotificationSchedulerStepReport>): "SET" | "CLEAR" | "KEEP" {
  const drains = [steps.medicationDrain, steps.appointmentDrain];
  if (drains.some(({ counts }) => (counts.quotaExhausted ?? 0) > 0)) return "SET";
  if (drains.some(({ counts }) => (counts.providerAccepted ?? 0) > 0)) return "CLEAR";
  return "KEEP";
}

function tickStatus(steps: Record<NotificationSchedulerStepName, NotificationSchedulerStepReport>): "COMPLETED" | "FAILED" | "DEFERRED" {
  const reports = Object.values(steps);
  if (reports.some(({ status }) => status === "FAILED" || status === "NOT_STARTED")) return "FAILED";
  if (reports.some(({ status }) => status === "DEFERRED")) return "DEFERRED";
  return "COMPLETED";
}

/**
 * One scheduler tick. A transaction-scoped advisory try-lock (safe behind a transaction-mode pooler) makes concurrent
 * ticks exclusive; the persisted completion time skips ticks that arrive too soon. Steps run on separate connections,
 * so the pool needs at least two connections.
 */
export async function runNotificationSchedulerTick(
  dependencies: NotificationSchedulerTickDependencies = {},
): Promise<NotificationSchedulerTickResult> {
  const database = dependencies.database ?? getPrisma();
  const now = dependencies.now ?? (() => new Date());
  const monotonicNow = dependencies.monotonicNow ?? (() => performance.now());
  const launchBudgetMs = dependencies.launchBudgetMs ?? NOTIFICATION_SCHEDULER_LAUNCH_BUDGET_MS;
  const log = dependencies.logSummary ?? ((summary) => console.info("notification_scheduler_tick", summary));
  const startedAt = monotonicNow();

  let result: NotificationSchedulerTickResult;
  try {
    result = await database.$transaction(async (transaction): Promise<NotificationSchedulerTickResult> => {
      const [lock] = await transaction.$queryRaw<Array<{ acquired: boolean }>>`
        SELECT pg_try_advisory_xact_lock(${NOTIFICATION_SCHEDULER_LOCK_KEY}::bigint) AS "acquired"
      `;
      if (!lock?.acquired) return { status: "SKIPPED", reason: "LOCK_BUSY" };

      const [state] = await transaction.$queryRaw<Array<{ lastTickCompletedAt: Date | null; lineQuotaObservedAt: Date | null }>>`
        SELECT "lastTickCompletedAt", "lineQuotaObservedAt" FROM "NotificationSchedulerState" WHERE "id" = 1
      `;
      if (!state) throw new InfrastructureError("Notification scheduler state is unavailable");
      if (state.lastTickCompletedAt) {
        const elapsed = now().getTime() - state.lastTickCompletedAt.getTime();
        // A completion time in the future (clock moved back) must not block ticks indefinitely.
        if (elapsed >= 0 && elapsed < NOTIFICATION_SCHEDULER_MIN_INTERVAL_MS) return { status: "SKIPPED", reason: "TOO_SOON" };
      }

      const withinBudget = (): boolean => monotonicNow() - startedAt < launchBudgetMs;
      const steps = await runSteps(dependencies, database, withinBudget);
      const lineQuotaSnapshot = await refreshLineQuotaSnapshot({
        database,
        reader: dependencies.lineQuotaReader ?? new LineMessagingClient(),
        observedAt: state.lineQuotaObservedAt,
        now: now(),
        withinBudget: withinBudget(),
        reportError: dependencies.reportError ?? reportUnexpectedError,
      });
      const status = tickStatus(steps);
      const quotaMarker = lineQuotaMarker(steps);
      await transaction.$executeRaw`
        UPDATE "NotificationSchedulerState"
        SET "lastTickStatus" = CAST(${status} AS "NotificationSchedulerTickStatus"),
            "lastTickCompletedAt" = CASE
              WHEN CAST(${status} AS "NotificationSchedulerTickStatus") = 'COMPLETED'::"NotificationSchedulerTickStatus" THEN ${now()}
              ELSE "lastTickCompletedAt"
            END,
            "lineQuotaExhaustedAt" = CASE CAST(${quotaMarker} AS TEXT)
              WHEN 'SET' THEN COALESCE("lineQuotaExhaustedAt", CAST(${now()} AS TIMESTAMPTZ(3)))
              WHEN 'CLEAR' THEN NULL
              ELSE "lineQuotaExhaustedAt"
            END
        WHERE "id" = 1
      `;
      return { status, durationMs: Math.max(0, Math.round(monotonicNow() - startedAt)), steps, lineQuotaSnapshot };
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 5_000,
      timeout: LOCK_TRANSACTION_TIMEOUT_MS,
    });
  } catch (error: unknown) {
    (dependencies.reportError ?? reportUnexpectedError)(notificationSchedulerErrorScope("tick"), error);
    log({ status: "FAILED" });
    throw error;
  }
  log(result);
  return result;
}
