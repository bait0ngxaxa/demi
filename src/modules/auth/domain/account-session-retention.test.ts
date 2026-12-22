import { describe, expect, it } from "vitest";

import {
  CONFIRMED_BOUNDARY_RETENTION_DAYS, REVOKED_SESSION_METADATA_RETENTION_DAYS, STALE_SESSION_AFTER_DAYS,
  confirmedBoundaryCutoff, isOlderThan, revokedSessionMetadataCutoff, staleSessionCutoff,
} from "./account-session-retention";

const now = new Date("2026-12-22T03:24:00.123Z");

describe("account session retention policy", () => {
  it("keeps the three approved periods", () => {
    expect([STALE_SESSION_AFTER_DAYS, REVOKED_SESSION_METADATA_RETENTION_DAYS, CONFIRMED_BOUNDARY_RETENTION_DAYS]).toEqual([90, 90, 90]);
  });

  it.each([
    ["stale session", staleSessionCutoff], ["revoked metadata", revokedSessionMetadataCutoff], ["confirmed boundary", confirmedBoundaryCutoff],
  ])("%s: 90 UTC days, and only strictly older counts", (_name, cutoffOf) => {
    const cutoff = cutoffOf(now);
    expect(cutoff.toISOString()).toBe("2026-09-23T03:24:00.123Z");
    expect(isOlderThan(new Date("2026-12-01T00:00:00.000Z"), cutoff)).toBe(false);
    expect(isOlderThan(cutoff, cutoff)).toBe(false);
    expect(isOlderThan(new Date(cutoff.getTime() + 1), cutoff)).toBe(false);
    expect(isOlderThan(new Date(cutoff.getTime() - 1), cutoff)).toBe(true);
    expect(isOlderThan(new Date("2020-01-01T00:00:00.000Z"), cutoff)).toBe(true);
  });

  it("counts fixed 24-hour days across a leap day and leaves its argument alone", () => {
    const after = new Date("2028-03-31T00:00:00.000Z");
    expect(staleSessionCutoff(after).toISOString()).toBe("2028-01-01T00:00:00.000Z");
    expect(after.toISOString()).toBe("2028-03-31T00:00:00.000Z");
  });
});
