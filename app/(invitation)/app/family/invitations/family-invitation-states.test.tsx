// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { CAREGIVER_RESOURCE_ACCEPTANCE_TEXTS } from "@/modules/family/domain/caregiver-sharing-contract";
import { FAMILY_APPOINTMENT_ACCEPTANCE_TEXTS, FAMILY_APPOINTMENT_LATEST_READ_CONTRACT } from "@/modules/family/domain/appointment-grant-contract";
import { PLATFORM_ADMIN_CAREGIVER_INVITATION_MESSAGE } from "@/modules/family/domain/family-access";
import { CAREGIVER_INVITATION_UNAVAILABLE_MESSAGE } from "@/modules/family/transport/action-state";

import { accountCreationLegalViewFixture } from "../../../../../tests/support/legal-fixtures";

const mocks = vi.hoisted(() => ({
  preview: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  accept: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  reject: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  refresh: vi.fn(),
  admin: vi.fn<() => Promise<boolean>>(),
  legalView: vi.fn(),
}));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: mocks.refresh, push: vi.fn() }),
}));
vi.mock("@/modules/family/transport/server-actions", () => ({
  acceptCaregiverInvitationAction: mocks.accept,
  previewCaregiverInvitationAction: mocks.preview,
  rejectCaregiverInvitationAction: mocks.reject,
}));
vi.mock("@/modules/family/transport/appointment-grant-page-context", () => ({ isSignedInPlatformAdminViewer: mocks.admin }));
vi.mock("@/modules/legal/transport/legal-page-context", () => ({ getAccountCreationLegalView: mocks.legalView }));
vi.mock("@/lib/env/server", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/env/server")>()), getLineWorkspaceLiffId: () => null }));
vi.mock("../../../../workspace-liff-history", () => ({ WorkspaceLiffHistory: () => null }));

import { FamilyInvitationPreview } from "./family-invitation-preview";
import FamilyInvitationPage from "./page";

const token = "d".repeat(43);
const loginHref = `/login#${token}`;
const sharing = { relationshipLabel: "บุตร", appointmentHospitalCount: 2, appointmentHospitalNames: null, resources: ["MEDICATION" as const] };
const details = { expiresAt: "2026-10-17T00:00:00.000Z", patientDisplayName: "สมชาย ใจดี", acceptanceContractVersion: "family-delegation-v1", requestedSharing: sharing };
const needsAccount = { status: "NEEDS_ACCOUNT", invitation: details };
const ready = (invitationStatus: string): unknown => ({ status: "READY", invitation: { ...details, invitationStatus } });
const checkError = { status: "ERROR", message: "ไม่สามารถตรวจสอบคำเชิญได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง" };

let container: HTMLDivElement;
let root: Root;
const legal = accountCreationLegalViewFixture();

async function open(fragment = token, view = legal): Promise<void> {
  window.history.replaceState(null, "", `/app/family/invitations#${fragment}`);
  await act(async () => root.render(<FamilyInvitationPreview legal={view} />));
}
const button = (label: string): HTMLButtonElement => {
  const found = [...container.querySelectorAll("button")].find(({ textContent }) => textContent === label);
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
};
const click = (label: string): Promise<void> => act(async () => button(label).click());
const links = (): (string | null)[][] => [...container.querySelectorAll('main a:not([href^="/legal/"])')].map((link) => [link.textContent, link.getAttribute("href")]);
const field = (name: string): HTMLInputElement => {
  const input = container.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (!input) throw new Error(`Missing field ${name}`);
  return input;
};
/** The only h1, and the step shown in the mobile counter (null when no steps are shown). */
function state(): { h1: string | null; step: string | null } {
  const headings = [...container.querySelectorAll("h1")];
  expect(headings).toHaveLength(1);
  expect(container.querySelectorAll("main")).toHaveLength(1);
  const step = /ขั้นตอนที่ \d จาก \d/u.exec(container.textContent ?? "")?.[0] ?? null;
  expect(container.querySelectorAll("ol > li")).toHaveLength(step ? 2 : 0);
  return { h1: headings[0]?.textContent ?? null, step };
}
const values = { nationalId: "1101700203451", givenName: "สมหญิง", familyName: "ใจดี", password: "correct horse battery", passwordConfirmation: "correct horse battery" };
function fillForm(): void {
  for (const [name, value] of Object.entries(values)) field(name).value = value;
  field("acceptLegal").checked = true;
}
const typed = (): Record<string, string> => Object.fromEntries(Object.keys(values).map((name) => [name, field(name).value]));
const answerClaim = (body: unknown, status = 200): void => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status })));
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.resetAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("one state at a time, each with one h1", () => {
  it("checking", async () => {
    mocks.preview.mockReturnValue(new Promise(() => undefined));
    await open();
    expect(state()).toEqual({ h1: "กำลังตรวจสอบคำเชิญ...", step: null });
    expect(container.querySelector('[role="status"] h1')).not.toBeNull();
  });

  it("a new account is needed: details, sharing above the form, and step 1 of 2", async () => {
    mocks.preview.mockResolvedValue(needsAccount);
    await open();
    expect(state()).toEqual({ h1: "สร้างบัญชีผู้ดูแล", step: "ขั้นตอนที่ 1 จาก 2" });
    expect([...container.querySelectorAll("dt")].map(({ textContent }) => textContent)).toEqual(["ผู้ป่วย", "ความสัมพันธ์", "คำเชิญหมดอายุ"]);
    const text = container.textContent ?? "";
    const order = ["เมื่อตอบรับ คุณจะได้รับสิทธิ์ดูข้อมูลต่อไปนี้", "2 หน่วยบริการที่ผู้ป่วยเลือก", FAMILY_APPOINTMENT_ACCEPTANCE_TEXTS[FAMILY_APPOINTMENT_LATEST_READ_CONTRACT],
      CAREGIVER_RESOURCE_ACCEPTANCE_TEXTS.MEDICATION, "เลขบัตรประชาชน 13 หลัก", "สร้างบัญชีและตอบรับคำเชิญ"].map((part) => text.indexOf(part));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(field("acceptLegal").checked).toBe(false);
    for (const name of ["givenName", "familyName"]) {
      expect(document.getElementById(field(name).getAttribute("aria-describedby") ?? "")?.textContent).toBe("ผู้ป่วยจะเห็นชื่อนี้ในรายการครอบครัว");
    }
    expect(links()).toEqual([["มีบัญชีแล้ว เข้าสู่ระบบ", loginHref]]);
  });

  it("leaves the relationship out when the patient gave none", async () => {
    mocks.preview.mockResolvedValue({ status: "NEEDS_ACCOUNT", invitation: { ...details, requestedSharing: { ...sharing, relationshipLabel: null } } });
    await open();
    expect([...container.querySelectorAll("dt")].map(({ textContent }) => textContent)).toEqual(["ผู้ป่วย", "คำเชิญหมดอายุ"]);
  });

  it("sign-in needed: no patient name, and the token stays in the fragment of the login link", async () => {
    mocks.preview.mockResolvedValue({ status: "NEEDS_LOGIN", message: "กรุณาเข้าสู่ระบบด้วยบัญชีผู้รับคำเชิญ" });
    await open();
    expect(state()).toEqual({ h1: "กรุณาเข้าสู่ระบบด้วยบัญชีผู้รับคำเชิญ", step: null });
    expect(container.textContent).not.toContain("สมชาย");
    expect(links()).toEqual([["เข้าสู่ระบบ", loginHref]]);
  });

  it.each([
    ["ACCEPTED", "ตอบรับคำเชิญนี้แล้ว", ["ไปหน้าครอบครัวและผู้ดูแล", "/app/family"]],
    ["REJECTED", "คำเชิญนี้ใช้ไม่ได้แล้ว", ["ไปหน้าแรก", "/app"]],
    ["REVOKED", "คำเชิญนี้ใช้ไม่ได้แล้ว", ["ไปหน้าแรก", "/app"]],
    ["EXPIRED", "คำเชิญนี้ใช้ไม่ได้แล้ว", ["ไปหน้าแรก", "/app"]],
  ])("an invitation that is already %s", async (status, h1, link) => {
    mocks.preview.mockResolvedValue(ready(status));
    await open();
    expect(state()).toEqual({ h1, step: null });
    expect(container.querySelector("form")).toBeNull();
    expect(links()).toEqual([link]);
  });

  it.each([["malformed", "malformed"], ["unknown", token]])("a %s token gives the same page", async (_kind, fragment) => {
    mocks.preview.mockResolvedValue({ status: "INVALID", message: CAREGIVER_INVITATION_UNAVAILABLE_MESSAGE });
    await open(fragment);
    expect(state()).toEqual({ h1: CAREGIVER_INVITATION_UNAVAILABLE_MESSAGE, step: null });
    expect(container.textContent).toContain("กรุณาขอคำเชิญใหม่จากผู้ป่วย");
    expect(links()).toEqual([["ไปหน้าแรก", "/app"]]);
  });

  it("a platform ADMIN: refused before the legal view or the token is read", async () => {
    mocks.admin.mockResolvedValue(true);
    container.innerHTML = renderToStaticMarkup(await FamilyInvitationPage());
    expect(state()).toEqual({ h1: PLATFORM_ADMIN_CAREGIVER_INVITATION_MESSAGE, step: null });
    expect(links()).toEqual([["ไปหน้าแรก", "/app"]]);
    expect(mocks.legalView).not.toHaveBeenCalled();
    expect(mocks.preview).not.toHaveBeenCalled();
  });
});

