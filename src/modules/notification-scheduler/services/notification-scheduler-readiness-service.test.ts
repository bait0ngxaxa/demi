import { LineMessageQuotaType, NotificationSchedulerTickStatus, type PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { getNotificationSchedulerReadiness, LINE_QUOTA_WARNING_USAGE_RATIO, NOTIFICATION_SCHEDULER_HEALTHY_MAX_AGE_MS } from "./notification-scheduler-readiness-service";
import { runNotificationSchedulerTick } from "./notification-scheduler-tick-service";

const lastSuccess = new Date("2026-10-19T08:00:00.000Z");
const emptyAggregate = { _count: { _all: 0 }, _min: { createdAt: null } };
const noQuotaSnapshot = { lineQuotaType: null, lineQuotaLimit: null, lineQuotaUsage: null, lineQuotaObservedAt: null };
const unavailableQuota = {
  getMessageQuota: async () => ({ kind: "UNAVAILABLE" as const }),
  getMessageQuotaConsumption: async () => ({ kind: "UNAVAILABLE" as const }),
};

type QuotaSnapshot = {
  lineQuotaType: LineMessageQuotaType | null;
  lineQuotaLimit: number | null;
  lineQuotaUsage: number | null;
  lineQuotaObservedAt: Date | null;
};

function readinessDatabase(
  lastTickCompletedAt: Date | null,
  lastTickStatus: NotificationSchedulerTickStatus | null = lastTickCompletedAt ? NotificationSchedulerTickStatus.COMPLETED : null,
  lineQuotaExhaustedAt: Date | null = null,
  quotaSnapshot: QuotaSnapshot = noQuotaSnapshot,
): PrismaClient {
  return {
    notificationSchedulerState: { findUnique: vi.fn(async () => ({ lastTickCompletedAt, lastTickStatus, lineQuotaExhaustedAt, ...quotaSnapshot })) },
    appointmentLineNotification: { count: vi.fn(async () => 0), aggregate: vi.fn(async () => emptyAggregate) },
    medicationLineReminderNotification: { count: vi.fn(async () => 0), aggregate: vi.fn(async () => emptyAggregate) },
  } as unknown as PrismaClient;
}

describe("notification scheduler readiness", () => {
  it("is healthy only while a fully successful tick remains recent", async () => {
    const now = new Date(lastSuccess.getTime() + NOTIFICATION_SCHEDULER_HEALTHY_MAX_AGE_MS);
    const healthy = await getNotificationSchedulerReadiness({ database: readinessDatabase(lastSuccess), now: new Date(now.getTime() - 1) });
    const stale = await getNotificationSchedulerReadiness({ database: readinessDatabase(lastSuccess), now: new Date(now.getTime() + 1) });
    const failed = await getNotificationSchedulerReadiness({ database: readinessDatabase(lastSuccess, NotificationSchedulerTickStatus.FAILED), now });
    const deferred = await getNotificationSchedulerReadiness({ database: readinessDatabase(lastSuccess, NotificationSchedulerTickStatus.DEFERRED), now });
    const neverSucceeded = await getNotificationSchedulerReadiness({ database: readinessDatabase(null), now });
    const clockMovedBack = await getNotificationSchedulerReadiness({ database: readinessDatabase(new Date(now.getTime() + 1)), now });

    expect(healthy).toMatchObject({ healthy: true, lastTickAgeSeconds: 599 });
    expect(failed).toMatchObject({ healthy: false, lastTickAgeSeconds: 600, lastTickStatus: "FAILED" });
    expect(deferred).toMatchObject({ healthy: true, lastTickStatus: "DEFERRED" });
    expect(stale).toMatchObject({ healthy: false, lastTickAgeSeconds: 600 });
    expect(neverSucceeded).toMatchObject({ healthy: false, lastTickAgeSeconds: null, lastTickStatus: null, lastTickCompletedAt: null });
    expect(clockMovedBack.healthy).toBe(false);
  });

  it("allows brief deferral but rejects stale deferral, overdue work, expired windows and terminal failures", async () => {
    const now = new Date(lastSuccess.getTime() + 60_000);
    const db = readinessDatabase(lastSuccess, NotificationSchedulerTickStatus.DEFERRED);
    expect((await getNotificationSchedulerReadiness({ database: db, now })).healthy).toBe(true);
    expect((await getNotificationSchedulerReadiness({ database: db, now: new Date(lastSuccess.getTime() + 600_001) })).healthy).toBe(false);
    vi.mocked(db.medicationLineReminderNotification.aggregate).mockResolvedValue({ ...emptyAggregate, _min: { createdAt: lastSuccess, dueAt: new Date(now.getTime() - 300_000) } } as never);
    expect((await getNotificationSchedulerReadiness({ database: db, now })).healthy).toBe(false);
    vi.mocked(db.medicationLineReminderNotification.aggregate).mockResolvedValue(emptyAggregate as never);
    vi.mocked(db.appointmentLineNotification.aggregate).mockResolvedValue({ ...emptyAggregate, _min: { createdAt: lastSuccess, dueAt: new Date(now.getTime() - 600_000) } } as never);
    expect((await getNotificationSchedulerReadiness({ database: db, now })).healthy).toBe(false);
    vi.mocked(db.appointmentLineNotification.aggregate).mockResolvedValue(emptyAggregate as never);
    vi.mocked(db.medicationLineReminderNotification.count).mockResolvedValueOnce(1);
    expect(await getNotificationSchedulerReadiness({ database: db, now })).toMatchObject({ healthy: false, deliveryWindowExpiredLast10Minutes: 1 });
    vi.mocked(db.appointmentLineNotification.count).mockResolvedValueOnce(1);
    expect(await getNotificationSchedulerReadiness({ database: db, now })).toMatchObject({ healthy: false, terminalDeliveryFailuresLast10Minutes: 1 });
  });

  it("reports LINE_INELIGIBLE suppressions of the last 24 hours per outbox without affecting health", async () => {
    const now = new Date(lastSuccess.getTime() + 60_000);
    const db = readinessDatabase(lastSuccess);
    const ineligible = (where: { safeOutcome?: string }, count: number): number => where.safeOutcome === "LINE_INELIGIBLE" ? count : 0;
    vi.mocked(db.appointmentLineNotification.count).mockImplementation((async ({ where }: { where: { safeOutcome?: string } }) => ineligible(where, 2)) as never);
    vi.mocked(db.medicationLineReminderNotification.count).mockImplementation((async ({ where }: { where: { safeOutcome?: string } }) => ineligible(where, 5)) as never);
    const readiness = await getNotificationSchedulerReadiness({ database: db, now });
    expect(readiness).toMatchObject({
      healthy: true,
      outboxes: {
        appointmentLineNotifications: { lineIneligibleSuppressedLast24Hours: 2 },
        medicationLineReminders: { lineIneligibleSuppressedLast24Hours: 5 },
      },
    });
    const since = new Date(now.getTime() - 24 * 60 * 60_000);
    for (const count of [db.appointmentLineNotification.count, db.medicationLineReminderNotification.count]) {
      expect(count).toHaveBeenCalledWith({ where: { state: "SUPPRESSED", safeOutcome: "LINE_INELIGIBLE", terminalAt: { gte: since, lte: now } } });
    }
  });

  it("reports a LINE monthly-quota exhaustion and is unhealthy while it lasts", async () => {
    const now = new Date(lastSuccess.getTime() + 60_000);
    const exhaustedAt = new Date(lastSuccess.getTime() - 3_600_000);
    const healthy = await getNotificationSchedulerReadiness({ database: readinessDatabase(lastSuccess), now });
    const exhausted = await getNotificationSchedulerReadiness({
      database: readinessDatabase(lastSuccess, NotificationSchedulerTickStatus.DEFERRED, exhaustedAt), now,
    });
    expect(healthy).toMatchObject({ healthy: true, lineQuota: { exhaustedSince: null } });
    expect(exhausted).toMatchObject({ healthy: false, lastTickStatus: "DEFERRED", lineQuota: { exhaustedSince: exhaustedAt.toISOString() } });
  });

  it.each([
    ["no snapshot yet", noQuotaSnapshot, { type: null, limit: null, usage: null, usageRatio: null, observedAt: null, warning: false }],
    ["an unlimited quota", { lineQuotaType: LineMessageQuotaType.NONE, lineQuotaLimit: null, lineQuotaUsage: 5_000, lineQuotaObservedAt: lastSuccess },
      { type: "NONE", limit: null, usage: 5_000, usageRatio: null, observedAt: lastSuccess.toISOString(), warning: false }],
    ["a limited quota below the warning", { lineQuotaType: LineMessageQuotaType.LIMITED, lineQuotaLimit: 300, lineQuotaUsage: 239, lineQuotaObservedAt: lastSuccess },
      { type: "LIMITED", limit: 300, usage: 239, usageRatio: 239 / 300, observedAt: lastSuccess.toISOString(), warning: false }],
    ["a limited quota at the warning", { lineQuotaType: LineMessageQuotaType.LIMITED, lineQuotaLimit: 300, lineQuotaUsage: 240, lineQuotaObservedAt: lastSuccess },
      { type: "LIMITED", limit: 300, usage: 240, usageRatio: 0.8, observedAt: lastSuccess.toISOString(), warning: true }],
    ["a limited quota over its limit", { lineQuotaType: LineMessageQuotaType.LIMITED, lineQuotaLimit: 300, lineQuotaUsage: 330, lineQuotaObservedAt: lastSuccess },
      { type: "LIMITED", limit: 300, usage: 330, usageRatio: 1.1, observedAt: lastSuccess.toISOString(), warning: true }],
    ["a limit of zero", { lineQuotaType: LineMessageQuotaType.LIMITED, lineQuotaLimit: 0, lineQuotaUsage: 0, lineQuotaObservedAt: lastSuccess },
      { type: "LIMITED", limit: 0, usage: 0, usageRatio: null, observedAt: lastSuccess.toISOString(), warning: false }],
  ] as const)("reports the stored LINE quota snapshot with %s without affecting health", async (_case, snapshot, expected) => {
    const now = new Date(lastSuccess.getTime() + 60_000);
    const readiness = await getNotificationSchedulerReadiness({
      database: readinessDatabase(lastSuccess, NotificationSchedulerTickStatus.COMPLETED, null, snapshot), now,
    });
    expect(readiness.healthy).toBe(true);
    expect(readiness.lineQuota).toEqual({ exhaustedSince: null, ...expected });
  });

  it("warns at the named ratio and treats a day-old snapshot as informational", async () => {
    expect(LINE_QUOTA_WARNING_USAGE_RATIO).toBe(0.8);
    const now = new Date(lastSuccess.getTime() + 60_000);
    const staleObservation = new Date(now.getTime() - 24 * 60 * 60_000);
    const readiness = await getNotificationSchedulerReadiness({
      database: readinessDatabase(lastSuccess, NotificationSchedulerTickStatus.COMPLETED, null, {
        lineQuotaType: LineMessageQuotaType.LIMITED, lineQuotaLimit: 1_000, lineQuotaUsage: 990, lineQuotaObservedAt: staleObservation,
      }),
      now,
    });
    expect(readiness).toMatchObject({ healthy: true, lineQuota: { warning: true, observedAt: staleObservation.toISOString() } });
  });

  it("repeated failed ticks cannot advance readiness success time", async () => {
    const state: { lastTickCompletedAt: Date | null; lastTickStatus: NotificationSchedulerTickStatus | null; lineQuotaExhaustedAt: Date | null } & QuotaSnapshot = {
      lastTickCompletedAt: new Date(lastSuccess.getTime() - 120_000),
      lastTickStatus: NotificationSchedulerTickStatus.COMPLETED,
      lineQuotaExhaustedAt: null,
      ...noQuotaSnapshot,
    };
    const queryRaw = vi.fn(async (query: TemplateStringsArray) => query.join("").includes("pg_try_advisory_xact_lock")
      ? [{ acquired: true }]
      : [{ lastTickCompletedAt: state.lastTickCompletedAt, lineQuotaObservedAt: state.lineQuotaObservedAt }]);
    const executeRaw = vi.fn(async (
      _query: TemplateStringsArray,
      status: NotificationSchedulerTickStatus,
      _repeatedStatus: NotificationSchedulerTickStatus,
      completedAt: Date,
    ) => {
      state.lastTickStatus = status;
      if (status === NotificationSchedulerTickStatus.COMPLETED) state.lastTickCompletedAt = completedAt;
      return 1;
    });
    const database = {
      $transaction: vi.fn(async (operation: (transaction: unknown) => Promise<unknown>) => operation({ $queryRaw: queryRaw, $executeRaw: executeRaw })),
      notificationSchedulerState: { findUnique: vi.fn(async () => ({ ...state })) },
      appointmentLineNotification: { count: vi.fn(async () => 0), aggregate: vi.fn(async () => emptyAggregate) },
      medicationLineReminderNotification: { count: vi.fn(async () => 0), aggregate: vi.fn(async () => emptyAggregate) },
    } as unknown as PrismaClient;

    const successful = await runNotificationSchedulerTick({
      database,
      now: () => lastSuccess,
      monotonicNow: () => 0,
      drainMedication: async () => ({ claimed: 0 }),
      drainAppointment: async () => ({ claimed: 0 }),
      purgeAppointment: async () => 0,
      purgeMedication: async () => 0,
      lineQuotaReader: unavailableQuota,
      logSummary: () => undefined,
    });
    expect(successful.status).toBe("COMPLETED");
    expect(state.lastTickStatus).toBe(NotificationSchedulerTickStatus.COMPLETED);

    for (const minutesAfterSuccess of [5, 10, 15]) {
      const now = new Date(lastSuccess.getTime() + minutesAfterSuccess * 60_000);
      const result = await runNotificationSchedulerTick({
        database,
        now: () => now,
        monotonicNow: () => 0,
        drainMedication: async () => { throw new Error("private provider or database detail"); },
        drainAppointment: async () => ({ claimed: 0 }),
        purgeAppointment: async () => 0,
        purgeMedication: async () => 0,
      lineQuotaReader: unavailableQuota,
        logSummary: () => undefined,
      });
      expect(result.status).toBe("FAILED");
      expect(JSON.stringify(result)).not.toContain("private");
      const readiness = await getNotificationSchedulerReadiness({ database, now });
      expect(readiness).toMatchObject({ healthy: false, lastTickStatus: "FAILED", lastTickCompletedAt: lastSuccess.toISOString() });
    }

    expect(state.lastTickCompletedAt).toEqual(lastSuccess);
    expect(state.lastTickStatus).toBe(NotificationSchedulerTickStatus.FAILED);
    expect(executeRaw).toHaveBeenCalledTimes(4);
    const readiness = await getNotificationSchedulerReadiness({ database, now: new Date(lastSuccess.getTime() + 15 * 60_000) });
    expect(readiness).toMatchObject({ healthy: false, lastTickAgeSeconds: 900, lastTickCompletedAt: lastSuccess.toISOString() });
  });
});
