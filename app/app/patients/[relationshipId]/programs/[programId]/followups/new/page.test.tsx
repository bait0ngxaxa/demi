import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

const relationshipId = "11111111-1111-4111-8111-111111111111";
const programId = "22222222-2222-4222-8222-222222222222";

vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("next/navigation", () => ({ notFound: vi.fn(), redirect: vi.fn() }));
vi.mock("@/modules/auth/services/request-application-actor", () => ({ getRequestApplicationActor: async () => ({}) }));
vi.mock("@/modules/patient-program/services/patient-program-query-service", () => ({
  getPatientProgramDetail: async () => ({ programId }),
}));
vi.mock("@/modules/followups/services/followup-query-service", () => ({
  getFollowupCreateContextForProgram: async () => ({
    appointments: [], goalPlans: [], patient: {}, patientProgramId: programId, latestHeightCm: null,
    selectedAppointmentId: null, selectedGoalPlanId: null,
  }),
}));
vi.mock("@/modules/patient-program-rounds/services/round-query-service", () => ({
  getProgramRoundsOverview: async () => ({ rounds: [{ roundNumber: 7, state: "IN_PROGRESS" }] }),
}));
vi.mock("../../../../followups/new/followup-form", () => ({ FollowupForm: () => null }));

import NewProgramFollowupPage from "./page";

async function formReturnTo(returnTo: string): Promise<string | null> {
  const form = await NewProgramFollowupPage({
    params: Promise.resolve({ relationshipId, programId }),
    searchParams: Promise.resolve({ returnTo }),
  }) as ReactElement<{ scope: { returnTo: string | null } }>;
  return form.props.scope.returnTo;
}

describe("new Program follow-up page", () => {
  it("returns to the round page it was opened from, in an added round too", async () => {
    const round = `/app/patients/${relationshipId}/programs/${programId}/rounds/7?after=VITALS`;
    expect(await formReturnTo(round)).toBe(round);
    expect(await formReturnTo("https://evil.example/")).toBeNull();
  });
});