describe("a check that fails", () => {
  it("offers a retry for a returned ERROR and for a lost connection, and then shows the answer", async () => {
    mocks.preview.mockResolvedValueOnce(checkError).mockRejectedValueOnce(new TypeError("Failed to fetch")).mockResolvedValueOnce(needsAccount);
    await open();
    expect(state()).toEqual({ h1: "ตรวจสอบคำเชิญไม่สำเร็จ", step: null });
    expect(container.textContent).toContain(checkError.message);
    await click("ลองอีกครั้ง");
    expect(state().h1).toBe("ตรวจสอบคำเชิญไม่สำเร็จ");
    expect(container.textContent).toContain("เชื่อมต่อระบบไม่สำเร็จ");
    await click("ลองอีกครั้ง");
    expect(state().h1).toBe("สร้างบัญชีผู้ดูแล");
    expect(mocks.preview.mock.calls).toEqual([[token], [token], [token]]);
  });

  it.each([["ERROR", () => Promise.resolve(checkError)], ["a lost connection", () => Promise.reject(new TypeError("Failed to fetch"))]])(
    "while an answer is unconfirmed, %s keeps the invitation, its one alert and the leave-page guard", async (_kind, failure) => {
      mocks.preview.mockResolvedValueOnce(ready("PENDING")).mockImplementationOnce(failure);
      mocks.accept.mockRejectedValue(new TypeError("Failed to fetch"));
      await open();
      await click("ยอมรับคำเชิญเป็นผู้ดูแล");
      await click("ตรวจสอบสถานะคำเชิญ");
      expect(state().h1).toBe("คำเชิญเป็นผู้ดูแล");
      expect(container.querySelectorAll('[role="alert"]')).toHaveLength(1);
      expect(button("ยอมรับคำเชิญเป็นผู้ดูแล").disabled).toBe(true);
      const unload = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(unload);
      expect(unload.defaultPrevented).toBe(true);
    });
});

