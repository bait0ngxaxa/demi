import { describe, expect, it } from "vitest";

import { formatPatientDateOnly, formatPatientIsoDate } from "./patient-self-care-presentation";

describe("formatPatientIsoDate", () => {
  it.each([
    ["2026-12-19", "19 ธันวาคม 2569"],
    ["2028-02-29", "29 กุมภาพันธ์ 2571"],
    ["2026-12-31", "31 ธันวาคม 2569"],
    ["2027-01-01", "1 มกราคม 2570"],
  ])("shows %s as %s", (iso, thai) => {
    expect(formatPatientIsoDate(iso)).toBe(thai);
    expect(formatPatientIsoDate(iso)).toBe(formatPatientDateOnly(new Date(`${iso}T00:00:00.000Z`)));
  });

  it.each(["", "not-a-date", "2026-02-29", "2026-13-01", "2026-1-5", "2026-12-19T00:00:00Z", "0050-01-01"])("returns %j unchanged", (value) => {
    expect(formatPatientIsoDate(value)).toBe(value);
  });
});
