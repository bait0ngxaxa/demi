// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { accountCreationLegalViewFixture } from "../../tests/support/legal-fixtures";

const mocks = vi.hoisted(() => ({
  completePatient: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  details: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  completeWorkforce: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  previewWorkforce: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  login: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  notifyError: vi.fn<(message: string) => void>(),
  notifySuccess: vi.fn<(message: string) => void>(),
  notifyWarning: vi.fn<(message: string) => void>(),
}));

vi.mock("@/components/ui/notify", () => ({
  notify: {
    error: mocks.notifyError,
    info: vi.fn(),
    success: mocks.notifySuccess,
    warning: mocks.notifyWarning,
  },
}));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock("@/modules/patient-activation/transport/server-actions", () => ({
  completePatientActivationAction: mocks.completePatient,
  getPatientActivationDetailsAction: mocks.details,
}));
vi.mock("@/modules/auth/transport/server-actions", () => ({ loginAction: mocks.login }));
vi.mock("@/modules/workforce/transport/server-actions", () => ({
  completeWorkforceActivationAction: mocks.completeWorkforce,
  previewWorkforceActivationAction: mocks.previewWorkforce,
}));

import { LoginForm } from "../login/login-form";
import { PatientActivationForm } from "./patient/patient-activation-form";
import { WorkforceActivationForm } from "./workforce/workforce-activation-form";

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  if (!container.textContent?.includes("เปิดใช้งานบัญชีแล้ว")) {
    expect(container.querySelector('a[href^="https://liff.line.me/"]')).toBeNull();
  }
  act(() => root.unmount());
  container.remove();
  window.history.replaceState(null, "", "/");
});

/** LG-D4: account-creation screens submit only with the required Terms + Privacy box checked. */
function checkLegalAcceptance(): void {
  const box = document.querySelector<HTMLInputElement>('input[name="acceptLegal"]');
  if (box) box.checked = true;
}

function buttonByText(text: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes(text));
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}

describe("a link check that the system could not finish", () => {
  it.each([
    ["patient", mocks.details, PatientActivationForm, "ตรวจสอบลิงก์เปิดใช้งานไม่สำเร็จ",
      { status: "AVAILABLE", displayName: "สมชาย", hospitalName: "โรงพยาบาล ก", activationExpiresAt: "2026-12-31T00:00:00.000Z" }],
    ["workforce", mocks.previewWorkforce, WorkforceActivationForm, "ตรวจสอบลิงก์ไม่สำเร็จ",
      { status: "SUCCESS", maskedName: "สม***", purpose: "ACTIVATION", hospitalName: null }],
  ] as const)("%s: is not an invalid link, and the retry checks the same one", async (_kind, check, Form, title, answer) => {
    check.mockResolvedValueOnce({ status: "UNAVAILABLE" }).mockResolvedValue(answer);
    window.history.replaceState(null, "", "/activate#one-time-token");
    await act(async () => root.render(createElement(Form, { legal: accountCreationLegalViewFixture() })));
    expect(container.querySelector("h1")?.textContent).toBe(title);
    expect(container.textContent).not.toContain("หมดอายุ");

    await act(async () => buttonByText("ลองอีกครั้ง").click());
    expect(container.querySelector('input[name="password"]')).not.toBeNull();
    expect(check.mock.calls).toEqual([["one-time-token"], ["one-time-token"]]);
  });
});

describe("Login form", () => {
  beforeEach(() => {
    act(() => root.render(createElement(LoginForm, { applicationAccessDenied: false, safeReturnTo: null })));
  });

  it("keeps the entered identifier after rejected credentials", async () => {
    mocks.login.mockResolvedValue({ status: "ERROR", code: "INVALID_CREDENTIALS", message: "ข้อมูลเข้าสู่ระบบไม่ถูกต้อง" });
    container.querySelector<HTMLInputElement>("#nationalId")!.value = "1234567890123";
    container.querySelector<HTMLInputElement>("#password")!.value = "secret-password";

    await act(async () => {
      buttonByText("เข้าสู่ระบบ").click();
    });

    expect(container.querySelector("#login-error")?.textContent).toBe("ข้อมูลเข้าสู่ระบบไม่ถูกต้อง");
    expect(container.querySelector<HTMLInputElement>("#nationalId")!.value).toBe("1234567890123");
  });

  it("reports an unreachable sign-in as a retryable connection failure", async () => {
    mocks.login.mockRejectedValue(new TypeError("Failed to fetch"));
    container.querySelector<HTMLInputElement>("#nationalId")!.value = "1234567890123";
    container.querySelector<HTMLInputElement>("#password")!.value = "secret-password";

    await act(async () => {
      buttonByText("เข้าสู่ระบบ").click();
    });

    expect(container.querySelector("#login-error")?.textContent).toContain("เชื่อมต่อระบบไม่สำเร็จ");
    expect(buttonByText("เข้าสู่ระบบ").disabled).toBe(false);
  });
});

