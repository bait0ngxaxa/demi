import { z } from "zod";

import { patientBaselineDateOnlySchema } from "@/modules/patient-baseline/schemas/patient-baseline-schemas";
import {
  identityReferenceSchema,
  thaiNationalIdSchema,
} from "@/modules/identity/schemas/identity-schemas";
import { familyNameSchema, givenNameSchema } from "@/shared/forms/person-name-schema";

import { PATIENT_IMPORT_CONTRACT_VERSION } from "../import/patient-import-contract";

export const PATIENT_HOSPITAL_NUMBER_MAX_LENGTH = 64;

const optionalHospitalNumberSchema = z.preprocess(
  (value: unknown) => {
    if (typeof value !== "string") {
      return value;
    }

    const normalized = value.trim();
    return normalized || undefined;
  },
  z.string().max(PATIENT_HOSPITAL_NUMBER_MAX_LENGTH).optional(),
);

export const patientProvisionInputSchema = z
  .object({
    identity: identityReferenceSchema,
    givenName: givenNameSchema,
    familyName: familyNameSchema,
    targetHospitalId: z.uuid(),
    hospitalNumber: optionalHospitalNumberSchema,
  })
  .strict();

export const patientProvisionFormSchema = z
  .object({
    nationalId: thaiNationalIdSchema,
    givenName: givenNameSchema,
    familyName: familyNameSchema,
    targetHospitalId: z.uuid(),
    hospitalNumber: optionalHospitalNumberSchema,
  })
  .strict();

export const patientProvisionScopeSchema = z
  .object({ targetHospitalId: z.uuid() })
  .strict();

export const patientImportFileSchema = z
  .object({ targetHospitalId: z.uuid() })
  .strict();

export const patientImportEffectiveDateSchema = patientBaselineDateOnlySchema;

const sha256HexSchema = z.string().regex(/^[a-f0-9]{64}$/u);

export const EXCEL_MAX_ROW_NUMBER = 1_048_576 as const;

export const patientImportSourceRowNumberSchema = z
  .number()
  .int()
  .min(1)
  .max(EXCEL_MAX_ROW_NUMBER);

export const patientImportConfirmSchema = z
  .object({
    targetHospitalId: z.uuid(),
    previewTargetHospitalId: z.uuid(),
    fileFingerprint: sha256HexSchema,
    previewBinding: sha256HexSchema,
    effectiveDate: patientBaselineDateOnlySchema.optional(),
    importContractVersion: z.literal(PATIENT_IMPORT_CONTRACT_VERSION),
  })
  .strict();

/** Failed-rows export: the confirm binding plus the rows that failed while committing. */
export const patientImportFailedRowsSchema = patientImportConfirmSchema
  .extend({
    failedRowNumbers: z
      .array(patientImportSourceRowNumberSchema)
      .max(500)
      .default([]),
  })
  .strict();

export type ProvisionPatientInput = z.infer<typeof patientProvisionInputSchema>;
export type PatientImportFailedRowsInput = z.infer<typeof patientImportFailedRowsSchema>;
