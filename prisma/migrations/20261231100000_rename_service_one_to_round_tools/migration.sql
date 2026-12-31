-- "Service 1" is a retired name: each tool is recorded in the round whose plan lists it (SR-D8, ADR-0022).
-- Names only: no row, column, type or rule changes. Not expand-only: the previous release cannot run on these names.
-- Key and index names are the defaults that Prisma derives from the new table names, cut at 63 bytes.

-- Tables
ALTER TABLE "PatientProgramServiceOneArtifactAssociation" RENAME TO "PatientProgramRoundToolArtifact";
ALTER TABLE "PatientProgramServiceOneConfidence" RENAME TO "PatientProgramRoundConfidence";
ALTER TABLE "PatientProgramServiceOneDreamCard" RENAME TO "PatientProgramRoundDreamCard";
ALTER TABLE "PatientProgramServiceOneFloatingChart" RENAME TO "PatientProgramRoundFloatingChart";
ALTER TABLE "PatientProgramServiceOneHealthChoice" RENAME TO "PatientProgramRoundHealthChoice";
ALTER TABLE "PatientProgramServiceOneMicroHabit" RENAME TO "PatientProgramRoundMicroHabit";
ALTER TABLE "PatientProgramServiceOneMyChange" RENAME TO "PatientProgramRoundMyChange";
ALTER TABLE "PatientProgramServiceOnePlanReview" RENAME TO "PatientProgramRoundPlanReview";
ALTER TABLE "PatientProgramServiceOneRoutine" RENAME TO "PatientProgramRoundRoutine";
ALTER TABLE "PatientProgramServiceOneRoutineEntry" RENAME TO "PatientProgramRoundRoutineEntry";

-- Linked record types
ALTER TYPE "PatientProgramRoundLinkedRecordType" RENAME VALUE 'SERVICE_ONE_ROUTINE' TO 'ROUTINE';
ALTER TYPE "PatientProgramRoundLinkedRecordType" RENAME VALUE 'SERVICE_ONE_FLOATING_CHART' TO 'FLOATING_CHART';
ALTER TYPE "PatientProgramRoundLinkedRecordType" RENAME VALUE 'SERVICE_ONE_DREAM_CARD' TO 'DREAM_CARD';
ALTER TYPE "PatientProgramRoundLinkedRecordType" RENAME VALUE 'SERVICE_ONE_CONFIDENCE' TO 'CONFIDENCE';
ALTER TYPE "PatientProgramRoundLinkedRecordType" RENAME VALUE 'SERVICE_ONE_HEALTH_CHOICE' TO 'HEALTH_CHOICE';
ALTER TYPE "PatientProgramRoundLinkedRecordType" RENAME VALUE 'SERVICE_ONE_MICRO_HABIT' TO 'MICRO_HABIT';
ALTER TYPE "PatientProgramRoundLinkedRecordType" RENAME VALUE 'SERVICE_ONE_PLAN_REVIEW' TO 'PLAN_REVIEW';
ALTER TYPE "PatientProgramRoundLinkedRecordType" RENAME VALUE 'SERVICE_ONE_MY_CHANGE' TO 'MY_CHANGE';

-- Primary keys
ALTER TABLE "PatientProgramRoundConfidence"
  RENAME CONSTRAINT "PatientProgramServiceOneConfidence_pkey"
  TO "PatientProgramRoundConfidence_pkey";
ALTER TABLE "PatientProgramRoundDreamCard"
  RENAME CONSTRAINT "PatientProgramServiceOneDreamCard_pkey"
  TO "PatientProgramRoundDreamCard_pkey";
ALTER TABLE "PatientProgramRoundFloatingChart"
  RENAME CONSTRAINT "PatientProgramServiceOneFloatingChart_pkey"
  TO "PatientProgramRoundFloatingChart_pkey";
ALTER TABLE "PatientProgramRoundHealthChoice"
  RENAME CONSTRAINT "PatientProgramServiceOneHealthChoice_pkey"
  TO "PatientProgramRoundHealthChoice_pkey";
ALTER TABLE "PatientProgramRoundMicroHabit"
  RENAME CONSTRAINT "PatientProgramServiceOneMicroHabit_pkey"
  TO "PatientProgramRoundMicroHabit_pkey";
ALTER TABLE "PatientProgramRoundMyChange"
  RENAME CONSTRAINT "PatientProgramServiceOneMyChange_pkey"
  TO "PatientProgramRoundMyChange_pkey";
