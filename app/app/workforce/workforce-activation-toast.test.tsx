// @vitest-environment jsdom

import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  remoteAction: vi.fn(),
  assistedAction: vi.fn(),
  success: vi.fn(),
  warning: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  locationReplace: vi.fn(),
}));

vi.mock("next/navigation", () => ({ unstable_rethrow: vi.fn(), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/ui/notify", () => ({ notify: { success: mocks.success, warning: mocks.warning, error: mocks.error, info: mocks.info } }));
vi.mock("@/modules/workforce/transport/server-actions", () => ({
  regenerateWorkforceActivationAction: mocks.remoteAction,
  startAssistedWorkforceActivationAction: mocks.assistedAction,
}));

import { waitForClosedHandoff } from "../../../tests/support/credential-handoff";
import { WorkforceActivationControl } from "./[kind]/[relationshipId]/workforce-activation-control";

const HOSPITAL_ID = "11111111-1111-4111-8111-111111111111";
const USER_ID = "22222222-2222-4222-8222-222222222222";
const RELATIONSHIP_ID = "33333333-3333-4333-8333-333333333333";
const ACTIVATION_URL = "https://demi.example/activate/workforce#remote-one-time-token";

function successResult(mode: "REMOTE" | "ASSISTED" = "REMOTE") {
  return {
    status: "SUCCESS",
    result: {
      userId: USER_ID,
      hospitalId: HOSPITAL_ID,
      kind: "HOSPITAL_MEMBER",
      activationToken: "remote-one-time-token",
      activationUrl: ACTIVATION_URL,
      activationExpiresAt: "2026-10-23T00:00:00.000Z",
      activationMode: mode,
    },
  };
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
  mocks.remoteAction.mockReset().mockResolvedValue(successResult());
  mocks.assistedAction.mockReset().mockResolvedValue(successResult("ASSISTED"));
  mocks.success.mockReset();
  mocks.warning.mockReset();
  mocks.error.mockReset();
  mocks.info.mockReset();
  mocks.locationReplace.mockReset();
  originalLocationDescriptor = Object.getOwnPropertyDescriptor(window, "location");
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { origin: "https://browser.example", href: "https://browser.example/app/workforce", search: "", replace: mocks.locationReplace },
  });
  vi.stubGlobal("confirm", vi.fn(() => true));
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

function render(activationLinkUsable = false): void {
  act(() => root.render(
    <WorkforceActivationControl
      activationLinkUsable={activationLinkUsable}
      hospitalId={HOSPITAL_ID}
      kind="HOSPITAL_MEMBER"
      maskedName="ส*** บ***"
      relationshipId={RELATIONSHIP_ID}
      userId={USER_ID}
    />,
  ));
}

function button(label: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.trim() === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

describe("workforce detail activation handoff", () => {
  it("requires confirmation before replacing a still-usable link and cancels cleanly", async () => {
    render(true);

    await act(async () => button("ออกลิงก์ใหม่").click());

    expect(document.querySelector("dialog[open]")?.textContent).toContain("ลิงก์ที่ยังใช้ได้จะถูกยกเลิก");
    await act(async () => button("ยกเลิก").click());
    expect(document.querySelector("dialog[open]")).toBeNull();
    expect(mocks.remoteAction).not.toHaveBeenCalled();
  });

  it("shows the server URL with QR, copy/share handoff and a one-time warning", async () => {
    render(true);
    await act(async () => button("ออกลิงก์ใหม่").click());

    expect(mocks.remoteAction).not.toHaveBeenCalled();
    await act(async () => button("ดำเนินการต่อ").click());
    expect(mocks.remoteAction).toHaveBeenCalledOnce();
    await act(async () => { await Promise.resolve(); });
    const dialog = container.querySelector("dialog[open]");
    expect(dialog?.querySelector("h2")?.textContent).toBe("ลิงก์เปิดใช้งานพร้อมส่งมอบ");
    expect(dialog?.querySelector<HTMLInputElement>("input[readonly]")?.value).toBe(ACTIVATION_URL);
    expect(dialog?.textContent).toContain("ส*** บ***");
    expect(dialog?.textContent).toContain("ใช้ได้ครั้งเดียว · ห้ามส่งต่อ");
    expect(dialog?.textContent).toContain("ลิงก์หมดอายุ");
    expect(dialog?.textContent).toContain("ส่งมอบแล้ว");
    expect(dialog?.textContent).not.toContain("เริ่มเปิดใช้งานบนเครื่องนี้");
    // PNG encoding finishes outside React. Flush each poll before asserting; keeping the
    // entire DOM wait inside act can hold the very update the assertion is waiting for.
    await vi.waitFor(async () => {
      await act(async () => { await Promise.resolve(); });
      expect(container.querySelector('img[alt="QR Code สำหรับเปิดใช้งาน DEMI"]'), `QR status: ${container.querySelector('[aria-live]')?.textContent ?? container.textContent?.slice(0, 400)}`).not.toBeNull();
    }, { timeout: 4_000 });
    expect(container.querySelector('[data-testid="activation-link"]')).toBeNull();
    expect(container.textContent).not.toContain("ออกลิงก์ใหม่</button>");
    expect(mocks.success).toHaveBeenCalledExactlyOnceWith("ออกลิงก์เปิดใช้งานใหม่แล้ว");
    expect(JSON.stringify(mocks.success.mock.calls)).not.toContain("remote-one-time-token");
  });

  it("does not duplicate a confirmed issuance Toast under Strict Mode", async () => {
    act(() => root.render(
      <StrictMode>
        <WorkforceActivationControl
          activationLinkUsable={false}
          hospitalId={HOSPITAL_ID}
          kind="HOSPITAL_MEMBER"
          maskedName="ส*** บ***"
          relationshipId={RELATIONSHIP_ID}
          userId={USER_ID}
        />
      </StrictMode>,
    ));
    await act(async () => button("ออกลิงก์ใหม่").click());

    expect(mocks.success).toHaveBeenCalledExactlyOnceWith("ออกลิงก์เปิดใช้งานใหม่แล้ว");
    expect(mocks.remoteAction).toHaveBeenCalledOnce();
  });

  it("hands an ASSISTED activation URL to the same device once without rendering a remote handoff", async () => {
    render(false);
    await act(async () => button("ช่วยเปิดใช้งานบนเครื่องนี้").click());

    expect(mocks.assistedAction).toHaveBeenCalledOnce();
    expect(mocks.remoteAction).not.toHaveBeenCalled();
    render(false);
    expect(mocks.locationReplace).toHaveBeenCalledExactlyOnceWith(ACTIVATION_URL);
    expect(container.textContent).not.toContain(ACTIVATION_URL);
    expect(container.textContent).not.toContain("คัดลอกลิงก์");
    expect(container.textContent).not.toContain("แชร์ลิงก์");
    expect(container.textContent).not.toContain("ส่งมอบแล้ว");
    expect(container.querySelector('img[alt="QR Code สำหรับเปิดใช้งาน DEMI"]')).toBeNull();
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("does not replay an unknown issuance and leaves the recovery guidance on this person", async () => {
    mocks.remoteAction.mockResolvedValue({ status: "ERROR", code: "UNAVAILABLE", message: "ระบบไม่พร้อม" });
    render(false);
    await act(async () => button("ออกลิงก์ใหม่").click());

    expect(mocks.remoteAction).toHaveBeenCalledOnce();
    expect(container.textContent).toContain("ระบบยังยืนยันผลการออกลิงก์ไม่ได้");
    expect(container.textContent).toContain("โหลดรายละเอียดใหม่");
    expect(container.textContent).not.toContain(ACTIVATION_URL);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("shows a confirmed conflict inline and keeps an explicit retry available", async () => {
    mocks.remoteAction.mockResolvedValueOnce({ status: "ERROR", code: "CONFLICT", message: "ตรวจสอบสถานะลิงก์ก่อน" });
    render();
    await act(async () => button("ออกลิงก์ใหม่").click());

    expect(container.textContent).toContain("ตรวจสอบสถานะลิงก์ก่อน");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("ตรวจสอบสถานะลิงก์ก่อน");
    expect(container.textContent).not.toContain("โหลดรายละเอียดใหม่");
    expect(mocks.warning).toHaveBeenCalledOnce();
    expect(button("ออกลิงก์ใหม่").disabled).toBe(false);
  });

  it("treats a success for another person as unconfirmed and keeps its URL hidden", async () => {
    mocks.remoteAction.mockResolvedValueOnce({
      ...successResult(),
      result: { ...successResult().result, userId: "another-person" },
    });
    render();
    await act(async () => button("ออกลิงก์ใหม่").click());

    expect(container.textContent).toContain("ระบบยังยืนยันผลการออกลิงก์ไม่ได้");
    expect(container.textContent).not.toContain(ACTIVATION_URL);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(button("ออกลิงก์ใหม่").disabled).toBe(true);
  });

  it("guards leaving the handoff and allows the explicit finish action", async () => {
    render(false);
    await act(async () => button("ออกลิงก์ใหม่").click());
    await act(async () => { await Promise.resolve(); });
    const unload = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);

    await act(async () => button("ส่งมอบแล้ว").click());
    await waitForClosedHandoff();
    expect(container.querySelector("dialog[open]")).toBeNull();
    expect(container.textContent).toContain("ออกลิงก์ใหม่");
    expect(container.textContent).toContain("มีลิงก์ที่ยังใช้ได้");
    expect(container.innerHTML).not.toContain(ACTIVATION_URL);
    const released = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(released);
    expect(released.defaultPrevented).toBe(false);
  });
});
