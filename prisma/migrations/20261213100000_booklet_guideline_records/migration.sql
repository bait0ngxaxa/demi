-- Booklet guideline PR2a (G-D1..G-D9, 2026-12-11): the customer's booklets "แนวทางการทำงาน อสม." and
-- "สมุดสุขภาพ DiActive Journey" are the round guideline. Adds ทางเลือกสุขภาพ (HEALTH_CHOICE), เป้าหมายพฤติกรรม
-- เล็กๆ (MICRO_HABIT) and the round-2 ทบทวนแผนสุขภาพ record, with evidence photos (G-D9).
-- Additive only. The guideline itself lives in ROUND_GUIDELINES and is copied into a round's plan when the round
-- opens, so rounds opened before this migration keep their plans; no data is backfilled.
-- ADD VALUE is not used by any statement below (the trigger arguments are text cast only when a row is written).

-- CreateEnum
CREATE TYPE "PatientProgramHealthChoiceOption" AS ENUM ('A', 'B', 'C', 'UNDECIDED');

-- CreateEnum
CREATE TYPE "PatientProgramHealthChoiceContactChannel" AS ENUM ('UNIT', 'LINE', 'PHONE', 'OSM');

-- AlterEnum
ALTER TYPE "PatientProgramRoundToolCode" ADD VALUE 'HEALTH_CHOICE';
ALTER TYPE "PatientProgramRoundToolCode" ADD VALUE 'MICRO_HABIT';

-- AlterEnum
ALTER TYPE "PatientProgramRoundLinkedRecordType" ADD VALUE 'SERVICE_ONE_HEALTH_CHOICE';
ALTER TYPE "PatientProgramRoundLinkedRecordType" ADD VALUE 'SERVICE_ONE_MICRO_HABIT';
ALTER TYPE "PatientProgramRoundLinkedRecordType" ADD VALUE 'SERVICE_ONE_PLAN_REVIEW';

-- AlterEnum
ALTER TYPE "PatientProgramRoundStepCode" ADD VALUE 'HEALTH_CHOICE';
ALTER TYPE "PatientProgramRoundStepCode" ADD VALUE 'MICRO_HABIT';

-- AlterTable
ALTER TABLE "PatientProgramServiceOneArtifactAssociation" ADD COLUMN     "healthChoiceId" UUID,
ADD COLUMN     "microHabitId" UUID,
ADD COLUMN     "planReviewId" UUID;

