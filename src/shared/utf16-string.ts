import { z } from "zod";

// Zod and PostgreSQL varchar(n) count code points. Only exercise, meal and medication text uses UTF-16 to match HTML maxLength. Thai (BMP) counts equally, non-BMP emoji differ.
export function utf16String(maximum: number): z.ZodString {
  return z.string().superRefine((value, context) => {
    if (value.length > maximum) {
      context.addIssue({ code: "too_big", origin: "string", maximum, inclusive: true });
    }
  });
}
