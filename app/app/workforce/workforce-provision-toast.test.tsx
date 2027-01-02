// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  checkAction: vi.fn(),
  staffAction: vi.fn(),
  osmAction: vi.fn(),
  remoteAction: vi.fn(),
  assistedAction: vi.fn(),
  routerPush: vi.fn(),
  routerReplace: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  locationReplace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => null,
  unstable_rethrow: vi.fn(),
  useRouter: () => ({ push: mocks.routerPush, replace: mocks.routerReplace, refresh: vi.fn() }),
}));
vi.mock("@/components/ui/notify", () => ({ notify: { success: mocks.success, warning: mocks.warning, error: mocks.error, info: mocks.info } }));
vi.mock("@/modules/workforce/transport/server-actions", () => ({
  checkExistingWorkforcePersonAction: mocks.checkAction,
  provisionHospitalMemberAction: mocks.staffAction,
  provisionOsmAction: mocks.osmAction,
  regenerateWorkforceActivationAction: mocks.remoteAction,
  startAssistedWorkforceActivationAction: mocks.assistedAction,
}));

import { waitForClosedHandoff } from "../../../tests/support/credential-handoff";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";

import { WorkforceNewWorkspace } from "./workforce-new-workspace";

const HOSPITAL_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const RELATIONSHIP_ID = "33333333-3333-4333-8333-333333333333";
const TOKEN = "private-one-time-token";
const ACTIVATION_URL = `https://demi.example/activate/workforce#${TOKEN}`;
const hospital = { id: HOSPITAL_ID, name: "โรงพยาบาลทดสอบ", hospitalCode: "H-001", scope: "OWNER" as const };

function provisionResult(accountStatus: "PROVISIONED" | "ACTIVE" | "INVITED" = "PROVISIONED") {
  const active = accountStatus !== "PROVISIONED";
  return {
    status: "SUCCESS",
    result: {
      kind: "HOSPITAL_MEMBER",
      userId: USER_ID,
      hospitalId: HOSPITAL_ID,
      relationshipId: RELATIONSHIP_ID,
      accountStatus,
      relationshipStatus: active ? accountStatus === "ACTIVE" ? "ACTIVE" : "INVITED" : "PROVISIONED",
      activationRequired: !active,
      activationToken: null,
      activationUrl: null,
      activationExpiresAt: null,
      activationMode: null,
      reusedExistingUser: active,
      idempotent: false,
    },
  };
}

function activationResult(mode: "REMOTE" | "ASSISTED" = "REMOTE") {
  return {
    status: "SUCCESS",
    result: {
      userId: USER_ID,
      hospitalId: HOSPITAL_ID,
      kind: "HOSPITAL_MEMBER",
      activationToken: TOKEN,
      activationUrl: ACTIVATION_URL,
      activationExpiresAt: "2026-10-23T00:00:00.000Z",
      activationMode: mode,
    },
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolvePromise: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => { resolvePromise = resolve; });
  return { promise, resolve: resolvePromise };
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let originalLocationDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  mocks.checkAction.mockReset().mockResolvedValue({ status: "CLEAR" });
  mocks.staffAction.mockReset().mockResolvedValue(provisionResult());
  mocks.osmAction.mockReset().mockResolvedValue({ ...provisionResult(), result: { ...provisionResult().result, kind: "OSM" } });
  mocks.remoteAction.mockReset().mockResolvedValue(activationResult());
  mocks.assistedAction.mockReset().mockResolvedValue(activationResult("ASSISTED"));
  mocks.routerPush.mockReset();
  mocks.routerReplace.mockReset();
  mocks.success.mockReset();
  mocks.warning.mockReset();
  mocks.error.mockReset();
  mocks.info.mockReset();
  mocks.locationReplace.mockReset();
  originalLocationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { origin: new URL(document.URL).origin, href: document.URL, search: "", replace: mocks.locationReplace },
  });
  window.sessionStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  if (originalLocationDescriptor) Object.defineProperty(window, "location", originalLocationDescriptor);
  vi.unstubAllGlobals();
});

function render(initialKind: "HOSPITAL_MEMBER" | "OSM" | null = null, initialStep: 1 | 2 | 3 = 1): void {
  act(() => root.render(
    <WorkforceNewWorkspace hospitals={[hospital]} selectedHospitalId={HOSPITAL_ID} initialKind={initialKind} initialStep={initialStep} />,
  ));
}

