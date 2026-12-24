import { randomUUID } from "node:crypto";

import { PrismaClient } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const drains = vi.hoisted(() => ({ appointment: vi.fn(), medication: vi.fn() }));
// Delivery is out of scope here and must never reach a provider: only whether and when a drain starts matters.
vi.mock("@/modules/appointments/services/appointment-line-notification-delivery-service", () => ({ drainAppointmentLineNotificationOutbox: drains.appointment }));
vi.mock("@/modules/medications/services/medication-line-reminder-delivery-service", () => ({ drainMedicationLineReminderOutbox: drains.medication }));

import { getPrisma } from "@/lib/db/prisma";
import {
  signAppointmentLineNotificationInvocation, verifyAndConsumeAppointmentLineNotificationInvocation,
} from "@/modules/appointments/services/appointment-line-notification-invocation-service";
import {
  signMedicationLineReminderInvocation, verifyAndConsumeMedicationLineReminderInvocation,
} from "@/modules/medications/services/medication-line-reminder-invocation-service";
import { ConflictError, ForbiddenError, InfrastructureError } from "@/shared/errors/application-error";
import { POST as appointmentDrain } from "../../app/api/internal/line/appointment-notifications/drain/route";
import { POST as medicationDrain } from "../../app/api/internal/line/medication-reminders/drain/route";

import { abortFirstAttempts, holdFirstCommit, observeTransactions, reportFirstBackend, transientErrors } from "./support/observed-transactions";
import { waitUntilBlockedBy } from "./support/postgres-locks";

const db = getPrisma();
const second = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const secret = "synthetic-internal-worker-secret-with-over-32-characters";
const epoch = new Date(0);

const workers = [
  {
    name: "appointment notifications", sign: signAppointmentLineNotificationInvocation, verify: verifyAndConsumeAppointmentLineNotificationInvocation,
    post: appointmentDrain, drain: drains.appointment,
    last: async () => (await db.appointmentLineNotificationWorkerState.findUnique({ where: { id: 1 } }))?.lastInvocationAt,
    save: (lastInvocationAt: Date) => db.appointmentLineNotificationWorkerState.upsert({ where: { id: 1 }, create: { id: 1, lastInvocationAt }, update: { lastInvocationAt } }),
    remove: () => db.appointmentLineNotificationWorkerState.deleteMany(),
  },
  {
    name: "medication reminders", sign: signMedicationLineReminderInvocation, verify: verifyAndConsumeMedicationLineReminderInvocation,
    post: medicationDrain, drain: drains.medication,
    last: async () => (await db.medicationLineReminderWorkerState.findUnique({ where: { id: 1 } }))?.lastInvocationAt,
    save: (lastInvocationAt: Date) => db.medicationLineReminderWorkerState.upsert({ where: { id: 1 }, create: { id: 1, lastInvocationAt }, update: { lastInvocationAt } }),
    remove: () => db.medicationLineReminderWorkerState.deleteMany(),
  },
] as const;

afterAll(async () => {
  await second.$disconnect();
  await db.$disconnect();
});

