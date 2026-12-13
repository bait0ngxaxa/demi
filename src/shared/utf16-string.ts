import { z } from "zod";

// Zod 4.6 counts Unicode code points. DEMI text fields and HTML maxlength use UTF-16 units.
export function utf16String(maximum: number): z.ZodString {
  return z.string().superRefine((value, context) => {
    if (value.length > maximum) {
      context.addIssue({ code: "too_big", origin: "string", maximum, inclusive: true });
    }
  });
}