function button(text: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.trim() === text);
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}

function setValue(element: HTMLInputElement | HTMLSelectElement, value: string): void {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  if (!setter) throw new Error("Missing native value setter");
  setter.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
  element.dispatchEvent(new Event("change", { bubbles: true }));
}

function inputFor(label: string): HTMLInputElement {
  const found = Array.from(container.querySelectorAll<HTMLInputElement>("input")).find((input) => input.type === "text" && input.closest("label")?.textContent?.includes(label));
  if (!found) throw new Error(`Missing input: ${label}`);
  return found;
}

async function stepToDelivery(kind: "HOSPITAL_MEMBER" | "OSM" = "HOSPITAL_MEMBER"): Promise<void> {
  const typeRadio = container.querySelector<HTMLInputElement>(`input[name="workforce-kind"][value="${kind}"]`);
  if (!typeRadio) throw new Error(`Missing kind: ${kind}`);
  await act(async () => typeRadio.click());
  await act(async () => button("ถัดไป").click());
  await act(async () => {
    setValue(inputFor("ชื่อ"), "สมชาย");
    setValue(inputFor("นามสกุล"), "บุคลากร");
    setValue(inputFor("เลขบัตรประชาชน"), "1000000000009");
    setValue(inputFor("เบอร์ติดต่อ"), "081-234-5678");
    if (kind === "HOSPITAL_MEMBER") {
      const profession = Array.from(container.querySelectorAll<HTMLSelectElement>("select")).find((select) => select.closest("label")?.textContent?.includes("วิชาชีพ"));
      if (!profession) throw new Error("Missing profession select");
      setValue(profession, "NURSE");
    }
  });
  await act(async () => button("ถัดไป").click());
}

async function chooseDelivery(delivery: "REMOTE" | "ASSISTED" | "LATER"): Promise<void> {
  const radio = container.querySelector<HTMLInputElement>(`input[name="delivery"][value="${delivery}"]`);
  if (!radio) throw new Error(`Missing delivery option: ${delivery}`);
  await act(async () => radio.click());
}

async function submitDelivery(): Promise<void> {
  await act(async () => button("ยืนยันและดำเนินการ").click());
}

