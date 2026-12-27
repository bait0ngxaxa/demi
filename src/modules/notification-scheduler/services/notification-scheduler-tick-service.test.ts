import { Prisma, type PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import type { AppointmentLineNotificationDrainResult } from "@/modules/appointments/services/appointment-line-notification-delivery-service";
import type { MedicationLineReminderDrainResult } from "@/modules/medications/services/medication-line-reminder-delivery-service";
import { UNEXPECTED_ERROR_EVENT } from "@/shared/errors/unexpected-error-report";

import { runSchedulerTick } from "../../../../scripts/scheduler-tick-command.mjs";

import {
  LINE_QUOTA_SNAPSHOT_MIN_INTERVAL_MS,
  NOTIFICATION_SCHEDULER_DRAIN_BATCH_SIZE,
  NOTIFICATION_SCHEDULER_MAX_BATCHES_PER_QUEUE,
  NOTIFICATION_SCHEDULER_MIN_INTERVAL_MS,
  runNotificationSchedulerTick,
  type NotificationSchedulerTickDependencies,
} from "./notification-scheduler-tick-service";

const now = new Date("2026-10-19T08:00:00.000Z");

function fakeDatabase(input: { acquired?: boolean; lastTickCompletedAt?: Date | null; lineQuotaObservedAt?: Date | null } = {}) {
  const executeRaw = vi.fn().mockResolvedValue(1);
  // The quota snapshot is written on its own connection, outside the lock transaction.
  const snapshotExecuteRaw = vi.fn().mockResolvedValue(1);
  const queryRaw = vi.fn()
    .mockResolvedValueOnce([{ acquired: input.acquired ?? true }])
    .mockResolvedValueOnce([{ lastTickCompletedAt: input.lastTickCompletedAt ?? null, lineQuotaObservedAt: input.lineQuotaObservedAt ?? null }]);
  const transaction = vi.fn(async (operation: (tx: unknown) => Promise<unknown>) => operation({ $queryRaw: queryRaw, $executeRaw: executeRaw }));
  return { database: { $transaction: transaction, $executeRaw: snapshotExecuteRaw } as unknown as PrismaClient, transaction, queryRaw, executeRaw, snapshotExecuteRaw };
}

function quotaReader(input: { quota?: "NONE" | "LIMITED" | "UNAVAILABLE"; consumption?: "AVAILABLE" | "UNAVAILABLE" } = {}) {
  const calls: string[] = [];
  const reader = {
    getMessageQuota: vi.fn(async () => {
      calls.push("quota");
      const quota = input.quota ?? "UNAVAILABLE";
      if (quota === "UNAVAILABLE") return { kind: "UNAVAILABLE" as const };
      return quota === "LIMITED" ? { kind: "AVAILABLE" as const, type: "LIMITED" as const, limit: 300 } : { kind: "AVAILABLE" as const, type: "NONE" as const };
    }),
    getMessageQuotaConsumption: vi.fn(async () => {
      calls.push("consumption");
      return input.consumption === "UNAVAILABLE" ? { kind: "UNAVAILABLE" as const } : { kind: "AVAILABLE" as const, totalUsage: 240 };
    }),
  };
  return { reader, calls };
}

const drainCounts = (claimed: number) => ({ claimed, providerAccepted: claimed, retryScheduled: 0, suppressed: 0, permanentFailure: 0, unknownOutcome: 0 });

function steps(overrides: Partial<NotificationSchedulerTickDependencies> = {}): NotificationSchedulerTickDependencies {
  return {
    now: () => now,
    monotonicNow: () => 0,
    drainMedication: vi.fn(async () => ({ materialized: 1, ...drainCounts(1), itemsIncluded: 3, itemsExcluded: 1 })),
    drainAppointment: vi.fn(async () => drainCounts(2)),
    purgeAppointment: vi.fn(async () => 3),
    purgeMedication: vi.fn(async () => 4),
    lineQuotaReader: quotaReader().reader,
    logSummary: vi.fn(),
    reportError: vi.fn(),
    ...overrides,
  };
}

/** What the systemd timer's command logs for this result: it accepts only the summary shape it knows. */
async function loggedByTheTimer(result: unknown): Promise<{ exitCode: number; details: unknown }> {
  const log = vi.fn();
  const fetchImpl = async (): Promise<Response> => new Response(JSON.stringify(result), { status: 200 });
  const exitCode = await runSchedulerTick({ secret: "s".repeat(40), fetchImpl, log });
  return { exitCode, details: log.mock.calls[0]?.[1] };
}

describe("notification scheduler tick", () => {
  it("takes a transaction-scoped advisory try-lock with a bounded transaction", async () => {
    const harness = fakeDatabase();
    await runNotificationSchedulerTick({ ...steps(), database: harness.database });
    const [strings] = harness.queryRaw.mock.calls[0] as [TemplateStringsArray];
    expect(strings.join("?")).toContain("pg_try_advisory_xact_lock(");
    expect(harness.transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      maxWait: 5_000,
      timeout: 290_000,
    });
  });

  it("skips without running any step when the lock is busy", async () => {
    const harness = fakeDatabase({ acquired: false });
    const dependencies = steps();
    await expect(runNotificationSchedulerTick({ ...dependencies, database: harness.database })).resolves.toEqual({ status: "SKIPPED", reason: "LOCK_BUSY" });
    expect(dependencies.drainMedication).not.toHaveBeenCalled();
    expect(harness.executeRaw).not.toHaveBeenCalled();
    expect(dependencies.logSummary).toHaveBeenCalledWith({ status: "SKIPPED", reason: "LOCK_BUSY" });
  });

  it("skips a tick within 60 seconds of the last completed tick and runs at 60 seconds", async () => {
    const tooSoon = fakeDatabase({ lastTickCompletedAt: new Date(now.getTime() - NOTIFICATION_SCHEDULER_MIN_INTERVAL_MS + 1) });
    const dependencies = steps();
    await expect(runNotificationSchedulerTick({ ...dependencies, database: tooSoon.database })).resolves.toEqual({ status: "SKIPPED", reason: "TOO_SOON" });
    expect(dependencies.drainAppointment).not.toHaveBeenCalled();
    expect(tooSoon.executeRaw).not.toHaveBeenCalled();

    const due = fakeDatabase({ lastTickCompletedAt: new Date(now.getTime() - NOTIFICATION_SCHEDULER_MIN_INTERVAL_MS) });
    await expect(runNotificationSchedulerTick({ ...steps(), database: due.database })).resolves.toMatchObject({ status: "COMPLETED" });
  });

  it("is not blocked by a completion time in the future", async () => {
    const harness = fakeDatabase({ lastTickCompletedAt: new Date(now.getTime() + 3_600_000) });
    await expect(runNotificationSchedulerTick({ ...steps(), database: harness.database })).resolves.toMatchObject({ status: "COMPLETED" });
  });

  it("runs every step once, aggregates counts and records completion", async () => {
    const harness = fakeDatabase();
    const dependencies = steps();
    const result = await runNotificationSchedulerTick({ ...dependencies, database: harness.database });
    expect(result).toEqual({
      status: "COMPLETED",
      durationMs: 0,
      steps: {
        medicationDrain: { status: "COMPLETED", batches: 1, counts: { materialized: 1, ...drainCounts(1), itemsIncluded: 3, itemsExcluded: 1 } },
        appointmentDrain: { status: "COMPLETED", batches: 1, counts: drainCounts(2) },
        appointmentPurge: { status: "COMPLETED", batches: 1, counts: { deleted: 3 } },
        medicationPurge: { status: "COMPLETED", batches: 1, counts: { deleted: 4 } },
      },
      lineQuotaSnapshot: "UNAVAILABLE",
    });
    const [strings, status, repeatedStatus, completedAt] = harness.executeRaw.mock.calls[0] as [TemplateStringsArray, string, string, Date];
    expect(strings.join("?")).toContain(`UPDATE "NotificationSchedulerState"`);
    expect(strings.join("?")).toContain(`"lastTickCompletedAt"`);
    expect(status).toBe("COMPLETED");
    expect(repeatedStatus).toBe("COMPLETED");
    expect(completedAt).toEqual(now);
    expect(dependencies.logSummary).toHaveBeenCalledWith(result);
    await expect(loggedByTheTimer(result)).resolves.toEqual({ exitCode: 0, details: { outcome: "OK", summary: result } });
  });

  it("returns only counters that the timer's command accepts", async () => {
    // The types make this list complete: a new counter must be added here and in scheduler-tick-command.mjs.
    const medication: MedicationLineReminderDrainResult = {
      materialized: 0, claimed: 0, providerAccepted: 0, retryScheduled: 0, suppressed: 0, deliveryWindowExpired: 0, remainingDue: 0,
      permanentFailure: 0, quotaExhausted: 0, itemsIncluded: 0, itemsExcluded: 0, unknownOutcome: 0,
    };
    const appointment: AppointmentLineNotificationDrainResult = {
      remainingDue: 0, claimed: 0, providerAccepted: 0, retryScheduled: 0, suppressed: 0, permanentFailure: 0, quotaExhausted: 0, unknownOutcome: 0,
    };
    const dependencies = steps({ drainMedication: async () => medication, drainAppointment: async () => appointment });
    const result = await runNotificationSchedulerTick({ ...dependencies, database: fakeDatabase().database });
    await expect(loggedByTheTimer(result)).resolves.toEqual({ exitCode: 0, details: { outcome: "OK", summary: result } });
  });

  it.each([0, 3])("completes empty and partial queue batches with %i claimed records", async (claimed) => {
    const harness = fakeDatabase();
    const dependencies = steps({
      drainMedication: vi.fn(async () => ({ materialized: 0, ...drainCounts(claimed) })),
      drainAppointment: vi.fn(async () => drainCounts(claimed)),
    });
    const result = await runNotificationSchedulerTick({ ...dependencies, database: harness.database });

    expect(result).toMatchObject({ status: "COMPLETED", steps: { medicationDrain: { status: "COMPLETED", batches: 1 }, appointmentDrain: { status: "COMPLETED", batches: 1 } } });
    expect(harness.executeRaw).toHaveBeenCalledOnce();
  });

  it.each(["drainMedication", "drainAppointment", "purgeAppointment", "purgeMedication"] as const)(
    "reports a failing %s step and does not advance the successful tick time",
    async (failing) => {
      const harness = fakeDatabase();
      const dependencies = steps({ [failing]: vi.fn().mockRejectedValue(new Error("private failure detail")) });
      const result = await runNotificationSchedulerTick({ ...dependencies, database: harness.database });
      if (result.status !== "FAILED") throw new Error("expected a failed tick");
      const failedStep = { drainMedication: "medicationDrain", drainAppointment: "appointmentDrain", purgeAppointment: "appointmentPurge", purgeMedication: "medicationPurge" }[failing];
      for (const [name, report] of Object.entries(result.steps)) {
        expect(report.status).toBe(name === failedStep ? "FAILED" : "COMPLETED");
      }
      for (const step of ["drainMedication", "drainAppointment", "purgeAppointment", "purgeMedication"] as const) {
        expect(dependencies[step]).toHaveBeenCalledOnce();
      }
      expect(harness.executeRaw).toHaveBeenCalledOnce();
      expect(harness.executeRaw.mock.calls[0]?.[1]).toBe("FAILED");
      expect(JSON.stringify(result)).not.toContain("private failure detail");
    },
  );

  it("reports multiple independent failures without exposing failure details", async () => {
    const harness = fakeDatabase();
    const dependencies = steps({
      drainMedication: vi.fn().mockRejectedValue(new Error("private medication detail")),
      purgeAppointment: vi.fn().mockRejectedValue(new Error("private purge detail")),
    });
    const result = await runNotificationSchedulerTick({ ...dependencies, database: harness.database });
    expect(result).toMatchObject({
      status: "FAILED",
      steps: { medicationDrain: { status: "FAILED" }, appointmentDrain: { status: "COMPLETED" }, appointmentPurge: { status: "FAILED" }, medicationPurge: { status: "COMPLETED" } },
    });
    expect(JSON.stringify(result)).not.toContain("private");
    expect(harness.executeRaw).toHaveBeenCalledOnce();
    expect(harness.executeRaw.mock.calls[0]?.[1]).toBe("FAILED");
  });

  it("stops both queues after one monthly-quota 429, still purges and records the exhaustion", async () => {
    const harness = fakeDatabase();
    const drainMedication = vi.fn(async () => ({ materialized: 0, ...drainCounts(1), providerAccepted: 0, quotaExhausted: 1, remainingDue: 7 }));
    const drainAppointment = vi.fn(async () => ({ ...drainCounts(5), remainingDue: 9 }));
    const dependencies = steps({ drainMedication, drainAppointment });

    const result = await runNotificationSchedulerTick({ ...dependencies, database: harness.database });

    expect(drainMedication).toHaveBeenCalledOnce();
    expect(drainAppointment).not.toHaveBeenCalled();
    expect(dependencies.purgeAppointment).toHaveBeenCalledOnce();
    expect(dependencies.purgeMedication).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      status: "DEFERRED",
      steps: {
        medicationDrain: { status: "DEFERRED", deferredReason: "LINE_QUOTA_EXHAUSTED", batches: 1, counts: { quotaExhausted: 1, remainingDue: 7 } },
        appointmentDrain: { status: "DEFERRED", deferredReason: "LINE_QUOTA_EXHAUSTED", batches: 0 },
        appointmentPurge: { status: "COMPLETED" },
        medicationPurge: { status: "COMPLETED" },
      },
    });
    expect(harness.executeRaw).toHaveBeenCalledOnce();
    const [strings, status, , , marker, exhaustedAt] = harness.executeRaw.mock.calls[0] as [TemplateStringsArray, string, string, Date, string, Date];
    expect(status).toBe("DEFERRED");
    expect(marker).toBe("SET");
    expect(exhaustedAt).toEqual(now);
    // The first exhaustion time is kept across later exhausted ticks.
    expect(strings.join("?")).toContain(`COALESCE("lineQuotaExhaustedAt", CAST(? AS TIMESTAMPTZ(3)))`);
  });

  it("stops the medication queue when the appointment queue meets the quota in a later round", async () => {
    const drainMedication = vi.fn(async () => ({ materialized: 0, ...drainCounts(5), remainingDue: 20 }));
    const drainAppointment = vi.fn()
      .mockResolvedValueOnce({ ...drainCounts(5), remainingDue: 20 })
      .mockResolvedValueOnce({ ...drainCounts(2), quotaExhausted: 1, remainingDue: 14 });
    const result = await runNotificationSchedulerTick({ ...steps({ drainMedication, drainAppointment }), database: fakeDatabase().database });

    expect(drainMedication).toHaveBeenCalledTimes(2);
    expect(drainAppointment).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({
      status: "DEFERRED",
      steps: {
        medicationDrain: { status: "DEFERRED", deferredReason: "LINE_QUOTA_EXHAUSTED", batches: 2 },
        appointmentDrain: { status: "DEFERRED", deferredReason: "LINE_QUOTA_EXHAUSTED", batches: 2, counts: { quotaExhausted: 1 } },
      },
    });
  });

  it("keeps a queue that already completed when the other queue meets the quota", async () => {
    const drainMedication = vi.fn(async () => ({ materialized: 0, ...drainCounts(1), remainingDue: 0 }));
    const drainAppointment = vi.fn(async () => ({ ...drainCounts(1), providerAccepted: 0, quotaExhausted: 1, remainingDue: 3 }));
    const harness = fakeDatabase();
    const result = await runNotificationSchedulerTick({ ...steps({ drainMedication, drainAppointment }), database: harness.database });

    expect(result).toMatchObject({
      status: "DEFERRED",
      steps: { medicationDrain: { status: "COMPLETED" }, appointmentDrain: { status: "DEFERRED", deferredReason: "LINE_QUOTA_EXHAUSTED" } },
    });
    // A quota 429 in the tick wins over an accepted Push in the same tick.
    expect(harness.executeRaw.mock.calls[0]?.[4]).toBe("SET");
    await expect(loggedByTheTimer(result)).resolves.toEqual({ exitCode: 1, details: { outcome: "DEFERRED", summary: result } });
  });

  it.each([
    ["clears the exhaustion after an accepted Push", 1, "CLEAR"],
    ["leaves the exhaustion unchanged when nothing was accepted", 0, "KEEP"],
  ] as const)("%s", async (_case, accepted, expected) => {
    const harness = fakeDatabase();
    await runNotificationSchedulerTick({ ...steps({
      drainMedication: vi.fn(async () => ({ materialized: 0, ...drainCounts(accepted) })),
      drainAppointment: vi.fn(async () => drainCounts(0)),
    }), database: harness.database });
    const [strings, , , , marker] = harness.executeRaw.mock.calls[0] as [TemplateStringsArray, string, string, Date, string];
    expect(marker).toBe(expected);
    expect(strings.join("?")).toContain(`WHEN 'CLEAR' THEN NULL`);
    expect(strings.join("?")).toContain(`ELSE "lineQuotaExhaustedAt"`);
  });

  it.each([
    ["LIMITED", 300],
    ["NONE", null],
  ] as const)("refreshes a stale %s quota snapshot by reading both endpoints in order and writing all columns", async (type, limit) => {
    const harness = fakeDatabase({ lineQuotaObservedAt: new Date(now.getTime() - LINE_QUOTA_SNAPSHOT_MIN_INTERVAL_MS) });
    const { reader, calls } = quotaReader({ quota: type });
    const result = await runNotificationSchedulerTick({ ...steps({ lineQuotaReader: reader }), database: harness.database });

    expect(result).toMatchObject({ status: "COMPLETED", lineQuotaSnapshot: "REFRESHED" });
    expect(calls).toEqual(["quota", "consumption"]);
    expect(harness.snapshotExecuteRaw).toHaveBeenCalledOnce();
    const [strings, ...values] = harness.snapshotExecuteRaw.mock.calls[0] as [TemplateStringsArray, ...unknown[]];
    const sql = strings.join("?");
    for (const column of ["lineQuotaType", "lineQuotaLimit", "lineQuotaUsage", "lineQuotaObservedAt"]) expect(sql).toContain(`"${column}" = CAST(?`);
    expect(values).toEqual([type, limit, 240, now]);
    // The snapshot is not a step and does not join the lock transaction's single status update.
    expect(Object.keys(result.status === "SKIPPED" ? {} : result.steps)).not.toContain("lineQuotaSnapshot");
    expect(harness.executeRaw).toHaveBeenCalledOnce();
  });

  it.each([
    ["no snapshot yet", null],
    ["a snapshot time in the future", new Date(now.getTime() + 60_000)],
  ] as const)("refreshes the quota snapshot with %s", async (_case, observedAt) => {
    const harness = fakeDatabase({ lineQuotaObservedAt: observedAt });
    const result = await runNotificationSchedulerTick({ ...steps({ lineQuotaReader: quotaReader({ quota: "LIMITED" }).reader }), database: harness.database });
    expect(result).toMatchObject({ lineQuotaSnapshot: "REFRESHED" });
    expect(harness.snapshotExecuteRaw).toHaveBeenCalledOnce();
  });

  it("skips a fresh quota snapshot without calling LINE", async () => {
    const harness = fakeDatabase({ lineQuotaObservedAt: new Date(now.getTime() - LINE_QUOTA_SNAPSHOT_MIN_INTERVAL_MS + 1) });
    const { reader, calls } = quotaReader({ quota: "LIMITED" });
    const result = await runNotificationSchedulerTick({ ...steps({ lineQuotaReader: reader }), database: harness.database });
    expect(result).toMatchObject({ status: "COMPLETED", lineQuotaSnapshot: "SKIPPED_FRESH" });
    expect(calls).toEqual([]);
    expect(harness.snapshotExecuteRaw).not.toHaveBeenCalled();
  });

  it("skips a stale quota snapshot without calling LINE once the launch budget is spent", async () => {
    let clock = 0;
    const harness = fakeDatabase();
    const { reader, calls } = quotaReader({ quota: "LIMITED" });
    const result = await runNotificationSchedulerTick({ ...steps({
      lineQuotaReader: reader,
      monotonicNow: () => clock,
      purgeMedication: vi.fn(async () => { clock = 180_000; return 0; }),
    }), database: harness.database });
    expect(result).toMatchObject({ status: "COMPLETED", lineQuotaSnapshot: "SKIPPED_BUDGET" });
    expect(calls).toEqual([]);
    expect(harness.snapshotExecuteRaw).not.toHaveBeenCalled();
  });

  it.each([
    ["the quota endpoint", { quota: "UNAVAILABLE" }, ["quota"]],
    ["the consumption endpoint", { quota: "LIMITED", consumption: "UNAVAILABLE" }, ["quota", "consumption"]],
  ] as const)("stores nothing and keeps the tick status when %s is unavailable", async (_case, input, expectedCalls) => {
    const harness = fakeDatabase();
    const { reader, calls } = quotaReader(input);
    const result = await runNotificationSchedulerTick({ ...steps({ lineQuotaReader: reader }), database: harness.database });
    expect(result).toMatchObject({ status: "COMPLETED", lineQuotaSnapshot: "UNAVAILABLE" });
    expect(calls).toEqual(expectedCalls);
    expect(harness.snapshotExecuteRaw).not.toHaveBeenCalled();
    expect(harness.executeRaw.mock.calls[0]?.[1]).toBe("COMPLETED");
  });

  it("reports a failed snapshot write under its own scope and keeps the tick status", async () => {
    const harness = fakeDatabase();
    const failure = new Error("private snapshot write failure");
    harness.snapshotExecuteRaw.mockRejectedValue(failure);
    const dependencies = steps({ lineQuotaReader: quotaReader({ quota: "LIMITED" }).reader });
    const result = await runNotificationSchedulerTick({ ...dependencies, database: harness.database });
    expect(result).toMatchObject({ status: "COMPLETED", lineQuotaSnapshot: "UNAVAILABLE" });
    expect(dependencies.reportError).toHaveBeenCalledWith("notification-scheduler.lineQuotaSnapshot", failure);
    expect(JSON.stringify(result)).not.toContain("private");
    expect(harness.executeRaw.mock.calls[0]?.[1]).toBe("COMPLETED");
  });

  it.each(["medication", "appointment"] as const)("bounds a continuously populated %s-only backlog", async (backlogged) => {
    const drainMedication = vi.fn(async () => ({ ...drainCounts(backlogged === "medication" ? 5 : 0), remainingDue: backlogged === "medication" ? 100 : 0 }));
    const drainAppointment = vi.fn(async () => ({ ...drainCounts(backlogged === "appointment" ? 5 : 0), remainingDue: backlogged === "appointment" ? 100 : 0 }));
    const result = await runNotificationSchedulerTick({ ...steps({ drainMedication, drainAppointment }), database: fakeDatabase().database });
    expect(backlogged === "medication" ? drainMedication : drainAppointment).toHaveBeenCalledTimes(NOTIFICATION_SCHEDULER_MAX_BATCHES_PER_QUEUE);
    expect(backlogged === "medication" ? drainAppointment : drainMedication).toHaveBeenCalledOnce();
    expect(result.status).toBe("DEFERRED");
  });

  it.each(["medication", "appointment"] as const)("gives both queues repeated turns with slow %s requests", async (slowQueue) => {
    let clock = 0;
    const turns: string[] = [];
    const drain = (queue: string) => vi.fn(async (batchSize: number) => {
      turns.push(queue);
      clock += batchSize * (queue === slowQueue ? 8_000 : 100);
      return { ...drainCounts(batchSize), remainingDue: 100 };
    });
    const result = await runNotificationSchedulerTick({ ...steps({
      drainMedication: drain("medication"), drainAppointment: drain("appointment"), monotonicNow: () => clock,
    }), database: fakeDatabase().database });
    expect(turns.slice(0, 4)).toEqual(["medication", "appointment", "medication", "appointment"]);
    expect(result.status).toBe("DEFERRED");
    expect(clock).toBeLessThan(221_000);
  });

  it("continues the healthy queue after a later round fails without leaking error details", async () => {
    const medication = vi.fn().mockResolvedValueOnce({ ...drainCounts(5), remainingDue: 10 }).mockRejectedValueOnce(new Error("private"));
    const appointment = vi.fn().mockResolvedValueOnce({ ...drainCounts(5), remainingDue: 5 }).mockResolvedValueOnce({ ...drainCounts(5), remainingDue: 0 });
    const result = await runNotificationSchedulerTick({ ...steps({ drainMedication: medication, drainAppointment: appointment }), database: fakeDatabase().database });
    expect(result).toMatchObject({ status: "FAILED", steps: { medicationDrain: { status: "FAILED", batches: 1 }, appointmentDrain: { status: "COMPLETED", batches: 2 } } });
    expect(JSON.stringify(result)).not.toContain("private");
  });

  it.each(["medication", "appointment"] as const)("maintains measurable progress over five ticks with slow %s work", async (slowQueue) => {
    for (let tick = 0; tick < 5; tick++) {
      let clock = 0;
      const drain = (queue: string) => async (batchSize: number) => {
        clock += batchSize * (queue === slowQueue ? 8_000 : 400);
        return { ...drainCounts(batchSize), remainingDue: 1000 };
      };
      const result = await runNotificationSchedulerTick({ ...steps({ drainMedication: drain("medication"), drainAppointment: drain("appointment"), monotonicNow: () => clock }), database: fakeDatabase().database });
      if (result.status === "SKIPPED") throw new Error("unexpected skip");
      expect(result.steps.medicationDrain.counts.claimed).toBeGreaterThanOrEqual(20);
      expect(result.steps.appointmentDrain.counts.claimed).toBeGreaterThanOrEqual(20);
      expect(result.status).toBe("DEFERRED");
    }
  });

  it("marks later work deferred when the launch budget is exhausted", async () => {
    const harness = fakeDatabase();
    let clock = 0;
    const drainMedication = vi.fn(async () => {
      clock = 180_000;
      return drainCounts(NOTIFICATION_SCHEDULER_DRAIN_BATCH_SIZE);
    });
    const drainAppointment = vi.fn(async () => drainCounts(0));
    const dependencies = steps({ drainMedication, drainAppointment, monotonicNow: () => clock });

    const result = await runNotificationSchedulerTick({ ...dependencies, database: harness.database });

    expect(drainMedication).toHaveBeenCalledOnce();
    expect(drainAppointment).not.toHaveBeenCalled();
    expect(dependencies.purgeAppointment).not.toHaveBeenCalled();
    expect(dependencies.purgeMedication).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      status: "DEFERRED",
      steps: {
        medicationDrain: { status: "DEFERRED", deferredReason: "EXECUTION_BUDGET" },
        appointmentDrain: { status: "DEFERRED", deferredReason: "EXECUTION_BUDGET" },
        appointmentPurge: { status: "DEFERRED", deferredReason: "EXECUTION_BUDGET" },
        medicationPurge: { status: "DEFERRED", deferredReason: "EXECUTION_BUDGET" },
      },
    });
    expect(harness.executeRaw).toHaveBeenCalledOnce();
    expect(harness.executeRaw.mock.calls[0]?.[1]).toBe("DEFERRED");
  });

  it.each(["medicationDrain", "appointmentDrain"] as const)("reports a throwing %s under its step scope while the other queue and both purges still run", async (failing) => {
    const failure = new Error("private drain detail");
    const dependencies = steps(failing === "medicationDrain"
      ? { drainMedication: vi.fn().mockRejectedValue(failure) }
      : { drainAppointment: vi.fn().mockRejectedValue(failure) });
    const result = await runNotificationSchedulerTick({ ...dependencies, database: fakeDatabase().database });
    expect(result).toMatchObject({ status: "FAILED", steps: { [failing]: { status: "FAILED" } } });
    expect(dependencies.reportError).toHaveBeenCalledOnce();
    expect(dependencies.reportError).toHaveBeenCalledWith(`notification-scheduler.${failing}`, failure);
    expect(dependencies.drainMedication).toHaveBeenCalledOnce();
    expect(dependencies.drainAppointment).toHaveBeenCalledOnce();
    expect(dependencies.purgeAppointment).toHaveBeenCalledOnce();
    expect(dependencies.purgeMedication).toHaveBeenCalledOnce();
  });

  it.each(["appointmentPurge", "medicationPurge"] as const)("reports a throwing %s under its step scope while the other steps still run", async (failing) => {
    const failure = new Error("private purge detail");
    const dependencies = steps(failing === "appointmentPurge"
      ? { purgeAppointment: vi.fn().mockRejectedValue(failure) }
      : { purgeMedication: vi.fn().mockRejectedValue(failure) });
    const result = await runNotificationSchedulerTick({ ...dependencies, database: fakeDatabase().database });
    expect(result).toMatchObject({ status: "FAILED", steps: { [failing]: { status: "FAILED" } } });
    expect(dependencies.reportError).toHaveBeenCalledOnce();
    expect(dependencies.reportError).toHaveBeenCalledWith(`notification-scheduler.${failing}`, failure);
    expect(dependencies.drainMedication).toHaveBeenCalledOnce();
    expect(dependencies.drainAppointment).toHaveBeenCalledOnce();
    expect(dependencies.purgeAppointment).toHaveBeenCalledOnce();
    expect(dependencies.purgeMedication).toHaveBeenCalledOnce();
  });

  it("reports a lock or state query failure once under the tick scope and rethrows it", async () => {
    const harness = fakeDatabase();
    const failure = new Error("private lock failure");
    harness.queryRaw.mockReset().mockRejectedValue(failure);
    const dependencies = steps();
    await expect(runNotificationSchedulerTick({ ...dependencies, database: harness.database })).rejects.toBe(failure);
    expect(dependencies.reportError).toHaveBeenCalledOnce();
    expect(dependencies.reportError).toHaveBeenCalledWith("notification-scheduler.tick", failure);
    expect(dependencies.drainMedication).not.toHaveBeenCalled();
    expect(dependencies.logSummary).toHaveBeenCalledWith({ status: "FAILED" });
  });

  it("logs the step cause through the default reporter without messages or identifiers", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      const userId = "83da3ab8-2895-4cab-bb63-19f807246288";
      const failure = new Prisma.PrismaClientKnownRequestError(`row for binding ${userId} failed`, {
        code: "P2002", clientVersion: "6", meta: { target: "MedicationLineReminder_occurrence_key", lineUserId: `U${"a".repeat(32)}` },
      });
      const dependencies = { ...steps({ drainMedication: vi.fn().mockRejectedValue(failure) }), reportError: undefined };
      await runNotificationSchedulerTick({ ...dependencies, database: fakeDatabase().database });
      expect(consoleError).toHaveBeenCalledOnce();
      const [event, report] = consoleError.mock.calls[0] as [string, Record<string, unknown>];
      expect(event).toBe(UNEXPECTED_ERROR_EVENT);
      expect(report).toMatchObject({ scope: "notification-scheduler.medicationDrain", errorClass: "PrismaClientKnownRequestError", prismaCode: "P2002", constraint: "MedicationLineReminder_occurrence_key" });
      expect(Object.keys(report).sort()).toEqual(["constraint", "errorClass", "prismaCode", "scope", "sqlState", "stack"]);
      expect(JSON.stringify(report)).not.toContain(userId);
      expect(JSON.stringify(report)).not.toContain("a".repeat(32));
      expect(JSON.stringify(report)).not.toContain("row for binding");
    } finally {
      consoleError.mockRestore();
    }
  });

  it("logs a bare failure and rethrows when the lock transaction fails", async () => {
    const database = { $transaction: vi.fn().mockRejectedValue(new Error("private database error")) } as unknown as PrismaClient;
    const dependencies = steps();
    await expect(runNotificationSchedulerTick({ ...dependencies, database })).rejects.toThrow("private database error");
    expect(dependencies.logSummary).toHaveBeenCalledWith({ status: "FAILED" });
  });
});
