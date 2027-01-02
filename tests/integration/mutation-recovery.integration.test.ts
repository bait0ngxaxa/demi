// What a user may still do after an answer was lost or refused: the real Server Actions and services on PostgreSQL.
// Only the signed-in actor, the cache refresh and the clock are supplied by the test.
import { randomUUID } from "node:crypto";

import { Role, UserStatus } from "@prisma/client";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ actor: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: session.actor }));

import { getPrisma } from "@/lib/db/prisma";
import { getOwnContactSetting, updateOwnContactEmail } from "@/modules/account-settings/services/contact-setting-service";
import { readOwnContactEmailAction, saveOwnContactEmailAction } from "@/modules/account-settings/transport/server-actions";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import {
  PATIENT_SELF_MEASUREMENT_FUTURE_SKEW_MS,
  PATIENT_SELF_MEASUREMENT_MAX_AGE_MS,
} from "@/modules/patient-self-measurements/domain/patient-self-measurement";
import { createOwnPatientSelfMeasurement } from "@/modules/patient-self-measurements/services/patient-self-measurement-service";
import { createOwnPatientSelfMeasurementAction } from "@/modules/patient-self-measurements/transport/server-actions";

import { signedInActor } from "../support/signed-in-actor";

const db = getPrisma();
const people: string[] = [];
const users: string[] = [];

async function account(roles: Role[]): Promise<ActorContext> {
  const person = await db.person.create({ data: { identityKeyHash: randomUUID(), givenName: "ทดสอบ", familyName: "กู้ผลการบันทึก" } });
  people.push(person.id);
  const user = await db.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE, authSubject: randomUUID(), roles: { create: roles.map((role) => ({ role })) } },
  });
  users.push(user.id);
  if (roles.includes(Role.PATIENT)) await db.patientProfile.create({ data: { personId: person.id } });
  return signedInActor({ userId: user.id, personId: person.id, roles, hospitalMemberships: [], osmHospitalRelationships: [] });
}

