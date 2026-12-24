import { Role, UserStatus, WorkforceActivationOperationState, WorkforceActivationPurpose } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  FIRST_ACTIVATION_SETTLEMENT_WINDOW_MS,
  firstActivationSettlesAt,
  isFirstActivationStuck,
  type FirstActivationState,
} from "./stuck-first-activation-policy";

const now = new Date("2026-12-24T05:00:00.000Z");
const ago = (ms: number): Date => new Date(now.getTime() - ms);
const settled = ago(FIRST_ACTIVATION_SETTLEMENT_WINDOW_MS);
const running = ago(FIRST_ACTIVATION_SETTLEMENT_WINDOW_MS - 1);

type Workforce = FirstActivationState["workforceActivations"][number];
type Patient = FirstActivationState["patientActivations"][number];

const workforce = (row: Partial<Workforce> = {}): Workforce => ({
  id: "w", purpose: WorkforceActivationPurpose.ACTIVATION, relationshipKind: "OSM", operationState: WorkforceActivationOperationState.CLAIMED,
  claimedAt: null, usedAt: null, revokedAt: null, reconciliationRequiredAt: null, createdAt: ago(3_600_000), hospital: null, ...row,
});
const patient = (row: Partial<Patient> = {}): Patient => ({
  id: "p", purpose: "ACTIVATION", hospitalId: "h", claimedAt: null, providerStartedAt: null, usedAt: null, revokedAt: null,
  reconciliationRequiredAt: null, createdAt: ago(3_600_000), hospital: { name: "ก" }, ...row,
});
const state = (input: Partial<FirstActivationState> = {}): FirstActivationState => ({
  id: "u", status: UserStatus.PROVISIONED, authSubject: null, updatedAt: now, roles: [], hospitalOnboardingApplications: [],
  accountRecoveries: [], linePasswordRecoveryCapabilities: [], workforceActivations: [], patientActivations: [], ...input,
});

describe("stuck first activation definition", () => {
  it.each<[string, Partial<FirstActivationState>, boolean]>([
    ["no activation", {}, false],
    ["an unused workforce link", { workforceActivations: [workforce()] }, false],
    ["a running workforce claim", { workforceActivations: [workforce({ claimedAt: running })] }, false],
    ["a workforce claim at the end of the window", { workforceActivations: [workforce({ claimedAt: settled })] }, true],
    ["a marked workforce claim inside the window", { workforceActivations: [workforce({ claimedAt: running, reconciliationRequiredAt: now })] }, true],
    ["a revoked workforce claim", { workforceActivations: [workforce({ claimedAt: settled, revokedAt: now })] }, true],
    ["a used workforce link", { workforceActivations: [workforce({ claimedAt: settled, usedAt: now })] }, false],
    ["a patient claim that never reached the provider", { patientActivations: [patient({ claimedAt: settled })] }, false],
    ["a patient claim that reached the provider", { patientActivations: [patient({ claimedAt: settled, providerStartedAt: settled })] }, true],
    ["a running patient claim", { patientActivations: [patient({ claimedAt: running, providerStartedAt: running })] }, false],
    ["a patient marker without a claim", { patientActivations: [patient({ reconciliationRequiredAt: running })] }, true],
    ["a mapped identity and an unused link", { authSubject: "s", patientActivations: [patient()] }, true],
    ["a mapped identity and a running claim", { authSubject: "s", patientActivations: [patient({ claimedAt: running, providerStartedAt: running })] }, false],
    ["a mapped identity and no activation (bootstrap)", { authSubject: "s" }, false],
    ["a mapped identity and only a reset", { authSubject: "s", workforceActivations: [workforce({ purpose: WorkforceActivationPurpose.RESET })] }, false],
  ])("%s", (_name, input, expected) => {
    expect(isFirstActivationStuck(state(input), now)).toBe(expected);
  });

  const stuck = { authSubject: "s", workforceActivations: [workforce({ claimedAt: settled })] };
  it.each<[string, Partial<FirstActivationState>]>([
    ["an ACTIVE account", { status: UserStatus.ACTIVE }],
    ["an ADMIN", { roles: [{ role: Role.ADMIN }] }],
    ["a Hospital onboarding applicant", { hospitalOnboardingApplications: [{ id: "a" }] }],
    ["an unresolved account recovery", { accountRecoveries: [{ id: "r" }] }],
    ["an unresolved LINE recovery", { linePasswordRecoveryCapabilities: [{ id: "l" }] }],
    ["an unresolved reset", { workforceActivations: [...stuck.workforceActivations, workforce({ id: "r", purpose: WorkforceActivationPurpose.RESET, claimedAt: settled })] }],
  ])("never includes %s", (_name, input) => {
    expect(isFirstActivationStuck(state(stuck), now)).toBe(true);
    expect(isFirstActivationStuck(state({ ...stuck, ...input }), now)).toBe(false);
  });

  it("settles one window after the newest claim, or after the marker when no claim is left", () => {
    expect(firstActivationSettlesAt(state({ workforceActivations: [workforce({ claimedAt: settled })] }), now)).toBeNull();
    expect(firstActivationSettlesAt(state({
      workforceActivations: [workforce({ claimedAt: settled })],
      patientActivations: [patient({ reconciliationRequiredAt: ago(60_000) })],
    }), now)).toEqual(new Date(now.getTime() + FIRST_ACTIVATION_SETTLEMENT_WINDOW_MS - 60_000));
  });
});
