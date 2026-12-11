import { describe, expect, it } from "vitest";

import {
  FOLLOWUP_OUTCOME_LABELS,
  computeFollowupAchievement,
  followupAchievementOutcome,
} from "./followup-achievement";

const targets = [
  { activityCode: "stop_sweet", targetDays: 4 },
  { activityCode: "exercise_walk", targetDays: 3 },
];

describe("computeFollowupAchievement", () => {
  it("divides summed achieved days by summed target days", () => {
    expect(
      computeFollowupAchievement(
        [
          { goalActivityCode: "stop_sweet", status: "DONE", achievedDays: 4 },
          { goalActivityCode: "exercise_walk", status: "PARTIAL", achievedDays: 1 },
        ],
        targets,
      ),
    ).toEqual({ achievedDays: 5, targetDays: 7, ratePercent: 71, aboveThreshold: true });
  });

  it("excludes NOT_APPLICABLE activities from both sums", () => {
    expect(
      computeFollowupAchievement(
        [
          { goalActivityCode: "stop_sweet", status: "NOT_APPLICABLE", achievedDays: null },
          { goalActivityCode: "exercise_walk", status: "DONE", achievedDays: 3 },
        ],
        targets,
      ),
    ).toEqual({ achievedDays: 3, targetDays: 3, ratePercent: 100, aboveThreshold: true });
  });

  it("does not count exactly 70% as above the threshold", () => {
    const result = computeFollowupAchievement(
      [{ goalActivityCode: "a", status: "PARTIAL", achievedDays: 7 }],
      [{ activityCode: "a", targetDays: 10 }],
    );
    expect(result).toMatchObject({ ratePercent: 70, aboveThreshold: false });
  });

  it("does not round a rate just over 70% down into the threshold", () => {
    const result = computeFollowupAchievement(
      [{ goalActivityCode: "a", status: "PARTIAL", achievedDays: 141 }],
      [{ activityCode: "a", targetDays: 200 }],
    );
    expect(result).toMatchObject({ ratePercent: 71, aboveThreshold: true });
  });

  it("returns null for legacy rows without achieved days", () => {
    expect(
      computeFollowupAchievement(
        [{ goalActivityCode: "stop_sweet", status: "DONE", achievedDays: null }],
        targets,
      ),
    ).toBeNull();
  });

  it("returns null when an activity is outside the Goal Plan targets", () => {
    expect(
      computeFollowupAchievement([{ goalActivityCode: "unknown", status: "DONE", achievedDays: 2 }], targets),
    ).toBeNull();
  });

  it("returns null when nothing is eligible or targets are zero", () => {
    expect(computeFollowupAchievement([], targets)).toBeNull();
    expect(
      computeFollowupAchievement(
        [{ goalActivityCode: "a", status: "NOT_DONE", achievedDays: 0 }],
        [{ activityCode: "a", targetDays: 0 }],
      ),
    ).toBeNull();
  });
});

describe("followupAchievementOutcome (V2-D2)", () => {
  it.each([
    [4999, 10000, "IMPROVE", "ปรับปรุง"],
    [5000, 10000, "MODERATE", "ปานกลาง"],
    [7999, 10000, "MODERATE", "ปานกลาง"],
    [8000, 10000, "EXCELLENT", "ดีมาก"],
    [10, 10, "EXCELLENT", "ดีมาก"],
    [12, 10, "EXCELLENT", "ดีมาก"],
  ] as const)("bands %i / %i as %s", (achievedDays, targetDays, outcome, label) => {
    const result = followupAchievementOutcome({ achievedDays, targetDays });
    expect(result).toBe(outcome);
    expect(result === null ? null : FOLLOWUP_OUTCOME_LABELS[result]).toBe(label);
  });

  it("uses the exact ratio, not the rounded percent", () => {
    // 199/250 = 79.6% rounds to 80% but stays ปานกลาง; 99/200 rounds to 50% but stays ปรับปรุง.
    expect(followupAchievementOutcome({ achievedDays: 199, targetDays: 250 })).toBe("MODERATE");
    expect(followupAchievementOutcome({ achievedDays: 99, targetDays: 200 })).toBe("IMPROVE");
  });

  it("has no outcome without a computable achievement", () => {
    expect(followupAchievementOutcome(null)).toBeNull();
  });
});
