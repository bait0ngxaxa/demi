// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { clearOpeners, recordOpener } from "@/components/app-shell/page-opener";

import { clickButton, installFormContractEnvironment, settleForm, submitForm } from "../../../../../../../../tests/support/form-contract";

const mocks = vi.hoisted(() => ({ complete: vi.fn(), review: vi.fn(), skip: vi.fn(), vitals: vi.fn(), notify: vi.fn(), pathname: "", router: { push: vi.fn(), refresh: vi.fn() } }));
vi.mock("next/navigation", () => ({ usePathname: () => mocks.pathname, useRouter: () => mocks.router, unstable_rethrow: vi.fn() }));
vi.mock("@/components/ui/notify", () => ({ notify: { success: mocks.notify } }));
vi.mock("@/modules/patient-program-rounds/transport/server-actions", () => ({
  completePatientProgramRoundAction: mocks.complete,
  recordPatientProgramRoundProfileAction: vi.fn(),
  recordPatientProgramRoundReviewAction: mocks.review,
  recordPatientProgramRoundVitalsAction: mocks.vitals,
  skipPatientProgramRoundStepAction: mocks.skip,
  unskipPatientProgramRoundStepAction: vi.fn(),
}));

import { RoundReviewButton } from "./round-review-button";
import { CompleteRoundControl, SkipStepControl } from "./round-step-controls";
import { RoundVitalsForm } from "./round-vitals-form";
import { RoundWritesProvider } from "./round-writes";

const relationshipId = "11111111-1111-4111-8111-111111111111";
const patient = `/app/patients/${relationshipId}`;
const round = `${patient}/programs/22222222-2222-4222-8222-222222222222/rounds/3`;
const services = "/app/services?stage=IN_PROGRAM&page=2";
const success = { status: "SUCCESS", result: { operation: "RECORDED" } };
const target = { patientHospitalRelationshipId: relationshipId, patientProgramId: "program", roundNumber: 3 };

let container: HTMLDivElement;
let root: Root;

function renderPage(children: ReactNode, step = "SUMMARY"): void {
  act(() => root.render(
    <RoundWritesProvider currentStep={step} relationshipId={relationshipId} roundNumber={3}>{children}</RoundWritesProvider>,
  ));
}

/** `finished` is what the revalidated page renders: the notice in place of the control. */
function render(finished = false): void {
  renderPage(finished ? <p>จบบริการครั้งนี้แล้ว</p> : <CompleteRoundControl submissionNonce="nonce" target={target} />);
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
  window.history.replaceState(null, "", `${round}?step=VITALS`);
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

describe("the message of a refused completion", () => {
  const refused = { status: "ERROR", code: "FORBIDDEN", message: "ทำรายการไม่ได้" };
  const control = <CompleteRoundControl submissionNonce="nonce" target={target} />;

  it("is gone after opening another step and coming back, and a new refusal shows", async () => {
    mocks.complete.mockImplementation(async () => ({ ...refused }));
    await finish();
    expect(container.textContent).toContain(refused.message);
    renderPage(<p>ขั้นอื่น</p>, "PAM");
    renderPage(control);
    expect(container.textContent).not.toContain(refused.message);
    await finish();
    expect(container.textContent).toContain(refused.message);
  });

  it("never drops an unknown outcome", async () => {
    mocks.complete.mockRejectedValue(new Error("network"));
    await finish();
    expect(container.textContent).toContain("ตรวจสอบผลของรายการ");
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    renderPage(<p>ขั้นอื่น</p>, "PAM");
    renderPage(control);
    expect(container.textContent).toContain("ตรวจสอบผลของรายการ");
    expect(container.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  });
});

const nextHref = `${round}?after=VITALS`;
const vitals = {
  heightEditable: true, latestHeightCm: null, nextHref, occupation: null, patientDisplayName: "สมมติ ทดสอบ",
  patientHospitalRelationshipId: relationshipId, patientProgramId: "program", profile: null, roundNumber: 3,
  submissionNonce: "nonce", todayServiceDate: "2026-12-30",
};

async function submitSkip(): Promise<void> {
  clickButton(container, "ข้ามรายการนี้");
  act(() => container.querySelector<HTMLInputElement>('input[name="reasonCode"]')?.click());
  submitForm(container.querySelector("form"));
  await settleForm();
}

async function submitFirstForm(): Promise<void> {
  submitForm(container.querySelector("form"));
  await settleForm();
}

describe.each([
  ["skipping a step", mocks.skip, <SkipStepControl key="skip" nextHref={nextHref} planItemId="item" stepLabel="สัญญาณชีพ" target={target} />, submitSkip],
  ["reviewing the health path", mocks.review, <RoundReviewButton key="review" {...target} label="ยืนยัน" nextHref={nextHref} submissionNonce="nonce" toolCode="HEALTH_PATH" />, submitFirstForm],
  ["the vitals", mocks.vitals, <RoundVitalsForm key="vitals" {...vitals} initialValues={{ weight: 60 }} />, submitFirstForm],
  ["the missing vitals", mocks.vitals, <RoundVitalsForm key="missing" {...vitals} supplement={{ serviceDate: "2026-12-30", missing: ["weight"] }} initialValues={{ weight: 60 }} />, submitFirstForm],
  ["the vitals that replace the patient's own", mocks.vitals, <details key="replace" open><RoundVitalsForm {...vitals} initialValues={{ weight: 60 }} /></details>, submitFirstForm],
] as const)("%s", (_name, action, control, submit) => {
  it("goes on once although the revalidated page removes the control before the result arrives", async () => {
    const answer = Promise.withResolvers<unknown>();
    action.mockReturnValue(answer.promise);
    renderPage(control, "VITALS");
    await submit();
    expect(action).toHaveBeenCalledOnce();
    renderPage(<p>บันทึกแล้ว</p>, "VITALS");
    expect(container.querySelector("form")).toBeNull();
    await act(async () => { answer.resolve(success); });
    await settleForm();
    expect(mocks.router.push).toHaveBeenCalledExactlyOnceWith(nextHref);
  });

  it("goes on once when the control stays", async () => {
    action.mockResolvedValue(success);
    renderPage(control, "VITALS");
    await submit();
    renderPage(control, "VITALS");
    expect(mocks.router.push).toHaveBeenCalledExactlyOnceWith(nextHref);
  });

  it("does not pull the person away from a step they opened meanwhile", async () => {
    const answer = Promise.withResolvers<unknown>();
    action.mockReturnValue(answer.promise);
    renderPage(control, "VITALS");
    await submit();
    window.history.replaceState(null, "", `${round}?step=PAM`);
    renderPage(<p>PAM</p>, "PAM");
    await act(async () => { answer.resolve(success); });
    await settleForm();
    expect(mocks.router.push).not.toHaveBeenCalled();
  });

  it.each([
    ["a conflict", () => Promise.resolve({ status: "ERROR", code: "CONFLICT", message: "ข้อมูลเปลี่ยนแล้ว" }), 1],
    ["an error", () => Promise.resolve({ status: "ERROR", code: "FORBIDDEN", message: "ทำรายการไม่ได้" }), 0],
    ["an unknown outcome", () => Promise.reject(new Error("network")), 0],
  ])("stays after %s", async (_outcome, result, refreshes) => {
    action.mockImplementation(result);
    renderPage(control, "VITALS");
    await submit();
    expect(action).toHaveBeenCalledOnce();
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(mocks.router.refresh).toHaveBeenCalledTimes(refreshes);
  });
});
