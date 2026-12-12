import type { PatientProgramRoundStepCode } from "@prisma/client";

/**
 * The round guideline exactly as it was when migration 20261124100000_plan_driven_service_rounds was applied
 * (the Canva "ผลการจัดบริการ" boxes, 2026-10-21). That migration's FR-1 data step seeded existing Programs from
 * this list, and an applied migration is never edited, so the FR-1 tests compare the migration with this frozen
 * copy. The current guideline (G-D6, booklet guideline 2026-12-11) is ROUND_GUIDELINES and is pinned separately.
 */
export const PLAN_DRIVEN_MIGRATION_GUIDELINE: Readonly<Record<number, readonly PatientProgramRoundStepCode[]>> = {
  1: ["VITALS", "KNOW_SELF", "PAM", "PROMS", "FLOATING_CHART", "CONFIDENCE_RULER", "ROUTINE", "HEALTH_PATH"],
  2: ["VITALS", "HEALTH_PLAN_REVIEW", "CONFIDENCE_RULER", "ROUTINE"],
  3: ["VITALS", "HEALTH_PLAN_REVIEW", "CONFIDENCE_RULER", "DREAM_CARD"],
  4: ["VITALS", "HEALTH_PLAN_REVIEW", "FLOATING_CHART", "CONFIDENCE_RULER", "ROUTINE", "HEALTHY_PLAN"],
  5: ["VITALS", "HEALTH_PLAN_REVIEW", "ROUTINE"],
  6: ["VITALS", "HEALTH_PATH_REVIEW", "HEALTH_PLAN_REVIEW", "CONFIDENCE_RULER"],
};

/** The frozen guideline codes of `roundNumber` (empty after round 6). */
export function planDrivenMigrationGuidelineCodes(roundNumber: number): readonly PatientProgramRoundStepCode[] {
  return PLAN_DRIVEN_MIGRATION_GUIDELINE[roundNumber] ?? [];
}
