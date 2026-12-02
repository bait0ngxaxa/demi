import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { RoundStepState } from "@/modules/patient-program-rounds/domain/round-steps";
import type { ProgramRoundDetail } from "@/modules/patient-program-rounds/services/round-query-service";
import type { PatientSelfRelationshipContext } from "@/modules/patient-self/services/patient-self-query-service";

import { ServiceOneToolStep } from "../patients/[relationshipId]/programs/[programId]/service-one-workspace";
import { RoundProfileForm } from "../patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]/round-step-controls";
import { RoundVitalsForm } from "../patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]/round-vitals-form";
import { PatientRoundRecording } from "./patient-round-recording";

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

describe("M5-3 (R4): the services hub never pins a round form's submit", () => {
  it.each([
    ["ROUTINE", ServiceOneToolStep],
    ["VITALS", RoundVitalsForm],
    ["KNOW_SELF", RoundProfileForm],
  ] as const)("%s: composes the form in patientMode without stickySubmit", (code, component) => {
    const output = PatientRoundRecording({ round, step: step(code), relationship: {} as PatientSelfRelationshipContext });
    const form = descendants(output).find((element) => element.type === component);

    expect(form).toBeDefined();
    expect(form?.props.patientMode).toBe(true);
    expect(form?.props).not.toHaveProperty("stickySubmit");
  });
});