ALTER TABLE "PatientProgramRoundPlanReview"
  RENAME CONSTRAINT "PatientProgramServiceOnePlanReview_pkey"
  TO "PatientProgramRoundPlanReview_pkey";
ALTER TABLE "PatientProgramRoundRoutine"
  RENAME CONSTRAINT "PatientProgramServiceOneRoutine_pkey"
  TO "PatientProgramRoundRoutine_pkey";
ALTER TABLE "PatientProgramRoundRoutineEntry"
  RENAME CONSTRAINT "PatientProgramServiceOneRoutineEntry_pkey"
  TO "PatientProgramRoundRoutineEntry_pkey";
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_pkey"
  TO "PatientProgramRoundToolArtifact_pkey";

-- Foreign keys
ALTER TABLE "PatientProgramRoundConfidence"
  RENAME CONSTRAINT "PatientProgramServiceOneConfidence_patientProgramId_fkey"
  TO "PatientProgramRoundConfidence_patientProgramId_fkey";
ALTER TABLE "PatientProgramRoundConfidence"
  RENAME CONSTRAINT "PatientProgramServiceOneConfidence_recordedByUserId_fkey"
  TO "PatientProgramRoundConfidence_recordedByUserId_fkey";
ALTER TABLE "PatientProgramRoundDreamCard"
  RENAME CONSTRAINT "PatientProgramServiceOneDreamCard_patientProgramId_fkey"
  TO "PatientProgramRoundDreamCard_patientProgramId_fkey";
ALTER TABLE "PatientProgramRoundDreamCard"
  RENAME CONSTRAINT "PatientProgramServiceOneDreamCard_recordedByUserId_fkey"
  TO "PatientProgramRoundDreamCard_recordedByUserId_fkey";
ALTER TABLE "PatientProgramRoundFloatingChart"
  RENAME CONSTRAINT "PatientProgramServiceOneFloatingChart_patientProgramId_fkey"
  TO "PatientProgramRoundFloatingChart_patientProgramId_fkey";
ALTER TABLE "PatientProgramRoundFloatingChart"
  RENAME CONSTRAINT "PatientProgramServiceOneFloatingChart_recordedByUserId_fkey"
  TO "PatientProgramRoundFloatingChart_recordedByUserId_fkey";
ALTER TABLE "PatientProgramRoundHealthChoice"
  RENAME CONSTRAINT "PatientProgramServiceOneHealthChoice_patientProgramId_fkey"
  TO "PatientProgramRoundHealthChoice_patientProgramId_fkey";
ALTER TABLE "PatientProgramRoundHealthChoice"
  RENAME CONSTRAINT "PatientProgramServiceOneHealthChoice_recordedByUserId_fkey"
  TO "PatientProgramRoundHealthChoice_recordedByUserId_fkey";
ALTER TABLE "PatientProgramRoundMicroHabit"
  RENAME CONSTRAINT "PatientProgramServiceOneMicroHabit_patientProgramId_fkey"
  TO "PatientProgramRoundMicroHabit_patientProgramId_fkey";
ALTER TABLE "PatientProgramRoundMicroHabit"
  RENAME CONSTRAINT "PatientProgramServiceOneMicroHabit_recordedByUserId_fkey"
  TO "PatientProgramRoundMicroHabit_recordedByUserId_fkey";
ALTER TABLE "PatientProgramRoundMyChange"
  RENAME CONSTRAINT "PatientProgramServiceOneMyChange_patientProgramId_fkey"
  TO "PatientProgramRoundMyChange_patientProgramId_fkey";
ALTER TABLE "PatientProgramRoundMyChange"
  RENAME CONSTRAINT "PatientProgramServiceOneMyChange_recordedByUserId_fkey"
  TO "PatientProgramRoundMyChange_recordedByUserId_fkey";
ALTER TABLE "PatientProgramRoundPlanReview"
  RENAME CONSTRAINT "PatientProgramServiceOnePlanReview_patientProgramId_fkey"
  TO "PatientProgramRoundPlanReview_patientProgramId_fkey";
ALTER TABLE "PatientProgramRoundPlanReview"
  RENAME CONSTRAINT "PatientProgramServiceOnePlanReview_recordedByUserId_fkey"
  TO "PatientProgramRoundPlanReview_recordedByUserId_fkey";
ALTER TABLE "PatientProgramRoundRoutine"
  RENAME CONSTRAINT "PatientProgramServiceOneRoutine_patientProgramId_fkey"
  TO "PatientProgramRoundRoutine_patientProgramId_fkey";