describe("Patient activation form", () => {
  it("LG-D4/LG-D6: the patient screen requires the Terms + Privacy box and offers two optional consents, unchecked", async () => {
    window.history.replaceState(null, "", "/activate/patient#token-1");
    mocks.details.mockResolvedValue({ status: "AVAILABLE", displayName: "สมหญิง ใจดี", hospitalName: "โรงพยาบาลทดสอบ", activationExpiresAt: "2026-10-16T00:00:00.000Z" });
    await act(async () => {
      root.render(createElement(PatientActivationForm, { legal: accountCreationLegalViewFixture({ includeConsents: true }), lineAccountUrl: null }));
    });
    const box = container.querySelector<HTMLInputElement>('input[name="acceptLegal"]');
    expect(box?.required).toBe(true);
    expect(box?.checked).toBe(false);
    const consents = [...container.querySelectorAll<HTMLInputElement>('input[name^="consent."]')];
    expect(consents.map(({ name }) => name)).toEqual(["consent.HEALTH_DATA_DISCLOSURE_CONSENT", "consent.MARKETING_CONSENT"]);
    expect(consents.every(({ checked, required }) => !checked && !required)).toBe(true);
  });

  it("LG-D6: the workforce screen requires the box and offers no consents", async () => {
    window.history.replaceState(null, "", "/activate/workforce#token-1");
    mocks.previewWorkforce.mockResolvedValue({ status: "SUCCESS", maskedName: "ส***", purpose: "ACTIVATION" });
    await act(async () => {
      root.render(createElement(WorkforceActivationForm, { legal: accountCreationLegalViewFixture(), lineAccountUrl: null }));
      await Promise.resolve();
    });
    expect(container.querySelector<HTMLInputElement>('input[name="acceptLegal"]')?.required).toBe(true);
    expect(container.querySelectorAll('input[name^="consent."]')).toHaveLength(0);
  });

  it("keeps the patient link usable and asks again when a newer legal version was published", async () => {
    window.history.replaceState(null, "", "/activate/patient#token-1");
    mocks.details.mockResolvedValue({ status: "AVAILABLE", displayName: "สมหญิง ใจดี", hospitalName: "โรงพยาบาลทดสอบ", activationExpiresAt: "2026-10-16T00:00:00.000Z" });
    mocks.completePatient.mockResolvedValue({ status: "ERROR", code: "LEGAL_VERSION_CHANGED", message: "มีเวอร์ชันใหม่ของข้อกำหนดหรือนโยบาย กรุณาอ่านและยอมรับอีกครั้ง" });
    await act(async () => {
      root.render(createElement(PatientActivationForm, { legal: accountCreationLegalViewFixture({ includeConsents: true }), lineAccountUrl: null }));
    });
    container.querySelector<HTMLInputElement>("#patient-password")!.value = "a-strong-password";
    container.querySelector<HTMLInputElement>("#patient-password-confirmation")!.value = "a-strong-password";
    checkLegalAcceptance();
    await act(async () => {
      buttonByText("เปิดใช้งานบัญชี").click();
    });
    expect(container.textContent).toContain("มีเวอร์ชันใหม่");
    expect(container.textContent).not.toContain("ลิงก์นี้ใช้ไม่ได้แล้ว");
    expect(container.querySelector("form")).not.toBeNull();
  });

  it("offers a retry when the activation link cannot be checked instead of loading forever", async () => {
    window.history.replaceState(null, "", "/activate/patient#token-1");
    mocks.details.mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce({
      status: "AVAILABLE",
      displayName: "สมหญิง ใจดี",
      hospitalName: "โรงพยาบาลทดสอบ",
      activationExpiresAt: "2026-10-16T00:00:00.000Z",
    });

    await act(async () => {
      root.render(createElement(PatientActivationForm, { legal: accountCreationLegalViewFixture({ includeConsents: true }), lineAccountUrl: "https://liff.line.me/1234567890-Test" }));
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain("ตรวจสอบลิงก์เปิดใช้งานไม่สำเร็จ");

    await act(async () => {
      buttonByText("ลองอีกครั้ง").click();
    });

    expect(mocks.details).toHaveBeenCalledTimes(2);
    expect(container.querySelector("dl")?.textContent).toContain("ชื่อสมหญิง ใจดี");
  });

  it("keeps an unconfirmed activation from being submitted again", async () => {
    window.history.replaceState(null, "", "/activate/patient#token-1");
    mocks.details.mockResolvedValue({
      status: "AVAILABLE",
      displayName: "สมหญิง ใจดี",
      hospitalName: "โรงพยาบาลทดสอบ",
      activationExpiresAt: "2026-10-16T00:00:00.000Z",
    });
    mocks.completePatient.mockRejectedValue(new TypeError("Failed to fetch"));
    await act(async () => {
      root.render(createElement(PatientActivationForm, { legal: accountCreationLegalViewFixture({ includeConsents: true }), lineAccountUrl: "https://liff.line.me/1234567890-Test" }));
    });
    container.querySelector<HTMLInputElement>("#patient-password")!.value = "a-strong-password";
    container.querySelector<HTMLInputElement>("#patient-password-confirmation")!.value = "a-strong-password";

    await act(async () => {
      checkLegalAcceptance();
        buttonByText("เปิดใช้งานบัญชี").click();
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "ยังยืนยันผลการเปิดใช้งานไม่ได้",
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("ลองเข้าสู่ระบบด้วยรหัสผ่านที่ตั้งไว้");
    expect(container.querySelector('[role="alert"] button')).toBeNull();
    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector('a[href="/login"]')).not.toBeNull();
    expect(mocks.completePatient).toHaveBeenCalledTimes(1);
  });

  describe("completion results", () => {
    async function submitActivation(): Promise<void> {
      window.history.replaceState(null, "", "/activate/patient#token-1");
      mocks.details.mockResolvedValue({
        status: "AVAILABLE",
        displayName: "สมหญิง ใจดี",
        hospitalName: "โรงพยาบาลทดสอบ",
        activationExpiresAt: "2026-10-16T00:00:00.000Z",
      });
      await act(async () => {
        root.render(createElement(PatientActivationForm, { legal: accountCreationLegalViewFixture({ includeConsents: true }), lineAccountUrl: "https://liff.line.me/1234567890-Test" }));
      });
      container.querySelector<HTMLInputElement>("#patient-password")!.value = "a-strong-password";
      container.querySelector<HTMLInputElement>("#patient-password-confirmation")!.value = "a-strong-password";
      await act(async () => {
        checkLegalAcceptance();
        buttonByText("เปิดใช้งานบัญชี").click();
      });
    }

    it("treats a returned UNAVAILABLE as unconfirmed instead of a failure to retry", async () => {
      mocks.completePatient.mockResolvedValue({
        status: "ERROR",
        code: "UNAVAILABLE",
        message: "ระบบยังไม่สามารถเปิดใช้งานบัญชีได้ กรุณาลองใหม่หรือติดต่อโรงพยาบาล",
      });

      await submitActivation();

      const alert = container.querySelector('[role="alert"]')?.textContent;
      expect(alert).toContain("ยังยืนยันผลการเปิดใช้งานไม่ได้");
      expect(container.textContent).not.toContain("กรุณาลองใหม่หรือติดต่อโรงพยาบาล");
      expect(container.querySelector("form")).toBeNull();
      expect(container.querySelector('a[href="/login"]')).not.toBeNull();
      expect(mocks.completePatient).toHaveBeenCalledTimes(1);
      expect(mocks.notifyError).not.toHaveBeenCalled();
      expect(mocks.notifySuccess).not.toHaveBeenCalled();
    });

    it("keeps invalid passwords inline and editable without a Toast", async () => {
      mocks.completePatient.mockResolvedValue({
        status: "ERROR",
        code: "INVALID_INPUT",
        message: "กรุณาตรวจสอบรหัสผ่านให้ถูกต้อง",
        fieldErrors: { password: "รหัสผ่านต้องมีความยาว 8–128 ตัวอักษร" },
      });

      await submitActivation();

      expect(container.querySelector("#patient-password-error")?.textContent).toContain("8–128");
      expect(buttonByText("เปิดใช้งานบัญชี").disabled).toBe(false);
      expect(mocks.notifyError).not.toHaveBeenCalled();
      expect(mocks.notifySuccess).not.toHaveBeenCalled();
      expect(mocks.notifyWarning).not.toHaveBeenCalled();
    });

    it("explains when a link is expired or already used without claiming success", async () => {
      mocks.completePatient.mockResolvedValue({
        status: "ERROR",
        code: "CONFLICT",
        message: "ลิงก์เปิดใช้งานไม่ถูกต้องหรือหมดอายุ",
      });

      await submitActivation();

      expect(container.textContent).toContain("ลิงก์นี้ใช้ไม่ได้แล้ว");
      expect(container.textContent).toContain("อาจหมดอายุหรือถูกใช้ไปแล้ว");
      expect(container.textContent).not.toContain("ตั้งรหัสผ่านสำเร็จแล้ว");
      expect(document.activeElement).toBe(container.querySelector('[role="status"]'));
      expect(container.querySelector("form")).toBeNull();
      expect(mocks.notifyError).not.toHaveBeenCalled();
      expect(mocks.notifyWarning).not.toHaveBeenCalled();
    });

    it("shows a persistent login confirmation after patient activation succeeds", async () => {
      mocks.completePatient.mockResolvedValue({ status: "SUCCESS" });

      await submitActivation();

      const status = container.querySelector('[role="status"]');
      expect(container.querySelector('a[href="https://liff.line.me/1234567890-Test"]')).not.toBeNull();
      expect(mocks.login).not.toHaveBeenCalled();
      expect(window.location.pathname).toBe("/activate/patient");
      expect(window.location.hash).toBe("");
      expect(container.textContent).toContain("เปิดใช้งานบัญชีแล้ว");
      expect(container.querySelector('a[href="/login"]')?.textContent).toContain("เข้าสู่ระบบ");
      expect(container.querySelector("form")).toBeNull();
      expect(status?.getAttribute("aria-live")).toBe("off");
      expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
      expect(document.activeElement).toBe(status);
      expect(mocks.completePatient).toHaveBeenCalledTimes(1);
      expect(mocks.notifySuccess).not.toHaveBeenCalled();
    });

    it("offers recovery guidance for an expired or consumed patient link", async () => {
      window.history.replaceState(null, "", "/activate/patient#token-1");
      mocks.details.mockResolvedValue({
        status: "INVALID",
        message: "ลิงก์เปิดใช้งานไม่ถูกต้องหรือหมดอายุ",
      });

      await act(async () => {
        root.render(createElement(PatientActivationForm, { legal: accountCreationLegalViewFixture({ includeConsents: true }), lineAccountUrl: "https://liff.line.me/1234567890-Test" }));
      });

      expect(container.textContent).toContain("ลิงก์เปิดใช้งานไม่ถูกต้องหรือหมดอายุ");
      expect(container.textContent).toContain("ขอลิงก์ใหม่จากโรงพยาบาล");
      expect(container.querySelector('[role="alert"]')?.getAttribute("aria-live")).toBe("off");
      expect(document.activeElement).toBe(container.querySelector('[role="alert"]'));
      expect(container.querySelector("form")).toBeNull();
    });
  });

  it.each([
    {
      purpose: "ACTIVATION" as const,
      label: "เปิดใช้งานบัญชี",
      pendingLabel: "กำลังเปิดใช้งานบัญชี...",
      successTitle: "เปิดใช้งานบัญชีแล้ว",
    },
    {
      purpose: "RESET" as const,
      label: "ตั้งรหัสผ่านใหม่",
      pendingLabel: "กำลังตั้งรหัสผ่าน...",
      successTitle: "ตั้งรหัสผ่านใหม่สำเร็จแล้ว",
    },
    {
      purpose: "CHILD_OWNER_ONBOARDING" as const,
      label: "เปิดใช้งานบัญชี",
      pendingLabel: "กำลังเปิดใช้งานบัญชี...",
      successTitle: "เปิดใช้งานบัญชีแล้ว",
    },
  ])("shows a purpose-specific confirmed completion for $purpose", async ({ purpose, label, pendingLabel, successTitle }) => {
    window.history.replaceState(null, "", "/activate/workforce#token-1");
    mocks.previewWorkforce.mockResolvedValue({ status: "SUCCESS", maskedName: "ส*** ใจ***", purpose });
    let finishCompletion: (() => void) | null = null;
    mocks.completeWorkforce.mockImplementation(
      () => new Promise((resolve) => {
        finishCompletion = () => resolve({ status: "SUCCESS" });
      }),
    );

    await act(async () => {
      root.render(createElement(WorkforceActivationForm, { legal: accountCreationLegalViewFixture(), lineAccountUrl: "https://liff.line.me/1234567890-Test" }));
      await Promise.resolve();
    });
    expect(Boolean(container.querySelector('ol[aria-label="ขั้นตอน"]'))).toBe(purpose !== "RESET");
    container.querySelector<HTMLInputElement>("#nationalId")!.value = "1000000000009";
    container.querySelector<HTMLInputElement>("#password")!.value = "a-strong-password";
    container.querySelector<HTMLInputElement>("#passwordConfirmation")!.value = "a-strong-password";
    checkLegalAcceptance();

    await act(async () => {
      buttonByText(label).click();
      await Promise.resolve();
    });

    expect(buttonByText(pendingLabel).disabled).toBe(true);
    expect(container.querySelector('a[href^="https://liff.line.me/"]')).toBeNull();

    await act(async () => {
      finishCompletion?.();
    });

    expect(container.textContent).toContain(successTitle);
    expect(container.querySelector('a[href="/login"]')?.textContent).toContain(purpose === "RESET" ? "ไปหน้าเข้าสู่ระบบ" : "เข้าสู่ระบบ");
    expect(Boolean(container.querySelector('a[href^="https://liff.line.me/"]'))).toBe(purpose !== "RESET");
    expect(container.querySelector('li[aria-current="step"]')?.textContent?.includes("เชื่อมบัญชี LINE") ?? false).toBe(purpose !== "RESET");
    expect(container.querySelector("form")).toBeNull();
    const status = container.querySelector('[role="status"]');
    expect(status?.getAttribute("aria-live")).toBe("off");
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(document.activeElement).toBe(status);
    expect(mocks.completeWorkforce).toHaveBeenCalledTimes(1);
    expect(mocks.login).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/activate/workforce");
  });

  it("names the invited Hospital and platform ADMIN on a Parent OWNER invitation link (ADR-0024)", async () => {
    window.history.replaceState(null, "", "/activate/workforce#token-1");
    mocks.previewWorkforce.mockResolvedValue({
      status: "SUCCESS", maskedName: "ส*** ใจ***", purpose: "PARENT_OWNER_ONBOARDING", hospitalName: "โรงพยาบาลชุมชนใหม่",
    });

    await act(async () => {
      root.render(createElement(WorkforceActivationForm, { legal: accountCreationLegalViewFixture(), lineAccountUrl: "https://liff.line.me/1234567890-Test" }));
      await Promise.resolve();
    });

    const account = container.querySelector("dl")?.textContent;
    expect(account).toContain("ชื่อส*** ใจ***");
    expect(account).toContain("บทบาทแอดมินโรงพยาบาล");
    expect(account).toContain("โรงพยาบาลโรงพยาบาลชุมชนใหม่");
    expect(container.textContent).toContain("คำเชิญจากผู้ดูแลระบบ DEMI เมื่อเปิดใช้งานบัญชี");
    expect(container.textContent).toContain("โรงพยาบาลจะเริ่มใช้งานได้ทันที");
    expect(container.querySelector("#nationalId")).not.toBeNull();
  });

  it.each(["CONFLICT", "FORBIDDEN", "UNAVAILABLE", "INVALID_INPUT"])("never offers LINE onboarding for a workforce %s completion", async (code) => {
    window.history.replaceState(null, "", "/activate/workforce#token-1");
    mocks.previewWorkforce.mockResolvedValue({ status: "SUCCESS", maskedName: "ส***", purpose: "ACTIVATION" });
    mocks.completeWorkforce.mockResolvedValue({ status: "ERROR", code, message: "ดำเนินการไม่สำเร็จ" });
    await act(async () => root.render(createElement(WorkforceActivationForm, { legal: accountCreationLegalViewFixture(), lineAccountUrl: "https://liff.line.me/1234567890-Test" })));
    container.querySelector<HTMLInputElement>("#nationalId")!.value = "1000000000009";
    container.querySelector<HTMLInputElement>("#password")!.value = "a-strong-password";
    container.querySelector<HTMLInputElement>("#passwordConfirmation")!.value = "a-strong-password";
    checkLegalAcceptance();
    await act(async () => buttonByText("เปิดใช้งานบัญชี").click());
    expect(container.textContent).not.toContain("เปิดใช้งานบัญชีแล้ว");
    expect(container.querySelector('a[href^="https://liff.line.me/"]')).toBeNull();
    expect(mocks.completeWorkforce).toHaveBeenCalledOnce();
  });

  it("does not introduce onboarding for an expired or consumed workforce invitation", async () => {
    window.history.replaceState(null, "", "/activate/workforce#token-1");
    mocks.previewWorkforce.mockResolvedValue({ status: "ERROR", message: "ลิงก์หมดอายุหรือถูกใช้แล้ว" });
    await act(async () => root.render(createElement(WorkforceActivationForm, { legal: accountCreationLegalViewFixture(), lineAccountUrl: "https://liff.line.me/1234567890-Test" })));
    expect(container.textContent).toContain("ลิงก์หมดอายุหรือถูกใช้แล้ว");
    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector("ol")).toBeNull();
    expect(mocks.completeWorkforce).not.toHaveBeenCalled();
  });

  it("checks a one-time workforce activation through account sign-in guidance, not token replay", async () => {
    window.history.replaceState(null, "", "/activate/workforce#token-1");
    mocks.previewWorkforce.mockResolvedValue({
      status: "SUCCESS",
      maskedName: "ส*** ใจ***",
      purpose: "ACTIVATION",
    });
    mocks.completeWorkforce.mockRejectedValue(new TypeError("Failed to fetch"));

    await act(async () => {
      root.render(createElement(WorkforceActivationForm, { legal: accountCreationLegalViewFixture(), lineAccountUrl: "https://liff.line.me/1234567890-Test" }));
    });
    container.querySelector<HTMLInputElement>("#nationalId")!.value = "1000000000009";
    container.querySelector<HTMLInputElement>("#password")!.value = "a-strong-password";
    container.querySelector<HTMLInputElement>("#passwordConfirmation")!.value = "a-strong-password";

    checkLegalAcceptance();
    await act(async () => buttonByText("เปิดใช้งานบัญชี").click());

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "ยังยืนยันผลการเปิดใช้งานไม่ได้",
    );
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      "ลองเข้าสู่ระบบด้วยรหัสผ่านที่ตั้งไว้",
    );
    expect(container.querySelector('[role="alert"] button')).toBeNull();
    expect(container.textContent).not.toContain("ตรวจสอบผลของรายการ");
    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector('a[href="/login"]')).not.toBeNull();
    expect(mocks.completeWorkforce).toHaveBeenCalledTimes(1);
  });

  it("offers recovery guidance when a workforce link is expired or already used", async () => {
    window.history.replaceState(null, "", "/activate/workforce#token-1");
    mocks.previewWorkforce.mockResolvedValue({
      status: "ERROR",
      message: "ลิงก์เปิดใช้งานไม่ถูกต้องหรือหมดอายุ",
    });

    await act(async () => {
      root.render(createElement(WorkforceActivationForm, { legal: accountCreationLegalViewFixture(), lineAccountUrl: "https://liff.line.me/1234567890-Test" }));
      await Promise.resolve();
    });

    expect(container.textContent).toContain("ลิงก์เปิดใช้งานไม่ถูกต้องหรือหมดอายุ");
    expect(container.textContent).toContain("ขอลิงก์ใหม่จากแอดมินโรงพยาบาล");
    expect(container.querySelector('[role="alert"]')?.getAttribute("aria-live")).toBe("off");
    expect(document.activeElement).toBe(container.querySelector('[role="alert"]'));
    expect(container.querySelector("form")).toBeNull();
  });
});

