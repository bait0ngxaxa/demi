import { z } from "zod";
import {
  MAX_PROGRAM_ROUNDS,
  MY_CHANGE_FIRST_ROUND,
  MY_CHANGE_LATER_ROUND,
} from "@/modules/patient-program-rounds/domain/round-catalog";

import { patientEvidenceArtifactIdSchema } from "@/modules/patient-evidence/schemas/patient-evidence-schemas";
import { serviceDateSchema } from "@/shared/time/service-date";

import { patientProgramIdSchema } from "./patient-program-schemas";

export const PATIENT_PROGRAM_SERVICE_ONE_TEXT_MAX_LENGTH = 2_000;
export const DREAM_CARD_FIELD_MAX_LENGTH = 1_000;
export const ROUTINE_MAX_ENTRIES = 24;
export const ROUTINE_TIME_MAX_LENGTH = 20;
export const ROUTINE_TEXT_MAX_LENGTH = 500;
/** G-D2/G-D3/G-D4 field lengths (booklet guideline 2026-12-11; DB VARCHAR + CHECK). */
export const BOOKLET_TEXT_MAX_LENGTH = 1_000;
export const BOOKLET_NAME_MAX_LENGTH = 120;
export const MICRO_HABIT_GOAL_MAX_LENGTH = 500;
/** G-D13: each การเปลี่ยนแปลงของฉัน text (DB VARCHAR(1000) + CHECK). */
export const MY_CHANGE_TEXT_MAX_LENGTH = 1_000;

/** G-D2: "ฉันเลือก" ทาง A / ทาง B / ทาง C / ขอไปคิด/ปรึกษาครอบครัวก่อน. */
export const HEALTH_CHOICE_OPTIONS = ["A", "B", "C", "UNDECIDED"] as const;
/** G-D2: "ทาง:" มาที่หน่วย / LINE / โทร / อสม. */
export const HEALTH_CHOICE_CONTACT_CHANNELS = ["UNIT", "LINE", "PHONE", "OSM"] as const;

export const FLOATING_CHART_DIMENSIONS = [
  { field: "familyScore", label: "ครอบครัว" },
  { field: "eatingScore", label: "การกิน" },
  { field: "workScore", label: "การงาน" },
  { field: "healthScore", label: "สุขภาพ" },
  { field: "financeScore", label: "การเงิน" },
  { field: "travelScore", label: "เดินทาง" },
  { field: "exerciseScore", label: "ออกกำลังกาย" },
] as const;

export const FLOATING_CHART_SCORE_FIELDS = [
  ...FLOATING_CHART_DIMENSIONS.map(({ field }) => field),
  "wellbeingScore",
] as const;

const optionalTextSchema = z
  .string()
  .trim()
  .max(PATIENT_PROGRAM_SERVICE_ONE_TEXT_MAX_LENGTH)
  .nullable()
  .optional()
  .transform((value) => value?.trim() || null);

const confidenceScoreSchema = z.number().int().min(0).max(10);
const floatingChartScoreSchema = z.number().int().min(-5).max(5);
const floatingChartScoresSchema = z.object({
  familyScore: floatingChartScoreSchema,
  eatingScore: floatingChartScoreSchema,
  workScore: floatingChartScoreSchema,
  healthScore: floatingChartScoreSchema,
  financeScore: floatingChartScoreSchema,
  travelScore: floatingChartScoreSchema,
  exerciseScore: floatingChartScoreSchema,
  wellbeingScore: floatingChartScoreSchema,
}).strict();
/** SR-D8: Service 1 tools are recorded per round; the service checks that the round lists the tool. */
const serviceOneRoundNumberSchema = z.number().int().min(1).max(MAX_PROGRAM_ROUNDS);

export type PatientProgramServiceOneFloatingChartScores = z.output<typeof floatingChartScoresSchema>;

export const patientProgramServiceOneActivitySchema = z.enum([
  "ROUTINE",
  "FLOATING_CHART",
  "DREAM_CARD",
  "CONFIDENCE",
  "HEALTH_CHOICE",
  "MICRO_HABIT",
  "PLAN_REVIEW",
  "MY_CHANGE",
]);

