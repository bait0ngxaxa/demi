import { z } from "zod";

import { patientProgramIdSchema } from "@/modules/patient-program/schemas/patient-program-schemas";
import {
  clinicalMeasurementSchema,
  refineBloodPressureOrder,
  type ClinicalMeasurementKind,
} from "@/shared/clinical/clinical-value-limits";
import { textMaxLengthMessage } from "@/shared/forms/field-errors";
import { confirmWarningsSchema } from "@/shared/save-warnings/save-warning";
import { serviceDateSchema } from "@/shared/time/service-date";

import { FOLLOWUP_ACHIEVED_DAYS_MAX } from "../domain/followup-achievement";
import {
  FOLLOWUP_PROGRESS_STATUS_VALUES,
} from "../domain/followup-definitions";

export const FOLLOWUP_NOTE_MAX_LENGTH = 2_000;
export const FOLLOWUP_ACTIVITY_NOTE_MAX_LENGTH = 1_000;
export const FOLLOWUP_OBSTACLE_NOTE_MAX_LENGTH = 1_000;
export const FOLLOWUP_EXPERT_ADVICE_MAX_LENGTH = 1_000;
export const FOLLOWUP_MAX_PROGRESS_ROWS = 50;

export const followupRelationshipIdSchema = z.string().uuid();
export const followupIdSchema = z.string().uuid();
export const followupAppointmentIdSchema = z.string().uuid();
export const followupSubmissionNonceSchema = z.string().uuid();
export const followupProgressStatusSchema = z.enum(FOLLOWUP_PROGRESS_STATUS_VALUES);

function optionalMeasurementSchema(kind: ClinicalMeasurementKind) {
  return clinicalMeasurementSchema(kind).nullable().optional();
}

function trimmedTextSchema(maxLength: number, label: string) {
  const message = textMaxLengthMessage(label, maxLength);

  return z.string({ error: message }).trim().max(maxLength, message);
}

function optionalNoteSchema(maxLength: number, label: string) {
  return trimmedTextSchema(maxLength, label).nullable().optional();
}

export const FOLLOWUP_ACHIEVED_DAYS_MESSAGE = `กรุณากรอกจำนวนวันที่ทำได้ 0–${FOLLOWUP_ACHIEVED_DAYS_MAX} วัน`;
export const FOLLOWUP_CONFIDENCE_SCORE_MESSAGE = "คะแนนความมั่นใจต้องเป็นจำนวนเต็ม 0–10";
export const FOLLOWUP_REFLECTION_REQUIRED_MESSAGE = "กรุณากรอก “เกิดอะไรขึ้นบ้าง?”";
export const FOLLOWUP_FOLLOWED_PLAN_MESSAGE = "กรุณาเลือกว่าทำตามแผนได้หรือไม่";
export const FOLLOWUP_PLAN_ADJUSTED_MESSAGE = "กรุณาเลือกว่าปรับแผนหรือไม่";
export const FOLLOWUP_HAS_OBSTACLE_MESSAGE = "กรุณาเลือกว่ามีอุปสรรคหรือไม่";
export const FOLLOWUP_GOAL_PLAN_MESSAGE = "กรุณาเลือกแผนสุขภาพอีกครั้ง";
const FOLLOWUP_APPOINTMENT_MESSAGE = "กรุณาเลือกนัดหมายอีกครั้ง";

export const followupGoalPlanIdSchema = z
  .string({ error: FOLLOWUP_GOAL_PLAN_MESSAGE })
  .uuid(FOLLOWUP_GOAL_PLAN_MESSAGE);