describe("workforce three-step onboarding", () => {
  it("offers exactly the three agreed delivery choices", async () => {
    render();
    await stepToDelivery();

    expect(container.querySelectorAll('input[name="delivery"]')).toHaveLength(3);
    expect(container.textContent).toContain("ส่งคำเชิญ (ลิงก์ / QR)");
    expect(container.textContent).toContain("ช่วยตั้งรหัสผ่านบนเครื่องนี้");
    expect(container.textContent).toContain("ทำภายหลัง");
    expect(container.textContent).not.toContain("สมัครด้วยตนเอง");
  });

  it("provisions first, then issues REMOTE and shows the server-built handoff", async () => {
    const response = deferred<ReturnType<typeof provisionResult>>();
    mocks.staffAction.mockReturnValueOnce(response.promise);
    render();
    await stepToDelivery();
    await chooseDelivery("REMOTE");
    await submitDelivery();

    expect(mocks.staffAction).toHaveBeenCalledOnce();
    const submitted = mocks.staffAction.mock.calls[0]?.[1] as FormData | undefined;
    expect(submitted?.get("deferActivation")).toBe("true");
    expect(mocks.remoteAction).not.toHaveBeenCalled();

    await act(async () => { response.resolve(provisionResult()); await response.promise; });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect(mocks.remoteAction).toHaveBeenCalledOnce();
    expect(mocks.assistedAction).not.toHaveBeenCalled();
    expect(mocks.staffAction.mock.invocationCallOrder[0]).toBeLessThan(mocks.remoteAction.mock.invocationCallOrder[0] ?? Number.MAX_SAFE_INTEGER);
    await act(async () => { await Promise.resolve(); });
    const dialog = container.querySelector("dialog[open]");
    expect(dialog?.querySelector<HTMLInputElement>("input[readonly]")?.value).toBe(ACTIVATION_URL);
    expect(dialog?.textContent).toContain("ส*** บ***");
    expect(dialog?.textContent).toContain("ใช้ได้ครั้งเดียว · ห้ามส่งต่อ");
    expect(dialog?.textContent).toContain("ส่งมอบแล้ว");
    expect(window.location.search).not.toContain(TOKEN);
    expect(window.sessionStorage.length).toBe(0);
    expect([...mocks.success.mock.calls].flat().join(" ")).not.toContain(TOKEN);
  });

  it("hands an ASSISTED activation URL to the same device once without rendering a remote handoff", async () => {
    render();
    await stepToDelivery();
    await chooseDelivery("ASSISTED");
    await submitDelivery();

    expect(mocks.staffAction).toHaveBeenCalledOnce();
    expect(mocks.assistedAction).toHaveBeenCalledOnce();
    expect(mocks.remoteAction).not.toHaveBeenCalled();
    render("HOSPITAL_MEMBER", 3);
    expect(mocks.locationReplace).toHaveBeenCalledExactlyOnceWith(ACTIVATION_URL);
    expect(container.textContent).not.toContain(ACTIVATION_URL);
    expect(container.textContent).not.toContain("คัดลอกลิงก์");
    expect(container.textContent).not.toContain("แชร์ลิงก์");
    expect(container.textContent).not.toContain("ส่งมอบแล้ว");
    expect(container.querySelector('img[alt="QR Code สำหรับเปิดใช้งาน DEMI"]')).toBeNull();
  });

  it("does not issue any credential when the OWNER chooses ทำภายหลัง", async () => {
    render();
    await stepToDelivery("OSM");
    await chooseDelivery("LATER");
    await submitDelivery();

    expect(mocks.osmAction).toHaveBeenCalledOnce();
    expect(mocks.staffAction).not.toHaveBeenCalled();
    expect(mocks.remoteAction).not.toHaveBeenCalled();
    expect(mocks.assistedAction).not.toHaveBeenCalled();
    expect(container.textContent).toContain("เพิ่มรายชื่อแล้ว · รอเปิดใช้งาน");
  });

  it("keeps the existing-account acceptance message and does not issue a credential", async () => {
    mocks.staffAction.mockResolvedValueOnce(provisionResult("ACTIVE"));
    render();
    await stepToDelivery();
    await chooseDelivery("REMOTE");
    await submitDelivery();

    expect(container.textContent).toContain("ส่งคำเชิญแล้ว ผู้ใช้ต้องเข้าสู่ระบบเพื่อยอมรับ");
    expect(mocks.remoteAction).not.toHaveBeenCalled();
    expect(mocks.assistedAction).not.toHaveBeenCalled();
  });

  it("keeps an unknown provision outcome scoped to this wizard and does not continue issuance", async () => {
    mocks.staffAction.mockResolvedValueOnce({ status: "ERROR", code: "UNAVAILABLE", message: "ระบบไม่พร้อม" });
    render();
    await stepToDelivery();
    await submitDelivery();

    expect(mocks.staffAction).toHaveBeenCalledOnce();
    expect(mocks.remoteAction).not.toHaveBeenCalled();
    expect(container.textContent).toContain("ผลการเพิ่มอาจบันทึกแล้ว");
    expect(button("ยืนยันและดำเนินการ").disabled).toBe(true);
  });

  it("shows the configured-origin failure as a known setup error, not an unknown issuance", async () => {
    mocks.remoteAction.mockResolvedValueOnce({
      status: "ERROR",
      code: "CONFIGURATION",
      message: "ไม่สามารถสร้างลิงก์เปิดใช้งานได้ในขณะนี้ กรุณาติดต่อผู้ดูแลระบบ DEMI",
    });
    render();
    await stepToDelivery();
    await submitDelivery();

    expect(mocks.remoteAction).toHaveBeenCalledOnce();
    expect(container.textContent).toContain("ไม่สามารถสร้างลิงก์เปิดใช้งานได้ในขณะนี้");
    expect(container.textContent).not.toContain("ผลการออกลิงก์ไม่ได้");
    expect(container.textContent).not.toContain(ACTIVATION_URL);
  });

  it("asks before leaving an open handoff and lets the OWNER start the next person", async () => {
    render();
    await stepToDelivery();
    await submitDelivery();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    const addAnother = Array.from(container.querySelectorAll<HTMLAnchorElement>("a")).find((link) => link.textContent?.includes("อีกคน"));
    if (!addAnother) throw new Error("Missing add another person link");
    expect(addAnother.getAttribute("aria-disabled")).toBeNull();
    const cancelledNavigation = new MouseEvent("click", { bubbles: true, cancelable: true });
    await act(async () => addAnother.dispatchEvent(cancelledNavigation));
    expect(document.querySelector("dialog[open]")?.textContent).toContain("ยังไม่ได้ส่งมอบลิงก์");
    expect(document.activeElement?.textContent).toBe("กลับไปที่ลิงก์");
    await act(async () => button("กลับไปที่ลิงก์").click());
    expect(cancelledNavigation.defaultPrevented).toBe(true);
    expect(mocks.routerPush).not.toHaveBeenCalled();
    expect(document.querySelector<HTMLInputElement>("dialog[open] input[readonly]")?.value).toBe(ACTIVATION_URL);

    await act(async () => addAnother.click());
    await act(async () => button("ปิดโดยไม่ส่งมอบ").click());
    await waitForClosedHandoff();
    expect(mocks.routerPush).toHaveBeenCalledWith(`/app/workforce/new?hospitalId=${HOSPITAL_ID}&step=1`);
    expect(document.querySelector("dialog[open]")).toBeNull();
  });
});

