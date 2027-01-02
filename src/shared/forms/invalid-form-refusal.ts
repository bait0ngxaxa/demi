import "server-only";

import type { z } from "zod";

import {
  FIELD_ERRORS_MESSAGE,
  MALFORMED_FORM_MESSAGE,
  summarizeFormIssues,
  type InvalidInputRefusal,
} from "./field-errors";

export const MALFORMED_FORM_EVENT = "demi.malformed_form";

/**
 * Logs a request the form built wrong. Only the action scope and the code and schema path of each issue are logged:
 * never a submitted value, an issue message or the name of an unknown field.
 */
function reportMalformedForm(scope: string, issues: readonly z.core.$ZodIssue[]): void {
  try {
    console.error(MALFORMED_FORM_EVENT, {
      scope,
      issues: issues.map(({ code, path }) => ({ code, path: path.map(String).join(".") })),
    });
  } catch {
    // Logging must never change the answer to the user.
  }
}

/** The answer to a form its request schema refused: each wrong field, else the rule across fields, else a system error. */
export function toInvalidFormRefusal<Field extends string>(
  scope: string,
  error: z.ZodError,
  visibleFields: readonly Field[],
): InvalidInputRefusal<Field> {
  const { fieldErrors, formError, malformed } = summarizeFormIssues(error.issues, visibleFields);

  if (malformed.length > 0) {
    reportMalformedForm(scope, malformed);
  }

  if (Object.keys(fieldErrors).length > 0) {
    return { code: "INVALID_INPUT", message: FIELD_ERRORS_MESSAGE, fieldErrors };
  }

  return { code: "INVALID_INPUT", message: formError ?? MALFORMED_FORM_MESSAGE };
}
