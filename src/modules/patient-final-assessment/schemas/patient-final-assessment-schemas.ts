import { z } from "zod";

import {
  patientProgramIdSchema,
  patientProgramRelationshipIdSchema,
} from "@/modules/patient-program/schemas/patient-program-schemas";
import {
  clinicalMeasurementSchema,
  refineBloodPressureOrder,
  type ClinicalMeasurementKind,
} from "@/shared/clinical/clinical-value-limits";
import { cvdRiskScoreSchema } from "@/shared/clinical/cvd-risk-score";
import { addFormIssue } from "@/shared/forms/field-errors";
import { confirmWarningsSchema } from "@/shared/save-warnings/save-warning";
import { serviceDateSchema } from "@/shared/time/service-date";

function optionalMeasurementSchema(kind: ClinicalMeasurementKind) {
  return clinicalMeasurementSchema(kind).nullable().optional();
}

const measurementFieldNames = [
  "weight",
  "waistCircumference",
  "systolicBloodPressure",
  "diastolicBloodPressure",
  "bloodSugar",
] as const;

/** Names what counts, because the form also shows HbA1c and the CVD risk score. */
export const FINAL_ASSESSMENT_AT_LEAST_ONE_MESSAGE =
  "กรอกน้ำหนัก รอบเอว ความดัน หรือน้ำตาลอย่างน้อย 1 รายการ (HbA1c และ CVD risk score ไม่นับ)";

/** The fields a user can see; every other posted field is built by the form. */
export const FINAL_ASSESSMENT_VISIBLE_FIELDS = [
  "serviceDate",
  ...measurementFieldNames,
  "hba1c",
  "cvdRiskScore",
] as const;
export type FinalAssessmentVisibleField = (typeof FINAL_ASSESSMENT_VISIBLE_FIELDS)[number];

export const patientFinalAssessmentCreateRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    patientHospitalRelationshipId: patientProgramRelationshipIdSchema,
    serviceDate: serviceDateSchema,
    confirmWarnings: confirmWarningsSchema,
    weight: optionalMeasurementSchema("weight"),
    waistCircumference: optionalMeasurementSchema("waistCircumference"),
    systolicBloodPressure: optionalMeasurementSchema("systolicBloodPressure"),
    diastolicBloodPressure: optionalMeasurementSchema("diastolicBloodPressure"),
    bloodSugar: optionalMeasurementSchema("bloodSugar"),
    // After HbA1c, for the report's After column; optional and not counted as a standalone measurement.
    hba1c: optionalMeasurementSchema("hba1c"),
    // D7 After CVD risk score; optional and not counted as a standalone measurement.
    cvdRiskScore: cvdRiskScoreSchema,
  })
  .strict()
  .superRefine((input, context) => {
    const hasMeasurement = measurementFieldNames.some((fieldName) => input[fieldName] != null);

    if (!hasMeasurement) {
      addFormIssue(context, FINAL_ASSESSMENT_AT_LEAST_ONE_MESSAGE);
    }

    refineBloodPressureOrder(
      input.systolicBloodPressure,
      input.diastolicBloodPressure,
      context,
      "systolicBloodPressure",
    );
  });

export type PatientFinalAssessmentCreateRequest = z.output<
  typeof patientFinalAssessmentCreateRequestSchema
>;
