import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { buildServiceProgress, type ServiceProgress } from "../services/patient-service-progress-query-service";
import { progressPatient, progressRelationship } from "../../../../tests/support/service-progress";
import { ServiceProgressCard } from "./service-progress-card";

/** A read-only progress with all three item lists filled, past rounds and a next appointment. */
function readOnlyProgress(): ServiceProgress {
  const record = progressRelationship();
  record.programs[0].serviceOneConfidences = [{ roundNumber: 1, recordedAt: new Date("2026-11-01T03:00:00.000Z"), recordedByUser: progressPatient, score: 8, improvementPlan: null }];
  const { progress } = buildServiceProgress(record, { scheduledAt: new Date("2026-11-20T03:00:00.000Z") }, { readOnly: true });
  return {
    ...progress,
    rounds: [
      { number: 1, state: "COMPLETED", completedAt: new Date("2026-11-03T03:00:00.000Z") },
      { number: 2, state: "CURRENT", completedAt: null },
      { number: 3, state: "LOCKED", completedAt: null },
    ],
  };
}

describe("ServiceProgressCard read-only (staff/caregiver) output", () => {
  // M4b-1: the mobile patient restyle is gated on `renderRecording`; without it the markup must not change.
  it("renders the same markup as before the patient mobile restyle", () => {
    const progress = readOnlyProgress();
    expect(progress.currentRound?.done.length).toBeGreaterThan(0);
    expect(renderToStaticMarkup(<ServiceProgressCard progress={progress} />)).toMatchSnapshot();
  });
});
