import { describe, expect, it } from "vitest";

import { saveWarningText } from "../save-warnings/save-warning";
import { toServiceDateOnly } from "./service-date";
import { serviceDateWarnings } from "./service-date-warnings";

const codes = (...input: Parameters<typeof serviceDateWarnings>): string[] =>
  serviceDateWarnings(...input).map((warning) => warning.code);

describe("serviceDateWarnings", () => {
  it("accepts today and a date exactly 30 days ago, and warns from 31 days", () => {
    expect(codes("2026-12-25", "2026-12-25", null)).toEqual([]);
    expect(codes("2026-11-25", "2026-12-25", null)).toEqual([]);
    expect(serviceDateWarnings("2026-11-24", "2026-12-25", null)).toEqual([{ code: "OLDER_THAN_30_DAYS", daysAgo: 31 }]);
  });

  it("counts calendar days over the end of a year and through a leap day", () => {
    expect(codes("2026-12-06", "2027-01-05", null)).toEqual([]);
    expect(serviceDateWarnings("2026-12-05", "2027-01-05", null)).toEqual([{ code: "OLDER_THAN_30_DAYS", daysAgo: 31 }]);
    expect(codes("2028-02-10", "2028-03-11", null)).toEqual([]);
    expect(codes("2028-02-09", "2028-03-11", null)).toEqual(["OLDER_THAN_30_DAYS"]);
  });

  it("follows the Bangkok calendar around midnight", () => {
    const beforeMidnight = toServiceDateOnly(new Date("2026-12-25T16:59:59.999Z"));
    const afterMidnight = toServiceDateOnly(new Date("2026-12-25T17:00:00.000Z"));

    expect([beforeMidnight, afterMidnight]).toEqual(["2026-12-25", "2026-12-26"]);
    expect(codes("2026-11-25", beforeMidnight, null)).toEqual([]);
    expect(codes("2026-11-25", afterMidnight, null)).toEqual(["OLDER_THAN_30_DAYS"]);
  });

  it("warns before the previous round, not on its day or after it", () => {
    const previous = { serviceDate: "2026-12-10", roundNumber: 2 };

    expect(codes("2026-12-10", "2026-12-25", previous)).toEqual([]);
    expect(codes("2026-12-11", "2026-12-25", previous)).toEqual([]);
    expect(serviceDateWarnings("2026-12-09", "2026-12-25", previous)).toEqual([
      { code: "BEFORE_PREVIOUS_ROUND", serviceDate: "2026-12-09", previousServiceDate: "2026-12-10", previousRoundNumber: 2 },
    ]);
  });

  it("gives both warnings for a wrong year, with the Buddhist year written out", () => {
    const warnings = serviceDateWarnings("2025-12-25", "2026-12-25", { serviceDate: "2026-12-10", roundNumber: 2 });

    expect(warnings.map(saveWarningText)).toEqual([
      "วันที่ 25 ธันวาคม 2568 อยู่ก่อนครั้งที่ 2 (10 ธันวาคม 2569)",
      "วันที่นี้ย้อนหลัง 365 วัน",
    ]);
  });
});
