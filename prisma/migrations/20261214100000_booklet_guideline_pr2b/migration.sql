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

-- G-D13: การเปลี่ยนแปลงของฉัน (MY_CHANGE), rounds 1 and 5, with its evidence photo (G-D9).
-- ADD VALUE is not used by any statement below (the trigger argument is text cast only when a row is written).

-- AlterEnum
ALTER TYPE "PatientProgramRoundLinkedRecordType" ADD VALUE 'SERVICE_ONE_MY_CHANGE';

-- AlterEnum
ALTER TYPE "PatientProgramRoundStepCode" ADD VALUE 'MY_CHANGE';

-- AlterEnum
ALTER TYPE "PatientProgramRoundToolCode" ADD VALUE 'MY_CHANGE';

-- AlterTable
ALTER TABLE "PatientProgramServiceOneArtifactAssociation" ADD COLUMN     "myChangeId" UUID;

-- CreateTable
CREATE TABLE "PatientProgramServiceOneMyChange" (
    "id" UUID NOT NULL,
    "patientProgramId" UUID NOT NULL,
    "roundNumber" INTEGER NOT NULL,
    "recordedByUserId" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "currentText" VARCHAR(1000),
    "futureText" VARCHAR(1000),
    "threeMonthsLaterText" VARCHAR(1000),

    CONSTRAINT "PatientProgramServiceOneMyChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PatientProgramServiceOneMyChange_recordedByUserId_recordedA_idx" ON "PatientProgramServiceOneMyChange"("recordedByUserId", "recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOneMyChange_id_patientProgramId_key" ON "PatientProgramServiceOneMyChange"("id", "patientProgramId");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOneMyChange_patientProgramId_roundNumb_key" ON "PatientProgramServiceOneMyChange"("patientProgramId", "roundNumber");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOneArtifactAssociation_myChangeId_pati_key" ON "PatientProgramServiceOneArtifactAssociation"("myChangeId", "patientProgramId");

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOneMyChange" ADD CONSTRAINT "PatientProgramServiceOneMyChange_patientProgramId_fkey" FOREIGN KEY ("patientProgramId") REFERENCES "PatientProgram"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOneMyChange" ADD CONSTRAINT "PatientProgramServiceOneMyChange_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOneArtifactAssociation" ADD CONSTRAINT "PatientProgramServiceOneArtifactAssociation_myChangeId_pat_fkey" FOREIGN KEY ("myChangeId", "patientProgramId") REFERENCES "PatientProgramServiceOneMyChange"("id", "patientProgramId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Round 1 records "ปัจจุบัน" and "อนาคต"; round 5 records "3 เดือนต่อมา". Text is trimmed and never blank (SR-D12).
ALTER TABLE "PatientProgramServiceOneMyChange"
    ADD CONSTRAINT "PatientProgramServiceOneMyChange_round_check"
    CHECK ("roundNumber" IN (1, 5));

ALTER TABLE "PatientProgramServiceOneMyChange"
    ADD CONSTRAINT "PatientProgramServiceOneMyChange_round_fields_check"
    CHECK (
        ("roundNumber" <> 1 OR ("currentText" IS NOT NULL AND "futureText" IS NOT NULL AND "threeMonthsLaterText" IS NULL))
        AND ("roundNumber" <> 5 OR ("currentText" IS NULL AND "futureText" IS NULL AND "threeMonthsLaterText" IS NOT NULL))
    );

ALTER TABLE "PatientProgramServiceOneMyChange"
    ADD CONSTRAINT "PatientProgramServiceOneMyChange_text_check"
    CHECK (
        ("currentText" IS NULL OR ("currentText" = btrim("currentText") AND "currentText" <> ''))
        AND ("futureText" IS NULL OR ("futureText" = btrim("futureText") AND "futureText" <> ''))
        AND ("threeMonthsLaterText" IS NULL OR ("threeMonthsLaterText" = btrim("threeMonthsLaterText") AND "threeMonthsLaterText" <> ''))
    );

-- G-D9: one record per evidence photo, as before.
ALTER TABLE "PatientProgramServiceOneArtifactAssociation"
    DROP CONSTRAINT "PatientProgramServiceOneArtifactAssociation_one_activity_check";

ALTER TABLE "PatientProgramServiceOneArtifactAssociation"
    ADD CONSTRAINT "PatientProgramServiceOneArtifactAssociation_one_activity_check"
    CHECK (num_nonnulls("routineId", "floatingChartId", "dreamCardId", "goalPlanId", "healthChoiceId", "microHabitId", "planReviewId", "myChangeId") = 1);

-- SR-D8 on plans (20261124100000): a result exists only in a round whose active plan lists its item.
CREATE TRIGGER "patient_program_service_one_my_change_plan_required"
BEFORE INSERT OR UPDATE ON "PatientProgramServiceOneMyChange"
FOR EACH ROW EXECUTE FUNCTION "require_patient_program_round_plan_item"('MY_CHANGE');