-- CreateTable
CREATE TABLE "PatientProgramServiceOneHealthChoice" (
    "id" UUID NOT NULL,
    "patientProgramId" UUID NOT NULL,
    "roundNumber" INTEGER NOT NULL,
    "recordedByUserId" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "choice" "PatientProgramHealthChoiceOption" NOT NULL,
    "importantNow" VARCHAR(1000),
    "concerns" VARCHAR(1000),
    "helperName" VARCHAR(120),
    "nextTalkDate" DATE,
    "contactChannels" "PatientProgramHealthChoiceContactChannel"[] DEFAULT ARRAY[]::"PatientProgramHealthChoiceContactChannel"[],

    CONSTRAINT "PatientProgramServiceOneHealthChoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PatientProgramServiceOneMicroHabit" (
    "id" UUID NOT NULL,
    "patientProgramId" UUID NOT NULL,
    "roundNumber" INTEGER NOT NULL,
    "recordedByUserId" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "goal" VARCHAR(500) NOT NULL,
    "targetDate" DATE NOT NULL,
    "contractMade" BOOLEAN NOT NULL DEFAULT false,
    "companionName" VARCHAR(120),

    CONSTRAINT "PatientProgramServiceOneMicroHabit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PatientProgramServiceOnePlanReview" (
    "id" UUID NOT NULL,
    "patientProgramId" UUID NOT NULL,
    "roundNumber" INTEGER NOT NULL,
    "recordedByUserId" UUID NOT NULL,
    "recordedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "followedPlan" BOOLEAN NOT NULL,
    "whatHappened" VARCHAR(1000) NOT NULL,
    "planAdjusted" BOOLEAN NOT NULL,
    "adjustmentNote" VARCHAR(1000),

    CONSTRAINT "PatientProgramServiceOnePlanReview_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PatientProgramServiceOneHealthChoice_recordedByUserId_recor_idx" ON "PatientProgramServiceOneHealthChoice"("recordedByUserId", "recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOneHealthChoice_id_patientProgramId_key" ON "PatientProgramServiceOneHealthChoice"("id", "patientProgramId");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOneHealthChoice_patientProgramId_round_key" ON "PatientProgramServiceOneHealthChoice"("patientProgramId", "roundNumber");

-- CreateIndex
CREATE INDEX "PatientProgramServiceOneMicroHabit_recordedByUserId_recorde_idx" ON "PatientProgramServiceOneMicroHabit"("recordedByUserId", "recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOneMicroHabit_id_patientProgramId_key" ON "PatientProgramServiceOneMicroHabit"("id", "patientProgramId");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOneMicroHabit_patientProgramId_roundNu_key" ON "PatientProgramServiceOneMicroHabit"("patientProgramId", "roundNumber");

-- CreateIndex
CREATE INDEX "PatientProgramServiceOnePlanReview_recordedByUserId_recorde_idx" ON "PatientProgramServiceOnePlanReview"("recordedByUserId", "recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOnePlanReview_id_patientProgramId_key" ON "PatientProgramServiceOnePlanReview"("id", "patientProgramId");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOnePlanReview_patientProgramId_roundNu_key" ON "PatientProgramServiceOnePlanReview"("patientProgramId", "roundNumber");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOneArtifactAssociation_healthChoiceId__key" ON "PatientProgramServiceOneArtifactAssociation"("healthChoiceId", "patientProgramId");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOneArtifactAssociation_microHabitId_pa_key" ON "PatientProgramServiceOneArtifactAssociation"("microHabitId", "patientProgramId");

-- CreateIndex
CREATE UNIQUE INDEX "PatientProgramServiceOneArtifactAssociation_planReviewId_pa_key" ON "PatientProgramServiceOneArtifactAssociation"("planReviewId", "patientProgramId");

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOneHealthChoice" ADD CONSTRAINT "PatientProgramServiceOneHealthChoice_patientProgramId_fkey" FOREIGN KEY ("patientProgramId") REFERENCES "PatientProgram"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOneHealthChoice" ADD CONSTRAINT "PatientProgramServiceOneHealthChoice_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOneMicroHabit" ADD CONSTRAINT "PatientProgramServiceOneMicroHabit_patientProgramId_fkey" FOREIGN KEY ("patientProgramId") REFERENCES "PatientProgram"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOneMicroHabit" ADD CONSTRAINT "PatientProgramServiceOneMicroHabit_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOnePlanReview" ADD CONSTRAINT "PatientProgramServiceOnePlanReview_patientProgramId_fkey" FOREIGN KEY ("patientProgramId") REFERENCES "PatientProgram"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOnePlanReview" ADD CONSTRAINT "PatientProgramServiceOnePlanReview_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOneArtifactAssociation" ADD CONSTRAINT "PatientProgramServiceOneArtifactAssociation_healthChoiceId_fkey" FOREIGN KEY ("healthChoiceId", "patientProgramId") REFERENCES "PatientProgramServiceOneHealthChoice"("id", "patientProgramId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOneArtifactAssociation" ADD CONSTRAINT "PatientProgramServiceOneArtifactAssociation_microHabitId_p_fkey" FOREIGN KEY ("microHabitId", "patientProgramId") REFERENCES "PatientProgramServiceOneMicroHabit"("id", "patientProgramId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PatientProgramServiceOneArtifactAssociation" ADD CONSTRAINT "PatientProgramServiceOneArtifactAssociation_planReviewId_p_fkey" FOREIGN KEY ("planReviewId", "patientProgramId") REFERENCES "PatientProgramServiceOnePlanReview"("id", "patientProgramId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Value guards Prisma cannot express. Text is trimmed and never blank (as SR-D12).
ALTER TABLE "PatientProgramServiceOneHealthChoice"
    ADD CONSTRAINT "PatientProgramServiceOneHealthChoice_text_check"
    CHECK (
        ("importantNow" IS NULL OR ("importantNow" = btrim("importantNow") AND "importantNow" <> ''))
        AND ("concerns" IS NULL OR ("concerns" = btrim("concerns") AND "concerns" <> ''))
        AND ("helperName" IS NULL OR ("helperName" = btrim("helperName") AND "helperName" <> ''))
    );

ALTER TABLE "PatientProgramServiceOneHealthChoice"
    ADD CONSTRAINT "PatientProgramServiceOneHealthChoice_contact_channels_check"
    CHECK ("contactChannels" IS NOT NULL AND cardinality("contactChannels") <= 4 AND array_position("contactChannels", NULL) IS NULL);

ALTER TABLE "PatientProgramServiceOneMicroHabit"
    ADD CONSTRAINT "PatientProgramServiceOneMicroHabit_text_check"
    CHECK (
        "goal" = btrim("goal") AND "goal" <> ''
        AND ("companionName" IS NULL OR ("companionName" = btrim("companionName") AND "companionName" <> ''))
    );

-- G-D4: the plan review record belongs to round 2 only (rounds 3+ review the plan in their Follow-up).
ALTER TABLE "PatientProgramServiceOnePlanReview"
    ADD CONSTRAINT "PatientProgramServiceOnePlanReview_round_check"
    CHECK ("roundNumber" = 2);

ALTER TABLE "PatientProgramServiceOnePlanReview"
    ADD CONSTRAINT "PatientProgramServiceOnePlanReview_text_check"
    CHECK (
        "whatHappened" = btrim("whatHappened") AND "whatHappened" <> ''
        AND ("adjustmentNote" IS NULL OR ("adjustmentNote" = btrim("adjustmentNote") AND "adjustmentNote" <> ''))
    );

-- G-D9: one record per evidence photo, as before.
ALTER TABLE "PatientProgramServiceOneArtifactAssociation"
    DROP CONSTRAINT "PatientProgramServiceOneArtifactAssociation_one_activity_check";

ALTER TABLE "PatientProgramServiceOneArtifactAssociation"
    ADD CONSTRAINT "PatientProgramServiceOneArtifactAssociation_one_activity_check"
    CHECK (num_nonnulls("routineId", "floatingChartId", "dreamCardId", "goalPlanId", "healthChoiceId", "microHabitId", "planReviewId") = 1);

-- SR-D8 on plans (20261124100000): a result exists only in a round whose active plan lists its item, exactly as
-- the dream card. The round-2 plan review answers the HEALTH_PLAN_REVIEW item.
CREATE TRIGGER "patient_program_service_one_health_choice_plan_required"
BEFORE INSERT OR UPDATE ON "PatientProgramServiceOneHealthChoice"
FOR EACH ROW EXECUTE FUNCTION "require_patient_program_round_plan_item"('HEALTH_CHOICE');

CREATE TRIGGER "patient_program_service_one_micro_habit_plan_required"
BEFORE INSERT OR UPDATE ON "PatientProgramServiceOneMicroHabit"
FOR EACH ROW EXECUTE FUNCTION "require_patient_program_round_plan_item"('MICRO_HABIT');

CREATE TRIGGER "patient_program_service_one_plan_review_plan_required"
BEFORE INSERT OR UPDATE ON "PatientProgramServiceOnePlanReview"
FOR EACH ROW EXECUTE FUNCTION "require_patient_program_round_plan_item"('HEALTH_PLAN_REVIEW');
