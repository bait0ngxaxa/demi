import { describe, expect, it } from "vitest";

import { saveWarningText } from "@/shared/save-warnings/save-warning";

import { appointmentOverlapWarnings, type BookedAppointment } from "./appointment-overlap";

const at = (time: string, day = "2026-12-25"): Date => new Date(`${day}T${time}:00+07:00`);
const planned = { scheduledAt: at("10:00"), durationMinutes: 30 };

function booked(time: string, durationMinutes: number | null, overrides: Partial<BookedAppointment> = {}): BookedAppointment {
  return { scheduledAt: at(time), durationMinutes, assigneeBusy: true, patientBusy: false, ...overrides };
}

const texts = (...appointments: BookedAppointment[]): string[] =>
  appointmentOverlapWarnings(planned, appointments).map(saveWarningText);

describe("appointmentOverlapWarnings", () => {
  it("does not count touching times, before or after", () => {
    expect(texts(booked("09:30", 30), booked("10:30", 30))).toEqual([]);
    expect(texts(booked("09:30", 31))).toHaveLength(1);
    expect(texts(booked("10:29", 30))).toHaveLength(1);
  });

  it("counts one inside the other and a long one that began hours before", () => {
    expect(texts(booked("10:10", 5))).toHaveLength(1);
    expect(texts(booked("02:01", 480))).toHaveLength(1);
    expect(texts(booked("02:00", 480))).toEqual([]);
  });

  it("counts a missing duration as 30 minutes on both sides", () => {
    expect(texts(booked("09:31", null))).toHaveLength(1);
    expect(texts(booked("09:30", null))).toEqual([]);
    expect(appointmentOverlapWarnings({ scheduledAt: at("10:00"), durationMinutes: null }, [booked("10:29", 5)])).toHaveLength(1);
    expect(appointmentOverlapWarnings({ scheduledAt: at("10:00"), durationMinutes: null }, [booked("10:30", 5)])).toEqual([]);
  });

  it("says who is busy and when, both facts in one line, soonest first", () => {
    expect(texts(
      booked("10:15", 30, { patientBusy: true }),
      booked("10:10", 30, { assigneeBusy: false, patientBusy: true }),
      booked("10:00", 30),
    )).toEqual([
      "ผู้รับผิดชอบคนนี้มีนัดอื่น 25 ธันวาคม 2569 10:00–10:30 น.",
      "ผู้ป่วยคนนี้มีนัดอื่น 25 ธันวาคม 2569 10:10–10:40 น.",
      "ผู้รับผิดชอบและผู้ป่วยคนนี้มีนัดอื่น 25 ธันวาคม 2569 10:15–10:45 น.",
    ]);
  });

  it("names the end date past midnight", () => {
    expect(appointmentOverlapWarnings(
      { scheduledAt: at("23:45", "2026-12-31"), durationMinutes: 30 },
      [{ scheduledAt: at("23:30", "2026-12-31"), durationMinutes: 60, assigneeBusy: true, patientBusy: false }],
    ).map(saveWarningText)).toEqual(["ผู้รับผิดชอบคนนี้มีนัดอื่น 31 ธันวาคม 2569 23:30 – 1 มกราคม 2570 00:30 น."]);
  });

  it("lists three and counts the others", () => {
    expect(texts(booked("10:00", 30), booked("10:01", 30), booked("10:02", 30))).toHaveLength(3);
    const five = texts(...["10:00", "10:01", "10:02", "10:03", "10:04"].map((time) => booked(time, 30)));
    expect(five).toHaveLength(4);
    expect(five[3]).toBe("และอีก 2 นัด");
  });
});
