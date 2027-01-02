import { z } from "zod";

import { textMaxLengthMessage } from "./field-errors";

export const PERSON_NAME_MAX_LENGTH = 120;

export const GIVEN_NAME_MISSING_MESSAGE = "กรุณากรอกชื่อ";
export const FAMILY_NAME_MISSING_MESSAGE = "กรุณากรอกนามสกุล";

function personNameSchema(label: string, missing: string): z.ZodString {
  return z.string(missing).trim().min(1, missing).max(PERSON_NAME_MAX_LENGTH, textMaxLengthMessage(label, PERSON_NAME_MAX_LENGTH));
}

export const givenNameSchema = personNameSchema("ชื่อ", GIVEN_NAME_MISSING_MESSAGE);
export const familyNameSchema = personNameSchema("นามสกุล", FAMILY_NAME_MISSING_MESSAGE);
