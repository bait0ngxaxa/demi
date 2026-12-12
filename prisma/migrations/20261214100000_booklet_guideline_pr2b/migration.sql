-- Booklet guideline PR2b (G-D10..G-D14, 2026-12-12). Additive only; no data is backfilled.
-- G-D10/G-D11: a Goal Plan has a horizon. Existing plans were made with the 3-month form and keep THREE_MONTH.

-- CreateEnum
CREATE TYPE "PatientGoalPlanHorizon" AS ENUM ('ONE_MONTH', 'THREE_MONTH');

-- AlterTable
ALTER TABLE "PatientGoalPlan" ADD COLUMN     "planHorizon" "PatientGoalPlanHorizon" NOT NULL DEFAULT 'THREE_MONTH',
ADD COLUMN     "otherPlanText" VARCHAR(1000),
ADD COLUMN     "otherStartDate" DATE;

-- G-D11: the 1-month plan (booklet p.15) has no "เป้าหมาย “สุขภาพดี”" goals and no "หลังลองทำไปแล้ว 1 เดือน ฉันพบปัญหา";
-- only it has "อื่นๆ", whose start date needs its text. Text is trimmed and never blank.
ALTER TABLE "PatientGoalPlan"
    ADD CONSTRAINT "PatientGoalPlan_horizon_check"
    CHECK (
        ("planHorizon" <> 'ONE_MONTH' OR (
            "goalWeightLossKg" IS NULL AND "goalWaistCm" IS NULL AND "goalBloodSugarMgDl" IS NULL
            AND "goalHba1cPercent" IS NULL AND "goalCustomText" IS NULL AND "problemsAfterOneMonth" IS NULL
        ))
        AND ("planHorizon" <> 'THREE_MONTH' OR ("otherPlanText" IS NULL AND "otherStartDate" IS NULL))
    );

ALTER TABLE "PatientGoalPlan"
    ADD CONSTRAINT "PatientGoalPlan_other_check"
    CHECK (
        ("otherStartDate" IS NULL OR "otherPlanText" IS NOT NULL)
        AND ("otherPlanText" IS NULL OR ("otherPlanText" = btrim("otherPlanText") AND "otherPlanText" <> ''))
    );
