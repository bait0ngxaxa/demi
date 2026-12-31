// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ useActionState: vi.fn(), check: vi.fn(), complete: vi.fn() }));
vi.mock("react", async (importOriginal) => ({ ...(await importOriginal<typeof import("react")>()), useActionState: mocks.useActionState }));
vi.mock("@/modules/account-security/transport/server-actions", () => ({
  checkMediatedPasswordResetAction: mocks.check,
  completeMediatedPasswordResetAction: mocks.complete,
}));

import { PublicAccountRecoveryForm } from "./public-account-recovery-form";

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  mocks.check.mockReset().mockResolvedValue({ status: "READY", expiresAt: "2026-10-23T03:00:00.000Z", mode: "ONLINE", confirmationKind: "THAI_NATIONAL_ID" });
  mocks.useActionState.mockReturnValue([{ status: "IDLE" }, vi.fn(), false]);
  window.history.replaceState(null, "", `/recover#${"z".repeat(43)}`);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe("public account recovery", () => {
  it("offers both the Hospital and LINE recovery paths", async () => {
    window.history.replaceState(null, "", "/recover");

    await act(async () => root.render(createElement(PublicAccountRecoveryForm, { lineRecoveryAvailable: true })));
    expect(container.textContent).toContain("แจ้งโรงพยาบาลที่ดูแลเพื่อยืนยันตัวตนและตั้งรหัสผ่านใหม่");
    expect(container.textContent).toContain("รับลิงก์ทาง LINE");
    expect(container.textContent).toContain("สำหรับบัญชีที่เชื่อม LINE แล้ว");
    expect(container.textContent).toContain("แอดมินโรงพยาบาลที่ไม่มีแอดมินคนอื่น");
    expect(container.textContent).toContain("ผู้ดูแลระบบ DEMI อีกคน");
    expect(container.textContent).toContain("ผู้ปฏิบัติงานระบบ");
    expect(container.textContent).not.toContain("admin:recover");
    expect(container.querySelector('a[href="/recover/line"]')).not.toBeNull();
  });

  it.each([true, false])("shows the Hospital instructions for #recover-hospital instead of checking it as a token (LINE available: %s)", async (lineRecoveryAvailable) => {
    window.history.replaceState(null, "", "/recover#recover-hospital");
    const scrolled: string[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.id); };
    try {
      await act(async () => {
        root.render(createElement(PublicAccountRecoveryForm, { lineRecoveryAvailable }));
        await new Promise((resolve) => setTimeout(resolve, 0));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    } finally {
      Element.prototype.scrollIntoView = original;
    }

    expect(container.querySelector("h1")?.textContent).toBe("เลือกวิธีกู้คืน");
    expect(container.querySelector("#recover-hospital")?.textContent).toContain("แจ้งโรงพยาบาลที่ดูแลเพื่อยืนยันตัวตน");
    expect(container.textContent).not.toContain("ลิงก์นี้ใช้ไม่ได้แล้ว");
    expect(mocks.check).not.toHaveBeenCalled();
    expect(window.location.hash).toBe("#recover-hospital");
    expect(scrolled).toEqual(["recover-hospital"]);
  });

  it("still reports an invalid token and removes it from the address bar", async () => {
    mocks.check.mockResolvedValue({ status: "INVALID" });
    window.history.replaceState(null, "", "/recover#not-a-valid-token");

    await act(async () => {
      root.render(createElement(PublicAccountRecoveryForm, { lineRecoveryAvailable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mocks.check).toHaveBeenCalledWith("not-a-valid-token");
    expect(window.location.hash).toBe("");
    expect(container.querySelector("h1")?.textContent).toBe("ลิงก์นี้ใช้ไม่ได้แล้ว");
  });

  it("keeps tokenized REC-1 links on the existing mediated-reset form", async () => {
    await act(async () => {
      root.render(createElement(PublicAccountRecoveryForm));
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(mocks.check).toHaveBeenCalledWith("z".repeat(43));
    expect(window.location.hash).toBe("");
    expect(container.textContent).toContain("ตั้งรหัสผ่านใหม่");
    expect(container.querySelector('input[name="nationalId"]')).not.toBeNull();
    expect(container.querySelector('input[name="newPassword"]')).not.toBeNull();
  });

  it("confirms a Platform ADMIN account with its registered login identifier while retaining the proof explanation", async () => {
    mocks.check.mockResolvedValue({
      status: "READY",
      expiresAt: "2026-10-23T03:00:00.000Z",
      mode: "ONLINE",
      confirmationKind: "PLATFORM_ADMIN_IDENTIFIER",
    });

    await act(async () => {
      root.render(createElement(PublicAccountRecoveryForm));
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(container.querySelector('input[name="platformAdminIdentifier"]')).not.toBeNull();
    expect(container.querySelector('input[name="nationalId"]')).toBeNull();
    expect(container.textContent).toContain("รหัสเข้าสู่ระบบของผู้ดูแลระบบ DEMI ที่ลงทะเบียนไว้");
    expect(container.textContent).toContain("ไม่ใช้แทนการตรวจสอบตัวตน");
    expect(container.textContent).toContain("ลิงก์ออนไลน์ใช้ได้ 24 ชั่วโมง");
  });

  it("hides the LINE entry and directs users to the Hospital process when LINE is not configured", async () => {
    window.history.replaceState(null, "", "/recover");

    await act(async () => root.render(createElement(PublicAccountRecoveryForm, { lineRecoveryAvailable: false })));

    expect(container.textContent).toContain("ช่องทางนี้ยังไม่พร้อม");
    expect(container.querySelector('a[href="/recover/line"]')).toBeNull();
    expect(container.querySelector('a[href="#recover-hospital"]')?.textContent).toBe("ดูวิธีติดต่อโรงพยาบาล");
    expect(container.querySelector("#recover-hospital")?.textContent).toContain("แจ้งโรงพยาบาลที่ดูแลเพื่อยืนยันตัวตน");
  });

  async function openLink(): Promise<void> {
    await act(async () => {
      root.render(createElement(PublicAccountRecoveryForm, { lineRecoveryAvailable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  /** The real `useActionState`, so the form runs its submit path. */
  async function submitReset(values: Record<string, string>): Promise<void> {
    const actual = await vi.importActual<typeof import("react")>("react");
    mocks.useActionState.mockImplementation(actual.useActionState as never);
    await openLink();
    for (const [name, value] of Object.entries(values)) {
      const input = container.querySelector<HTMLInputElement>(`input[name="${name}"]`);
      if (!input) throw new Error(`Missing field ${name}`);
      input.value = value;
    }
    await act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());
  }
  const typed = { nationalId: "1101700203451", newPassword: "correct horse battery", passwordConfirmation: "correct horse batteries" };

  it.each([["the server could not check it", () => Promise.resolve({ status: "UNAVAILABLE" })], ["the request was lost", () => Promise.reject(new TypeError("Failed to fetch"))]])(
    "does not call the link expired when %s, and checks the same link again", async (_name, answer) => {
      mocks.check.mockImplementationOnce(answer);
      await openLink();
      expect(container.querySelector("h1")?.textContent).toBe("ตรวจสอบลิงก์ไม่สำเร็จ");
      expect(container.textContent).not.toContain("หมดอายุ");

      await act(async () => container.querySelector("button")?.click());
      expect(container.querySelector("h1")?.textContent).toBe("ตั้งรหัสผ่านใหม่");
      expect(mocks.check.mock.calls).toEqual([["z".repeat(43)], ["z".repeat(43)]]);
    });

  it("shows a shape error at its field, focuses it and keeps everything that was typed", async () => {
    mocks.complete.mockResolvedValue({
      status: "ERROR", message: "ยังไม่ได้เปลี่ยนรหัสผ่าน", fieldErrors: { passwordConfirmation: "รหัสผ่านไม่ตรงกัน กรุณากรอกให้ตรงกัน" },
    });
    await submitReset(typed);
    const confirmation = container.querySelector<HTMLInputElement>('input[name="passwordConfirmation"]');
    expect(confirmation?.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(confirmation?.getAttribute("aria-describedby") ?? "")?.textContent).toBe("รหัสผ่านไม่ตรงกัน กรุณากรอกให้ตรงกัน");
    expect(document.activeElement).toBe(confirmation);
    for (const [name, value] of Object.entries(typed)) expect(container.querySelector<HTMLInputElement>(`input[name="${name}"]`)?.value).toBe(value);
  });

  it.each([["the server cannot confirm the change", () => Promise.resolve({ status: "UNCONFIRMED" })], ["the answer is lost", () => Promise.reject(new TypeError("Failed to fetch"))]])(
    "shows neither success nor failure when %s", async (_name, answer) => {
      mocks.complete.mockImplementation(answer);
      await submitReset({ ...typed, passwordConfirmation: typed.newPassword });
      expect(container.querySelector("h1")?.textContent).toBe("ยังยืนยันผลการเปลี่ยนรหัสผ่านไม่ได้");
      expect(container.textContent).toContain("ลองเข้าสู่ระบบด้วยรหัสผ่านใหม่");
      expect(container.querySelector("form")).toBeNull();
      expect(container.querySelector('a[href="/login"]')).not.toBeNull();
    });

  it("keeps the reset form usable and marks the password field when provider policy rejects it", async () => {
    mocks.useActionState.mockReturnValue([
      { status: "ERROR", message: "ยังไม่ได้เปลี่ยนรหัสผ่าน", fieldErrors: { newPassword: "รหัสผ่านนี้ไม่ผ่านนโยบายความปลอดภัย" } },
      vi.fn(),
      false,
    ]);

    await act(async () => {
      root.render(createElement(PublicAccountRecoveryForm));
      await new Promise((resolve) => setTimeout(resolve, 0));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    const password = container.querySelector<HTMLInputElement>('input[name="newPassword"]');
    expect(password?.getAttribute("aria-invalid")).toBe("true");
    const describedBy = password?.getAttribute("aria-describedby");
    expect(describedBy && container.querySelector(`#${describedBy}`)?.textContent).toBe("รหัสผ่านนี้ไม่ผ่านนโยบายความปลอดภัย");
    expect(container.querySelector('button[type="submit"]')).not.toBeNull();
  });
});