describe("the details step shows a refusal at its field (V10)", () => {
  const idInput = (): HTMLInputElement => inputFor("เลขบัตรประชาชน");
  const errorOf = (input: HTMLInputElement): string | null => container.querySelector(`[id="${input.getAttribute("aria-describedby")}"]`)?.textContent ?? null;

  it("an impossible national ID stays on the step, with the error focused, until it is corrected", async () => {
    render();
    await stepToDelivery();
    await act(async () => button("ย้อนกลับ").click());
    await act(async () => setValue(idInput(), "0000000000000"));
    await act(async () => button("ถัดไป").click());

    expect(container.querySelector('input[name="delivery"]')).toBeNull();
    expect(idInput().getAttribute("aria-invalid")).toBe("true");
    expect(errorOf(idInput())).toBe("เลขบัตรประชาชนต้องขึ้นต้นด้วยเลข 1–8");
    expect(document.activeElement).toBe(idInput());

    await act(async () => setValue(idInput(), "1000000000009"));
    expect(idInput().getAttribute("aria-invalid")).toBeNull();
    await act(async () => button("ถัดไป").click());
    expect(container.querySelector('input[name="delivery"]')).not.toBeNull();
  });

  it("names a wrong phone and an empty surname together, stays on the step and never moves the focus while typing", async () => {
    render();
    await stepToDelivery();
    await act(async () => button("ย้อนกลับ").click());
    await act(async () => {
      setValue(inputFor("นามสกุล"), "");
      setValue(inputFor("เบอร์ติดต่อ"), "08123456");
    });
    expect(button("ถัดไป").disabled).toBe(false);
    await act(async () => button("ถัดไป").click());

    expect(container.querySelector('input[name="delivery"]')).toBeNull();
    expect(errorOf(inputFor("นามสกุล"))).toBe("กรุณากรอกนามสกุล");
    expect(errorOf(inputFor("เบอร์ติดต่อ"))).toBe("กรุณากรอกเบอร์มือถือไทย 10 หลัก หรือเบอร์โทรศัพท์พื้นฐาน 9 หลัก");
    expect(document.activeElement).toBe(inputFor("นามสกุล"));

    inputFor("เบอร์ติดต่อ").focus();
    await act(async () => setValue(inputFor("เบอร์ติดต่อ"), "081234567"));
    expect(document.activeElement).toBe(inputFor("เบอร์ติดต่อ"));
  });

  it("field errors of the server return to the details with what was entered, and leave no old error behind", async () => {
    const message = "เลขบัตรประชาชนไม่ถูกต้อง กรุณาตรวจทานทีละหลัก";
    mocks.staffAction.mockResolvedValueOnce({ status: "ERROR", code: "INVALID_INPUT", message: "กรุณาตรวจสอบข้อมูล", fieldErrors: { nationalId: message } });
    render();
    await stepToDelivery();
    await submitDelivery();

    expect(idInput().value).toBe("1000000000009");
    expect(errorOf(idInput())).toBe(message);
    expect(document.activeElement).toBe(idInput());

    await act(async () => setValue(idInput(), "1101700203450"));
    await act(async () => button("ถัดไป").click());
    expect(container.textContent).not.toContain("กรุณาตรวจสอบข้อมูล");
  });

  it("an expired session is not announced as a missing permission", async () => {
    mocks.staffAction.mockResolvedValueOnce({ status: "ERROR", code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE });
    render();
    await stepToDelivery();
    await submitDelivery();
    expect(container.textContent).toContain(SESSION_EXPIRED_MESSAGE);
    expect(mocks.error).not.toHaveBeenCalled();
  });
});

