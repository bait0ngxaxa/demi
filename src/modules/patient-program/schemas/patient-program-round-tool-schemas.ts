import { z } from "zod";
import {
  MAX_PROGRAM_ROUNDS,
  MY_CHANGE_FIRST_ROUND,
  MY_CHANGE_LATER_ROUND,
} from "@/modules/patient-program-rounds/domain/round-catalog";

import { patientEvidenceArtifactIdSchema } from "@/modules/patient-evidence/schemas/patient-evidence-schemas";
import { textMaxLengthMessage } from "@/shared/forms/field-errors";
import { serviceDateSchema } from "@/shared/time/service-date";

import { patientProgramIdSchema } from "./patient-program-schemas";

export const PATIENT_PROGRAM_ROUND_TOOL_TEXT_MAX_LENGTH = 2_000;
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
  .max(PATIENT_PROGRAM_ROUND_TOOL_TEXT_MAX_LENGTH)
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
/** SR-D8: round tools are recorded per round; the service checks that the round lists the tool. */
const roundToolRoundNumberSchema = z.number().int().min(1).max(MAX_PROGRAM_ROUNDS);

export type PatientProgramRoundToolFloatingChartScores = z.output<typeof floatingChartScoresSchema>;

export const patientProgramRoundToolActivitySchema = z.enum([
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
export const patientProgramRoundToolArtifactActivitySchema = z.enum([
  "ROUTINE",
  "FLOATING_CHART",
  "DREAM_CARD",
  "GOAL_PLAN",
  "HEALTH_CHOICE",
  "MICRO_HABIT",
  "PLAN_REVIEW",
  "MY_CHANGE",
]);

export type PatientProgramRoundToolActivity = z.output<
  typeof patientProgramRoundToolActivitySchema
>;
export type PatientProgramRoundToolArtifactActivity = z.output<
  typeof patientProgramRoundToolArtifactActivitySchema
>;

/** The reason at each required field of the booklet forms; the forms show the same text before sending. */
export const DREAM_CARD_REQUIRED_MESSAGES = {
  dream: "กรุณากรอกความฝันของฉัน",
  weeklyGoal: "กรุณากรอกเป้าหมายเล็ก ๆ สัปดาห์นี้",
} as const;
export const MICRO_HABIT_REQUIRED_MESSAGES = {
  goal: "กรุณากรอกเป้าหมายของฉัน",
  targetDate: "กรุณาเลือกวันที่ในช่อง “จะทำให้ได้ถึงวันที่”",
} as const;
export const PLAN_REVIEW_REQUIRED_MESSAGES = {
  whatHappened: "กรุณากรอก “เกิดอะไรขึ้นบ้าง?”",
  followedPlan: "กรุณาเลือกว่าทำตามแผนได้หรือไม่",
  planAdjusted: "กรุณาเลือกว่าปรับแผนหรือไม่",
} as const;
export const MY_CHANGE_REQUIRED_MESSAGES = {
  currentText: "กรุณากรอก “ปัจจุบัน”",
  futureText: "กรุณากรอก “อนาคต”",
  threeMonthsLaterText: "กรุณากรอก “3 เดือนต่อมา”",
} as const;

/** The fields a user can see; every other posted field is built by the form. */
export const DREAM_CARD_VISIBLE_FIELDS = ["dream", "obstacle", "weeklyGoal"] as const;
export const MICRO_HABIT_VISIBLE_FIELDS = ["goal", "targetDate", "companionName"] as const;
export const PLAN_REVIEW_VISIBLE_FIELDS = ["whatHappened", "followedPlan", "planAdjusted", "adjustmentNote"] as const;
export const MY_CHANGE_VISIBLE_FIELDS = ["currentText", "futureText", "threeMonthsLaterText"] as const;
export type RoundToolVisibleField =
  | (typeof DREAM_CARD_VISIBLE_FIELDS)[number]
  | (typeof MICRO_HABIT_VISIBLE_FIELDS)[number]
  | (typeof PLAN_REVIEW_VISIBLE_FIELDS)[number]
  | (typeof MY_CHANGE_VISIBLE_FIELDS)[number];

function requiredTrimmedText(max: number, label: string, requiredMessage: string) {
  return z
    .string({ error: requiredMessage })
    .trim()
    .min(1, requiredMessage)
    .max(max, textMaxLengthMessage(label, max));
}

function optionalTrimmedText(max: number, label = "ข้อความ") {
  const message = textMaxLengthMessage(label, max);

  return z
    .string({ error: message })
    .trim()
    .max(max, message)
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
export const patientProgramRoundToolRoutineRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundToolRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    routineDate: serviceDateSchema,
    entries: z.array(routineEntrySchema).max(ROUTINE_MAX_ENTRIES),
  })
  .strict();

export const patientProgramRoundToolFloatingChartRequestSchema = floatingChartScoresSchema
  .extend({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundToolRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    summary: optionalTextSchema,
  })
  .strict();

/** R2-G: ความฝันของฉัน: the dream and this week's small goal are required, the obstacle is optional. */
export const patientProgramRoundToolDreamCardRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundToolRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    dream: requiredTrimmedText(DREAM_CARD_FIELD_MAX_LENGTH, "ความฝันของฉัน", DREAM_CARD_REQUIRED_MESSAGES.dream),
    obstacle: optionalTrimmedText(DREAM_CARD_FIELD_MAX_LENGTH, "อุปสรรค"),
    weeklyGoal: requiredTrimmedText(DREAM_CARD_FIELD_MAX_LENGTH, "เป้าหมายเล็ก ๆ สัปดาห์นี้", DREAM_CARD_REQUIRED_MESSAGES.weeklyGoal),
  })
  .strict();

export const patientProgramRoundToolConfidenceRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundToolRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    score: confidenceScoreSchema,
    improvementPlan: optionalTextSchema,
  })
  .strict();

/** G-D2: ทางเลือกสุขภาพ; only the choice is required. Channels are a set (duplicates are refused). */
export const patientProgramRoundToolHealthChoiceRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundToolRoundNumberSchema,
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
export const patientProgramRoundToolMicroHabitRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundToolRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    goal: requiredTrimmedText(MICRO_HABIT_GOAL_MAX_LENGTH, "เป้าหมายของฉัน", MICRO_HABIT_REQUIRED_MESSAGES.goal),
    targetDate: serviceDateSchema,
    contractMade: z.boolean().default(false),
    companionName: optionalTrimmedText(BOOKLET_NAME_MAX_LENGTH, "ผู้ร่วมทาง"),
  })
  .strict();

/** G-D4: round 2 ทบทวนแผนสุขภาพ: both answers and "เกิดอะไรขึ้นบ้าง?" are required (the round is checked in the service). */
export const patientProgramRoundToolPlanReviewRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundToolRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    followedPlan: z.boolean({ error: PLAN_REVIEW_REQUIRED_MESSAGES.followedPlan }),
    whatHappened: requiredTrimmedText(BOOKLET_TEXT_MAX_LENGTH, "เกิดอะไรขึ้นบ้าง?", PLAN_REVIEW_REQUIRED_MESSAGES.whatHappened),
    planAdjusted: z.boolean({ error: PLAN_REVIEW_REQUIRED_MESSAGES.planAdjusted }),
    adjustmentNote: optionalTrimmedText(BOOKLET_TEXT_MAX_LENGTH, "พูดคุย ให้ความรู้ ปรับแผน"),
  })
  .strict();

/**
 * G-D13: การเปลี่ยนแปลงของฉัน. Round 1 requires "ปัจจุบัน" and "อนาคต"; round 5 requires "3 เดือนต่อมา"; the other
 * texts of the round stay empty. Any other round is refused (DB CHECK as well).
 */
export const patientProgramRoundToolMyChangeRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundToolRoundNumberSchema,
    submissionNonce: z.string().uuid().optional(),
    currentText: optionalTrimmedText(MY_CHANGE_TEXT_MAX_LENGTH, "ปัจจุบัน"),
    futureText: optionalTrimmedText(MY_CHANGE_TEXT_MAX_LENGTH, "อนาคต"),
    threeMonthsLaterText: optionalTrimmedText(MY_CHANGE_TEXT_MAX_LENGTH, "3 เดือนต่อมา"),
  })
  .strict()
  .superRefine((value, context) => {
    const required: readonly (typeof MY_CHANGE_VISIBLE_FIELDS)[number][] =
      value.roundNumber === MY_CHANGE_FIRST_ROUND
        ? ["currentText", "futureText"]
        : value.roundNumber === MY_CHANGE_LATER_ROUND
          ? ["threeMonthsLaterText"]
          : [];

    for (const field of required) {
      if (value[field] === null) {
        context.addIssue({ code: "custom", message: MY_CHANGE_REQUIRED_MESSAGES[field], path: [field] });
      }
    }

    // The form never shows a text of another round, so this is a malformed request and not a user mistake.
    if (required.length === 0 || MY_CHANGE_VISIBLE_FIELDS.some((field) => !required.includes(field) && value[field] !== null)) {
      context.addIssue({ code: "custom", message: "การเปลี่ยนแปลงของฉันไม่ตรงกับครั้งบริการ", path: ["roundNumber"] });
    }
  });

export const patientProgramRoundToolArtifactAssociationRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundToolRoundNumberSchema,
    patientEvidenceArtifactId: patientEvidenceArtifactIdSchema,
    activity: patientProgramRoundToolArtifactActivitySchema,
  })
  .strict();

export type PatientProgramRoundToolRoutineRequest = z.output<
  typeof patientProgramRoundToolRoutineRequestSchema
>;
export type PatientProgramRoundToolFloatingChartRequest = z.output<
  typeof patientProgramRoundToolFloatingChartRequestSchema
>;
export type PatientProgramRoundToolDreamCardRequest = z.output<
  typeof patientProgramRoundToolDreamCardRequestSchema
>;
export type PatientProgramRoundToolConfidenceRequest = z.output<
  typeof patientProgramRoundToolConfidenceRequestSchema
>;
export type PatientProgramRoundToolHealthChoiceRequest = z.output<
  typeof patientProgramRoundToolHealthChoiceRequestSchema
>;
export type PatientProgramRoundToolMicroHabitRequest = z.output<
  typeof patientProgramRoundToolMicroHabitRequestSchema
>;
export type PatientProgramRoundToolMyChangeRequest = z.output<
  typeof patientProgramRoundToolMyChangeRequestSchema
>;
export type PatientProgramRoundToolPlanReviewRequest = z.output<
  typeof patientProgramRoundToolPlanReviewRequestSchema
>;
export type PatientProgramRoundToolArtifactAssociationRequest = z.output<
  typeof patientProgramRoundToolArtifactAssociationRequestSchema
>;