/** The fields a user can see in either mode; every other posted field is built by the form. */
export const FOLLOWUP_VISIBLE_FIELDS = [
  "serviceDate",
  "appointmentId",
  "sourceGoalPlanId",
  "weight",
  "waistCircumference",
  "systolicBloodPressure",
  "diastolicBloodPressure",
  "bloodSugar",
  "heightCm",
  "followedPlan",
  "reflectionNote",
  "expertAdvice",
  "activityProgress.achievedDays",
  "activityProgress.note",
  "planAdjusted",
  "hasObstacle",
  "obstacleNote",
  "confidenceScore",
  "confidencePlan",
  "generalNote",
] as const;
export type FollowupVisibleField = (typeof FOLLOWUP_VISIBLE_FIELDS)[number];

export const followupActivityProgressInputSchema = z
  .object({
    goalActivityCode: z.string().trim().min(1).max(64),
    status: followupProgressStatusSchema,
    achievedDays: z
      .number({ error: FOLLOWUP_ACHIEVED_DAYS_MESSAGE })
      .int(FOLLOWUP_ACHIEVED_DAYS_MESSAGE)
      .min(0, FOLLOWUP_ACHIEVED_DAYS_MESSAGE)
      .max(FOLLOWUP_ACHIEVED_DAYS_MAX, FOLLOWUP_ACHIEVED_DAYS_MESSAGE)
      .nullable()
      .optional(),
    note: optionalNoteSchema(FOLLOWUP_ACTIVITY_NOTE_MAX_LENGTH, "หมายเหตุกิจกรรม"),
  })
  .strict()
  .superRefine((row, context) => {
    const hasAchievedDays = row.achievedDays !== null && row.achievedDays !== undefined;

    if (row.status === "NOT_APPLICABLE" ? hasAchievedDays : !hasAchievedDays) {
      context.addIssue({
        code: "custom",
        message: "จำนวนวันที่ทำได้ต้องระบุสำหรับกิจกรรมที่เกี่ยวข้อง และต้องว่างเมื่อไม่เกี่ยวข้อง",
        path: ["achievedDays"],
      });
    }
  });

const followupPayloadSchema = z
  .object({
    submissionNonce: followupSubmissionNonceSchema,
    appointmentId: z.string({ error: FOLLOWUP_APPOINTMENT_MESSAGE }).uuid(FOLLOWUP_APPOINTMENT_MESSAGE).nullable().optional(),
    sourceGoalPlanId: followupGoalPlanIdSchema.nullable().optional(),
    serviceDate: serviceDateSchema,
    confirmWarnings: confirmWarningsSchema,
    planAdjusted: z.boolean({ error: FOLLOWUP_PLAN_ADJUSTED_MESSAGE }),
    hasObstacle: z.boolean({ error: FOLLOWUP_HAS_OBSTACLE_MESSAGE }),
    obstacleNote: optionalNoteSchema(FOLLOWUP_OBSTACLE_NOTE_MAX_LENGTH, "รายละเอียดอุปสรรค"),
    weight: optionalMeasurementSchema("weight"),
    waistCircumference: optionalMeasurementSchema("waistCircumference"),
    systolicBloodPressure: optionalMeasurementSchema("systolicBloodPressure"),
    diastolicBloodPressure: optionalMeasurementSchema("diastolicBloodPressure"),
    bloodSugar: optionalMeasurementSchema("bloodSugar"),
    // R2-D: height recorded in the round; the round otherwise uses the latest recorded height.
    heightCm: optionalMeasurementSchema("height"),
    confidenceScore: z
      .number({ error: FOLLOWUP_CONFIDENCE_SCORE_MESSAGE })
      .int(FOLLOWUP_CONFIDENCE_SCORE_MESSAGE)
      .min(0, FOLLOWUP_CONFIDENCE_SCORE_MESSAGE)
      .max(10, FOLLOWUP_CONFIDENCE_SCORE_MESSAGE)
      .nullable()
      .optional(),
    // R2-F: shown as "เกิดอะไรขึ้นบ้าง?" in Program Follow-ups.
    reflectionNote: optionalNoteSchema(FOLLOWUP_NOTE_MAX_LENGTH, "สิ่งที่ต้องการสะท้อน"),
    // R2-F: ทำตามแผนได้ / ทำตามแผนไม่ได้ (required for Program Follow-ups below).
    followedPlan: z.boolean({ error: FOLLOWUP_FOLLOWED_PLAN_MESSAGE }).nullable().optional(),
    // R2-F / Q5: "คำแนะนำจากผู้เชี่ยวชาญ", optional.
    expertAdvice: optionalNoteSchema(FOLLOWUP_EXPERT_ADVICE_MAX_LENGTH, "คำแนะนำจากผู้เชี่ยวชาญ"),
    confidencePlan: optionalNoteSchema(FOLLOWUP_NOTE_MAX_LENGTH, "แผนต่อเนื่อง"),
    generalNote: optionalNoteSchema(FOLLOWUP_NOTE_MAX_LENGTH, "หมายเหตุทั่วไป"),
    activityProgress: z
      .array(followupActivityProgressInputSchema)
      .max(FOLLOWUP_MAX_PROGRESS_ROWS)
      .superRefine((rows, context) => {
        const seen = new Set<string>();

        rows.forEach((row, index) => {
          if (seen.has(row.goalActivityCode)) {
            context.addIssue({
              code: "custom",
              message: "เลือกกิจกรรมซ้ำกันในแผนสุขภาพไม่ได้",
              path: [index, "goalActivityCode"],
            });
          }

          seen.add(row.goalActivityCode);
        });
      }),
  })
  .strict();