describe("a national ID that is already on the list of this Hospital", () => {
  const idInput = (): HTMLInputElement => inputFor("เลขบัตรประชาชน");
  const errorOf = (input: HTMLInputElement): string | null => container.querySelector(`[id="${input.getAttribute("aria-describedby")}"]`)?.textContent ?? null;
  const detailsLink = (): string | null | undefined => [...container.querySelectorAll("a")].find((link) => link.textContent === "ดูรายละเอียด")?.getAttribute("href");
  const onDeliveryStep = (): boolean => container.querySelector('input[name="delivery"]') !== null;
  const existing = {
    status: "EXISTS", kind: "OSM", relationshipId: RELATIONSHIP_ID, displayName: "สมหญิง ตัวจริง", accountStatus: "PROVISIONED", relationshipStatus: "PROVISIONED",
  };

  it.each([
    [existing, "เลขบัตรนี้มีอยู่ในโรงพยาบาลนี้แล้ว: สมหญิง ตัวจริง (อสม. · รอเปิดใช้งานบัญชี)", `/app/workforce/osm/${RELATIONSHIP_ID}`],
    [{ ...existing, kind: "HOSPITAL_MEMBER", accountStatus: "ACTIVE", relationshipStatus: "ACTIVE" }, "เลขบัตรนี้มีอยู่ในโรงพยาบาลนี้แล้ว: สมหญิง ตัวจริง (เจ้าหน้าที่ · พร้อมใช้งาน)", `/app/workforce/staff/${RELATIONSHIP_ID}`],
  ])("is named in the details step with a link, until the ID changes", async (answer, message, href) => {
    mocks.checkAction.mockResolvedValueOnce(answer);
    render();
    await stepToDelivery("OSM");

    expect(mocks.checkAction).toHaveBeenCalledExactlyOnceWith({ kind: "OSM", nationalId: "1000000000009", targetHospitalId: HOSPITAL_ID });
    expect(onDeliveryStep()).toBe(false);
    expect(errorOf(idInput())).toBe(message);
    expect(document.activeElement).toBe(idInput());
    expect(detailsLink()).toBe(href);

    await act(async () => setValue(idInput(), "1101700203450"));
    expect(idInput().getAttribute("aria-invalid")).toBeNull();
    expect(detailsLink()).toBeUndefined();
    await act(async () => button("ถัดไป").click());
    expect(onDeliveryStep()).toBe(true);
    expect(mocks.osmAction).not.toHaveBeenCalled();
  });

  it("locks the fields while the check runs and shows a wrong check digit at the ID", async () => {
    const answer = deferred<unknown>();
    mocks.checkAction.mockReturnValueOnce(answer.promise);
    render();
    await stepToDelivery();
    expect(button("กำลังตรวจสอบ...").disabled).toBe(true);
    expect(idInput().closest("fieldset")?.disabled).toBe(true);

    await act(async () => answer.resolve({ status: "ERROR", code: "INVALID_INPUT", message: "ตรวจสอบ", fieldErrors: { nationalId: "เลขบัตรประชาชนไม่ถูกต้อง" } }));
    expect(errorOf(idInput())).toBe("เลขบัตรประชาชนไม่ถูกต้อง");
    expect(document.activeElement).toBe(idInput());
  });

  it.each([
    ["the network", () => Promise.reject(new TypeError("Failed to fetch")), "ตรวจสอบรายชื่อเดิมไม่สำเร็จ"],
    ["the server", () => Promise.resolve({ status: "ERROR", code: "UNAVAILABLE", message: "ระบบไม่พร้อม" }), "ตรวจสอบรายชื่อเดิมไม่สำเร็จ"],
    ["an expired session", () => Promise.resolve({ status: "ERROR", code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE }), SESSION_EXPIRED_MESSAGE],
  ])("stays on the step when the check fails because of %s, and can be repeated", async (_cause, fail, message) => {
    mocks.checkAction.mockImplementationOnce(fail);
    render();
    await stepToDelivery();

    expect(onDeliveryStep()).toBe(false);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(message);
    expect(container.textContent).not.toContain("อาจบันทึกแล้ว");
    await act(async () => button("ถัดไป").click());
    expect(onDeliveryStep()).toBe(true);
  });

  it("ignores an answer that arrives after the kind changed", async () => {
    const answer = deferred<unknown>();
    mocks.checkAction.mockReturnValueOnce(answer.promise);
    render();
    await stepToDelivery("OSM");
    await act(async () => button("ย้อนกลับ").click());
    await act(async () => container.querySelector<HTMLInputElement>('input[value="HOSPITAL_MEMBER"]')?.click());
    await act(async () => button("ถัดไป").click());
    await act(async () => answer.resolve(existing));

    expect(container.textContent).not.toContain("สมหญิง");
    expect(onDeliveryStep()).toBe(false);
    expect(button("ถัดไป").disabled).toBe(false);
  });

  it("returns a refusal of the last step to the ID, without a Toast", async () => {
    const message = "บุคคลนี้อยู่ในโรงพยาบาลนี้แล้ว แต่เบอร์ติดต่อไม่ตรงกับรายการเดิม";
    mocks.staffAction.mockResolvedValueOnce({ status: "ERROR", code: "CONFLICT", message, fieldErrors: { nationalId: message } });
    render();
    await stepToDelivery();
    await submitDelivery();

    expect(errorOf(idInput())).toBe(message);
    expect(mocks.warning).not.toHaveBeenCalled();
    expect(mocks.remoteAction).not.toHaveBeenCalled();
  });

  it("keeps a refusal without a reason general, on the page and in the Toast", async () => {
    const message = "ไม่สามารถเพิ่มบุคคลนี้ได้ กรุณาตรวจสอบข้อมูลหรือติดต่อผู้ดูแลระบบ DEMI";
    mocks.staffAction.mockResolvedValueOnce({ status: "ERROR", code: "CONFLICT", message });
    render();
    await stepToDelivery();
    await submitDelivery();

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(message);
    expect(mocks.warning).toHaveBeenCalledExactlyOnceWith("ไม่สามารถเพิ่มบุคคลนี้ได้ กรุณาตรวจสอบข้อมูล");
  });

  it.each(["REMOTE", "ASSISTED", "LATER"] as const)("says that nobody was added and issues no link (%s)", async (delivery) => {
    for (const accountStatus of ["PROVISIONED", "ACTIVE"] as const) {
      const answer = provisionResult(accountStatus);
      mocks.staffAction.mockResolvedValueOnce({ ...answer, result: { ...answer.result, idempotent: true } });
      render();
      await stepToDelivery();
      await chooseDelivery(delivery);
      await submitDelivery();

      expect(container.textContent).toContain("มีรายชื่อนี้ในโรงพยาบาลนี้แล้ว ไม่ได้เพิ่มซ้ำ");
      expect(container.textContent).not.toMatch(/ส่งคำเชิญแล้ว|เพิ่มรายชื่อแล้ว|ส\*\*\*/u);
      expect(detailsLink()).toBe(`/app/workforce/staff/${RELATIONSHIP_ID}`);
      expect(mocks.success).not.toHaveBeenCalled();
      expect(mocks.warning).toHaveBeenLastCalledWith("มีรายชื่อนี้ในโรงพยาบาลนี้แล้ว ไม่ได้เพิ่มซ้ำ");
      act(() => root.unmount());
      root = createRoot(container);
    }
    expect(mocks.remoteAction).not.toHaveBeenCalled();
    expect(mocks.assistedAction).not.toHaveBeenCalled();
  });
});

