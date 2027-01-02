// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { SelfRegistrationForm } from "./self-registration-form";
import { accountCreationLegalViewFixture } from "../../tests/support/legal-fixtures";

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function nationalId(): string {
  const firstTwelveDigits = "123456789012";
  const weightedSum = Array.from(firstTwelveDigits, Number)
    .reduce((sum, digit, index) => sum + digit * (13 - index), 0);
  return `${firstTwelveDigits}${(11 - weightedSum % 11) % 10}`;
}

function response(body: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function setInput(element: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!setter) throw new Error("Missing input value setter");
  act(() => {
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function render(lineAccountUrl: string | null = null): Promise<void> {
  await act(async () => {
    root.render(<SelfRegistrationForm legal={accountCreationLegalViewFixture()} lineAccountUrl={lineAccountUrl} />);
    await Promise.resolve();
  });
}

async function submitForm(options: { acceptLegal?: boolean } = {}): Promise<void> {
  const form = container.querySelector("form");
  if (!form) throw new Error("Missing self-registration form");
  const legalBox = form.querySelector<HTMLInputElement>('input[name="acceptLegal"]');
  if (legalBox) legalBox.checked = options.acceptLegal ?? true;
  await act(async () => {
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    await Promise.resolve();
    await Promise.resolve();
  });
}

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

/** The current step as the panel list says it, or null when no steps are shown; the mobile counter must agree. */
function currentStep(): string | null {
  const items = [...container.querySelectorAll('ol[aria-label="ขั้นตอน"] > li')];
  const counter = /ขั้นตอนที่ (\d+) จาก (\d+)/u.exec(container.textContent ?? "");
  if (items.length === 0) {
    expect(counter).toBeNull();
    return null;
  }
  const index = items.findIndex((item) => item.getAttribute("aria-current") === "step");
  expect(counter?.slice(1)).toEqual([String(index + 1), String(items.length)]);
  return `${index + 1}/${items.length}`;
}

function heading(): HTMLHeadingElement {
  const headings = container.querySelectorAll("h1");
  expect(headings).toHaveLength(1);
  return headings[0]!;
}

/** The full-width actions, without the legal links of the shell. */
function actionLinks(): (string | null)[][] {
  return [...container.querySelectorAll("a.w-full")].map((link) => [link.textContent, link.getAttribute("href")]);
}

async function lookup(...replies: ReturnType<typeof response>[]): Promise<void> {
  const fetchMock = vi.fn();
  for (const reply of replies) fetchMock.mockResolvedValueOnce(reply);
  vi.stubGlobal("fetch", fetchMock);
  await render();
  setInput(container.querySelector<HTMLInputElement>("#registration-national-id")!, nationalId());
  await submitForm();
}

async function completePasswordStep(): Promise<void> {
  await act(async () => container.querySelector<HTMLInputElement>("#registration-name-confirmed")!.click());
  setInput(container.querySelector<HTMLInputElement>("#registration-password")!, "a-valid-password");
  setInput(container.querySelector<HTMLInputElement>("#registration-password-confirmation")!, "a-valid-password");
  await submitForm();
}

const found = () => response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" });

describe("steps and focus on /register", () => {
  it("starts at step 1 and stays there when the person is not found or must retry", async () => {
    await lookup(response({ outcome: "NOT_FOUND", message: "ไม่พบข้อมูลในระบบ" }), response({}, 503));
    expect(currentStep()).toBe("1/3");
    expect(heading().textContent).toBe("ตรวจสอบข้อมูล");
    await submitForm();
    expect(container.textContent).toContain("ลองตรวจสอบอีกครั้ง");
    expect(currentStep()).toBe("1/3");
  });

  it("moves focus to the new title when step 1 becomes step 2, and back when the person starts over", async () => {
    await lookup(found());
    expect(currentStep()).toBe("2/3");
    expect(heading().textContent).toBe("ตั้งรหัสผ่าน");
    expect(document.activeElement).toBe(heading());

    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.trim() === "เริ่มตรวจสอบใหม่")?.click());
    expect(currentStep()).toBe("1/3");
    expect(heading().textContent).toBe("ตรวจสอบข้อมูล");
    expect(document.activeElement).toBe(heading());
  });

  it("does not take focus when the page opens", async () => {
    await render();
    expect(document.activeElement).toBe(document.body);
  });

  it("reaches step 3 only after a confirmed success", async () => {
    await lookup(found(), response({ status: "SUCCESS" }));
    await completePasswordStep();
    expect(heading().textContent).toBe("ลงทะเบียนแล้ว");
    expect(currentStep()).toBe("3/3");
    expect(actionLinks()).toEqual([["เข้าสู่ระบบ", "/login"]]);
    expect(container.querySelector("#registration-success-description")?.textContent).toBe("เข้าสู่ระบบด้วยเลขบัตรประชาชนและรหัสผ่านที่ตั้งไว้");
  });

  it("offers the LINE account entry first on success when it is configured, and nowhere before", async () => {
    const lineAccountUrl = "https://liff.line.me/1234567890-Test";
    await lookup(found(), response({ status: "SUCCESS" }));
    await render(lineAccountUrl);
    expect(actionLinks()).not.toContainEqual(["เชื่อมบัญชี LINE", lineAccountUrl]);
    await completePasswordStep();
    expect(heading().textContent).toBe("ลงทะเบียนแล้ว");
    expect(actionLinks()).toEqual([["เชื่อมบัญชี LINE", lineAccountUrl], ["เข้าสู่ระบบ", "/login"]]);
    expect(container.querySelector("#registration-success-description")?.textContent).toBe("กด “เชื่อมบัญชี LINE” แล้วเข้าสู่ระบบด้วยเลขบัตรประชาชนและรหัสผ่านที่เพิ่งตั้งอีกหนึ่งครั้ง หรือเข้าสู่ระบบผ่านเว็บไซต์");
  });

  it.each([
    ["unconfirmed", response({ status: "ERROR" }, 500), "ยังยืนยันผลการลงทะเบียนไม่ได้"],
    ["rejected", response({ status: "ERROR" }, 409), "ไม่สามารถลงทะเบียนได้"],
  ])("shows no steps for an %s result", async (_name, reply, title) => {
    await lookup(found(), reply);
    await completePasswordStep();
    expect(heading().textContent).toBe(title);
    expect(currentStep()).toBeNull();
  });

  it("shows no steps for an account that is already active, and focuses the title after starting over", async () => {
    await lookup(response({ outcome: "ALREADY_ACTIVE", message: "x" }));
    expect(heading().textContent).toBe("บัญชีนี้เปิดใช้งานแล้ว");
    expect(currentStep()).toBeNull();
    await act(async () => [...container.querySelectorAll("button")].find((button) => button.textContent?.includes("ตรวจสอบเลขบัตรอื่น"))?.click());
    expect(document.activeElement).toBe(heading());
  });

  it("keeps the typed values after a validation error and after a newer legal version", async () => {
    await lookup(found(), response({ status: "ERROR", code: "LEGAL_VERSION_CHANGED", message: "x" }, 409));
    const values = () => ["#registration-password", "#registration-password-confirmation"].map((id) => container.querySelector<HTMLInputElement>(id)?.value);
    setInput(container.querySelector<HTMLInputElement>("#registration-password")!, "a-valid-password");
    setInput(container.querySelector<HTMLInputElement>("#registration-password-confirmation")!, "a-valid-password");
    await submitForm();
    expect(container.querySelector("#registration-name-confirmed-error")?.textContent).toBe("กรุณายืนยันชื่อก่อนตั้งรหัสผ่าน");
    expect(values()).toEqual(["a-valid-password", "a-valid-password"]);

    await act(async () => container.querySelector<HTMLInputElement>("#registration-name-confirmed")!.click());
    await submitForm();
    expect(container.textContent).toContain("มีเวอร์ชันใหม่ของข้อกำหนดหรือนโยบาย");
    expect(values()).toEqual(["a-valid-password", "a-valid-password"]);

    // The refreshed page passes the new versions: only the acceptance is asked again.
    const next = accountCreationLegalViewFixture();
    next.terms.id = "a0000000-0000-4000-8000-0000000000ff";
    await act(async () => root.render(<SelfRegistrationForm legal={next} lineAccountUrl={null} />));
    expect(container.querySelector<HTMLInputElement>('input[name="acceptLegal"]')?.checked).toBe(false);
    expect(container.querySelector<HTMLInputElement>("#registration-name-confirmed")?.checked).toBe(true);
    expect(values()).toEqual(["a-valid-password", "a-valid-password"]);
    expect(currentStep()).toBe("2/3");
  });
});

describe("public self-registration form", () => {
  it("marks an invalid national ID beside the field and keeps it editable", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    await render();

    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, "123");
    await submitForm();

    expect(idInput.getAttribute("aria-invalid")).toBe("true");
    const describedBy = idInput.getAttribute("aria-describedby");
    expect(describedBy && container.querySelector(`#${describedBy}`)?.textContent).toContain("13 หลัก");
    expect(document.activeElement).toBe(idInput);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("submits a 13-digit synthetic ID so the server can apply the deployment policy", async () => {
    vi.stubEnv("DEMI_ALLOW_TEST_NATIONAL_IDS", "true");
    const fetchMock = vi.fn().mockReturnValue(new Promise<Response>(() => {}));
    vi.stubGlobal("fetch", fetchMock);
    await render();

    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, "5".repeat(13));
    await submitForm();

    expect(container.textContent).not.toContain("เลขบัตรประชาชนไม่ถูกต้อง");
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/v1/self-registration/lookup",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ nationalId: "5".repeat(13) }),
      }),
    );
  });

  it("shows server-side checksum validation when the deployment keeps strict validation", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ message: "เลขบัตรประชาชนไม่ถูกต้อง กรุณาตรวจทานทีละหลัก" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    await render();

    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, "5".repeat(13));
    await submitForm();

    expect(fetchMock).toHaveBeenCalledOnce();
    expect(idInput.getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector(`[id="${idInput.getAttribute("aria-describedby")}"]`)?.textContent).toContain("เลขบัตรประชาชนไม่ถูกต้อง กรุณาตรวจทานทีละหลัก");
    expect(document.activeElement).toBe(idInput);
    expect(container.textContent).not.toContain("กรุณารอสักครู่แล้วลองอีกครั้ง");
  });

  it("shows only a masked name before password entry", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await render();

    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    expect(container.textContent).toContain("สมชาย ใจ***");
    // N-D3: the hint tells a person what to do when the name is not theirs.
    expect(container.textContent).toContain("หากไม่ใช่ กรุณาอย่าตั้งรหัสผ่าน และติดต่อโรงพยาบาล");
    expect(container.textContent).not.toContain("ตรวจสอบชื่อก่อนตั้งรหัสผ่าน");
    expect(container.textContent).toContain("ยืนยันว่าเป็นชื่อของข้าพเจ้า");
    expect(container.textContent).not.toContain("โรงพยาบาลทดสอบ");
    expect(container.textContent).not.toContain("HN-");
    expect(container.textContent).not.toContain("เบอร์โทร");
    expect(container.textContent).not.toContain("สมชาย ใจดี");
    expect(fetchMock).toHaveBeenCalledWith("/api/v1/self-registration/lookup", expect.objectContaining({ cache: "no-store", referrerPolicy: "no-referrer" }));
  });

  it("shows the same not-found wording returned by the public contract", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      response({ outcome: "NOT_FOUND", message: "ไม่พบข้อมูลในระบบ กรุณาติดต่อโรงพยาบาลที่ดูแลคุณ" }),
    ));
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    expect(container.textContent).toContain("ไม่พบข้อมูลในระบบ กรุณาติดต่อโรงพยาบาลที่ดูแลคุณ");
    expect(container.textContent).not.toContain("ALREADY_ACTIVE");
    expect(container.textContent).not.toContain("โรงพยาบาลทดสอบ");
    expect(container.textContent).not.toContain("HN-");
    expect(container.textContent).not.toContain("อสม.");
  });

  it("offers a retry action for rate limiting and service outages", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ outcome: "RETRY", message: "ลองใหม่ภายหลัง" }, 429))
      .mockResolvedValueOnce(response({ outcome: "NOT_FOUND", message: "ไม่พบข้อมูลในระบบ กรุณาติดต่อโรงพยาบาลที่ดูแลคุณ" }));
    vi.stubGlobal("fetch", fetchMock);
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    expect(container.textContent).toContain("กรุณารอสักครู่แล้วลองอีกครั้ง");
    await act(async () => {
      Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes("ลองตรวจสอบอีกครั้ง"))?.click();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(expect.objectContaining({
      body: JSON.stringify({ nationalId: nationalId() }),
    }));
    expect(container.textContent).toContain("ยังไม่พบข้อมูลสำหรับลงทะเบียน");
  });

  it("shows a safe retry action when the national ID lookup cannot connect", async () => {
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    expect(container.textContent).toContain("ระบบยังไม่พร้อมตรวจสอบข้อมูลในขณะนี้");
    expect(container.textContent).not.toContain("RETRY");
    expect(container.querySelector('button[type="button"]')?.textContent).toContain("ลองตรวจสอบอีกครั้ง");
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("shows password requirements and places a confirmation mismatch beside its field", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" }),
    );
    vi.stubGlobal("fetch", fetchMock);
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    expect(container.textContent).toContain("อย่างน้อย 8 ตัวอักษร");
    expect(container.querySelector("#registration-password")?.getAttribute("minLength")).toBe("8");
    const checkbox = container.querySelector<HTMLInputElement>("#registration-name-confirmed");
    const password = container.querySelector<HTMLInputElement>("#registration-password");
    const confirmation = container.querySelector<HTMLInputElement>("#registration-password-confirmation");
    if (!checkbox || !password || !confirmation) throw new Error("Missing password setup fields");
    await act(async () => checkbox.click());
    setInput(password, "a-valid-password");
    setInput(confirmation, "a-different-password");
    await submitForm();

    expect(confirmation.getAttribute("aria-invalid")).toBe("true");
    const describedBy = confirmation.getAttribute("aria-describedby");
    expect(describedBy && container.querySelector(`#${describedBy}`)?.textContent).toContain("รหัสผ่านไม่ตรงกัน");
    expect(document.activeElement).toBe(confirmation);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(container.querySelector<HTMLInputElement>("#registration-password")?.value).toBe("a-valid-password");
  });

  async function reachPasswordStep(fetchMock: ReturnType<typeof vi.fn>): Promise<void> {
    vi.stubGlobal("fetch", fetchMock);
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();
    const checkbox = container.querySelector<HTMLInputElement>("#registration-name-confirmed");
    const password = container.querySelector<HTMLInputElement>("#registration-password");
    const confirmation = container.querySelector<HTMLInputElement>("#registration-password-confirmation");
    if (!checkbox || !password || !confirmation) throw new Error("Missing password setup fields");
    await act(async () => checkbox.click());
    setInput(password, "a-valid-password");
    setInput(confirmation, "a-valid-password");
  }

  it("LG-D4: requires the Terms + Privacy box and offers no consents (ADR-0028)", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" }));
    await reachPasswordStep(fetchMock);
    expect(container.querySelector<HTMLInputElement>('input[name="acceptLegal"]')?.required).toBe(true);
    expect(container.querySelectorAll('input[name^="consent."]')).toHaveLength(0);

    await submitForm({ acceptLegal: false });

    expect(container.textContent).toContain("กรุณายอมรับข้อกำหนดและเงื่อนไขการใช้บริการ");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("keeps the capability and asks again when a newer legal version was published", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" }))
      .mockResolvedValueOnce(response({ status: "ERROR", code: "LEGAL_VERSION_CHANGED", message: "x" }, 409));
    await reachPasswordStep(fetchMock);
    await submitForm();

    expect(container.textContent).toContain("มีเวอร์ชันใหม่ของข้อกำหนดหรือนโยบาย");
    expect(container.querySelector("#registration-password")).not.toBeNull();
    expect(container.textContent).not.toContain("ไม่สามารถลงทะเบียนได้ กรุณาเริ่มตรวจสอบใหม่");
  });

  it("shows a durable completion only after a successful response and clears the form", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" }))
      .mockResolvedValueOnce(response({ status: "SUCCESS" }));
    vi.stubGlobal("fetch", fetchMock);
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    const checkbox = container.querySelector<HTMLInputElement>("#registration-name-confirmed");
    const password = container.querySelector<HTMLInputElement>("#registration-password");
    const confirmation = container.querySelector<HTMLInputElement>("#registration-password-confirmation");
    if (!checkbox || !password || !confirmation) throw new Error("Missing password setup fields");
    await act(async () => checkbox.click());
    setInput(password, "a-valid-password");
    setInput(confirmation, "a-valid-password");
    await submitForm();

    expect(container.textContent).toContain("ลงทะเบียนแล้ว");
    expect(container.textContent).toContain("เข้าสู่ระบบด้วยเลขบัตรประชาชนและรหัสผ่านที่ตั้งไว้");
    expect(container.querySelector('a[href="/login"]')?.textContent).toContain("เข้าสู่ระบบ");
    expect(container.querySelector("form")).toBeNull();
    const status = container.querySelector('[role="status"]');
    expect(status?.getAttribute("aria-live")).toBe("off");
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(document.activeElement).toBe(status);
    expect(container.textContent).not.toContain("single-use-capability");
    expect(container.textContent).not.toContain("a-valid-password");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[1]).toEqual(expect.objectContaining({
      body: JSON.stringify({
        token: "single-use-capability",
        nationalId: nationalId(),
        password: "a-valid-password",
        passwordConfirmation: "a-valid-password",
        nameConfirmed: true,
        acceptLegal: { termsVersionId: accountCreationLegalViewFixture().terms.id, privacyVersionId: accountCreationLegalViewFixture().privacy.id },
      }),
    }));
  });

  it("treats a lost completion response as unconfirmed and prevents a duplicate request", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" }))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchMock);
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    const checkbox = container.querySelector<HTMLInputElement>("#registration-name-confirmed");
    const password = container.querySelector<HTMLInputElement>("#registration-password");
    const confirmation = container.querySelector<HTMLInputElement>("#registration-password-confirmation");
    if (!checkbox || !password || !confirmation) throw new Error("Missing password setup fields");
    await act(async () => checkbox.click());
    setInput(password, "a-valid-password");
    setInput(confirmation, "a-valid-password");
    await submitForm();

    expect(container.textContent).toContain("ยังยืนยันผลการลงทะเบียนไม่ได้");
    expect(container.textContent).toContain("กรุณาอย่าส่งข้อมูลซ้ำ");
    expect(container.textContent).toContain("หากตั้งรหัสผ่านแล้วให้ลองเข้าสู่ระบบ");
    expect(container.textContent).not.toContain("ลงทะเบียนสำเร็จ");
    expect(container.querySelector("form")).toBeNull();
    expect(container.querySelector('a[href="/login"]')).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("shows a focused generic validation summary and preserves correctable values on HTTP 400", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" }))
      .mockResolvedValueOnce(response({ status: "ERROR", message: "internal detail" }, 400));
    vi.stubGlobal("fetch", fetchMock);
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    const checkbox = container.querySelector<HTMLInputElement>("#registration-name-confirmed");
    const password = container.querySelector<HTMLInputElement>("#registration-password");
    const confirmation = container.querySelector<HTMLInputElement>("#registration-password-confirmation");
    if (!checkbox || !password || !confirmation) throw new Error("Missing password setup fields");
    await act(async () => checkbox.click());
    setInput(password, "a-valid-password");
    setInput(confirmation, "a-valid-password");
    await submitForm();

    const summary = container.querySelector('[role="alert"]');
    expect(summary?.textContent).toContain("ตรวจสอบข้อมูลก่อนส่งอีกครั้ง");
    expect(summary?.textContent).toContain("ตรวจสอบข้อมูลที่กรอกแล้วลองอีกครั้ง");
    expect(summary?.textContent).not.toContain("internal detail");
    expect(summary?.getAttribute("aria-live")).toBe("off");
    expect(document.activeElement).toBe(summary);
    expect(container.querySelector("form")).not.toBeNull();
    expect(container.querySelector<HTMLInputElement>("#registration-name-confirmed")?.checked).toBe(true);
    expect(container.querySelector<HTMLInputElement>("#registration-password")?.value).toBe("a-valid-password");
    expect(container.querySelector<HTMLInputElement>("#registration-password-confirmation")?.value).toBe("a-valid-password");
    expect(container.querySelector<HTMLInputElement>("#registration-password")?.getAttribute("aria-invalid")).toBeNull();
  });

  it("checks only length on the client and shows the server's password policy reason beside the field", async () => {
    const reason = "รหัสผ่านนี้ถูกใช้บ่อยหรือเดาง่ายเกินไป กรุณาตั้งรหัสผ่านอื่น";
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" }))
      .mockResolvedValueOnce(response({ status: "ERROR", code: "PASSWORD_POLICY_REJECTED", message: reason }, 400));
    vi.stubGlobal("fetch", fetchMock);
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    const checkbox = container.querySelector<HTMLInputElement>("#registration-name-confirmed");
    const password = container.querySelector<HTMLInputElement>("#registration-password");
    const confirmation = container.querySelector<HTMLInputElement>("#registration-password-confirmation");
    if (!checkbox || !password || !confirmation) throw new Error("Missing password setup fields");
    await act(async () => checkbox.click());
    setInput(password, "ที่นี่น");
    setInput(confirmation, "ที่นี่น");
    await submitForm();
    expect(container.querySelector("#registration-password-error")?.textContent).toBe("รหัสผ่านต้องมีความยาว 8–128 ตัวอักษร");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Eight code points (Thai combining marks count) pass the client; the server then refuses with a reason.
    setInput(password, "password");
    setInput(confirmation, "password");
    await submitForm();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(password.getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector("#registration-password-error")?.textContent).toBe(reason);
    expect(container.querySelector<HTMLInputElement>("#registration-password")?.value).toBe("password");
  });

  it("treats a success body paired with HTTP 400 as unconfirmed", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" }))
      .mockResolvedValueOnce(response({ status: "SUCCESS" }, 400));
    vi.stubGlobal("fetch", fetchMock);
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    const checkbox = container.querySelector<HTMLInputElement>("#registration-name-confirmed");
    const password = container.querySelector<HTMLInputElement>("#registration-password");
    const confirmation = container.querySelector<HTMLInputElement>("#registration-password-confirmation");
    if (!checkbox || !password || !confirmation) throw new Error("Missing password setup fields");
    await act(async () => checkbox.click());
    setInput(password, "a-valid-password");
    setInput(confirmation, "a-valid-password");
    await submitForm();

    expect(container.textContent).toContain("ยังยืนยันผลการลงทะเบียนไม่ได้");
    expect(container.textContent).not.toContain("ลงทะเบียนแล้ว");
    expect(container.querySelector("form")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not claim success for a rejected completion", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" }))
      .mockResolvedValueOnce(response({ status: "ERROR", message: "not available" }, 409));
    vi.stubGlobal("fetch", fetchMock);
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    const checkbox = container.querySelector<HTMLInputElement>("#registration-name-confirmed");
    const password = container.querySelector<HTMLInputElement>("#registration-password");
    const confirmation = container.querySelector<HTMLInputElement>("#registration-password-confirmation");
    if (!checkbox || !password || !confirmation) throw new Error("Missing password setup fields");
    await act(async () => checkbox.click());
    setInput(password, "a-valid-password");
    setInput(confirmation, "a-valid-password");
    await submitForm();

    expect(container.textContent).toContain("ไม่สามารถลงทะเบียนได้");
    expect(container.textContent).not.toContain("ลงทะเบียนแล้ว");
    expect(container.querySelector("form")).toBeNull();
    expect(document.activeElement).toBe(container.querySelector('[role="alert"]'));
    expect(container.querySelector('button[type="button"]')?.textContent).toContain("เริ่มตรวจสอบใหม่");
  });

  it("treats a malformed completion response as unconfirmed", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response({ outcome: "FOUND", capability: "single-use-capability", maskedName: "สมชาย ใจ***" }))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => { throw new SyntaxError("invalid response"); },
      });
    vi.stubGlobal("fetch", fetchMock);
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    const checkbox = container.querySelector<HTMLInputElement>("#registration-name-confirmed");
    const password = container.querySelector<HTMLInputElement>("#registration-password");
    const confirmation = container.querySelector<HTMLInputElement>("#registration-password-confirmation");
    if (!checkbox || !password || !confirmation) throw new Error("Missing password setup fields");
    await act(async () => checkbox.click());
    setInput(password, "a-valid-password");
    setInput(confirmation, "a-valid-password");
    await submitForm();

    expect(container.textContent).toContain("ยังยืนยันผลการลงทะเบียนไม่ได้");
    expect(container.textContent).not.toContain("ลงทะเบียนแล้ว");
    expect(container.querySelector("form")).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("offers login and recovery links for an already active account", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(
      response({ outcome: "ALREADY_ACTIVE", message: "บัญชีนี้เปิดใช้งานแล้ว" }),
    ));
    await render();
    const idInput = container.querySelector<HTMLInputElement>("#registration-national-id");
    if (!idInput) throw new Error("Missing National ID input");
    setInput(idInput, nationalId());
    await submitForm();

    expect(container.textContent).toContain("บัญชีนี้เปิดใช้งานแล้ว");
    expect(container.textContent).toContain("ติดต่อโรงพยาบาลที่ดูแลเพื่อยืนยันตัวตนและขอรีเซ็ตรหัสผ่าน");
    expect(document.activeElement).toBe(container.querySelector('[role="status"]'));
    expect(container.querySelector('a[href="/login"]')).not.toBeNull();
    expect(container.querySelector('a[href="/recover"]')).not.toBeNull();
  });
});
