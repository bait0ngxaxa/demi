import { z } from "zod";

import { firstSchemaError } from "@/shared/forms/field-errors";

const optionalPersonName = z.string().trim().min(1).max(120).optional();

export const THAI_NATIONAL_IDENTITY_NAMESPACE = "thai-national-id";
export const TEST_NATIONAL_ID_ENVIRONMENT_VARIABLE = "DEMI_ALLOW_TEST_NATIONAL_IDS";

/** One message for each reason. They describe the number only, never whether a person or an account exists. */
export const THAI_NATIONAL_ID_MESSAGES = {
  missing: "กรุณากรอกเลขบัตรประชาชน",
  length: "เลขบัตรประชาชนต้องเป็นตัวเลข 13 หลัก",
  category: "เลขบัตรประชาชนต้องขึ้นต้นด้วยเลข 1–8",
  checkDigit: "เลขบัตรประชาชนไม่ถูกต้อง กรุณาตรวจทานทีละหลัก",
} as const;

export type IdentityEnvironment = {
  allowTestNationalIds?: string;
};

function readRuntimeIdentityEnvironment(): IdentityEnvironment {
  if (typeof window !== "undefined") {
    return {};
  }

  return {
    allowTestNationalIds: process.env[TEST_NATIONAL_ID_ENVIRONMENT_VARIABLE],
  };
}

export function isTestNationalIdBypassEnabled(
  environment?: IdentityEnvironment,
): boolean {
  const configuration = environment ?? readRuntimeIdentityEnvironment();
  return configuration.allowTestNationalIds === "true";
}

function hasValidThaiNationalIdChecksum(nationalId: string): boolean {
  const digits = Array.from(nationalId, Number);
  const weightedSum = digits
    .slice(0, 12)
    .reduce((sum, digit, index) => sum + digit * (13 - index), 0);
  const expectedCheckDigit = (11 - (weightedSum % 11)) % 10;

  return digits[12] === expectedCheckDigit;
}

/** The first issue is the reason to show: every check runs, so one value can have several. */
export const thaiNationalIdFormatSchema = z
  .string(THAI_NATIONAL_ID_MESSAGES.missing)
  .max(32, THAI_NATIONAL_ID_MESSAGES.length)
  .transform((value) => value.trim())
  .pipe(
    z
      .string()
      .min(1, THAI_NATIONAL_ID_MESSAGES.missing)
      .regex(/^\d{13}$/, THAI_NATIONAL_ID_MESSAGES.length)
      .refine(
        (nationalId) => /^[1-8]/.test(nationalId),
        THAI_NATIONAL_ID_MESSAGES.category,
      ),
  );

export function createThaiNationalIdSchema(
  environment?: IdentityEnvironment,
): z.ZodType<string> {
  return thaiNationalIdFormatSchema.refine(
    (nationalId) =>
      isTestNationalIdBypassEnabled(environment) ||
      hasValidThaiNationalIdChecksum(nationalId),
    THAI_NATIONAL_ID_MESSAGES.checkDigit,
  );
}

export const thaiNationalIdSchema = createThaiNationalIdSchema();

/** For the browser: the format only, because the browser cannot know whether the check digit is enforced. */
export function thaiNationalIdFormatError(value: unknown): string | null {
  return firstSchemaError(thaiNationalIdFormatSchema, value);
}

/** For the server: the format and the check digit. */
export function thaiNationalIdError(value: unknown): string | null {
  return firstSchemaError(thaiNationalIdSchema, value);
}

export const identityReferenceSchema = z
  .object({
    namespace: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9][a-z0-9._-]{0,63}$/, "Identity namespace is invalid"),
    value: z.string().trim().min(1).max(256),
  })
  .strict();

export const createPersonInputSchema = z
  .object({
    identity: identityReferenceSchema,
    givenName: optionalPersonName,
    familyName: optionalPersonName,
  })
  .strict();

export type IdentityReference = z.infer<typeof identityReferenceSchema>;
export type CreatePersonInput = z.infer<typeof createPersonInputSchema>;