ALTER TABLE "PatientProgramRoundRoutine"
  RENAME CONSTRAINT "PatientProgramServiceOneRoutine_recordedByUserId_fkey"
  TO "PatientProgramRoundRoutine_recordedByUserId_fkey";
ALTER TABLE "PatientProgramRoundRoutineEntry"
  RENAME CONSTRAINT "PatientProgramServiceOneRoutineEntry_routineId_fkey"
  TO "PatientProgramRoundRoutineEntry_routineId_fkey";
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_dreamCardId_pa_fkey"
  TO "PatientProgramRoundToolArtifact_dreamCardId_patientProgram_fkey";
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_floatingChartI_fkey"
  TO "PatientProgramRoundToolArtifact_floatingChartId_patientPro_fkey";
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_goalPlanId_pat_fkey"
  TO "PatientProgramRoundToolArtifact_goalPlanId_patientProgramI_fkey";
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_healthChoiceId_fkey"
  TO "PatientProgramRoundToolArtifact_healthChoiceId_patientProg_fkey";
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_microHabitId_p_fkey"
  TO "PatientProgramRoundToolArtifact_microHabitId_patientProgra_fkey";
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_myChangeId_pat_fkey"
  TO "PatientProgramRoundToolArtifact_myChangeId_patientProgramI_fkey";
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_patientEvidenc_fkey"
  TO "PatientProgramRoundToolArtifact_patientEvidenceArtifactId__fkey";
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_patientProgramId_pa"
  TO "PatientProgramRoundToolArtifact_patientProgramId_patientHo_fkey";
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_planReviewId_p_fkey"
  TO "PatientProgramRoundToolArtifact_planReviewId_patientProgra_fkey";
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_routineId_pati_fkey"
  TO "PatientProgramRoundToolArtifact_routineId_patientProgramId_fkey";

-- Indexes
ALTER INDEX "PatientProgramServiceOneConfidence_patientProgramId_roundNu_key"
  RENAME TO "PatientProgramRoundConfidence_patientProgramId_roundNumber_key";
ALTER INDEX "PatientProgramServiceOneConfidence_recordedByUserId_recordedAt_"
  RENAME TO "PatientProgramRoundConfidence_recordedByUserId_recordedAt_idx";
ALTER INDEX "PatientProgramServiceOneDreamCard_id_patientProgramId_key"
  RENAME TO "PatientProgramRoundDreamCard_id_patientProgramId_key";
ALTER INDEX "PatientProgramServiceOneDreamCard_patientProgramId_roundNum_key"
  RENAME TO "PatientProgramRoundDreamCard_patientProgramId_roundNumber_key";
ALTER INDEX "PatientProgramServiceOneDreamCard_recordedByUserId_recordedAt_i"
  RENAME TO "PatientProgramRoundDreamCard_recordedByUserId_recordedAt_idx";
ALTER INDEX "PatientProgramServiceOneFloatingChart_id_patientProgramId_key"
  RENAME TO "PatientProgramRoundFloatingChart_id_patientProgramId_key";
ALTER INDEX "PatientProgramServiceOneFloatingChart_patientProgramId_roun_key"
  RENAME TO "PatientProgramRoundFloatingChart_patientProgramId_roundNumb_key";
ALTER INDEX "PatientProgramServiceOneFloatingChart_recordedByUserId_recorded"
  RENAME TO "PatientProgramRoundFloatingChart_recordedByUserId_recordedA_idx";
ALTER INDEX "PatientProgramServiceOneHealthChoice_id_patientProgramId_key"
  RENAME TO "PatientProgramRoundHealthChoice_id_patientProgramId_key";
ALTER INDEX "PatientProgramServiceOneHealthChoice_patientProgramId_round_key"
  RENAME TO "PatientProgramRoundHealthChoice_patientProgramId_roundNumbe_key";
ALTER INDEX "PatientProgramServiceOneHealthChoice_recordedByUserId_recor_idx"
  RENAME TO "PatientProgramRoundHealthChoice_recordedByUserId_recordedAt_idx";
ALTER INDEX "PatientProgramServiceOneMicroHabit_id_patientProgramId_key"
  RENAME TO "PatientProgramRoundMicroHabit_id_patientProgramId_key";
ALTER INDEX "PatientProgramServiceOneMicroHabit_patientProgramId_roundNu_key"
  RENAME TO "PatientProgramRoundMicroHabit_patientProgramId_roundNumber_key";