/**
 * Records an evidence photo can be attached to; GOAL_PLAN = the signed plan page (R2-E); the booklet records
 * (G-D9) as the dream card.
 */
export const patientProgramServiceOneArtifactActivitySchema = z.enum([
  "ROUTINE",
  "FLOATING_CHART",
  "DREAM_CARD",
  "GOAL_PLAN",
  "HEALTH_CHOICE",
  "MICRO_HABIT",
  "PLAN_REVIEW",
  "MY_CHANGE",
]);

export type PatientProgramServiceOneActivity = z.output<
  typeof patientProgramServiceOneActivitySchema
>;
export type PatientProgramServiceOneArtifactActivity = z.output<
  typeof patientProgramServiceOneArtifactActivitySchema
>;

function optionalTrimmedText(max: number) {
  return z
    .string()
    .trim()
    .max(max)
    .nullable()
    .optional()
    .transform((value) => value || null);
}

/** R2-G: one row of ตารางชีวิตของฉัน: เวลา / กิจวัตรประจำวัน (required) / การปรับพฤติกรรม. */
export const routineEntrySchema = z
  .object({
    timeText: optionalTrimmedText(ROUTINE_TIME_MAX_LENGTH),
    activity: z.string().trim().min(1).max(ROUTINE_TEXT_MAX_LENGTH),
    adjustment: optionalTrimmedText(ROUTINE_TEXT_MAX_LENGTH),
  })
  .strict();

/**
 * R2-G: "วัน เดือน ปี" and 0-24 rows. Zero rows records the table for a photo of the paper page; the
 * step is done with at least one row or that photo.
 */
export const patientProgramServiceOneRoutineRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: serviceOneRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    routineDate: serviceDateSchema,
    entries: z.array(routineEntrySchema).max(ROUTINE_MAX_ENTRIES),
  })
  .strict();

export const patientProgramServiceOneFloatingChartRequestSchema = floatingChartScoresSchema
  .extend({
    patientProgramId: patientProgramIdSchema,
    roundNumber: serviceOneRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    summary: optionalTextSchema,
  })
  .strict();

/** R2-G: ความฝันของฉัน: the dream and this week's small goal are required, the obstacle is optional. */
export const patientProgramServiceOneDreamCardRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: serviceOneRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    dream: z.string().trim().min(1).max(DREAM_CARD_FIELD_MAX_LENGTH),
    obstacle: optionalTrimmedText(DREAM_CARD_FIELD_MAX_LENGTH),
    weeklyGoal: z.string().trim().min(1).max(DREAM_CARD_FIELD_MAX_LENGTH),
  })
  .strict();

export const patientProgramServiceOneConfidenceRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: serviceOneRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    score: confidenceScoreSchema,
    improvementPlan: optionalTextSchema,
  })
  .strict();

/** G-D2: ทางเลือกสุขภาพ; only the choice is required. Channels are a set (duplicates are refused). */
export const patientProgramServiceOneHealthChoiceRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: serviceOneRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    choice: z.enum(HEALTH_CHOICE_OPTIONS),
    importantNow: optionalTrimmedText(BOOKLET_TEXT_MAX_LENGTH),
    concerns: optionalTrimmedText(BOOKLET_TEXT_MAX_LENGTH),
    helperName: optionalTrimmedText(BOOKLET_NAME_MAX_LENGTH),
    nextTalkDate: serviceDateSchema.nullable().optional().transform((value) => value ?? null),
    contactChannels: z
      .array(z.enum(HEALTH_CHOICE_CONTACT_CHANNELS))
      .max(HEALTH_CHOICE_CONTACT_CHANNELS.length)
      .refine((channels) => new Set(channels).size === channels.length)
      .transform((channels) => HEALTH_CHOICE_CONTACT_CHANNELS.filter((channel) => channels.includes(channel))),
  })
  .strict();