describe.each(workers)("LINE worker invocation for $name on PostgreSQL", ({ sign, verify, post, drain, last, save, remove }) => {
  let now: Date;
  const signed = (at: Date) => {
    const timestamp = String(at.getTime());
    const nonce = randomUUID();
    return { timestamp, nonce, signature: sign({ timestamp, nonce, secret }) };
  };
  const earlier = () => new Date(now.getTime() - 1_000);

  beforeEach(async () => {
    vi.stubEnv("DEMI_LINE_APPOINTMENT_NOTIFICATIONS_WORKER_SECRET", secret);
    vi.stubEnv("DEMI_LINE_MEDICATION_REMINDERS_WORKER_SECRET", secret);
    now = new Date();
    drain.mockReset();
    await save(epoch);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await save(epoch);
  });

  it("consumes an invocation once and refuses its replay on the first attempt", async () => {
    const headers = signed(now);
    await expect(verify(headers, { database: db, now, secret })).resolves.toBeUndefined();
    const replay = observeTransactions(db, {});
    await expect(verify(headers, { database: replay.database, now, secret })).rejects.toBeInstanceOf(ConflictError);
    expect(replay.attempts()).toBe(1);
    expect(await last()).toEqual(now);
  });

  /** The second invocation is really blocked on the worker row while the first one is uncommitted. */
  async function race(firstAt: Date, waitingAt: Date, sameHeaders = false): Promise<{ outcome: unknown; attempts: number; failures: readonly unknown[] }> {
    const holder = holdFirstCommit(db);
    const waiter = reportFirstBackend(second);
    const firstHeaders = signed(firstAt);
    const winning = verify(firstHeaders, { database: holder.database, now, secret });
    winning.catch(() => undefined);
    let losing: Promise<unknown> = Promise.resolve();
    try {
      const holderPid = await holder.held;
      losing = verify(sameHeaders ? firstHeaders : signed(waitingAt), { database: waiter.database, now, secret })
        .then(() => "CONSUMED", (error: unknown) => error);
      await waitUntilBlockedBy(db, await waiter.started, holderPid);
    } finally {
      holder.release();
    }
    await winning;
    return { outcome: await losing, attempts: waiter.attempts(), failures: waiter.failures };
  }

  it("lets one of two identical concurrent invocations through and answers the other as a duplicate", async () => {
    const { outcome, attempts, failures } = await race(now, now, true);
    expect(outcome).toBeInstanceOf(ConflictError);
    expect(attempts).toBe(2);
    // The wait on FOR UPDATE ended in a raw serialization failure, which must not reach the caller.
    expect(failures[0]).toMatchObject({ code: "P2010", meta: { code: "40001" } });
    expect(await last()).toEqual(now);
  });

  it("refuses an older invocation that waited for a newer one", async () => {
    expect((await race(now, earlier())).outcome).toBeInstanceOf(ConflictError);
    expect(await last()).toEqual(now);
  });

  it("accepts a newer invocation that waited for an older one", async () => {
    const { outcome, attempts } = await race(earlier(), now);
    expect(outcome).toBe("CONSUMED");
    expect(attempts).toBe(2);
    expect(await last()).toEqual(now);
  });

  it.each(transientErrors)("consumes the original signed timestamp after %s", async (_name, failure) => {
    const { database, attempts } = abortFirstAttempts(db, 1, failure);
    await expect(verify(signed(earlier()), { database, now, secret })).resolves.toBeUndefined();
    expect(attempts()).toBe(2);
    expect(await last()).toEqual(earlier());
  });

  it("never moves the state back when a newer invocation commits before the retry", async () => {
    const { database, attempts } = abortFirstAttempts(db, 1, transientErrors[0][1], async () => { await save(now); });
    await expect(verify(signed(earlier()), { database, now, secret })).rejects.toBeInstanceOf(ConflictError);
    expect(attempts()).toBe(2);
    expect(await last()).toEqual(now);
  });

  it.each(transientErrors)("reports exhausted attempts of %s as a failure, never as a duplicate", async (_name, failure) => {
    const { database, attempts, failures } = abortFirstAttempts(db, 9, failure);
    const error = await verify(signed(now), { database, now, secret }).catch((reason: unknown) => reason);
    expect(error).toBe(failures[2]);
    expect(error).not.toBeInstanceOf(ConflictError);
    expect(attempts()).toBe(3);
    expect(await last()).toEqual(epoch);
  });

  it("refuses a wrong signature and an expired timestamp before any transaction", async () => {
    const { database, attempts } = observeTransactions(db, {});
    await expect(verify({ ...signed(now), signature: "0".repeat(64) }, { database, now, secret })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(verify(signed(new Date(now.getTime() - 60_001)), { database, now, secret })).rejects.toBeInstanceOf(ForbiddenError);
    expect(attempts()).toBe(0);
  });

  it("fails closed on the first attempt when the worker state row is missing", async () => {
    await remove();
    const { database, attempts } = observeTransactions(db, {});
    await expect(verify(signed(now), { database, now, secret })).rejects.toBeInstanceOf(InfrastructureError);
    expect(attempts()).toBe(1);
    expect(await last()).toBeUndefined();
  });

  const request = (headers: ReturnType<typeof signed>) => new Request("https://demi.example.org/api/internal/line/drain", {
    method: "POST",
    headers: { "x-demi-worker-timestamp": headers.timestamp, "x-demi-worker-nonce": headers.nonce, "x-demi-worker-signature": headers.signature },
  });

  it("drains once for two identical requests, only after the invocation is committed", async () => {
    // Another connection sees the consumed timestamp, so the drain is outside the transaction that consumed it.
    const seenByDrain: unknown[] = [];
    drain.mockImplementation(async () => { seenByDrain.push(await last()); return { processed: 0 }; });
    const headers = signed(now);
    const responses = await Promise.all([post(request(headers)), post(request(headers))]);
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(seenByDrain).toEqual([now]);
  });

  it("answers 404 for a wrong signature and 503 for a missing state row without draining", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect((await post(request({ ...signed(now), signature: "0".repeat(64) }))).status).toBe(404);
    await remove();
    expect((await post(request(signed(now)))).status).toBe(503);
    expect(drain).not.toHaveBeenCalled();
  });
});
