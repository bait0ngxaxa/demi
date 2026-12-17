import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { RoundStepState } from "@/modules/patient-program-rounds/domain/round-steps";
import type { ProgramRoundDetail } from "@/modules/patient-program-rounds/services/round-query-service";
import type { PatientSelfRelationshipContext } from "@/modules/patient-self/services/patient-self-query-service";

import { ServiceOneToolStep } from "../patients/[relationshipId]/programs/[programId]/service-one-workspace";
import { RoundProfileForm } from "../patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]/round-step-controls";
import { RoundVitalsForm } from "../patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]/round-vitals-form";
import { PatientRoundStepForm } from "./patient-round-step-form";

function descendants(node: ReactNode): ReactElement<Record<string, unknown>>[] {
  return Children.toArray(node).flatMap((child) => {
    if (!isValidElement<Record<string, unknown> & { children?: ReactNode }>(child)) return [];
    return [child, ...descendants(child.props.children)];
  });
}

const round = {
  canSelfRecord: true,
  staffRecordedSteps: [],
  patientHospitalRelationshipId: "11111111-1111-4111-8111-111111111111",
  patientProgramId: "22222222-2222-4222-8222-222222222222",
  roundNumber: 1,
  serviceOne: {},
  vitalsForm: { latestHeightCm: 160, heightEditable: true },
  patient: { occupation: null, preferredName: null, profileVersion: 1 },
} as unknown as ProgramRoundDetail;

function step(code: RoundStepState["code"]): RoundStepState {
  return { code, planItemId: `plan-${code}`, status: "TODO", evidence: null } as unknown as RoundStepState;
}

describe("PatientRoundStepForm", () => {
  it.each([
    ["ROUTINE", ServiceOneToolStep],
    ["VITALS", RoundVitalsForm],
    ["KNOW_SELF", RoundProfileForm],
  ] as const)("%s: composes the form in patientMode with a pinned submit and the return path", (code, component) => {
    const output = PatientRoundStepForm({ round, step: step(code), relationship: {} as PatientSelfRelationshipContext, nextHref: "/return" });
    const form = descendants(output).find((element) => element.type === component);

    expect(form).toBeDefined();
    expect(form?.props.patientMode).toBe(true);
    expect(form?.props.stickySubmit).toBe(true);
    expect(form?.props.nextHref).toBe("/return");
  });

  it.each(["PAM", "PROMS", "CUSTOM"] as const)("%s: returns to the given path after a save", (code) => {
    const output = PatientRoundStepForm({ round, step: step(code), relationship: {} as PatientSelfRelationshipContext, nextHref: "/return" });
    expect(descendants(output).some((element) => element.props.nextHref === "/return")).toBe(true);
  });

  it("renders nothing for a step the patient cannot record", () => {
    for (const blocked of [step("HEALTHY_PLAN"), { ...step("PAM"), status: "DONE" as const }, { ...step("PAM"), planItemId: null }]) {
      expect(PatientRoundStepForm({ round, step: blocked, relationship: {} as PatientSelfRelationshipContext, nextHref: "/return" })).toBeNull();
    }
  });
});
