import { z } from "zod";

import { textMaxLengthMessage } from "@/shared/forms/field-errors";

export const CONTACT_EMAIL_VISIBLE_FIELDS = ["email"] as const;
export type ContactEmailVisibleField = (typeof CONTACT_EMAIL_VISIBLE_FIELDS)[number];
export const CONTACT_EMAIL_MAX_LENGTH = 320;
const CONTACT_EMAIL_FORMAT_MESSAGE = "อีเมลไม่ถูกต้อง ตัวอย่างที่ถูกคือ name@example.com หรือเว้นว่างหากไม่ต้องการระบุ";

export const contactEmailSchema = z.union([z.string().trim().max(CONTACT_EMAIL_MAX_LENGTH, textMaxLengthMessage("อีเมล", CONTACT_EMAIL_MAX_LENGTH)).email(CONTACT_EMAIL_FORMAT_MESSAGE), z.literal("")], CONTACT_EMAIL_FORMAT_MESSAGE).transform((value) => value || null);
export const updateContactEmailSchema = z.object({ email: contactEmailSchema, expectedVersion: z.number().int().min(0).max(2_147_483_646) }).strict();
