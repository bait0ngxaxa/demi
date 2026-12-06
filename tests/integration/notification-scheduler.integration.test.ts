import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { LineMessageQuotaType, NotificationSchedulerTickStatus } from "@prisma/client";
import { getPrisma } from "@/lib/db/prisma";
import { getNotificationSchedulerReadiness } from "@/modules/notification-scheduler/services/notification-scheduler-readiness-service";
import {
  LINE_QUOTA_SNAPSHOT_MIN_INTERVAL_MS,
  NOTIFICATION_SCHEDULER_MIN_INTERVAL_MS,
  runNotificationSchedulerTick,
  type NotificationSchedulerTickDependencies,
} from "@/modules/notification-scheduler/services/notification-scheduler-tick-service";

const database = getPrisma();
const counts = { claimed: 0, providerAccepted: 0, retryScheduled: 0, suppressed: 0, permanentFailure: 0, unknownOutcome: 0 };
const unavailableLineQuota = {
  getMessageQuota: async () => ({ kind: "UNAVAILABLE" as const }),
  getMessageQuotaConsumption: async () => ({ kind: "UNAVAILABLE" as const }),
};
const noQuotaSnapshot = { lineQuotaType: null, lineQuotaLimit: null, lineQuotaUsage: null, lineQuotaObservedAt: null };

function stubSteps(overrides: Partial<NotificationSchedulerTickDependencies> = {}): NotificationSchedulerTickDependencies {
  return {
    database,
    drainMedication: vi.fn(async () => ({ materialized: 0, ...counts })),
    drainAppointment: vi.fn(async () => counts),
    purgeAppointment: vi.fn(async () => 0),
    purgeMedication: vi.fn(async () => 0),
    lineQuotaReader: unavailableLineQuota,
    logSummary: () => undefined,
    ...overrides,
  };
}

async function setLastTick(value: Date | null): Promise<void> {
  await database.notificationSchedulerState.update({ where: { id: 1 }, data: {
    lastTickCompletedAt: value,
    lastTickStatus: value ? NotificationSchedulerTickStatus.COMPLETED : null,
    lineQuotaExhaustedAt: null,
    ...noQuotaSnapshot,
  } });
}

