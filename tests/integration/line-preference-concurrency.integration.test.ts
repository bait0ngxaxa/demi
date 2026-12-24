import { randomBytes } from "node:crypto";

import { HospitalStatus, LineReachability, PrismaClient, Role, UserStatus } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import { setOwnAppointmentLineNotificationPreference } from "@/modules/appointments/services/appointment-line-notification-preference-service";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { setOwnMedicationLineReminderPreference } from "@/modules/medications/services/medication-line-reminder-preference-service";
import { ConflictError, ForbiddenError, InfrastructureError } from "@/shared/errors/application-error";

import { abortFirstAttempts, holdFirstCommit, observeTransactions, reportFirstBackend, transientErrors } from "./support/observed-transactions";
import { waitUntilBlockedBy } from "./support/postgres-locks";

const db = getPrisma();
const second = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });

const services = [
  {
    name: "appointment notifications",
    set: setOwnAppointmentLineNotificationPreference,
    read: (userId: string) => db.lineAppointmentNotificationPreference.findUnique({
      where: { userId }, select: { enabled: true, bindingId: true, bindingLifecycleVersion: true, preferenceVersion: true },
    }),
    optedIn: "line.appointment_notifications.opted_in",
    optedOut: "line.appointment_notifications.opted_out",
  },
  {
    name: "medication reminders",
    set: setOwnMedicationLineReminderPreference,
    read: (userId: string) => db.lineMedicationReminderPreference.findUnique({
      where: { userId }, select: { enabled: true, bindingId: true, bindingLifecycleVersion: true, preferenceVersion: true },
    }),
    optedIn: "line.medication_reminders.opted_in",
    optedOut: "line.medication_reminders.opted_out",
  },
] as const;

type Subject = { actor: ActorContext; userId: string; bindingId: string; hospitalId: string };
const created: { userIds: string[]; personIds: string[]; hospitalIds: string[] } = { userIds: [], personIds: [], hospitalIds: [] };

async function bind(userId: string): Promise<string> {
  const binding = await db.lineAccountBinding.create({ data: {
    userId, lineUserId: `U${randomBytes(16).toString("hex")}`, lineSubjectFingerprint: randomBytes(32).toString("hex"),
    lineSubjectFingerprintKeyId: "synthetic-preference", reachability: LineReachability.FRIEND, reachabilityObservedAt: new Date(),
  } });
  return binding.id;
}

async function createSubject(): Promise<Subject> {
  const person = await db.person.create({ data: { identityKeyHash: randomBytes(32).toString("hex"), givenName: "ทดสอบ", familyName: "แจ้งเตือน" } });
  created.personIds.push(person.id);
  const user = await db.user.create({ data: { personId: person.id, status: UserStatus.ACTIVE, roles: { create: [{ role: Role.PATIENT }] } } });
  created.userIds.push(user.id);
  const hospital = await db.hospital.create({ data: { hospitalCode: `LP${randomBytes(8).toString("hex").toUpperCase()}`, name: "โรงพยาบาลทดสอบการแจ้งเตือน", status: HospitalStatus.ACTIVE } });
  created.hospitalIds.push(hospital.id);
  await db.patientProfile.create({ data: { personId: person.id, hospitalRelationships: { create: { hospitalId: hospital.id } } } });
  return {
    actor: { userId: user.id, personId: person.id, roles: [Role.PATIENT], hospitalMemberships: [], osmHospitalRelationships: [] },
    userId: user.id, hospitalId: hospital.id, bindingId: await bind(user.id),
  };
}

const audits = async (userId: string): Promise<string[]> =>
  (await db.auditEvent.findMany({ where: { actorUserId: userId }, orderBy: { createdAt: "asc" }, select: { action: true } })).map(({ action }) => action);

afterEach(async () => {
  const users = { in: created.userIds };
  await db.lineAppointmentNotificationPreference.deleteMany({ where: { userId: users } });
  await db.lineMedicationReminderPreference.deleteMany({ where: { userId: users } });
  await db.lineAccountBinding.deleteMany({ where: { userId: users } });
  await db.auditEvent.deleteMany({ where: { actorUserId: users } });
  await db.patientHospitalRelationship.deleteMany({ where: { hospitalId: { in: created.hospitalIds } } });
  await db.patientProfile.deleteMany({ where: { personId: { in: created.personIds } } });
  await db.user.deleteMany({ where: { id: users } });
  await db.person.deleteMany({ where: { id: { in: created.personIds } } });
  await db.hospital.deleteMany({ where: { id: { in: created.hospitalIds } } });
  created.userIds = []; created.personIds = []; created.hospitalIds = [];
});