describe("a refused link for a person whom this screen has just added", () => {
  const refusal = { status: "ERROR", code: "CONFIGURATION", message: "ไม่สามารถสร้างลิงก์เปิดใช้งานได้ในขณะนี้" };
  const assistedRefusal = { status: "ERROR", code: "CONFLICT", message: "เริ่มการช่วยเปิดใช้งานไม่ได้" };

  async function addWithRefusedLink(): Promise<void> {
    mocks.remoteAction.mockResolvedValueOnce(refusal);
    render();
    await stepToDelivery();
    await submitDelivery();
    expect(mocks.staffAction).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(refusal.message);
  }

  it("repeats only the link, for the added person", async () => {
    await addWithRefusedLink();
    await submitDelivery();
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });

    expect(mocks.staffAction).toHaveBeenCalledOnce();
    expect(mocks.remoteAction).toHaveBeenCalledTimes(2);
    const form = mocks.remoteAction.mock.calls[1]?.[1] as FormData;
    expect(Object.fromEntries(form)).toEqual({ userId: USER_ID, targetHospitalId: HOSPITAL_ID, kind: "HOSPITAL_MEMBER" });
    expect(document.querySelector<HTMLInputElement>("dialog[open] input[readonly]")?.value).toBe(ACTIVATION_URL);
    expect(container.textContent).not.toContain("ไม่ได้เพิ่มซ้ำ");
  });

  it("follows another delivery choice and shows only its own refusal", async () => {
    await addWithRefusedLink();
    mocks.assistedAction.mockResolvedValueOnce(assistedRefusal);
    await chooseDelivery("ASSISTED");
    await submitDelivery();
    expect(mocks.assistedAction).toHaveBeenCalledOnce();
    expect([...container.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent)).toEqual([assistedRefusal.message]);

    await chooseDelivery("LATER");
    await submitDelivery();
    expect(container.textContent).toContain("เพิ่มรายชื่อแล้ว · รอเปิดใช้งาน");
    expect(mocks.staffAction).toHaveBeenCalledOnce();
    expect(mocks.remoteAction).toHaveBeenCalledOnce();
  });

  it("stays locked when the outcome of the link is unknown", async () => {
    mocks.remoteAction.mockResolvedValueOnce({ status: "ERROR", code: "UNAVAILABLE", message: "ระบบไม่พร้อม" });
    render();
    await stepToDelivery();
    await submitDelivery();
    expect(button("ยืนยันและดำเนินการ").disabled).toBe(true);

    const form = container.querySelector("form");
    await act(async () => { form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    expect(mocks.staffAction).toHaveBeenCalledOnce();
    expect(mocks.remoteAction).toHaveBeenCalledOnce();
    expect(container.textContent).toContain("ยังยืนยันผลการออกลิงก์ไม่ได้");
  });

  it("adds a new person after the national ID changes", async () => {
    await addWithRefusedLink();
    await act(async () => button("ย้อนกลับ").click());
    await act(async () => setValue(inputFor("เลขบัตรประชาชน"), "1101700203450"));
    await act(async () => button("ถัดไป").click());
    await submitDelivery();

    expect(mocks.staffAction).toHaveBeenCalledTimes(2);
    expect((mocks.staffAction.mock.calls[1]?.[1] as FormData).get("nationalId")).toBe("1101700203450");
  });

  it("adds a new person after the kind changes", async () => {
    await addWithRefusedLink();
    await act(async () => button("ย้อนกลับ").click());
    await act(async () => button("ย้อนกลับ").click());
    await act(async () => container.querySelector<HTMLInputElement>('input[value="OSM"]')?.click());
    await act(async () => button("ถัดไป").click());
    await act(async () => button("ถัดไป").click());
    await submitDelivery();
    expect(mocks.osmAction).toHaveBeenCalledOnce();
  });

  it("adds a new person after the Hospital changes", async () => {
    await addWithRefusedLink();
    const other = { ...hospital, id: "44444444-4444-4444-8444-444444444444", name: "โรงพยาบาลอื่น" };
    await act(async () => root.render(
      <WorkforceNewWorkspace hospitals={[hospital, other]} selectedHospitalId={other.id} initialKind={null} initialStep={1} />,
    ));
    await submitDelivery();
    expect(mocks.staffAction).toHaveBeenCalledTimes(2);
    expect((mocks.staffAction.mock.calls[1]?.[1] as FormData).get("targetHospitalId")).toBe(other.id);
  });
});
