import { z } from "zod";

import { userOwnedPasswordSchema } from "@/modules/auth/schemas/password-schema";
import { thaiNationalIdError, thaiNationalIdSchema } from "@/modules/identity/schemas/identity-schemas";
import {
  accountCreationConsentsSchema,
  legalAcceptanceInputSchema,
  legalChannelSchema,
} from "@/modules/legal/schemas/legal-schemas";
import { textMaxLengthMessage } from "@/shared/forms/field-errors";

import { PATIENT_ACTIVATION_HOSPITAL_NUMBER_MAX_LENGTH, PATIENT_ACTIVATION_NAME_MAX_LENGTH } from "./patient-activation-limits";

export const patientActivationTokenSchema = z.string().trim().min(1).max(256);

export const patientActivationRequestSchema = z
  .object({
    userId: z.uuid().optional(),
    targetHospitalId: z.uuid().optional(),
    reissue: z.boolean(),
  })
  .strict()
  .superRefine((input, context) => {
    if (input.userId === undefined) {
      context.addIssue({
        code: "custom",
        path: ["userId"],
        message: "Patient account is required",
      });
    }

    if (input.targetHospitalId === undefined) {
      context.addIssue({
        code: "custom",
        path: ["targetHospitalId"],
        message: "Hospital is required",
      });
    }
  });

export const patientActivationLookupTypeSchema = z.enum([
  "NAME",
  "NATIONAL_ID",
  "HOSPITAL_NUMBER",
]);

function lookupValueError(lookupType: z.infer<typeof patientActivationLookupTypeSchema>, value: string): string | null {
  switch (lookupType) {
    case "NATIONAL_ID":
      return thaiNationalIdError(value);
    case "HOSPITAL_NUMBER":
      if (value === "") return "กรุณากรอก HN ของผู้ป่วย";
      return value.length > PATIENT_ACTIVATION_HOSPITAL_NUMBER_MAX_LENGTH ? "HN ยาวเกินจำนวนที่รองรับ" : null;
    case "NAME":
      if (value === "") return "กรุณากรอกชื่อผู้ป่วย";
      return value.length > PATIENT_ACTIVATION_NAME_MAX_LENGTH
        ? textMaxLengthMessage("ชื่อผู้ป่วย", PATIENT_ACTIVATION_NAME_MAX_LENGTH)
        : null;
  }
}

export const patientActivationLookupSchema = z
  .object({
    targetHospitalId: z.uuid(),
    lookupType: patientActivationLookupTypeSchema,
    value: z.string().trim(),
  })
  .strict()
  .superRefine((input, context) => {
    const message = lookupValueError(input.lookupType, input.value);

    if (message !== null) {
      context.addIssue({ code: "custom", path: ["value"], message });
    }
  });

export const patientActivationRelationshipLookupSchema = z.object({
  targetHospitalId: z.uuid(),
  patientHospitalRelationshipId: z.uuid(),
}).strict();

export const patientActivationCompletionSchema = z
  .object({
    nationalId: thaiNationalIdSchema.optional(),
    password: userOwnedPasswordSchema,
    passwordConfirmation: userOwnedPasswordSchema,
    /** LG-D4: required Terms + Privacy acceptance of the current versions. */
    acceptLegal: legalAcceptanceInputSchema,
    /** LG-D4/LG-D6: optional consents of this PATIENT step; an unchecked consent is absent. */
    consents: accountCreationConsentsSchema.optional(),
    /** Set by the server transport from the request, never taken from the client body. */
    channel: legalChannelSchema,
  })
  .strict()
  .superRefine((input, context) => {
    if (input.password !== input.passwordConfirmation) {
      context.addIssue({
        code: "custom",
        path: ["passwordConfirmation"],
        message: "รหัสผ่านและการยืนยันรหัสผ่านไม่ตรงกัน",
      });
    }
  });

export type PatientActivationRequestInput = z.infer<typeof patientActivationRequestSchema>;
export type PatientActivationLookupInput = z.infer<typeof patientActivationLookupSchema>;
export type PatientActivationRelationshipLookupInput = z.infer<typeof patientActivationRelationshipLookupSchema>;
export type PatientActivationCompletionInput = z.infer<
  typeof patientActivationCompletionSchema
>;