describe("notification scheduler tick on PostgreSQL", () => {
  beforeAll(async () => {
    const url = process.env.DEMI_TEST_DATABASE_URL;
    if (!url || process.env.DATABASE_URL !== url || process.env.DIRECT_URL !== url || process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1", "::1"].includes(new URL(url).hostname)) throw new Error("Verified local disposable PostgreSQL required");
    await database.$connect();
  });
  beforeEach(async () => { await setLastTick(null); });
  afterAll(async () => {
    await setLastTick(null);
    await database.$disconnect();
  });

  it("lets exactly one of concurrent ticks run while the advisory lock is held", async () => {
    let release: () => void = () => undefined;
    let entered: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const inside = new Promise<void>((resolve) => { entered = resolve; });
    const blockingDrain = vi.fn(async () => { entered(); await gate; return { materialized: 0, ...counts }; });
    const running = runNotificationSchedulerTick(stubSteps({ drainMedication: blockingDrain }));
    await inside;

    const contenders = stubSteps();
    const concurrent = await Promise.all(Array.from({ length: 6 }, () => runNotificationSchedulerTick(contenders)));
    expect(concurrent).toEqual(Array.from({ length: 6 }, () => ({ status: "SKIPPED", reason: "LOCK_BUSY" })));
    expect(contenders.drainMedication).not.toHaveBeenCalled();

    release();
    await expect(running).resolves.toMatchObject({ status: "COMPLETED" });
    expect(blockingDrain).toHaveBeenCalledOnce();
    expect(await database.notificationSchedulerState.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject({
      lastTickCompletedAt: expect.any(Date),
      lastTickStatus: NotificationSchedulerTickStatus.COMPLETED,
    });
  });

  it("starts exactly one run among simultaneous ticks", async () => {
    const dependencies = stubSteps();
    const results = await Promise.all(Array.from({ length: 8 }, () => runNotificationSchedulerTick(dependencies)));
    expect(results.filter(({ status }) => status === "COMPLETED")).toHaveLength(1);
    expect(dependencies.drainMedication).toHaveBeenCalledOnce();
    expect(dependencies.purgeMedication).toHaveBeenCalledOnce();
  });

  it("skips a tick within 60 seconds of the last completed tick", async () => {
    const completedAt = new Date("2026-10-19T08:00:00.000Z");
    const first = stubSteps({ now: () => completedAt });
    await expect(runNotificationSchedulerTick(first)).resolves.toMatchObject({ status: "COMPLETED" });
    expect(await database.notificationSchedulerState.findUniqueOrThrow({ where: { id: 1 } })).toEqual({
      id: 1,
      lastTickCompletedAt: completedAt,
      lastTickStatus: NotificationSchedulerTickStatus.COMPLETED,
      lineQuotaExhaustedAt: null,
      ...noQuotaSnapshot,
    });

    const early = stubSteps({ now: () => new Date(completedAt.getTime() + NOTIFICATION_SCHEDULER_MIN_INTERVAL_MS - 1) });
    await expect(runNotificationSchedulerTick(early)).resolves.toEqual({ status: "SKIPPED", reason: "TOO_SOON" });
    expect(early.drainMedication).not.toHaveBeenCalled();

    const due = stubSteps({ now: () => new Date(completedAt.getTime() + NOTIFICATION_SCHEDULER_MIN_INTERVAL_MS) });
    await expect(runNotificationSchedulerTick(due)).resolves.toMatchObject({ status: "COMPLETED" });
  });

  it("does not advance the last successful tick when a step fails", async () => {
    const lastSuccessAt = new Date(Date.now() - 120_000);
    await setLastTick(lastSuccessAt);
    const dependencies = stubSteps({
      now: () => new Date(),
      drainAppointment: vi.fn().mockRejectedValue(new Error("private failure")),
    });
    await expect(runNotificationSchedulerTick(dependencies)).resolves.toMatchObject({
      status: "FAILED",
      steps: {
        medicationDrain: { status: "COMPLETED" },
        appointmentDrain: { status: "FAILED" },
        appointmentPurge: { status: "COMPLETED" },
        medicationPurge: { status: "COMPLETED" },
      },
    });
    const state = await database.notificationSchedulerState.findUniqueOrThrow({ where: { id: 1 } });
    expect(state.lastTickCompletedAt).toEqual(lastSuccessAt);
    expect(state.lastTickStatus).toBe(NotificationSchedulerTickStatus.FAILED);
    await expect(getNotificationSchedulerReadiness({ database, now: new Date() })).resolves.toMatchObject({
      healthy: false,
      lastTickStatus: NotificationSchedulerTickStatus.FAILED,
      lastTickCompletedAt: lastSuccessAt.toISOString(),
    });
  });

  it("keeps persistent work-budget deferrals visible and readiness unhealthy", async () => {
    const lastSuccessAt = new Date(Date.now() - 660_000);
    await setLastTick(lastSuccessAt);
    const dependencies = stubSteps({
      drainMedication: vi.fn(async () => ({ materialized: 0, ...counts, claimed: 5, remainingDue: 100 })),
    });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      await expect(runNotificationSchedulerTick(dependencies)).resolves.toMatchObject({
        status: "DEFERRED",
        steps: { medicationDrain: { status: "DEFERRED", deferredReason: "BATCH_LIMIT" } },
      });
      const state = await database.notificationSchedulerState.findUniqueOrThrow({ where: { id: 1 } });
      expect(state.lastTickCompletedAt).toEqual(lastSuccessAt);
      expect(state.lastTickStatus).toBe(NotificationSchedulerTickStatus.DEFERRED);
      await expect(getNotificationSchedulerReadiness({ database, now: new Date() })).resolves.toMatchObject({
        healthy: false,
        lastTickStatus: NotificationSchedulerTickStatus.DEFERRED,
      });
    }
  });

  it("keeps the first LINE quota exhaustion across exhausted ticks and clears it after an accepted Push", async () => {
    const firstExhaustedAt = new Date("2026-10-19T08:00:00.000Z");
    const exhaustedTick = (at: Date): NotificationSchedulerTickDependencies => stubSteps({
      now: () => at,
      drainMedication: vi.fn(async () => ({ materialized: 0, ...counts, claimed: 1, quotaExhausted: 1, remainingDue: 3 })),
    });
    const marker = async (): Promise<Date | null> => (await database.notificationSchedulerState.findUniqueOrThrow({ where: { id: 1 } })).lineQuotaExhaustedAt;

    const first = exhaustedTick(firstExhaustedAt);
    await expect(runNotificationSchedulerTick(first)).resolves.toMatchObject({
      status: "DEFERRED",
      steps: { medicationDrain: { deferredReason: "LINE_QUOTA_EXHAUSTED" }, appointmentDrain: { status: "DEFERRED", deferredReason: "LINE_QUOTA_EXHAUSTED" } },
    });
    expect(first.drainAppointment).not.toHaveBeenCalled();
    expect(await marker()).toEqual(firstExhaustedAt);
    await expect(getNotificationSchedulerReadiness({ database, now: firstExhaustedAt })).resolves.toMatchObject({
      healthy: false, lineQuota: { exhaustedSince: firstExhaustedAt.toISOString() },
    });

    // A deferred tick does not record completion, so the next minute's tick runs and keeps the first time.
    await runNotificationSchedulerTick(exhaustedTick(new Date(firstExhaustedAt.getTime() + 60_000)));
    expect(await marker()).toEqual(firstExhaustedAt);

    await runNotificationSchedulerTick(stubSteps({ now: () => new Date(firstExhaustedAt.getTime() + 120_000) }));
    expect(await marker()).toEqual(firstExhaustedAt);

    await expect(runNotificationSchedulerTick(stubSteps({
      now: () => new Date(firstExhaustedAt.getTime() + 180_000),
      drainAppointment: vi.fn(async () => ({ ...counts, claimed: 1, providerAccepted: 1, remainingDue: 0 })),
    }))).resolves.toMatchObject({ status: "COMPLETED" });
    expect(await marker()).toBeNull();
  });

  it("stores a LINE quota snapshot at most every 15 minutes and keeps it when LINE is unavailable", async () => {
    const observedAt = new Date("2026-10-19T08:00:00.000Z");
    const reads: string[] = [];
    const reader = (limit: number, totalUsage: number, available = true) => ({
      getMessageQuota: async () => { reads.push("quota"); return available ? { kind: "AVAILABLE" as const, type: "LIMITED" as const, limit } : { kind: "UNAVAILABLE" as const }; },
      getMessageQuotaConsumption: async () => { reads.push("consumption"); return { kind: "AVAILABLE" as const, totalUsage }; },
    });
    const snapshot = async () => {
      const { lineQuotaType, lineQuotaLimit, lineQuotaUsage, lineQuotaObservedAt } = await database.notificationSchedulerState.findUniqueOrThrow({ where: { id: 1 } });
      return { lineQuotaType, lineQuotaLimit, lineQuotaUsage, lineQuotaObservedAt };
    };

    await expect(runNotificationSchedulerTick(stubSteps({ now: () => observedAt, lineQuotaReader: reader(1_000, 850) })))
      .resolves.toMatchObject({ status: "COMPLETED", lineQuotaSnapshot: "REFRESHED" });
    expect(await snapshot()).toEqual({ lineQuotaType: LineMessageQuotaType.LIMITED, lineQuotaLimit: 1_000, lineQuotaUsage: 850, lineQuotaObservedAt: observedAt });
    await expect(getNotificationSchedulerReadiness({ database, now: observedAt })).resolves.toMatchObject({
      healthy: true,
      lineQuota: { exhaustedSince: null, type: "LIMITED", limit: 1_000, usage: 850, usageRatio: 0.85, observedAt: observedAt.toISOString(), warning: true },
    });

    const fresh = new Date(observedAt.getTime() + LINE_QUOTA_SNAPSHOT_MIN_INTERVAL_MS - 60_000);
    await expect(runNotificationSchedulerTick(stubSteps({ now: () => fresh, lineQuotaReader: reader(1_000, 900) })))
      .resolves.toMatchObject({ lineQuotaSnapshot: "SKIPPED_FRESH" });
    expect(reads).toEqual(["quota", "consumption"]);

    const stale = new Date(observedAt.getTime() + LINE_QUOTA_SNAPSHOT_MIN_INTERVAL_MS + 60_000);
    await expect(runNotificationSchedulerTick(stubSteps({ now: () => stale, lineQuotaReader: reader(1_000, 900, false) })))
      .resolves.toMatchObject({ status: "COMPLETED", lineQuotaSnapshot: "UNAVAILABLE" });
    expect((await snapshot()).lineQuotaUsage).toBe(850);

    const later = new Date(stale.getTime() + 60_000);
    await expect(runNotificationSchedulerTick(stubSteps({
      now: () => later,
      lineQuotaReader: {
        getMessageQuota: async () => ({ kind: "AVAILABLE" as const, type: "NONE" as const }),
        getMessageQuotaConsumption: async () => ({ kind: "AVAILABLE" as const, totalUsage: 12 }),
      },
    }))).resolves.toMatchObject({ lineQuotaSnapshot: "REFRESHED" });
    expect(await snapshot()).toEqual({ lineQuotaType: LineMessageQuotaType.NONE, lineQuotaLimit: null, lineQuotaUsage: 12, lineQuotaObservedAt: later });
  });

  it("rejects a partial or negative LINE quota snapshot in the database", async () => {
    const observedAt = new Date();
    for (const data of [
      { lineQuotaType: LineMessageQuotaType.LIMITED, lineQuotaLimit: null, lineQuotaUsage: 1, lineQuotaObservedAt: observedAt },
      { lineQuotaType: LineMessageQuotaType.NONE, lineQuotaLimit: 10, lineQuotaUsage: 1, lineQuotaObservedAt: observedAt },
      { lineQuotaType: LineMessageQuotaType.NONE, lineQuotaLimit: null, lineQuotaUsage: null, lineQuotaObservedAt: observedAt },
      { lineQuotaType: LineMessageQuotaType.NONE, lineQuotaLimit: null, lineQuotaUsage: 1, lineQuotaObservedAt: null },
      { lineQuotaType: null, lineQuotaLimit: null, lineQuotaUsage: 1, lineQuotaObservedAt: null },
      { lineQuotaType: LineMessageQuotaType.LIMITED, lineQuotaLimit: -1, lineQuotaUsage: 1, lineQuotaObservedAt: observedAt },
      { lineQuotaType: LineMessageQuotaType.LIMITED, lineQuotaLimit: 10, lineQuotaUsage: -1, lineQuotaObservedAt: observedAt },
    ]) {
      await expect(database.notificationSchedulerState.update({ where: { id: 1 }, data })).rejects.toThrow();
    }
    expect(await database.notificationSchedulerState.findUniqueOrThrow({ where: { id: 1 } })).toMatchObject(noQuotaSnapshot);
  });

  it("reports the last completed tick and pending outbox depth without identifiers", async () => {
    const now = new Date();
    const before = await getNotificationSchedulerReadiness({ database, now });
    expect(before).toMatchObject({ lastTickCompletedAt: null, lastTickStatus: null, healthy: false });
    await expect(runNotificationSchedulerTick(stubSteps({ now: () => now }))).resolves.toMatchObject({ status: "COMPLETED" });
    const readiness = await getNotificationSchedulerReadiness({ database, now });
    expect(readiness).toMatchObject({ healthy: true, lastTickAgeSeconds: 0, lastTickStatus: NotificationSchedulerTickStatus.COMPLETED, lastTickCompletedAt: now.toISOString() });
    for (const outbox of Object.values(readiness.outboxes)) {
      expect(Object.keys(outbox).sort()).toEqual(["lineIneligibleSuppressedLast24Hours", "oldestDueAgeSeconds", "oldestPendingAgeSeconds", "pending"]);
      expect(Number.isInteger(outbox.pending)).toBe(true);
      expect(outbox.pending === 0 ? outbox.oldestPendingAgeSeconds === null : (outbox.oldestPendingAgeSeconds ?? -1) >= 0).toBe(true);
    }
  });
});