describe("activation steps follow the link", () => {
  const legal = accountCreationLegalViewFixture();
  const steps = () => [...container.querySelectorAll('ol[aria-label="ขั้นตอน"] > li')].map((item) => item.getAttribute("aria-current"));
  const counter = () => /ขั้นตอนที่ \d+ จาก \d+/u.exec(container.textContent ?? "")?.[0] ?? null;
  const title = () => {
    const headings = [...container.querySelectorAll("h1")].map(({ textContent }) => textContent);
    expect(headings).toHaveLength(1);
    return headings[0];
  };
  const details = { status: "AVAILABLE", displayName: "สมหญิง ใจดี", hospitalName: "โรงพยาบาลทดสอบ", activationExpiresAt: "2026-10-16T00:00:00.000Z" };
  async function open(kind: "patient" | "workforce", token = "#token-1"): Promise<void> {
    window.history.replaceState(null, "", `/activate/${kind}${token}`);
    await act(async () => {
      root.render(createElement(kind === "patient" ? PatientActivationForm : WorkforceActivationForm, { legal, lineAccountUrl: null }));
      await Promise.resolve();
    });
  }
  function expectNoSteps(): void {
    expect(steps()).toEqual([]);
    expect(counter()).toBeNull();
  }

  it("shows none while the link is being checked, and the checking text is the title", async () => {
    mocks.details.mockReturnValue(new Promise(() => {}));
    await open("patient");
    expect(title()).toBe("กำลังตรวจสอบลิงก์เปิดใช้งาน...");
    expect(container.querySelector('[role="status"] h1')).not.toBeNull();
    expectNoSteps();

    act(() => root.unmount());
    root = createRoot(container);
    mocks.previewWorkforce.mockReturnValue(new Promise(() => {}));
    await open("workforce");
    expect(container.querySelector('[role="status"] h1')?.textContent).toBe("กำลังตรวจสอบลิงก์...");
    expect(container.textContent).toContain("ตั้งรหัสผ่านบัญชี");
    expectNoSteps();
  });

  it.each([
    ["patient", "", "ไม่พบลิงก์เปิดใช้งาน"],
    ["workforce", "", "ไม่พบลิงก์เปิดใช้งาน"],
    ["patient", "#token-1", "ลิงก์เปิดใช้งานไม่ถูกต้องหรือหมดอายุ"],
    ["workforce", "#token-1", "ไม่สามารถใช้ลิงก์นี้ได้"],
  ] as const)("shows none on %s for a missing or invalid link (%s)", async (kind, token, expected) => {
    mocks.details.mockResolvedValue({ status: "INVALID", message: "ลิงก์เปิดใช้งานไม่ถูกต้องหรือหมดอายุ" });
    mocks.previewWorkforce.mockResolvedValue({ status: "ERROR", message: "ลิงก์หมดอายุหรือถูกใช้แล้ว" });
    await open(kind, token);
    expect(title()).toBe(expected);
    expectNoSteps();
  });

  it.each([
    [{ status: "SUCCESS" }, "เปิดใช้งานบัญชีแล้ว", [null, "step"]],
    [{ status: "ERROR", code: "CONFLICT", message: "x" }, "ลิงก์นี้ใช้ไม่ได้แล้ว", []],
    [{ status: "ERROR", code: "UNAVAILABLE", message: "x" }, "ยังยืนยันผลการเปิดใช้งานไม่ได้", []],
  ])("moves from step 1 to the true state for %o", async (result, expectedTitle, expectedSteps) => {
    mocks.details.mockResolvedValue(details);
    mocks.completePatient.mockResolvedValue(result);
    await open("patient");
    expect(title()).toBe("ตั้งรหัสผ่าน");
    expect(steps()).toEqual(["step", null]);
    expect(counter()).toBe("ขั้นตอนที่ 1 จาก 2");
    container.querySelector<HTMLInputElement>("#patient-password")!.value = "a-strong-password";
    container.querySelector<HTMLInputElement>("#patient-password-confirmation")!.value = "a-strong-password";
    checkLegalAcceptance();
    await act(async () => buttonByText("เปิดใช้งานบัญชี").click());
    expect(title()).toBe(expectedTitle);
    expect(steps()).toEqual(expectedSteps);
  });

  it("keeps a password RESET link free of steps, LINE and the legal box", async () => {
    mocks.previewWorkforce.mockResolvedValue({ status: "SUCCESS", maskedName: "ส***", purpose: "RESET" });
    await open("workforce");
    expect(title()).toBe("ตั้งรหัสผ่านใหม่");
    expect(container.textContent).not.toContain("LINE");
    expect(container.querySelector('input[name="acceptLegal"]')).toBeNull();
    expectNoSteps();
  });
});