describe("answering", () => {
  it.each([
    ["ยอมรับคำเชิญเป็นผู้ดูแล", mocks.accept, "รับคำเชิญเป็นผู้ดูแลแล้ว", ["ไปหน้าครอบครัวและผู้ดูแล", "/app/family"]],
    ["ปฏิเสธคำเชิญ", mocks.reject, "ปฏิเสธคำเชิญแล้ว", ["ไปหน้าแรก", "/app"]],
  ])("%s moves focus to its result", async (label, action, message, link) => {
    mocks.preview.mockResolvedValue(ready("PENDING"));
    action.mockResolvedValue({ status: "SUCCESS", message });
    await open();
    expect(state()).toEqual({ h1: "คำเชิญเป็นผู้ดูแล", step: null });
    await click(label);
    expect(state()).toEqual({ h1: message, step: null });
    expect(document.activeElement?.querySelector("h1")?.textContent).toBe(message);
    expect(links()).toEqual([link]);
  });

  it("shows only the error of the last answer", async () => {
    mocks.preview.mockResolvedValue(ready("PENDING"));
    mocks.accept.mockResolvedValue({ status: "ERROR", message: "ตอบรับไม่ได้" });
    mocks.reject.mockResolvedValue({ status: "ERROR", message: "ปฏิเสธไม่ได้" });
    await open();
    await click("ยอมรับคำเชิญเป็นผู้ดูแล");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("ตอบรับไม่ได้");
    await click("ปฏิเสธคำเชิญ");
    expect([...container.querySelectorAll('[role="alert"]')].map(({ textContent }) => textContent)).toEqual(["ปฏิเสธไม่ได้"]);
  });
});

