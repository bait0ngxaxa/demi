import { describe, expect, it } from "vitest";

import { HOSPITAL_REPORT_UNAVAILABLE_FIELDS } from "./hospital-report-projection";

describe("Hospital report coverage registry", () => {
  it("records the DM / Pre-DM header counts as source-backed by the current classification (C-D1, C-D2)", () => {
    const entry = HOSPITAL_REPORT_UNAVAILABLE_FIELDS.patientClassificationCounts;
    expect(entry.coverage).toBe("SOURCE_BACKED_APPROVED_C_D1");
    expect(entry.source).toContain("PatientClassification.classification");
    expect(entry.source).toContain("DIABETES = เบาหวาน (DM)");
    expect(entry.source).toContain("RISK = กลุ่มเสี่ยง (Pre-DM)");
    expect(entry.limitation).toContain("not PatientClassificationHistory");
  });

  it("has no field left without an approved derivation", () => {
    for (const [field, { coverage }] of Object.entries(HOSPITAL_REPORT_UNAVAILABLE_FIELDS)) {
      expect(coverage, field).not.toMatch(/UNAPPROVED|UNAVAILABLE/u);
    }
  });
});
