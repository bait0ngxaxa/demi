import { describe, expect, it } from "vitest";

import { ConfirmationRequiredError, toNeedsConfirmationState, ValidationError } from "../errors/application-error";
import { confirmedWarningsMetadata, confirmWarningsInput, confirmWarningsSchema } from "./save-warning";

function form(...values: string[]): FormData {
  const formData = new FormData();
  for (const value of values) formData.append("confirmWarnings", value);
  return formData;
}

describe("confirmation of save warnings", () => {
  it("reads only one exact true from a form", () => {
    expect(confirmWarningsInput(form())).toEqual({});
    expect(confirmWarningsInput(form("true"))).toEqual({ confirmWarnings: true });
    for (const values of [["false"], ["1"], [""], ["true", "true"]]) {
      expect(confirmWarningsSchema.safeParse(confirmWarningsInput(form(...values)).confirmWarnings).success).toBe(false);
    }
  });

  it("is an ordinary validation error for a caller that does not know it", () => {
    const warnings = [{ code: "OLDER_THAN_30_DAYS" as const, daysAgo: 31 }];
    const error = new ConfirmationRequiredError(warnings);

    expect(error).toBeInstanceOf(ValidationError);
    expect(error.code).toBe("VALIDATION");
    expect(toNeedsConfirmationState(error)).toEqual({ status: "NEEDS_CONFIRMATION", warnings });
    expect(toNeedsConfirmationState(new ValidationError())).toBeNull();
  });

  it("audits each confirmed code once and nothing else", () => {
    expect(confirmedWarningsMetadata([])).toEqual({});
    expect(confirmedWarningsMetadata([
      { code: "BEFORE_PREVIOUS_ROUND", serviceDate: "2025-12-25", previousServiceDate: "2026-12-10", previousRoundNumber: 2 },
      { code: "OLDER_THAN_30_DAYS", daysAgo: 365 },
      { code: "OLDER_THAN_30_DAYS", daysAgo: 365 },
    ])).toEqual({ confirmedWarnings: "BEFORE_PREVIOUS_ROUND,OLDER_THAN_30_DAYS" });
  });
});