describe("creating the account", () => {
  beforeEach(() => mocks.preview.mockResolvedValue(needsAccount));

  it("shows step 2 with focus on the result, in the same shell", async () => {
    answerClaim({ status: "ACCEPTED" });
    await open();
    const main = container.querySelector("main");
    fillForm();
    await click("สร้างบัญชีและตอบรับคำเชิญ");
    expect(state()).toEqual({ h1: "สร้างบัญชีและตอบรับคำเชิญแล้ว", step: "ขั้นตอนที่ 2 จาก 2" });
    expect(container.querySelector("main")).toBe(main);
    expect(document.activeElement?.querySelector("h1")?.textContent).toBe("สร้างบัญชีและตอบรับคำเชิญแล้ว");
    expect(links()).toEqual([["เข้าสู่ระบบ", "/login"]]);
  });

  it("keeps what was typed after a refused submit and after a newer legal version", async () => {
    answerClaim({ status: "ERROR", message: "ไม่สามารถสร้างบัญชีได้" }, 400);
    await open();
    fillForm();
    await click("สร้างบัญชีและตอบรับคำเชิญ");
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("ไม่สามารถสร้างบัญชีได้");
    expect(typed()).toEqual(values);

    answerClaim({ status: "ERROR", code: "LEGAL_VERSION_CHANGED", message: "ข้อกำหนดมีฉบับใหม่" }, 409);
    await click("สร้างบัญชีและตอบรับคำเชิญ");
    expect(mocks.refresh).toHaveBeenCalledOnce();
    const newer = { ...legal, terms: { ...legal.terms, id: "99999999-9999-4999-8999-999999999999" } };
    await act(async () => root.render(<FamilyInvitationPreview legal={newer} />));
    expect(typed()).toEqual(values);
    // The new version has to be accepted again.
    expect(field("acceptLegal").checked).toBe(false);
    expect(state().h1).toBe("สร้างบัญชีผู้ดูแล");
  });

  const errorAt = (name: string): string | null | undefined => {
    expect(field(name).getAttribute("aria-invalid")).toBe("true");
    return document.getElementById(field(name).getAttribute("aria-describedby") ?? "")?.textContent;
  };

  it("checks the shape before the request and shows each error at its field", async () => {
    answerClaim({ status: "ACCEPTED" }, 201);
    await open();
    fillForm();
    field("nationalId").value = "0000000000000";
    field("familyName").value = " ";
    field("password").value = "short";
    await click("สร้างบัญชีและตอบรับคำเชิญ");

    expect(fetch).not.toHaveBeenCalled();
    expect(errorAt("nationalId")).toBe("กรุณากรอกเลขบัตรประชาชน 13 หลักให้ถูกต้อง");
    expect(errorAt("familyName")).toBe("กรุณากรอกนามสกุล");
    expect(errorAt("password")).toBe("รหัสผ่านต้องมีความยาว 8–128 ตัวอักษร");
    expect(errorAt("passwordConfirmation")).toBe("รหัสผ่านไม่ตรงกัน กรุณากรอกให้ตรงกัน");
    expect(field("givenName").getAttribute("aria-invalid")).toBeNull();
    expect(document.activeElement).toBe(field("nationalId"));
  });

  it.each([
    [{ status: "ERROR", code: "INVALID_FIELDS", fields: ["nationalId"], message: "กรุณาตรวจสอบข้อมูลที่กรอก" }, "nationalId", "กรุณากรอกเลขบัตรประชาชน 13 หลักให้ถูกต้อง"],
    [{ status: "ERROR", code: "PASSWORD_POLICY_REJECTED", message: "รหัสผ่านนี้เดาง่ายเกินไป" }, "password", "รหัสผ่านนี้เดาง่ายเกินไป"],
  ])("shows a shape or password answer of the server at its field: %o", async (body, name, message) => {
    answerClaim(body, 400);
    await open();
    fillForm();
    await click("สร้างบัญชีและตอบรับคำเชิญ");
    expect(errorAt(name)).toBe(message);
    expect(typed()).toEqual(values);
  });

  it.each([
    ["a lost connection", async (): Promise<Response> => { throw new TypeError("Failed to fetch"); }],
    ["an unreadable answer", async (): Promise<Response> => new Response("<html>", { status: 200 })],
    ["a 503", async (): Promise<Response> => Response.json({ status: "ERROR", message: "ระบบไม่พร้อม" }, { status: 503 })],
  ])("%s: the account may exist, so signing in comes first", async (_name, respond) => {
    vi.stubGlobal("fetch", vi.fn(respond));
    await open();
    fillForm();
    await click("สร้างบัญชีและตอบรับคำเชิญ");
    expect(state()).toEqual({ h1: "ยังยืนยันผลการสร้างบัญชีไม่ได้", step: null });
    expect(container.textContent).toContain("หากเข้าไม่ได้ ให้เปิดลิงก์คำเชิญอีกครั้ง");
    expect(links()).toEqual([["ลองเข้าสู่ระบบ", loginHref]]);
    expect(container.querySelector("form")).toBeNull();
  });
});