/** G-D3: เป้าหมายพฤติกรรมเล็กๆ: the goal and the date are required; "ทำสัญญาใจ" defaults to not made. */
export const patientProgramServiceOneMicroHabitRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: serviceOneRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    goal: z.string().trim().min(1).max(MICRO_HABIT_GOAL_MAX_LENGTH),
    targetDate: serviceDateSchema,
    contractMade: z.boolean().default(false),
    companionName: optionalTrimmedText(BOOKLET_NAME_MAX_LENGTH),
  })
  .strict();

/** G-D4: round 2 ทบทวนแผนสุขภาพ: both answers and "เกิดอะไรขึ้นบ้าง?" are required (the round is checked in the service). */
export const patientProgramServiceOnePlanReviewRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: serviceOneRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    followedPlan: z.boolean(),
    whatHappened: z.string().trim().min(1).max(BOOKLET_TEXT_MAX_LENGTH),
    planAdjusted: z.boolean(),
    adjustmentNote: optionalTrimmedText(BOOKLET_TEXT_MAX_LENGTH),
  })
  .strict();

/**
 * G-D13: การเปลี่ยนแปลงของฉัน. Round 1 requires "ปัจจุบัน" and "อนาคต"; round 5 requires "3 เดือนต่อมา"; the other
 * texts of the round stay empty. Any other round is refused (DB CHECK as well).
 */
export const patientProgramServiceOneMyChangeRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: serviceOneRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    currentText: optionalTrimmedText(MY_CHANGE_TEXT_MAX_LENGTH),
    futureText: optionalTrimmedText(MY_CHANGE_TEXT_MAX_LENGTH),
    threeMonthsLaterText: optionalTrimmedText(MY_CHANGE_TEXT_MAX_LENGTH),
  })
  .strict()
  .superRefine((value, context) => {
    const valid = value.roundNumber === MY_CHANGE_FIRST_ROUND
      ? value.currentText !== null && value.futureText !== null && value.threeMonthsLaterText === null
      : value.roundNumber === MY_CHANGE_LATER_ROUND
        ? value.currentText === null && value.futureText === null && value.threeMonthsLaterText !== null
        : false;

    if (!valid) {
      context.addIssue({ code: "custom", message: "การเปลี่ยนแปลงของฉันไม่ตรงกับครั้งบริการ", path: ["roundNumber"] });
    }
  });

export const patientProgramServiceOneArtifactAssociationRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: serviceOneRoundNumberSchema,
    patientEvidenceArtifactId: patientEvidenceArtifactIdSchema,
    activity: patientProgramServiceOneArtifactActivitySchema,
  })
  .strict();

export type RoutineEntryInput = z.output<typeof routineEntrySchema>;

export type PatientProgramServiceOneRoutineRequest = z.output<
  typeof patientProgramServiceOneRoutineRequestSchema
>;
export type PatientProgramServiceOneFloatingChartRequest = z.output<
  typeof patientProgramServiceOneFloatingChartRequestSchema
>;
export type PatientProgramServiceOneDreamCardRequest = z.output<
  typeof patientProgramServiceOneDreamCardRequestSchema
>;
export type PatientProgramServiceOneConfidenceRequest = z.output<
  typeof patientProgramServiceOneConfidenceRequestSchema
>;
export type PatientProgramServiceOneHealthChoiceRequest = z.output<
  typeof patientProgramServiceOneHealthChoiceRequestSchema
>;
export type PatientProgramServiceOneMicroHabitRequest = z.output<
  typeof patientProgramServiceOneMicroHabitRequestSchema
>;
export type PatientProgramServiceOneMyChangeRequest = z.output<
  typeof patientProgramServiceOneMyChangeRequestSchema
>;
export type PatientProgramServiceOnePlanReviewRequest = z.output<
  typeof patientProgramServiceOnePlanReviewRequestSchema
>;
export type PatientProgramServiceOneArtifactAssociationRequest = z.output<
  typeof patientProgramServiceOneArtifactAssociationRequestSchema
>;

export const patientProgramServiceOneSchemaInternals = {
  confidenceScoreSchema,
  optionalTextSchema,
  serviceOneRoundNumberSchema,
};
