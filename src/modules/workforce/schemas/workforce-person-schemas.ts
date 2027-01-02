import { Profession } from "@prisma/client";
import { z } from "zod";

import { thaiNationalIdSchema } from "@/modules/identity/schemas/identity-schemas";
import { familyNameSchema, givenNameSchema } from "@/shared/forms/person-name-schema";

// The browser loads this file. Never import a password schema here: it would bring the common-password list along.

export const WORKFORCE_CONTACT_PHONE_MISSING_MESSAGE = "กรุณากรอกเบอร์ติดต่อ";
export const PROFESSION_MISSING_MESSAGE = "กรุณาเลือกวิชาชีพที่กำหนด";

// Validate raw characters before removing separators (hospital-contact guard style).
// An ASCII allowlist also rejects controls, invisible characters and unpaired surrogates.
export const workforceContactPhoneSchema = z.string({ error: WORKFORCE_CONTACT_PHONE_MISSING_MESSAGE })
  .min(1, WORKFORCE_CONTACT_PHONE_MISSING_MESSAGE)
  .max(32, "เบอร์ติดต่อยาวเกินกำหนด")
  .regex(/^[0-9 -]+$/u, "เบอร์ติดต่อใช้ได้เฉพาะตัวเลข เว้นวรรค และขีด")
  .transform((value) => value.replace(/[ -]/gu, ""))
  .pipe(z.string().regex(/^(?:0[689][0-9]{8}|0[2-57][0-9]{7})$/u, "กรุณากรอกเบอร์มือถือไทย 10 หลัก หรือเบอร์โทรศัพท์พื้นฐาน 9 หลัก"));

export const workforceTargetHospitalIdSchema = z.uuid();

export const hospitalMemberProvisionSchema = z
  .object({
    nationalId: thaiNationalIdSchema,
    contactPhone: workforceContactPhoneSchema,
    givenName: givenNameSchema,
    familyName: familyNameSchema,
    targetHospitalId: workforceTargetHospitalIdSchema,
    profession: z.nativeEnum(Profession, PROFESSION_MISSING_MESSAGE),
  })
  .strict();

export const osmProvisionSchema = z
  .object({
    nationalId: thaiNationalIdSchema,
    contactPhone: workforceContactPhoneSchema,
    givenName: givenNameSchema,
    familyName: familyNameSchema,
    targetHospitalId: workforceTargetHospitalIdSchema,
  })
  .strict();

/** The fields of one person, in screen order. */
export const WORKFORCE_PERSON_FIELDS = ["nationalId", "givenName", "familyName", "contactPhone", "profession"] as const;

export type HospitalMemberProvisionInput = z.infer<typeof hospitalMemberProvisionSchema>;
export type OsmProvisionInput = z.infer<typeof osmProvisionSchema>;
