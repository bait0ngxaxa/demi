import { expect, it } from "vitest";
import { captureDate, nextWeek } from "./recorder.mjs";
import { registry, register } from "./registry.mjs";

it("keeps calendar values separate and rejects changes, missing and impossible days", () => {
  const observed = {};
  captureDate(observed, "serviceDate", "2026-12-16");
  captureDate(observed, "targetDate", "2026-12-23");
  captureDate(observed, "schedule", "2026-12-23T10:30");
  expect(observed).toEqual({ serviceDate: "2026-12-16", targetDate: "2026-12-23", schedule: "2026-12-23T10:30" });
  for (const value of ["2026-12-17", "", undefined, "2026-02-29", "16/12/2026"]) {
    expect(() => captureDate(observed, "serviceDate", value)).toThrow();
  }
  expect(() => captureDate({}, "assessmentDate", "2026-02-29")).toThrow();
  expect(nextWeek(Date.parse("2026-12-24T17:00:00Z"))).toBe("2027-01-01T10:30");
});

it("declares both vital signs captures independently of label wording", () => {
  for (const id of ["osm-round-vitals-save", "hospital-staff-round-vitals-save"]) {
    const scenario = registry().get(id);
    const step = scenario.steps.find(s => s.capture === "serviceDate");
    expect(step.target.role).toBe("label");
    const variant = capture => ({ ...scenario, steps: scenario.steps.map(s => s === step ?
      { ...s, capture, target: { ...s.target, name: "วันให้บริการ" } } : s) });
    expect(register([variant("serviceDate")]).has(id)).toBe(true);
    expect(() => register([variant("unknown")])).toThrow();
  }
});