beforeEach(() => session.actor.mockReset());
afterEach(() => vi.useRealTimers());
afterAll(async () => {
  await db.patientSelfMeasurement.deleteMany({ where: { patientProfile: { personId: { in: people } } } });
  await db.userContactSetting.deleteMany({ where: { userId: { in: users } } });
  await db.auditEvent.deleteMany({ where: { actorUserId: { in: users } } });
  await db.patientProfile.deleteMany({ where: { personId: { in: people } } });
  await db.userRole.deleteMany({ where: { userId: { in: users } } });
  await db.accountSession.deleteMany({ where: { userId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.person.deleteMany({ where: { id: { in: people } } });
  await db.$disconnect();
});

describe("a self-measurement that is sent again", () => {
  const sentAt = new Date("2026-12-15T05:00:00.000Z");
  /** One minute inside the age limit when it is first sent. */
  const oldest = new Date(sentAt.getTime() - PATIENT_SELF_MEASUREMENT_MAX_AGE_MS + 60_000);
  const at = (time: Date) => ({ database: db, now: () => time });
  const later = (milliseconds: number): Date => new Date(sentAt.getTime() + milliseconds);
  const input = (change: Record<string, unknown> = {}) => ({
    submissionNonce: randomUUID(), measuredAt: oldest.toISOString(), weight: 70, systolicBloodPressure: null,
    diastolicBloodPressure: null, bloodSugar: null, note: null, ...change,
  });
  const form = (nonce: string, weight: string): FormData => {
    const data = new FormData();
    // The posted value is local Thai time to the minute, as `datetime-local` gives it.
    const local = new Date(oldest.getTime() + 7 * 3_600_000).toISOString().slice(0, 16);
    for (const [name, value] of Object.entries({ submissionNonce: nonce, measuredAt: local, weight, bloodSugarUnit: "mg/dL", note: "" })) data.set(name, value);
    return data;
  };
  const rows = (nonce: string) => db.patientSelfMeasurement.findMany({ where: { submissionNonce: nonce }, select: { id: true, weight: true } });
  const clock = (time: Date): void => { vi.useFakeTimers({ toFake: ["Date"], now: time }); };

  it("gives the saved record back after its time passed the age limit", async () => {
    const patient = await account([Role.PATIENT]);
    const sent = input();
    const created = await createOwnPatientSelfMeasurement(patient, sent, at(sentAt));
    expect(await rows(sent.submissionNonce)).toHaveLength(1);

    const replay = await createOwnPatientSelfMeasurement(patient, sent, at(later(60_001)));
    expect(replay).toEqual({ outcome: "REPLAY", item: created.item });
    expect(await rows(sent.submissionNonce)).toEqual([{ id: created.item.measurementId, weight: 70 }]);
  });

  it("the page's own request confirms the saved record instead of a wrong time", async () => {
    session.actor.mockResolvedValue(await account([Role.PATIENT]));
    const nonce = randomUUID();
    clock(sentAt);
    expect(await createOwnPatientSelfMeasurementAction({ status: "IDLE" }, form(nonce, "70"))).toEqual({ status: "SUCCESS", message: "บันทึกแล้ว" });
    // Two minutes: the posted time has no seconds, so it can be up to a minute older than `oldest`.
    clock(later(120_000));
    expect(await createOwnPatientSelfMeasurementAction({ status: "IDLE" }, form(nonce, "70"))).toEqual({ status: "SUCCESS", message: "บันทึกรายการนี้ไว้แล้ว" });
    expect(await rows(nonce)).toHaveLength(1);
  });

  it("is still refused, and saves nothing, when the first request never reached the database", async () => {
    const patient = await account([Role.PATIENT]);
    const sent = input();
    expect(await rows(sent.submissionNonce)).toHaveLength(0);
    await expect(createOwnPatientSelfMeasurement(patient, sent, at(later(60_001)))).rejects.toMatchObject({ code: "VALIDATION", field: "measuredAt" });
    expect(await rows(sent.submissionNonce)).toHaveLength(0);
  });

  it.each([
    ["exactly at the age limit", 60_000, null],
    ["one millisecond past the age limit", 60_001, "วันและเวลาที่วัดต้องไม่เกิน 1 ปีย้อนหลัง"],
  ])("a new record %s", async (_name, delay, refusal) => {
    const patient = await account([Role.PATIENT]);
    const sent = input();
    const attempt = createOwnPatientSelfMeasurement(patient, sent, at(later(delay)));
    if (refusal === null) await expect(attempt).resolves.toMatchObject({ outcome: "CREATED" });
    else await expect(attempt).rejects.toMatchObject({ field: "measuredAt", message: refusal });
    expect(await rows(sent.submissionNonce)).toHaveLength(refusal === null ? 1 : 0);
  });

  it("a new record in the future is accepted only within the allowed clock difference", async () => {
    const patient = await account([Role.PATIENT]);
    const ahead = (milliseconds: number) => input({ measuredAt: later(milliseconds).toISOString() });
    await expect(createOwnPatientSelfMeasurement(patient, ahead(PATIENT_SELF_MEASUREMENT_FUTURE_SKEW_MS), at(sentAt))).resolves.toMatchObject({ outcome: "CREATED" });
    await expect(createOwnPatientSelfMeasurement(patient, ahead(PATIENT_SELF_MEASUREMENT_FUTURE_SKEW_MS + 1), at(sentAt)))
      .rejects.toMatchObject({ message: "วันและเวลาที่วัดต้องไม่เป็นเวลาในอนาคต" });
  });

  it("saves one record when both requests arrive together", async () => {
    const patient = await account([Role.PATIENT]);
    const sent = input();
    const results = await Promise.all([1, 2].map(() => createOwnPatientSelfMeasurement(patient, sent, at(sentAt))));
    expect(results.map(({ outcome }) => outcome).sort()).toEqual(["CREATED", "REPLAY"]);
    expect(new Set(results.map(({ item }) => item.measurementId)).size).toBe(1);
    expect(await rows(sent.submissionNonce)).toHaveLength(1);
  });

  it("never confirms values that were not saved, and saves them once as a new record", async () => {
    const patient = await account([Role.PATIENT]);
    session.actor.mockResolvedValue(patient);
    const nonce = randomUUID();
    clock(sentAt);
    await createOwnPatientSelfMeasurementAction({ status: "IDLE" }, form(nonce, "70"));
    for (const time of [sentAt, later(60_001)]) {
      clock(time);
      const changed = await createOwnPatientSelfMeasurementAction({ status: "IDLE" }, form(nonce, "71"));
      expect(changed).toMatchObject({ status: "ERROR", code: "SUBMISSION_USED", message: expect.stringContaining("ค่าที่กรอกตอนนี้ยังไม่ได้บันทึก") });
    }
    const created = () => db.auditEvent.count({ where: { actorUserId: patient.userId, action: "patient_self_measurement.created" } });
    const first = await rows(nonce);
    expect(first).toEqual([{ id: expect.any(String), weight: 70 }]);
    expect(await created()).toBe(1);

    clock(sentAt);
    const newNonce = randomUUID();
    expect(await createOwnPatientSelfMeasurementAction({ status: "IDLE" }, form(newNonce, "71"))).toEqual({ status: "SUCCESS", message: "บันทึกแล้ว" });
    expect(await rows(newNonce)).toEqual([{ id: expect.any(String), weight: 71 }]);
    expect(await rows(nonce)).toEqual(first);
    expect(await created()).toBe(2);
  });

  it("is never answered with another person's record, or for an account without access", async () => {
    const owner = await account([Role.PATIENT]);
    const sent = input();
    const created = await createOwnPatientSelfMeasurement(owner, sent, at(sentAt));

    const otherPatient = await createOwnPatientSelfMeasurement(await account([Role.PATIENT]), sent, at(sentAt));
    expect(otherPatient.outcome).toBe("CREATED");
    expect(otherPatient.item.measurementId).not.toBe(created.item.measurementId);
    await expect(createOwnPatientSelfMeasurement(await account([Role.OSM]), sent, at(sentAt))).rejects.toMatchObject({ code: "FORBIDDEN" });

    await db.user.update({ where: { id: owner.userId }, data: { status: UserStatus.SUSPENDED } });
    // The same refusal inside and outside the age limit: it does not tell whether the record exists.
    for (const time of [sentAt, later(60_001)]) {
      await expect(createOwnPatientSelfMeasurement(owner, sent, at(time))).rejects.toMatchObject({ code: "FORBIDDEN" });
    }
  });
});

describe("a contact email that changed on another device", () => {
  const stored = (userId: string) => db.userContactSetting.findUnique({ where: { userId }, select: { email: true, version: true } });

  it("refuses every save with the old version, and accepts one with the version that the page reads again", async () => {
    const device = await account([Role.PATIENT]);
    const otherDevice = await signedInActor({ ...device });
    session.actor.mockResolvedValue(device);
    await updateOwnContactEmail(device, { email: "first@example.test", expectedVersion: 0 });
    const opened = await getOwnContactSetting(device);
    expect(await getOwnContactSetting(otherDevice)).toEqual(opened);
    expect(opened.version).toBe(1);

    await updateOwnContactEmail(otherDevice, { email: "other-device@example.test", expectedVersion: opened.version });
    expect(await stored(device.userId)).toEqual({ email: "other-device@example.test", version: 2 });

    for (const email of ["draft@example.test", "edited-draft@example.test"]) {
      expect(await saveOwnContactEmailAction({ email, expectedVersion: opened.version })).toMatchObject({ status: "ERROR", code: "CONFLICT" });
      expect(await stored(device.userId)).toEqual({ email: "other-device@example.test", version: 2 });
    }
    const read = await readOwnContactEmailAction();
    expect(read).toEqual({ status: "SUCCESS", email: "other-device@example.test", version: 2 });

    // The other device saves once more between the read and the save.
    await updateOwnContactEmail(otherDevice, { email: "other-again@example.test", expectedVersion: 2 });
    expect(await saveOwnContactEmailAction({ email: "edited-draft@example.test", expectedVersion: 2 })).toMatchObject({ status: "ERROR", code: "CONFLICT" });
    expect(await stored(device.userId)).toEqual({ email: "other-again@example.test", version: 3 });

    expect(await readOwnContactEmailAction()).toEqual({ status: "SUCCESS", email: "other-again@example.test", version: 3 });
    expect(await saveOwnContactEmailAction({ email: "edited-draft@example.test", expectedVersion: 3 }))
      .toEqual({ status: "SUCCESS", email: "edited-draft@example.test", version: 4 });
  });
});