afterAll(async () => {
  await second.$disconnect();
  await db.$disconnect();
});

describe.each(services)("LINE preference for $name on PostgreSQL", ({ set, read, optedIn, optedOut }) => {
  let subject: Subject;
  beforeEach(async () => { subject = await createSubject(); });

  it("enables and disables once each: a repeated request changes nothing and writes no audit", async () => {
    await expect(set(subject.actor, true, { database: db })).resolves.toEqual({ enabled: true, canEnable: true });
    await set(subject.actor, true, { database: db });
    expect(await read(subject.userId)).toEqual({ enabled: true, bindingId: subject.bindingId, bindingLifecycleVersion: 1, preferenceVersion: 1 });
    await expect(set(subject.actor, false, { database: db })).resolves.toEqual({ enabled: false, canEnable: true });
    await set(subject.actor, false, { database: db });
    expect(await read(subject.userId)).toMatchObject({ enabled: false, preferenceVersion: 2 });
    expect(await audits(subject.userId)).toEqual([optedIn, optedOut]);
  });

  it.each(transientErrors)("runs again after %s and leaves nothing of the aborted attempt", async (_name, failure) => {
    const { database, attempts } = abortFirstAttempts(db, 1, failure);
    await expect(set(subject.actor, true, { database })).resolves.toEqual({ enabled: true, canEnable: true });
    expect(attempts()).toBe(2);
    expect(await read(subject.userId)).toMatchObject({ enabled: true, preferenceVersion: 1 });
    expect(await audits(subject.userId)).toEqual([optedIn]);
  });

  it.each(transientErrors)("stops after three attempts of %s with a CONFLICT that carries no database detail", async (_name, failure) => {
    const { database, attempts } = abortFirstAttempts(db, 9, failure);
    const error = await set(subject.actor, true, { database }).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ConflictError);
    expect((error as ConflictError).cause).toBeUndefined();
    expect(attempts()).toBe(3);
    expect(await read(subject.userId)).toBeNull();
    expect(await audits(subject.userId)).toEqual([]);
  });

  it("does not run again when the account is not eligible or has no LINE binding", async () => {
    await db.lineAccountBinding.update({ where: { id: subject.bindingId }, data: { unlinkedAt: new Date() } });
    const unbound = observeTransactions(db, {});
    await expect(set(subject.actor, true, { database: unbound.database })).rejects.toBeInstanceOf(ForbiddenError);
    await db.user.update({ where: { id: subject.userId }, data: { status: UserStatus.SUSPENDED } });
    const suspended = observeTransactions(db, {});
    await expect(set(subject.actor, false, { database: suspended.database })).rejects.toBeInstanceOf(ForbiddenError);
    expect([unbound.attempts(), suspended.attempts()]).toEqual([1, 1]);
    expect(await audits(subject.userId)).toEqual([]);
  });

  it.each([
    ["the account was suspended", () => db.user.update({ where: { id: subject.userId }, data: { status: UserStatus.SUSPENDED } })],
    ["the Hospital was suspended", () => db.hospital.update({ where: { id: subject.hospitalId }, data: { status: HospitalStatus.SUSPENDED } })],
    ["LINE was unlinked", () => db.lineAccountBinding.update({ where: { id: subject.bindingId }, data: { unlinkedAt: new Date() } })],
  ])("refuses on the second attempt when %s in between", async (_name, change) => {
    const { database, attempts } = abortFirstAttempts(db, 1, transientErrors[0][1], async () => { await change(); });
    await expect(set(subject.actor, true, { database })).rejects.toBeInstanceOf(ForbiddenError);
    expect(attempts()).toBe(2);
    expect(await read(subject.userId)).toBeNull();
    expect(await audits(subject.userId)).toEqual([]);
  });

  it("records the binding that is current on the second attempt, not the one the first attempt read", async () => {
    let relinked = "";
    const { database } = abortFirstAttempts(db, 1, transientErrors[0][1], async () => {
      await db.lineAccountBinding.update({ where: { id: subject.bindingId }, data: { unlinkedAt: new Date() } });
      relinked = await bind(subject.userId);
    });
    await set(subject.actor, true, { database });
    expect(await read(subject.userId)).toMatchObject({ enabled: true, bindingId: relinked, bindingLifecycleVersion: 1 });
  });

  it("records the lifecycle version that is current on the second attempt", async () => {
    const { database } = abortFirstAttempts(db, 1, transientErrors[0][1], async () => {
      await db.lineAccountBinding.update({ where: { id: subject.bindingId }, data: { lifecycleVersion: { increment: 1 } } });
    });
    await set(subject.actor, true, { database });
    expect(await read(subject.userId)).toMatchObject({ enabled: true, bindingLifecycleVersion: 2, preferenceVersion: 1 });
    expect((await db.auditEvent.findFirstOrThrow({ where: { actorUserId: subject.userId } })).metadata).toEqual({ bindingLifecycleVersion: 2 });
  });

  it("rolls the preference back when its audit cannot be written, without another attempt", async () => {
    const { database, attempts } = observeTransactions(db, {
      begin: async (_attempt, transaction) => new Proxy(transaction, {
        get: (target, property) => property === "auditEvent"
          ? { create: async () => { throw new Error("audit storage unavailable"); } }
          : Reflect.get(target, property, target) as unknown,
      }),
    });
    await expect(set(subject.actor, true, { database })).rejects.toBeInstanceOf(InfrastructureError);
    expect(attempts()).toBe(1);
    expect(await read(subject.userId)).toBeNull();
  });

  /** `first` holds all its locks until `waiting` is really blocked by it. */
  async function race(first: boolean, waiting: boolean): Promise<{ attempts: number; failures: readonly unknown[] }> {
    const holder = holdFirstCommit(db);
    const waiter = reportFirstBackend(second);
    const winning = set(subject.actor, first, { database: holder.database });
    winning.catch(() => undefined);
    let losing: Promise<unknown> = Promise.resolve();
    try {
      const holderPid = await holder.held;
      losing = set(subject.actor, waiting, { database: waiter.database });
      losing.catch(() => undefined);
      await waitUntilBlockedBy(db, await waiter.started, holderPid);
    } finally {
      holder.release();
    }
    await expect(winning).resolves.toMatchObject({ enabled: first });
    await expect(losing).resolves.toMatchObject({ enabled: waiting });
    return { attempts: waiter.attempts(), failures: waiter.failures };
  }

  it("two first opt-ins at once end as one preference and one audit", async () => {
    const { attempts, failures } = await race(true, true);
    expect(attempts).toBe(2);
    expect(failures).toHaveLength(1);
    expect(await read(subject.userId)).toMatchObject({ enabled: true, preferenceVersion: 1 });
    expect(await audits(subject.userId)).toEqual([optedIn]);
  });

  it("two opt-outs at once end as one change and one audit", async () => {
    await set(subject.actor, true, { database: db });
    expect((await race(false, false)).attempts).toBe(2);
    expect(await read(subject.userId)).toMatchObject({ enabled: false, preferenceVersion: 2 });
    expect(await audits(subject.userId)).toEqual([optedIn, optedOut]);
  });

  // The waiting request reads its snapshot from before the wait, finds its answer already true and writes nothing.
  // Serializable orders it before the request that held the lock, so that request decides the final state.
  it.each([
    ["opt-out", "opt-in", true, 1],
    ["opt-in", "opt-out", false, 2],
  ])("an overlapping %s that waited for an %s ends in one serial order", async (_waiting, _holding, holding, version) => {
    if (!holding) await set(subject.actor, true, { database: db });
    expect(await race(holding, !holding)).toEqual({ attempts: 1, failures: [] });
    expect(await read(subject.userId)).toMatchObject({ enabled: holding, preferenceVersion: version });
    expect(await audits(subject.userId)).toEqual(holding ? [optedIn] : [optedIn, optedOut]);
  });
});