ALTER INDEX "PatientProgramServiceOneMicroHabit_recordedByUserId_recorde_idx"
  RENAME TO "PatientProgramRoundMicroHabit_recordedByUserId_recordedAt_idx";
ALTER INDEX "PatientProgramServiceOneMyChange_id_patientProgramId_key"
  RENAME TO "PatientProgramRoundMyChange_id_patientProgramId_key";
ALTER INDEX "PatientProgramServiceOneMyChange_patientProgramId_roundNumb_key"
  RENAME TO "PatientProgramRoundMyChange_patientProgramId_roundNumber_key";
ALTER INDEX "PatientProgramServiceOneMyChange_recordedByUserId_recordedA_idx"
  RENAME TO "PatientProgramRoundMyChange_recordedByUserId_recordedAt_idx";
ALTER INDEX "PatientProgramServiceOnePlanReview_id_patientProgramId_key"
  RENAME TO "PatientProgramRoundPlanReview_id_patientProgramId_key";
ALTER INDEX "PatientProgramServiceOnePlanReview_patientProgramId_roundNu_key"
  RENAME TO "PatientProgramRoundPlanReview_patientProgramId_roundNumber_key";
ALTER INDEX "PatientProgramServiceOnePlanReview_recordedByUserId_recorde_idx"
  RENAME TO "PatientProgramRoundPlanReview_recordedByUserId_recordedAt_idx";
ALTER INDEX "PatientProgramServiceOneRoutine_id_patientProgramId_key"
  RENAME TO "PatientProgramRoundRoutine_id_patientProgramId_key";
ALTER INDEX "PatientProgramServiceOneRoutine_patientProgramId_roundNumbe_key"
  RENAME TO "PatientProgramRoundRoutine_patientProgramId_roundNumber_key";
ALTER INDEX "PatientProgramServiceOneRoutine_recordedByUserId_recordedAt_idx"
  RENAME TO "PatientProgramRoundRoutine_recordedByUserId_recordedAt_idx";
ALTER INDEX "PatientProgramServiceOneRoutineEntry_routineId_sortOrder_key"
  RENAME TO "PatientProgramRoundRoutineEntry_routineId_sortOrder_key";
ALTER INDEX "PatientProgramServiceOneArtifactAssociation_dreamCardId_patient"
  RENAME TO "PatientProgramRoundToolArtifact_dreamCardId_patientProgramI_key";
ALTER INDEX "PatientProgramServiceOneArtifactAssociation_floatingChartId_pat"
  RENAME TO "PatientProgramRoundToolArtifact_floatingChartId_patientProg_key";
ALTER INDEX "PatientProgramServiceOneArtifactAssociation_goalPlanId_pati_key"
  RENAME TO "PatientProgramRoundToolArtifact_goalPlanId_patientProgramId_key";
ALTER INDEX "PatientProgramServiceOneArtifactAssociation_healthChoiceId__key"
  RENAME TO "PatientProgramRoundToolArtifact_healthChoiceId_patientProgr_key";
ALTER INDEX "PatientProgramServiceOneArtifactAssociation_microHabitId_pa_key"
  RENAME TO "PatientProgramRoundToolArtifact_microHabitId_patientProgram_key";
ALTER INDEX "PatientProgramServiceOneArtifactAssociation_myChangeId_pati_key"
  RENAME TO "PatientProgramRoundToolArtifact_myChangeId_patientProgramId_key";
ALTER INDEX "PatientProgramServiceOneArtifactAssociation_patientEvidenceArti"
  RENAME TO "PatientProgramRoundToolArtifact_patientEvidenceArtifactId_p_key";
ALTER INDEX "PatientProgramServiceOneArtifactAssociation_patientHospitalRela"
  RENAME TO "PatientProgramRoundToolArtifact_patientHospitalRelationship_idx";
ALTER INDEX "PatientProgramServiceOneArtifactAssociation_patientProgramId_cr"
  RENAME TO "PatientProgramRoundToolArtifact_patientProgramId_createdAt_idx";
ALTER INDEX "PatientProgramServiceOneArtifactAssociation_planReviewId_pa_key"
  RENAME TO "PatientProgramRoundToolArtifact_planReviewId_patientProgram_key";
ALTER INDEX "PatientProgramServiceOneArtifactAssociation_routineId_patientPr"
  RENAME TO "PatientProgramRoundToolArtifact_routineId_patientProgramId_key";

