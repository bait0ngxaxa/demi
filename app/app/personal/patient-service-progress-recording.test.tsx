// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { roundStepKey } from "@/modules/patient-program-rounds/domain/round-steps";
import { buildServiceProgress, type OwnServiceProgress } from "@/modules/patient-self/services/patient-service-progress-query-service";
import { progressRelationship } from "../../../tests/support/service-progress";

import { PatientServiceProgress } from "./patient-service-progress";

function ownService(): OwnServiceProgress {
  const record = progressRelationship();
  const { progress, recordingRound } = buildServiceProgress(record, null, { readOnly: false });
  return { ...progress, recordingRound, relationship: { relationshipId: record.id, hospitalName: record.hospital.name, hospitalCode: "T", hospitalNumber: null, hospitalStatus: "ACTIVE", careEndedAt: null } };
}

function render(service: OwnServiceProgress): HTMLElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<PatientServiceProgress service={service} />);
  return host;
}

const recordLinks = (host: HTMLElement): HTMLAnchorElement[] => [...host.querySelectorAll<HTMLAnchorElement>('a[href*="/steps/"]')];

describe("services hub recording placement", () => {
  it("links each self-recordable timeline step to its recording screen, which returns to the hub tab", () => {
    const service = ownService();
    const host = render(service);
    const keys = service.currentRound?.selfRecordableStepKeys ?? [];
    const steps = service.currentRound?.steps ?? [];
    const returnTo = encodeURIComponent(`/app/personal/care?tab=rounds&relationshipId=${service.relationshipId}`);

    expect(keys.length).toBeGreaterThan(0);
    expect(steps.filter((step) => !keys.includes(roundStepKey(step))).length).toBeGreaterThan(0);
    expect(recordLinks(host).map((link) => link.getAttribute("href"))).toEqual(
      keys.map((key) => `/app/personal/care/${service.relationshipId}/programs/${service.programId}/rounds/1/steps/${key}?returnTo=${returnTo}`),
    );
    expect(recordLinks(host).map((link) => link.textContent)).toEqual(
      keys.map((key) => `บันทึก · ${steps.find((step) => roundStepKey(step) === key)?.label}`),
    );
    expect(recordLinks(host).every((link) => link.classList.contains("min-h-11"))).toBe(true);
    expect(host.querySelector('form, details, input')).toBeNull();
  });

  it("renders no recording link without the patient's own recording round", () => {
    expect(recordLinks(render({ ...ownService(), recordingRound: null }))).toEqual([]);
  });
});