function refineFollowupPayload(
  payload: {
    hasObstacle: boolean;
    obstacleNote?: string | null;
    systolicBloodPressure?: number | null;
    diastolicBloodPressure?: number | null;
  },
  context: z.RefinementCtx,
): void {
  if (!payload.hasObstacle && payload.obstacleNote?.trim()) {
    context.addIssue({
      code: "custom",
      message: "บันทึกรายละเอียดอุปสรรคได้เฉพาะเมื่อระบุว่ามีอุปสรรค",
      path: ["obstacleNote"],
    });
  }

  refineBloodPressureOrder(
    payload.systolicBloodPressure,
    payload.diastolicBloodPressure,
    context,
    "systolicBloodPressure",
  );
}

export const followupCreateRequestSchema = followupPayloadSchema
  .extend({ patientHospitalRelationshipId: followupRelationshipIdSchema })
  .strict()
  .superRefine(refineFollowupPayload);

// SR-D8: a Program's confidence score is the per-round ไม้บรรทัดวัดใจ, so Program Follow-ups do not take one.
export const followupProgramCreateRequestSchema = followupPayloadSchema
  .omit({ confidenceScore: true, confidencePlan: true })
  .extend({
    patientProgramId: patientProgramIdSchema,
    // D1/D2: a Program Follow-up reports on a Goal Plan of its Program (every activity, checked by the service).
    sourceGoalPlanId: followupGoalPlanIdSchema,
    followedPlan: z.boolean({ error: FOLLOWUP_FOLLOWED_PLAN_MESSAGE }),
    // R2-F: "เกิดอะไรขึ้นบ้าง?" is required, otherwise the round's plan review can never be done
    // (Follow-ups are immutable).
    reflectionNote: z
      .string({ error: FOLLOWUP_REFLECTION_REQUIRED_MESSAGE })
      .trim()
      .min(1, FOLLOWUP_REFLECTION_REQUIRED_MESSAGE)
      .max(FOLLOWUP_NOTE_MAX_LENGTH, textMaxLengthMessage("เกิดอะไรขึ้นบ้าง?", FOLLOWUP_NOTE_MAX_LENGTH)),
  })
  .strict()
  .superRefine(refineFollowupPayload);

export type FollowupCreateRequest = z.output<typeof followupCreateRequestSchema>;
export type FollowupProgramCreateRequest = z.output<typeof followupProgramCreateRequestSchema>;
