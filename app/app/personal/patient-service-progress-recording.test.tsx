import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { roundStepKey } from "@/modules/patient-program-rounds/domain/round-steps";
import { buildServiceProgress, type OwnServiceProgress } from "@/modules/patient-self/services/patient-service-progress-query-service";
import { progressRelationship } from "../../../tests/support/service-progress";

const recording = vi.hoisted(() => ({ calls: [] as Array<{ stepKey: string; returnHref: string | undefined }> }));

vi.mock("./patient-round-recording", () => ({
  PatientRoundRecording: ({ step, returnHref }: { step: { code: string; planItemId: string | null }; returnHref?: string }) => {
    recording.calls.push({ stepKey: step.code === "CUSTOM" && step.planItemId ? step.planItemId : step.code, returnHref });
    return null;
  },
}));

import { PatientServiceProgress } from "./patient-service-progress";

function ownService(): OwnServiceProgress {
  const record = progressRelationship();
  const { progress, recordingRound } = buildServiceProgress(record, null, { readOnly: false });
  return { ...progress, recordingRound, relationship: { relationshipId: record.id, hospitalName: record.hospital.name, hospitalCode: "T", hospitalNumber: null, hospitalStatus: "ACTIVE", careEndedAt: null } };
}

describe("services hub recording placement", () => {
  beforeEach(() => {
    recording.calls = [];
  });

  it("composes the recording disclosure on each self-recordable timeline step and returns to the hub tab", () => {
    const service = ownService();
    renderToStaticMarkup(<PatientServiceProgress service={service} />);
    expect(recording.calls.map(({ stepKey }) => stepKey)).toEqual(service.currentRound?.selfRecordableStepKeys);
    expect(service.currentRound?.steps.filter((step) => !service.currentRound?.selfRecordableStepKeys.includes(roundStepKey(step))).length).toBeGreaterThan(0);
    for (const call of recording.calls) {
      expect(call.returnHref).toBe(`/app/personal/care?tab=rounds&relationshipId=${service.relationshipId}`);
    }
  });

  it("composes no recording without the patient's own recording round", () => {
    renderToStaticMarkup(<PatientServiceProgress service={{ ...ownService(), recordingRound: null }} />);
    expect(recording.calls).toEqual([]);
  });
});
