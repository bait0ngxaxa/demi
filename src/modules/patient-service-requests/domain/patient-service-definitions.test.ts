import { PatientServiceCode, PatientServiceRequestStatus, type PatientServiceRequestSlot } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  PATIENT_SERVICE_CODES,
  PATIENT_SERVICE_LABELS,
  PATIENT_SERVICE_REQUEST_SLOT_LABELS,
  isPreferredDatePassed,
  isValidPreferredDate,
  preferredDateBounds,
  suggestedVisitTime,
} from "./patient-service-definitions";

describe("preferredDateBounds (ADR-0023 SR-D6)", () => {
  it("gives the first and last selectable dates on the Bangkok calendar", () => {
    expect(preferredDateBounds(new Date("2026-11-01T16:59:59.999Z"))).toEqual({ min: "2026-11-02", max: "2026-12-31" });
    expect(preferredDateBounds(new Date("2026-11-01T17:00:00.000Z"))).toEqual({ min: "2026-11-03", max: "2027-01-01" });
  });
});

describe("Patient service definitions (ADR-0023)", () => {
  it("lists every native service once, in display order (ADR-0029)", () => {
    expect(PATIENT_SERVICE_CODES).toEqual(["SCREENING", "FOLLOW_UP", "EMPOWERMENT"]);
    expect([...PATIENT_SERVICE_CODES].sort()).toEqual(Object.values(PatientServiceCode).sort());
  });

  it("labels the three services and the preferred slots in Thai", () => {
    expect(PATIENT_SERVICE_LABELS).toEqual({
      SCREENING: "คัดกรอง",
      FOLLOW_UP: "ติดตาม",
      EMPOWERMENT: "เสริมพลังใจ",
    });
    expect(PATIENT_SERVICE_REQUEST_SLOT_LABELS).toEqual({
      MORNING: "เช้า",
      AFTERNOON: "บ่าย",
      ANY: "ตามสะดวก",
    });
  });

  describe("isValidPreferredDate", () => {
    // 10:00 on 2026-10-30 in Asia/Bangkok.
    const now = new Date("2026-10-30T03:00:00.000Z");

    it.each([
      ["2026-10-29", false],
      ["2026-10-30", false],
      ["2026-10-31", true],
      ["2026-12-29", true],
      ["2026-12-30", false],
    ])("accepts %s: %s (tomorrow to today + 60 days)", (preferredDate, expected) => {
      expect(isValidPreferredDate(preferredDate, now)).toBe(expected);
    });

    it("counts days on the Bangkok calendar, not UTC", () => {
      // 23:59:59.999 on 2026-10-30 in Bangkok: still today, so tomorrow is 2026-10-31.
      const beforeMidnight = new Date("2026-10-30T16:59:59.999Z");
      expect(isValidPreferredDate("2026-10-31", beforeMidnight)).toBe(true);
      expect(isValidPreferredDate("2026-12-29", beforeMidnight)).toBe(true);
      expect(isValidPreferredDate("2026-12-30", beforeMidnight)).toBe(false);

      // 00:00 on 2026-10-31 in Bangkok while UTC is still 2026-10-30: 2026-10-31 is today.
      const atMidnight = new Date("2026-10-30T17:00:00.000Z");
      expect(isValidPreferredDate("2026-10-31", atMidnight)).toBe(false);
      expect(isValidPreferredDate("2026-11-01", atMidnight)).toBe(true);
      expect(isValidPreferredDate("2026-12-30", atMidnight)).toBe(true);
      expect(isValidPreferredDate("2026-12-31", atMidnight)).toBe(false);
    });

    it("crosses month and year ends", () => {
      const lateDecember = new Date("2026-12-31T05:00:00.000Z");
      expect(isValidPreferredDate("2027-01-01", lateDecember)).toBe(true);
      expect(isValidPreferredDate("2027-03-01", lateDecember)).toBe(true);
      expect(isValidPreferredDate("2027-03-02", lateDecember)).toBe(false);
    });
  });
});

describe("overdue service requests", () => {
  // 23:59:59.999 on 25 December and 00:00 on 26 December in Bangkok.
  const beforeMidnight = new Date("2026-12-25T16:59:59.999Z");
  const afterMidnight = new Date("2026-12-25T17:00:00.000Z");
  const passed = (preferredDate: string | null, now: Date, status: PatientServiceRequestStatus = "PENDING") =>
    isPreferredDatePassed({ preferredDate, status }, now);

  it("passes at midnight in Bangkok: yesterday, not today or tomorrow", () => {
    expect([passed("2026-12-24", beforeMidnight), passed("2026-12-25", beforeMidnight), passed("2026-12-26", beforeMidnight)])
      .toEqual([true, false, false]);
    expect([passed("2026-12-25", afterMidnight), passed("2026-12-26", afterMidnight)]).toEqual([true, false]);
    expect(passed(null, afterMidnight)).toBe(false);
  });

  it("marks open requests only", () => {
    const marked = Object.values(PatientServiceRequestStatus).filter((status) => passed("2026-12-01", afterMidnight, status));
    expect(marked.sort()).toEqual(["APPROVED", "PENDING"]);
  });

  it("suggests the start of the slot only while it is later than now", () => {
    const suggest = (preferredSlot: PatientServiceRequestSlot | null, now: string, preferredDate: string | null = "2026-12-25") =>
      suggestedVisitTime({ preferredDate, preferredSlot }, new Date(now));

    expect(suggest("MORNING", "2026-12-25T08:59:59.999+07:00")).toBe("2026-12-25T09:00");
    expect(suggest("MORNING", "2026-12-25T09:00:00+07:00")).toBeNull();
    expect(suggest("ANY", "2026-12-25T09:30:00+07:00")).toBeNull();
    // Today, and the afternoon is still ahead.
    expect(suggest("AFTERNOON", "2026-12-25T09:30:00+07:00")).toBe("2026-12-25T13:00");
    expect(suggest("AFTERNOON", "2026-12-25T13:00:00+07:00")).toBeNull();
    expect(suggest("AFTERNOON", "2026-12-26T00:00:00+07:00")).toBeNull();
    expect(suggest(null, "2026-12-01T00:00:00+07:00")).toBeNull();
    expect(suggest("MORNING", "2026-12-01T00:00:00+07:00", null)).toBeNull();
  });
});
