import { describe, expect, it } from "vitest";

import { nextMedicationDoseToday } from "./medication-next-dose";

const medication = (...times: string[]) => ({ schedules: times.map((localTime) => ({ localTime })) });
/** A Bangkok wall-clock instant (UTC+07:00, no daylight saving). */
const bangkok = (localDateTime: string) => new Date(`${localDateTime}+07:00`);

describe("nextMedicationDoseToday", () => {
  it("returns the earliest schedule time later than now on the Bangkok day", () => {
    expect(nextMedicationDoseToday([medication("08:00", "12:00", "18:00")], bangkok("2026-12-01T09:15:00"))).toEqual({ localTime: "12:00", count: 1 });
  });

  it("counts every medication due at the same next time", () => {
    const items = [medication("08:00", "18:00"), medication("18:00"), medication("12:30", "18:00"), medication("21:00")];
    expect(nextMedicationDoseToday(items, bangkok("2026-12-01T13:00:00"))).toEqual({ localTime: "18:00", count: 3 });
  });

  it("does not offer a dose at the current minute once it has started", () => {
    expect(nextMedicationDoseToday([medication("08:00", "20:00")], bangkok("2026-12-01T08:00:00"))).toEqual({ localTime: "20:00", count: 1 });
    expect(nextMedicationDoseToday([medication("08:00", "20:00")], bangkok("2026-12-01T07:59:59"))).toEqual({ localTime: "08:00", count: 1 });
  });

  it("returns null after the last dose instead of rolling over to tomorrow", () => {
    expect(nextMedicationDoseToday([medication("00:00", "08:00", "23:30")], bangkok("2026-12-01T23:45:00"))).toBeNull();
  });

  it("starts a new Bangkok day at local midnight, not UTC midnight", () => {
    // 17:00Z is 00:00 the next day in Bangkok: the 00:00 dose has started, 00:30 is next.
    expect(nextMedicationDoseToday([medication("00:00", "00:30")], new Date("2026-12-01T17:00:00.000Z"))).toEqual({ localTime: "00:30", count: 1 });
    // 16:59Z is 23:59 in Bangkok: tomorrow's 00:00 is not today's dose.
    expect(nextMedicationDoseToday([medication("00:00", "00:30")], new Date("2026-12-01T16:59:00.000Z"))).toBeNull();
  });

  it("returns null without medications or schedules", () => {
    expect(nextMedicationDoseToday([], bangkok("2026-12-01T06:00:00"))).toBeNull();
    expect(nextMedicationDoseToday([medication()], bangkok("2026-12-01T06:00:00"))).toBeNull();
  });
});
