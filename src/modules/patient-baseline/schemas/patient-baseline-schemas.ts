import { z } from "zod";

import {
  clinicalMeasurementSchema,
  refineBloodPressureOrder,
  type ClinicalMeasurementKind,
} from "@/shared/clinical/clinical-value-limits";
import { cvdRiskScoreSchema } from "@/shared/clinical/cvd-risk-score";
import { textMaxLengthMessage } from "@/shared/forms/field-errors";

export const PATIENT_BASELINE_TEXT_MAX_LENGTH = 2_000;
export const PATIENT_BASELINE_CONFIDENCE_SCORE_MESSAGE = "คะแนนความมั่นใจต้องเป็นจำนวนเต็ม 0–10";
const BASELINE_DATE_INVALID_MESSAGE = "กรุณาระบุวันที่ให้ถูกต้อง";

export const patientBaselineRelationshipIdSchema = z.string().uuid();

function isValidDateOnly(value: string): boolean {
  const parsed = new Date(`${value}T00:00:00.000Z`);

  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const patientBaselineDateOnlySchema = z
  .string({ error: BASELINE_DATE_INVALID_MESSAGE })
  .regex(/^\d{4}-\d{2}-\d{2}$/u, BASELINE_DATE_INVALID_MESSAGE)
  .refine(isValidDateOnly, BASELINE_DATE_INVALID_MESSAGE);

function optionalMeasurementSchema(kind: ClinicalMeasurementKind) {
  return clinicalMeasurementSchema(kind).nullable().optional();
}

function optionalTextSchema(label: string) {
  const message = textMaxLengthMessage(label, PATIENT_BASELINE_TEXT_MAX_LENGTH);

  return z
    .string({ error: message })
    .trim()
    .max(PATIENT_BASELINE_TEXT_MAX_LENGTH, message)
    .nullable()
    .optional()
    .transform((value) => value?.trim() || null);
}

/** The editable Baseline fields: create and edit take exactly the same set and rules. */
const patientBaselineFieldsShape = {
  patientHospitalRelationshipId: patientBaselineRelationshipIdSchema,
  recordedOn: patientBaselineDateOnlySchema,
  weight: optionalMeasurementSchema("weight"),
  heightCm: optionalMeasurementSchema("height"),
  waistCircumference: optionalMeasurementSchema("waistCircumference"),
  bloodPressureSystolic: optionalMeasurementSchema("systolicBloodPressure"),
  bloodPressureDiastolic: optionalMeasurementSchema("diastolicBloodPressure"),
  bloodSugarDtx: optionalMeasurementSchema("bloodSugar"),
  hba1c: optionalMeasurementSchema("hba1c"),
  cvdRiskScore: cvdRiskScoreSchema,
  adaptationSummary: optionalTextSchema("สรุปการปรับตัว"),
  adaptationObstacles: optionalTextSchema("อุปสรรค"),
  adaptationOpportunities: optionalTextSchema("โอกาส / ปัจจัยสนับสนุน"),
  confidenceScore: z
    .number({ error: PATIENT_BASELINE_CONFIDENCE_SCORE_MESSAGE })
    .int(PATIENT_BASELINE_CONFIDENCE_SCORE_MESSAGE)
    .min(0, PATIENT_BASELINE_CONFIDENCE_SCORE_MESSAGE)
    .max(10, PATIENT_BASELINE_CONFIDENCE_SCORE_MESSAGE)
    .nullable()
    .optional(),
  confidenceImprovementPlan: optionalTextSchema("แนวทางเพิ่มความมั่นใจ"),
  summary: optionalTextSchema("สรุปข้อมูลตั้งต้น"),
  recommendations: optionalTextSchema("คำแนะนำ"),
};

type PatientBaselineFieldName = keyof typeof patientBaselineFieldsShape;
export type PatientBaselineVisibleField = Exclude<PatientBaselineFieldName, "patientHospitalRelationshipId">;

/** The fields a user can see; every other posted field is built by the form. */
export const PATIENT_BASELINE_VISIBLE_FIELDS = (
  Object.keys(patientBaselineFieldsShape) as PatientBaselineFieldName[]
).filter((field): field is PatientBaselineVisibleField => field !== "patientHospitalRelationshipId");

function refinePatientBaselineFields(
  input: { bloodPressureSystolic?: number | null; bloodPressureDiastolic?: number | null },
  context: z.RefinementCtx,
): void {
  refineBloodPressureOrder(
    input.bloodPressureSystolic,
    input.bloodPressureDiastolic,
    context,
    "bloodPressureSystolic",
  );
}

export const patientBaselineCreateRequestSchema = z
  .object(patientBaselineFieldsShape)
  .strict()
  .superRefine(refinePatientBaselineFields);

export type PatientBaselineCreateRequest = z.output<typeof patientBaselineCreateRequestSchema>;

/** The version an edit was made against: the `updatedAt` the editor loaded, as an ISO instant. */
export const patientBaselineVersionSchema = z.iso.datetime({ offset: true });

/**
 * An edit replaces every editable value: an omitted or blank optional field is cleared. The
 * recorder never changes.
 */
export const patientBaselineUpdateRequestSchema = z
  .object({ ...patientBaselineFieldsShape, expectedUpdatedAt: patientBaselineVersionSchema })
  .strict()
  .superRefine(refinePatientBaselineFields);

export type PatientBaselineUpdateRequest = z.output<typeof patientBaselineUpdateRequestSchema>;

export function dateOnlyToUtcDate(value: string): Date {
  return new Date(`${value}T00:00:00.000Z`);
}
