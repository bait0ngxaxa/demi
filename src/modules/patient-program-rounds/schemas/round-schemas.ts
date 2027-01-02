import { z } from "zod";

import { patientProgramIdSchema } from "@/modules/patient-program/schemas/patient-program-schemas";
import {
  clinicalMeasurementSchema,
  refineBloodPressureOrder,
  type ClinicalMeasurementKind,
} from "@/shared/clinical/clinical-value-limits";
import { oneDecimalPercentSchema } from "@/shared/clinical/cvd-risk-score";
import { addFormIssue, AT_LEAST_ONE_VALUE_MESSAGE, textMaxLengthMessage } from "@/shared/forms/field-errors";
import { confirmWarningsSchema } from "@/shared/save-warnings/save-warning";
import { serviceDateSchema } from "@/shared/time/service-date";

import { MAX_PROGRAM_ROUNDS, REVIEWABLE_TOOL_CODES } from "../domain/round-catalog";

export const ROUND_PREFERRED_NAME_MAX_LENGTH = 100;
export const ROUND_OCCUPATION_MAX_LENGTH = 200;
export const ROUND_SKIP_NOTE_MAX_LENGTH = 500;

export const roundSubmissionNonceSchema = z.string().uuid();
// ADR-0022: any round 1-12; a write also needs the round opened (round-sequencing).
export const roundNumberSchema = z.number().int().min(1).max(MAX_PROGRAM_ROUNDS);
export const roundVitalsRoundNumberSchema = roundNumberSchema;

function optionalMeasurementSchema(kind: ClinicalMeasurementKind) {
  return clinicalMeasurementSchema(kind).nullable().optional();
}

/** Trimmed optional text; blank becomes null. */
function optionalTrimmedText(maxLength: number, label: string) {
  const message = textMaxLengthMessage(label, maxLength);

  return z
    .string({ error: message })
    .trim()
    .max(maxLength, message)
    .nullable()
    .optional()
    .transform((value) => value?.trim() || null);
}

const vitalsMeasurementFieldNames = [
  "weight",
  "heightCm",
  "waistCircumference",
  "systolicBloodPressure",
  "diastolicBloodPressure",
  "bloodSugar",
] as const;

/** The fields of the vitals form a user can see; every other posted field is built by the form. */
export const ROUND_VITALS_VISIBLE_FIELDS = [
  "serviceDate",
  ...vitalsMeasurementFieldNames,
  "preferredName",
  "occupation",
] as const;
export type RoundVitalsVisibleField = (typeof ROUND_VITALS_VISIBLE_FIELDS)[number];

/**
 * SR-D12: round 1 also captures the preferred name and, when still empty, the occupation of the
 * hospital profile. `profileVersion` is the optimistic concurrency token (null = no profile row yet).
 */
const roundProfileFieldsSchema = z.object({
  preferredName: optionalTrimmedText(ROUND_PREFERRED_NAME_MAX_LENGTH, "ชื่อที่อยากให้เรียก"),
  occupation: optionalTrimmedText(ROUND_OCCUPATION_MAX_LENGTH, "อาชีพ"),
  profileVersion: z.number().int().positive().nullable().optional(),
});

export const roundVitalsRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundVitalsRoundNumberSchema,
    submissionNonce: roundSubmissionNonceSchema,
    serviceDate: serviceDateSchema,
    confirmWarnings: confirmWarningsSchema,
    weight: optionalMeasurementSchema("weight"),
    heightCm: optionalMeasurementSchema("height"),
    waistCircumference: optionalMeasurementSchema("waistCircumference"),
    systolicBloodPressure: optionalMeasurementSchema("systolicBloodPressure"),
    diastolicBloodPressure: optionalMeasurementSchema("diastolicBloodPressure"),
    bloodSugar: optionalMeasurementSchema("bloodSugar"),
  })
  .merge(roundProfileFieldsSchema)
  .strict()
  .superRefine((input, context) => {
    if (!vitalsMeasurementFieldNames.some((fieldName) => input[fieldName] != null)) {
      addFormIssue(context, AT_LEAST_ONE_VALUE_MESSAGE);
    }

    // No other round shows these fields, so this is a malformed request and not a user mistake.
    if (input.roundNumber !== 1 && (input.preferredName || input.occupation)) {
      context.addIssue({
        code: "custom",
        message: "Profile fields are captured in round 1 only",
        path: ["roundNumber"],
      });
    }

    refineBloodPressureOrder(
      input.systolicBloodPressure,
      input.diastolicBloodPressure,
      context,
      "systolicBloodPressure",
    );
  });

export type RoundVitalsRequest = z.output<typeof roundVitalsRequestSchema>;

/** The "รู้จักตัวฉันเอง" step of round 1. */
export const roundProfileRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundNumberSchema,
    submissionNonce: roundSubmissionNonceSchema.optional(),
  })
  .merge(roundProfileFieldsSchema)
  .strict()
  .superRefine((input, context) => {
    if (!input.preferredName) {
      context.addIssue({ code: "custom", message: "The preferred name is required", path: ["preferredName"] });
    }
  });

export type RoundProfileRequest = z.output<typeof roundProfileRequestSchema>;

export const roundReviewToolCodeSchema = z.enum(REVIEWABLE_TOOL_CODES);

export const roundReviewRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundNumberSchema,
    toolCode: roundReviewToolCodeSchema,
    submissionNonce: roundSubmissionNonceSchema,
  })
  .strict();

export type RoundReviewRequest = z.output<typeof roundReviewRequestSchema>;

// ADR-0022 (FR-1b): a skip names its plan item; CUSTOM items share a step code.
export const roundPlanItemIdSchema = z.string().uuid();

export const roundSkipReasonSchema = z.enum([
  "PATIENT_DECLINED",
  "PATIENT_UNABLE",
  "EQUIPMENT_UNAVAILABLE",
  "OTHER",
]);

/** SR-D3: a reason is required; OTHER also needs a note (≤ 500 characters). */
export const roundStepSkipRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundNumberSchema,
    planItemId: roundPlanItemIdSchema,
    reasonCode: roundSkipReasonSchema,
    note: optionalTrimmedText(ROUND_SKIP_NOTE_MAX_LENGTH, "รายละเอียด"),
  })
  .strict()
  .superRefine((input, context) => {
    if (input.reasonCode === "OTHER" && !input.note) {
      context.addIssue({ code: "custom", message: "A note is required for OTHER", path: ["note"] });
    }
  });

export type RoundStepSkipRequest = z.output<typeof roundStepSkipRequestSchema>;

export const roundStepUnskipRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundNumberSchema,
    planItemId: roundPlanItemIdSchema,
  })
  .strict();

export type RoundStepUnskipRequest = z.output<typeof roundStepUnskipRequestSchema>;

export const roundCompletionRequestSchema = z
  .object({
    patientProgramId: patientProgramIdSchema,
    roundNumber: roundNumberSchema,
    submissionNonce: roundSubmissionNonceSchema,
  })
  .strict();

export type RoundCompletionRequest = z.output<typeof roundCompletionRequestSchema>;

/** AS-1: the staff-entered Achieve score of an opened round, % 0-100 with one decimal; null clears it. */
export const roundAchieveScoreRequestSchema = roundCompletionRequestSchema
  .extend({ score: oneDecimalPercentSchema.nullable() })
  .strict();

export type RoundAchieveScoreRequest = z.output<typeof roundAchieveScoreRequestSchema>;
