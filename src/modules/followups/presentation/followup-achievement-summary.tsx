import { StatusBadge } from "@/components/ui/status-badge";

import {
  FOLLOWUP_ACHIEVEMENT_THRESHOLD_PERCENT,
  FOLLOWUP_OUTCOME_LABELS,
  followupAchievementOutcome,
  type FollowupAchievement,
} from "../domain/followup-achievement";

/** V2-D2/V2-D8: "ผลลัพธ์ …" for a computable achievement; null when there is none. */
export function followupAchievementOutcomeText(
  achievement: Pick<FollowupAchievement, "achievedDays" | "targetDays"> | null,
): string | null {
  const outcome = followupAchievementOutcome(achievement);
  return outcome === null ? null : `ผลลัพธ์ ${FOLLOWUP_OUTCOME_LABELS[outcome]}`;
}

/** BR-04 summary line with its V2-D2 outcome, the same wording on the form, its review, the detail and the round card. */
export function followupAchievementLine(achievement: FollowupAchievement): string {
  const rate = `ทำได้ ${achievement.achievedDays} จาก ${achievement.targetDays} วัน · อัตราความสำเร็จ ${achievement.ratePercent}%`;
  const outcome = followupAchievementOutcomeText(achievement);
  return outcome === null ? rate : `${rate} · ${outcome}`;
}

export function followupAchievementThresholdLabel(achievement: FollowupAchievement): string {
  return achievement.aboveThreshold
    ? `เกิน ${FOLLOWUP_ACHIEVEMENT_THRESHOLD_PERCENT}%`
    : `ไม่เกิน ${FOLLOWUP_ACHIEVEMENT_THRESHOLD_PERCENT}%`;
}

export function FollowupAchievementSummary({
  achievement,
}: {
  achievement: FollowupAchievement;
}): React.JSX.Element {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-text">
      <span className="font-semibold tabular-nums">{followupAchievementLine(achievement)}</span>
      <StatusBadge variant={achievement.aboveThreshold ? "success" : "neutral"}>
        {followupAchievementThresholdLabel(achievement)}
      </StatusBadge>
    </p>
  );
}
