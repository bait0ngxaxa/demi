import { describe, expect, it } from "vitest";

import { patientProgramDisplayState } from "./patient-program-display-state";

const careEndedAt = new Date("2026-12-24T03:00:00.000Z");

describe("patientProgramDisplayState (ADR-0045)", () => {
  it.each([
    { status: "ACTIVE", careEndedAt: null, expected: "ACTIVE" },
    { status: "ACTIVE", careEndedAt, expected: "CARE_ENDED" },
    { status: "COMPLETED", careEndedAt: null, expected: "COMPLETED" },
    { status: "COMPLETED", careEndedAt, expected: "COMPLETED" },
  ] as const)("$status with careEndedAt $careEndedAt is $expected", ({ expected, ...program }) => {
    expect(patientProgramDisplayState(program)).toBe(expected);
  });
});
