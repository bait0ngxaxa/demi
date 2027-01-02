import { z } from "zod";

import {
  PATIENT_SELF_MEASUREMENT_BLOOD_SUGAR_UNIT,
  PATIENT_SELF_MEASUREMENT_CURSOR_MAX_LENGTH,
} from "../domain/patient-self-measurement";
import {
  BLOOD_PRESSURE_ORDER_MESSAGE,
  clinicalMeasurementSchema,
  isBloodPressureOrderValid,
  type ClinicalMeasurementKind,
} from "@/shared/clinical/clinical-value-limits";
import { addFormIssue, AT_LEAST_ONE_VALUE_MESSAGE, textMaxLengthMessage } from "@/shared/forms/field-errors";

const NOTE_MAX_LENGTH = 1000;
const NOTE_MAX_LENGTH_MESSAGE = textMaxLengthMessage("บันทึกเพิ่มเติม", NOTE_MAX_LENGTH);
const MEASURED_AT_INVALID_MESSAGE = "กรุณาระบุวันและเวลาที่วัดให้ถูกต้อง";

/** The fields a user can see; every other posted field is built by the form. */
export const PATIENT_SELF_MEASUREMENT_VISIBLE_FIELDS = [
  "measuredAt",
  "weight",
  "bloodSugar",
  "systolicBloodPressure",
  "diastolicBloodPressure",
  "note",
] as const;
export type PatientSelfMeasurementVisibleField = (typeof PATIENT_SELF_MEASUREMENT_VISIBLE_FIELDS)[number];

// The shared clinical limits; the SQL CHECK stays a structural backstop.
function optionalMeasurementSchema(kind: ClinicalMeasurementKind) {
  return clinicalMeasurementSchema(kind).nullable();
}

export const patientSelfMeasurementCreateSchema = z
  .object({
    submissionNonce: z.string().uuid(),
    measuredAt: z
      .string({ error: MEASURED_AT_INVALID_MESSAGE })
      .datetime({ offset: true, error: MEASURED_AT_INVALID_MESSAGE })
      .transform((value) => new Date(value)),
    weight: optionalMeasurementSchema("weight"),
    systolicBloodPressure: optionalMeasurementSchema("systolicBloodPressure"),
    diastolicBloodPressure: optionalMeasurementSchema("diastolicBloodPressure"),
    bloodSugar: optionalMeasurementSchema("bloodSugar"),
    bloodSugarUnit: z.literal(PATIENT_SELF_MEASUREMENT_BLOOD_SUGAR_UNIT).optional(),
    note: z
      .string({ error: NOTE_MAX_LENGTH_MESSAGE })
      .trim()
      .max(NOTE_MAX_LENGTH, NOTE_MAX_LENGTH_MESSAGE)
      .transform((value) => value || null)
      .nullable(),
  })
  .strict()
  .superRefine((value, context) => {
    if ([value.weight, value.systolicBloodPressure, value.diastolicBloodPressure, value.bloodSugar].every((item) => item === null)) {
      addFormIssue(context, AT_LEAST_ONE_VALUE_MESSAGE);
    }
  })
  .refine(
    (value) => value.bloodSugar === null || value.bloodSugarUnit === PATIENT_SELF_MEASUREMENT_BLOOD_SUGAR_UNIT,
    { message: "กรุณาระบุหน่วยน้ำตาลเป็น mg/dL", path: ["bloodSugarUnit"] },
  )
  .refine(
    (value) => isBloodPressureOrderValid(value.systolicBloodPressure, value.diastolicBloodPressure),
    { message: BLOOD_PRESSURE_ORDER_MESSAGE, path: ["systolicBloodPressure"] },
  );

export const patientSelfMeasurementIdSchema = z.string().uuid();

export const patientSelfMeasurementListSchema = z.object({
  cursor: z.string().min(1).max(PATIENT_SELF_MEASUREMENT_CURSOR_MAX_LENGTH).optional(),
}).strict();

export const patientSelfMeasurementCursorSchema = z.object({
  version: z.literal(1),
  scope: z.enum(["OWN", "CARE_TEAM"]),
  scopeId: z.string().uuid(),
  measurementId: z.string().uuid(),
  measuredAt: z.string().datetime({ offset: true }),
}).strict();

export type PatientSelfMeasurementCursor = z.infer<typeof patientSelfMeasurementCursorSchema>;
