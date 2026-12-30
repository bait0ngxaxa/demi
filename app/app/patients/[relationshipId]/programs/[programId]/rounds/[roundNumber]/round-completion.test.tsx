// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { clearOpeners, recordOpener } from "@/components/app-shell/page-opener";

import { clickButton, installFormContractEnvironment, settleForm, submitForm } from "../../../../../../../../tests/support/form-contract";

const mocks = vi.hoisted(() => ({ complete: vi.fn(), notify: vi.fn(), pathname: "", router: { push: vi.fn(), refresh: vi.fn() } }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useRouter: () => mocks.router, unstable_rethrow: vi.fn() }));
vi.mock("@/components/ui/notify", () => ({ notify: { success: mocks.notify } }));
vi.mock("@/modules/patient-program-rounds/transport/server-actions", () => ({
  completePatientProgramRoundAction: mocks.complete,
  recordPatientProgramRoundProfileAction: vi.fn(),
  skipPatientProgramRoundStepAction: vi.fn(),
  unskipPatientProgramRoundStepAction: vi.fn(),
}));

import { RoundCompletionProvider } from "./round-completion";
import { CompleteRoundControl } from "./round-step-controls";

const relationshipId = "11111111-1111-4111-8111-111111111111";
const patient = `/app/patients/${relationshipId}`;
const round = `${patient}/programs/22222222-2222-4222-8222-222222222222/rounds/3`;
const services = "/app/services?stage=IN_PROGRAM&page=2";
const success = { status: "SUCCESS", result: { operation: "RECORDED" } };

let container: HTMLDivElement;
let root: Root;

/** `finished` is what the revalidated page renders: the notice in place of the control. */
function render(finished = false): void {
  act(() => root.render(
    <RoundCompletionProvider relationshipId={relationshipId} roundNumber={3}>
      {finished ? <p>จบบริการครั้งนี้แล้ว</p> : (
        <CompleteRoundControl submissionNonce="nonce" target={{ patientHospitalRelationshipId: relationshipId, patientProgramId: "program", roundNumber: 3 }} />
      )}
    </RoundCompletionProvider>,
  ));
}

async function finish(): Promise<void> {
  submitForm(container.querySelector("form"));
  const dialog = container.querySelector("dialog");
  if (!dialog) throw new Error("Missing confirmation");
  clickButton(dialog, "จบบริการครั้งที่ 3");
  await settleForm();
}

beforeAll(installFormContractEnvironment);

beforeEach(() => {
  vi.resetAllMocks();
  clearOpeners();
  mocks.pathname = round;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  render();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("finishing a round", () => {
  it.each([
    ["จัดบริการ, with its filter and page", services, services],
    ["the patient page", patient, patient],
    ["the patient page when the opener is unknown", null, patient],
  ])("goes once to %s, with one toast that names no patient", async (_name, opener, destination) => {
    if (opener) recordOpener(opener, round);
    mocks.complete.mockResolvedValue(success);
    await finish();
    render();
    expect(mocks.router.push).toHaveBeenCalledExactlyOnceWith(destination);
    expect(mocks.notify).toHaveBeenCalledExactlyOnceWith("จบบริการครั้งที่ 3 แล้ว");
  });

  it("still goes when the revalidated page removes the control before the result arrives", async () => {
    recordOpener(services, round);
    let resolveAction: (state: unknown) => void = () => undefined;
    mocks.complete.mockReturnValue(new Promise((resolve) => { resolveAction = resolve; }));
    await finish();
    render(true);
    expect(container.querySelector("form")).toBeNull();
    await act(async () => { resolveAction(success); });
    await settleForm();
    expect(mocks.router.push).toHaveBeenCalledExactlyOnceWith(services);
    expect(mocks.notify).toHaveBeenCalledOnce();
  });

  it("does not go again when the opener or the page's props change afterwards", async () => {
    mocks.complete.mockResolvedValue(success);
    await finish();
    recordOpener(services, round);
    mocks.pathname = patient;
    render(true);
    expect(mocks.router.push).toHaveBeenCalledOnce();
    expect(mocks.notify).toHaveBeenCalledOnce();
  });

  it.each([
    ["a conflict", () => Promise.resolve({ status: "ERROR", code: "CONFLICT", message: "ข้อมูลเปลี่ยนแล้ว" }), 1],
    ["an error", () => Promise.resolve({ status: "ERROR", code: "FORBIDDEN", message: "ทำรายการไม่ได้" }), 0],
    ["an unknown outcome", () => Promise.reject(new Error("network")), 0],
  ])("stays on the page after %s", async (_name, answer, refreshes) => {
    mocks.complete.mockImplementation(answer);
    await finish();
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(mocks.notify).not.toHaveBeenCalled();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(refreshes);
  });
});
