import type { FollowupProgressStatus } from "./followup-definitions";

/**
 * Owner decision BR-04 (BF-GAP-WB-00): achievement for one Follow-up is the sum of
 * days achieved over the sum of target days of its source Goal Plan, excluding
 * activities marked NOT_APPLICABLE.
 */
export const FOLLOWUP_ACHIEVED_DAYS_MAX = 7;
export const FOLLOWUP_ACHIEVEMENT_THRESHOLD_PERCENT = 70;

export type FollowupAchievementProgress = {
  goalActivityCode: string;
  status: FollowupProgressStatus;
  achievedDays: number | null;
};

export type FollowupAchievementTarget = {
  activityCode: string;
  targetDays: number;
};

export type FollowupAchievement = {
  achievedDays: number;
  targetDays: number;
  ratePercent: number;
  aboveThreshold: boolean;
};

/**
 * Report template v2 decision V2-D2: "ผลลัพธ์ที่ได้" is a band of the exact BR-04 ratio achievedDays / targetDays
 * (never the rounded percent): below 0.5 ปรับปรุง, from 0.5 below 0.8 ปานกลาง, 0.8 and above ดีมาก.
 */
export type FollowupOutcome = "IMPROVE" | "MODERATE" | "EXCELLENT";

export const FOLLOWUP_OUTCOME_LABELS: Readonly<Record<FollowupOutcome, string>> = {
  IMPROVE: "ปรับปรุง",
  MODERATE: "ปานกลาง",
  EXCELLENT: "ดีมาก",
};

/** No computable achievement (null) or no target days has no outcome. */
export function followupAchievementOutcome(
  achievement: Pick<FollowupAchievement, "achievedDays" | "targetDays"> | null,
): FollowupOutcome | null {
  if (achievement === null || achievement.targetDays <= 0) return null;
  const { achievedDays, targetDays } = achievement;
  // Integer cross-multiplication keeps the band boundaries exact.
  if (achievedDays * 2 < targetDays) return "IMPROVE";
  if (achievedDays * 5 < targetDays * 4) return "MODERATE";
  return "EXCELLENT";
}

export type FollowupAchievementSummary = {
  scoredCount: number;
  aboveThresholdCount: number;
};

/** Counts scorable Follow-ups and those strictly above the 70% threshold (Owner decision BR-04). */
export function summarizeFollowupAchievements(
  achievements: readonly (FollowupAchievement | null)[],
): FollowupAchievementSummary {
  const scored = achievements.filter((achievement): achievement is FollowupAchievement => achievement !== null);
  return {
    scoredCount: scored.length,
    aboveThresholdCount: scored.filter((achievement) => achievement.aboveThreshold).length,
  };
}

/**
 * Returns null when the Follow-up cannot be scored: no eligible activity, a target
 * of zero days, or any applicable activity without recorded achieved days.
 */
export function computeFollowupAchievement(
  progress: readonly FollowupAchievementProgress[],
  targets: readonly FollowupAchievementTarget[],
): FollowupAchievement | null {
  const targetDaysByActivity = new Map(targets.map((target) => [target.activityCode, target.targetDays]));
  let achievedDays = 0;
  let targetDays = 0;

  for (const row of progress) {
    if (row.status === "NOT_APPLICABLE") continue;

    const target = targetDaysByActivity.get(row.goalActivityCode);
    if (row.achievedDays === null || target === undefined) return null;

    achievedDays += row.achievedDays;
    targetDays += target;
  }

  if (targetDays === 0) return null;

  return {
    achievedDays,
    targetDays,
    ratePercent: Math.round((achievedDays * 100) / targetDays),
    // Compare exact ratios so a rounded 70% is never counted as above 70%.
    aboveThreshold: achievedDays * 100 > FOLLOWUP_ACHIEVEMENT_THRESHOLD_PERCENT * targetDays,
  };
}