-- CHECK constraints (Prisma does not compare them)
ALTER TABLE "PatientProgramRoundToolArtifact"
  RENAME CONSTRAINT "PatientProgramServiceOneArtifactAssociation_one_activity_check"
  TO "PatientProgramRoundToolArtifact_one_activity_check";
ALTER TABLE "PatientProgramRoundConfidence"
  RENAME CONSTRAINT "PatientProgramServiceOneConfidence_score_check"
  TO "PatientProgramRoundConfidence_score_check";
ALTER TABLE "PatientProgramRoundDreamCard"
  RENAME CONSTRAINT "PatientProgramServiceOneDreamCard_booklet_check"
  TO "PatientProgramRoundDreamCard_booklet_check";
ALTER TABLE "PatientProgramRoundFloatingChart"
  RENAME CONSTRAINT "PatientProgramServiceOneFloatingChart_scores_check"
  TO "PatientProgramRoundFloatingChart_scores_check";
ALTER TABLE "PatientProgramRoundHealthChoice"
  RENAME CONSTRAINT "PatientProgramServiceOneHealthChoice_contact_channels_check"
  TO "PatientProgramRoundHealthChoice_contact_channels_check";
ALTER TABLE "PatientProgramRoundHealthChoice"
  RENAME CONSTRAINT "PatientProgramServiceOneHealthChoice_text_check"
  TO "PatientProgramRoundHealthChoice_text_check";
ALTER TABLE "PatientProgramRoundMicroHabit"
  RENAME CONSTRAINT "PatientProgramServiceOneMicroHabit_text_check"
  TO "PatientProgramRoundMicroHabit_text_check";
ALTER TABLE "PatientProgramRoundMyChange"
  RENAME CONSTRAINT "PatientProgramServiceOneMyChange_round_check"
  TO "PatientProgramRoundMyChange_round_check";
ALTER TABLE "PatientProgramRoundMyChange"
  RENAME CONSTRAINT "PatientProgramServiceOneMyChange_round_fields_check"
  TO "PatientProgramRoundMyChange_round_fields_check";
ALTER TABLE "PatientProgramRoundMyChange"
  RENAME CONSTRAINT "PatientProgramServiceOneMyChange_text_check"
  TO "PatientProgramRoundMyChange_text_check";
ALTER TABLE "PatientProgramRoundPlanReview"
  RENAME CONSTRAINT "PatientProgramServiceOnePlanReview_round_check"
  TO "PatientProgramRoundPlanReview_round_check";
ALTER TABLE "PatientProgramRoundPlanReview"
  RENAME CONSTRAINT "PatientProgramServiceOnePlanReview_text_check"
  TO "PatientProgramRoundPlanReview_text_check";
ALTER TABLE "PatientProgramRoundRoutineEntry"
  RENAME CONSTRAINT "PatientProgramServiceOneRoutineEntry_shape_check"
  TO "PatientProgramRoundRoutineEntry_shape_check";

-- Triggers (Prisma does not compare them)
ALTER TRIGGER "patient_program_service_one_confidence_plan_required" ON "PatientProgramRoundConfidence"
  RENAME TO "patient_program_round_confidence_plan_required";
ALTER TRIGGER "patient_program_service_one_dream_card_plan_required" ON "PatientProgramRoundDreamCard"
  RENAME TO "patient_program_round_dream_card_plan_required";
ALTER TRIGGER "patient_program_service_one_floating_chart_plan_required" ON "PatientProgramRoundFloatingChart"
  RENAME TO "patient_program_round_floating_chart_plan_required";
ALTER TRIGGER "patient_program_service_one_health_choice_plan_required" ON "PatientProgramRoundHealthChoice"
  RENAME TO "patient_program_round_health_choice_plan_required";
ALTER TRIGGER "patient_program_service_one_micro_habit_plan_required" ON "PatientProgramRoundMicroHabit"
  RENAME TO "patient_program_round_micro_habit_plan_required";
ALTER TRIGGER "patient_program_service_one_my_change_plan_required" ON "PatientProgramRoundMyChange"
  RENAME TO "patient_program_round_my_change_plan_required";
ALTER TRIGGER "patient_program_service_one_plan_review_plan_required" ON "PatientProgramRoundPlanReview"
  RENAME TO "patient_program_round_plan_review_plan_required";
ALTER TRIGGER "patient_program_service_one_routine_plan_required" ON "PatientProgramRoundRoutine"
  RENAME TO "patient_program_round_routine_plan_required";
