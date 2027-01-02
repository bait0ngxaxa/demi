// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

type ContactInput = { email: string; expectedVersion: number };
type ContactResult =
  | { status: "IDLE" }
  | { status: "SUCCESS"; email: string | null; version: number }
  | { status: "ERROR"; code: "VALIDATION" | "CONFLICT" | "FORBIDDEN" | "UNAVAILABLE"; message: string; fieldErrors?: { email: string } };

type ReadResult = { status: "SUCCESS"; email: string | null; version: number } | { status: "ERROR"; message: string };

const mocks = vi.hoisted(() => ({
  read: vi.fn<() => Promise<ReadResult>>(),
  save: vi.fn<(input: ContactInput) => Promise<ContactResult>>(),
  setReminders: vi.fn(),
  notify: {
    success: vi.fn<(message: string) => void>(),
    error: vi.fn<(message: string) => void>(),
    warning: vi.fn<(message: string) => void>(),
    info: vi.fn<(message: string) => void>(),
  },
}));

vi.mock("@/modules/account-settings/transport/server-actions", () => ({
  readOwnContactEmailAction: mocks.read,
  saveOwnContactEmailAction: mocks.save,
  setMedicationLineRemindersAction: mocks.setReminders,
}));
vi.mock("@/components/ui/notify", () => ({ notify: mocks.notify }));

import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";

import { ContactSettingsForm } from "./contact-settings-form";

let container: HTMLDivElement;
let root: Root;
let rootUnmounted: boolean;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  rootUnmounted = false;
  vi.clearAllMocks();
});

afterEach(() => {
  if (!rootUnmounted) act(() => root.unmount());
  container.remove();
});

function mount(): void {
  act(() => root.render(createElement(ContactSettingsForm, {
    initial: { email: "old@example.test", version: 3 },
    patient: null,
  })));
}

function query<T extends Element>(selector: string): T {
  const element = container.querySelector<T>(selector);
  if (!element) throw new Error(`Missing element: ${selector}`);
  return element;
}

function changeEmail(value: string): void {
  const input = query<HTMLInputElement>("#contact-email");
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  valueSetter?.call(input, value);
  act(() => input.dispatchEvent(new Event("input", { bubbles: true })));
}

function dispatchSubmit(): void {
  query<HTMLFormElement>("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
}

async function submit(): Promise<void> {
  await act(async () => {
    dispatchSubmit();
    await Promise.resolve();
  });
}

describe("ContactSettingsForm email notifications", () => {
  it("notifies after confirmed saves, synchronizes the returned email/version, and allows separate submissions", async () => {
    mocks.save
      .mockResolvedValueOnce({ status: "SUCCESS", email: "saved@example.test", version: 4 })
      .mockResolvedValueOnce({ status: "SUCCESS", email: "second-saved@example.test", version: 5 });
    mount();
    changeEmail("first-draft@example.test");

    await submit();

    expect(mocks.save).toHaveBeenNthCalledWith(1, { email: "first-draft@example.test", expectedVersion: 3 });
    expect(query<HTMLInputElement>("#contact-email").value).toBe("saved@example.test");
    expect(container.textContent).toContain("บันทึกอีเมลติดต่อแล้ว");
    expect(mocks.notify.success).toHaveBeenCalledTimes(1);
    expect(mocks.notify.success).toHaveBeenCalledWith("บันทึกอีเมลแล้ว");
    expect(mocks.notify.success.mock.calls.flat().join(" ")).not.toContain("saved@example.test");

    act(() => root.render(createElement(ContactSettingsForm, {
      initial: { email: "old@example.test", version: 3 },
      patient: null,
    })));
    expect(mocks.notify.success).toHaveBeenCalledTimes(1);

    changeEmail("second-draft@example.test");
    await submit();
    expect(mocks.save).toHaveBeenNthCalledWith(2, { email: "second-draft@example.test", expectedVersion: 4 });
    expect(mocks.notify.success).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["VALIDATION", "none"],
    ["CONFLICT", "none"],
    ["FORBIDDEN", "error"],
  ] as const)("maps confirmed %s results to %s toast feedback", async (code, expectedToast) => {
    mocks.save.mockResolvedValue({ status: "ERROR", code, message: "ตรวจสอบข้อมูลและโหลดการตั้งค่าล่าสุด" });
    mount();
    changeEmail("private@example.test");

    await submit();

    expect(container.textContent).toContain("ตรวจสอบข้อมูลและโหลดการตั้งค่าล่าสุด");
    expect(query<HTMLInputElement>("#contact-email").value).toBe("private@example.test");
    expect(mocks.notify.success).not.toHaveBeenCalled();
    expect(mocks.notify.warning).not.toHaveBeenCalled();
    if (expectedToast === "error") expect(mocks.notify.error).toHaveBeenCalledTimes(1);
    else expect(mocks.notify.error).not.toHaveBeenCalled();
    expect(mocks.notify.error.mock.calls.flat().join(" ")).not.toContain("private@example.test");
  });

  it.each([
    ["UNAVAILABLE", { status: "ERROR", code: "UNAVAILABLE", message: "บันทึกข้อมูลติดต่อไม่สำเร็จ กรุณาลองใหม่" }],
    ["IDLE", { status: "IDLE" }],
  ] as const)("keeps %s unconfirmed without changing the email/version or inviting a retry", async (_name, result) => {
    mocks.save.mockResolvedValue(result);
    mount();
    changeEmail("private@example.test");

    await submit();

    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(query<HTMLInputElement>("#contact-email").value).toBe("private@example.test");
    expect(container.textContent).toContain("ระบบยังยืนยันผลการบันทึกไม่ได้");
    expect(container.textContent).not.toContain("บันทึกข้อมูลติดต่อไม่สำเร็จ");
    expect(query<HTMLButtonElement>('button[type="submit"]').disabled).toBe(true);
    expect(mocks.notify.success).not.toHaveBeenCalled();
    expect(mocks.notify.error).not.toHaveBeenCalled();
    expect(mocks.notify.warning).not.toHaveBeenCalled();

    await submit();
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it("keeps a thrown request unconfirmed without toast, state sync, or automatic retry", async () => {
    mocks.save.mockRejectedValue(new TypeError("raw internal error"));
    mount();
    changeEmail("private@example.test");

    await submit();

    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(query<HTMLInputElement>("#contact-email").value).toBe("private@example.test");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("ระบบยังยืนยันผลการบันทึกไม่ได้");
    expect(mocks.notify.success).not.toHaveBeenCalled();
    expect(mocks.notify.error).not.toHaveBeenCalled();
    expect(mocks.notify.warning).not.toHaveBeenCalled();
  });

  it("prevents duplicate saves and toasts while the save is pending", async () => {
    let resolveAction: ((result: ContactResult) => void) | undefined;
    mocks.save.mockImplementation(() => new Promise((resolve) => {
      resolveAction = resolve;
    }));
    mount();
    changeEmail("once@example.test");

    await act(async () => {
      dispatchSubmit();
      dispatchSubmit();
    });

    expect(mocks.save).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveAction?.({ status: "SUCCESS", email: "once@example.test", version: 4 });
      await Promise.resolve();
    });

    expect(mocks.notify.success).toHaveBeenCalledTimes(1);
  });

  it("does not show a stale toast when the settings page unmounts before a result", async () => {
    let resolveAction: ((result: ContactResult) => void) | undefined;
    mocks.save.mockImplementation(() => new Promise((resolve) => {
      resolveAction = resolve;
    }));
    mount();
    changeEmail("before-navigation@example.test");

    await act(async () => {
      dispatchSubmit();
    });
    act(() => {
      root.unmount();
      rootUnmounted = true;
    });

    await act(async () => {
      resolveAction?.({ status: "SUCCESS", email: "before-navigation@example.test", version: 4 });
      await Promise.resolve();
    });

    expect(mocks.notify.success).not.toHaveBeenCalled();
  });
});

describe("ContactSettingsForm keeps the draft and the answer together", () => {
  const email = (): HTMLInputElement => query<HTMLInputElement>("#contact-email");
  const saveButton = (): HTMLButtonElement => query<HTMLButtonElement>('button[type="submit"]');
  const emailError = (): string => (email().getAttribute("aria-describedby")?.split(" ") ?? [])
    .map((id) => document.getElementById(id)).find((node) => node?.classList.contains("text-danger"))?.textContent ?? "";

  it("locks the email while it is being saved, so the answer cannot replace a newer edit", async () => {
    let resolveAction: ((result: ContactResult) => void) | undefined;
    mocks.save.mockImplementation(() => new Promise((resolve) => { resolveAction = resolve; }));
    mount();
    changeEmail("a@example.test");
    await submit();

    expect(email().disabled).toBe(true);
    expect(email().value).toBe("a@example.test");
    expect(saveButton().textContent).toContain("กำลังบันทึก");

    await act(async () => resolveAction?.({ status: "SUCCESS", email: "a@example.test", version: 4 }));
    expect(email().disabled).toBe(false);
    expect(saveButton().disabled).toBe(true);
    await submit();
    expect(mocks.save).toHaveBeenCalledTimes(1);

    changeEmail("b@example.test");
    expect(container.textContent).not.toContain("บันทึกอีเมลติดต่อแล้ว");
    expect(email().value).toBe("b@example.test");
  });

  it("names a wrong email at the field without sending it, and sends the corrected one", async () => {
    mocks.save.mockResolvedValue({ status: "SUCCESS", email: "name@example.test", version: 4 });
    mount();
    changeEmail("name@example");
    await submit();

    expect(mocks.save).not.toHaveBeenCalled();
    expect(email().value).toBe("name@example");
    expect(email().getAttribute("aria-invalid")).toBe("true");
    expect(emailError()).toContain("อีเมลไม่ถูกต้อง");
    expect(container.textContent).not.toContain("โหลดข้อมูลล่าสุด");

    changeEmail("name@example.test");
    expect(emailError()).toBe("");
    await submit();
    expect(mocks.save).toHaveBeenCalledWith({ email: "name@example.test", expectedVersion: 3 });
  });

  it("shows a refusal of the server at the field, unlocked and focused", async () => {
    mocks.save.mockResolvedValueOnce({
      status: "ERROR", code: "VALIDATION", message: "ยังไม่ได้บันทึก กรุณาแก้ช่องที่แจ้งไว้", fieldErrors: { email: "อีเมลไม่ถูกต้อง" },
    });
    mount();
    changeEmail("refused@example.test");
    await submit();
    expect(emailError()).toBe("อีเมลไม่ถูกต้อง");
    expect(email().disabled).toBe(false);
    expect(document.activeElement).toBe(email());
    expect(query('[role="alert"]').textContent).toContain("ยังไม่ได้บันทึก");
  });

  it("clears the optional email", async () => {
    mocks.save.mockResolvedValue({ status: "SUCCESS", email: null, version: 4 });
    mount();
    changeEmail("");
    await submit();
    expect(mocks.save).toHaveBeenCalledWith({ email: "", expectedVersion: 3 });
    expect(email().value).toBe("");
    expect(saveButton().disabled).toBe(true);
    expect(container.textContent).toContain("บันทึกอีเมลติดต่อแล้ว");
  });

  it("keeps the email locked while the outcome is unknown", async () => {
    mocks.save.mockRejectedValue(new TypeError("Failed to fetch"));
    mount();
    changeEmail("private@example.test");
    await submit();
    expect(email().disabled).toBe(true);
    expect(email().value).toBe("private@example.test");
    expect(saveButton().disabled).toBe(true);
  });

  it("moves a lost focus to the answer, and leaves it alone when the user has moved on", async () => {
    let resolveAction: ((result: ContactResult) => void) | undefined;
    mocks.save.mockImplementationOnce(() => new Promise((resolve) => { resolveAction = resolve; }));
    mount();
    changeEmail("a@example.test");
    // The focus stays on the page body: a browser takes it from a field that becomes disabled, and jsdom does not.
    await submit();
    await act(async () => resolveAction?.({ status: "SUCCESS", email: "a@example.test", version: 4 }));
    expect(document.activeElement?.textContent).toBe("บันทึกอีเมลติดต่อแล้ว");

    const elsewhere = document.createElement("button");
    document.body.append(elsewhere);
    mocks.save.mockResolvedValue({ status: "SUCCESS", email: "b@example.test", version: 5 });
    changeEmail("b@example.test");
    elsewhere.focus();
    await submit();
    expect(document.activeElement).toBe(elsewhere);
    elsewhere.remove();
  });

  it("explains an expired session without claiming a save or a missing permission", async () => {
    mocks.save.mockResolvedValue({ status: "ERROR", code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE });
    mount();
    changeEmail("draft@example.test");
    await submit();
    expect(query('[role="alert"]').textContent).toBe(SESSION_EXPIRED_MESSAGE);
    expect(container.textContent).not.toContain("บันทึกอีเมลติดต่อแล้ว");
    expect(email().value).toBe("draft@example.test");
    expect(mocks.notify.success).not.toHaveBeenCalled();
    expect(mocks.notify.error).not.toHaveBeenCalled();
  });
});

describe("a contact email save that the server refused as a conflict", () => {
  const refusal = { status: "ERROR", code: "CONFLICT", message: "ยังบันทึกไม่ได้ กรุณาโหลดข้อมูลล่าสุด" } as const;
  const email = (): HTMLInputElement => query<HTMLInputElement>("#contact-email");
  const saveButton = (): HTMLButtonElement => query<HTMLButtonElement>('button[type="submit"]');
  const button = (label: string): HTMLButtonElement | undefined => [...container.querySelectorAll("button")].find((item) => item.textContent === label);
  async function press(label: string): Promise<void> {
    const target = button(label);
    if (!target) throw new Error(`Missing button: ${label}`);
    await act(async () => target.click());
  }
  async function refused(draft = "draft@example.test"): Promise<void> {
    mocks.save.mockResolvedValueOnce(refusal);
    mount();
    changeEmail(draft);
    await submit();
  }

  it("keeps the draft and sends nothing again, also after another edit", async () => {
    await refused();
    expect(email().value).toBe("draft@example.test");
    expect(query('[role="alert"]').textContent).toContain(refusal.message);
    expect(document.activeElement?.contains(button("โหลดข้อมูลล่าสุด") ?? null)).toBe(true);

    await submit();
    changeEmail("edited@example.test");
    expect(saveButton().disabled).toBe(true);
    await submit();
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(button("โหลดข้อมูลล่าสุด")).toBeDefined();
  });

  it("shows both emails and saves the draft only after it is chosen, with the version that was read", async () => {
    await refused();
    mocks.read.mockResolvedValue({ status: "SUCCESS", email: "other@example.test", version: 7 });
    await press("โหลดข้อมูลล่าสุด");
    expect(query('[role="alert"]').textContent).toContain("other@example.test");
    expect(query('[role="alert"]').textContent).toContain("draft@example.test");
    expect(email().value).toBe("draft@example.test");
    expect(email().disabled).toBe(true);
    expect(saveButton().disabled).toBe(true);
    // Enter right after the answer must not choose for the user.
    expect(document.activeElement?.tagName).toBe("DIV");
    await submit();
    expect(mocks.save).toHaveBeenCalledOnce();

    await press("ใช้ข้อมูลที่ฉันแก้ไข");
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(container.textContent).toContain("ยังไม่ได้บันทึก");
    expect(email().value).toBe("draft@example.test");
    mocks.save.mockResolvedValueOnce({ status: "SUCCESS", email: "draft@example.test", version: 8 });
    await submit();
    expect(mocks.save).toHaveBeenNthCalledWith(2, { email: "draft@example.test", expectedVersion: 7 });
    expect(container.textContent).toContain("บันทึกอีเมลติดต่อแล้ว");
    expect(container.textContent).not.toContain("ยังไม่ได้บันทึก");
  });

  it("uses the saved email without another save when the user chooses it", async () => {
    await refused();
    mocks.read.mockResolvedValue({ status: "SUCCESS", email: "other@example.test", version: 7 });
    await press("โหลดข้อมูลล่าสุด");
    await press("ใช้ข้อมูลที่บันทึกไว้");
    expect(email().value).toBe("other@example.test");
    expect(saveButton().disabled).toBe(true);
    expect(mocks.save).toHaveBeenCalledOnce();

    mocks.save.mockResolvedValueOnce({ status: "SUCCESS", email: "next@example.test", version: 8 });
    changeEmail("next@example.test");
    await submit();
    expect(mocks.save).toHaveBeenNthCalledWith(2, { email: "next@example.test", expectedVersion: 7 });
  });

  it.each([
    ["a refused read", () => mocks.read.mockResolvedValueOnce({ status: "ERROR", message: "ยังโหลดข้อมูลล่าสุดไม่ได้" }), "ยังโหลดข้อมูลล่าสุดไม่ได้"],
    ["a lost read", () => mocks.read.mockRejectedValueOnce(new TypeError("Failed to fetch")), "ยังโหลดข้อมูลล่าสุดไม่ได้"],
    ["an expired session", () => mocks.read.mockResolvedValueOnce({ status: "ERROR", message: SESSION_EXPIRED_MESSAGE }), SESSION_EXPIRED_MESSAGE],
  ])("keeps the draft and the way to load again after %s", async (_name, fail, message) => {
    await refused();
    fail();
    await press("โหลดข้อมูลล่าสุด");
    expect(query('[role="alert"]').textContent).toContain(message);
    expect(email().value).toBe("draft@example.test");
    expect(saveButton().disabled).toBe(true);
    await submit();
    expect(mocks.save).toHaveBeenCalledOnce();

    mocks.read.mockResolvedValueOnce({ status: "SUCCESS", email: "other@example.test", version: 7 });
    await press("โหลดข้อมูลล่าสุด");
    expect(button("ใช้ข้อมูลที่ฉันแก้ไข")).toBeDefined();
  });

  it("is a new conflict when the email changes again after it was read", async () => {
    await refused();
    mocks.read.mockResolvedValueOnce({ status: "SUCCESS", email: "other@example.test", version: 7 });
    await press("โหลดข้อมูลล่าสุด");
    await press("ใช้ข้อมูลที่ฉันแก้ไข");
    mocks.save.mockResolvedValueOnce(refusal);
    await submit();
    expect(mocks.save).toHaveBeenCalledTimes(2);
    expect(saveButton().disabled).toBe(true);
    expect(container.textContent).not.toContain("other@example.test");
    mocks.read.mockResolvedValueOnce({ status: "SUCCESS", email: "third@example.test", version: 8 });
    await press("โหลดข้อมูลล่าสุด");
    expect(query('[role="alert"]').textContent).toContain("third@example.test");
    expect(email().value).toBe("draft@example.test");
  });

  it("does not claim a change when the saved email is still the one on the page", async () => {
    await refused();
    mocks.read.mockResolvedValue({ status: "SUCCESS", email: "old@example.test", version: 3 });
    await press("โหลดข้อมูลล่าสุด");
    expect(container.textContent).not.toContain("ถูกเปลี่ยน");
    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(saveButton().disabled).toBe(false);
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it("has nothing left to save when the saved email equals the draft", async () => {
    await refused();
    mocks.read.mockResolvedValue({ status: "SUCCESS", email: "draft@example.test", version: 7 });
    await press("โหลดข้อมูลล่าสุด");
    expect(container.textContent).toContain("ตรงกับที่บันทึกไว้แล้ว");
    expect(saveButton().disabled).toBe(true);
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it("names an empty email on both sides", async () => {
    await refused("");
    mocks.read.mockResolvedValue({ status: "SUCCESS", email: "other@example.test", version: 7 });
    await press("โหลดข้อมูลล่าสุด");
    expect(query('[role="alert"]').textContent).toContain("คุณแก้ไขไม่ระบุ");
    await press("ใช้ข้อมูลที่ฉันแก้ไข");
    mocks.save.mockResolvedValueOnce({ status: "SUCCESS", email: null, version: 8 });
    await submit();
    expect(mocks.save).toHaveBeenNthCalledWith(2, { email: "", expectedVersion: 7 });
  });

  it("reads once for rapid clicks", async () => {
    await refused();
    let answer: ((result: ReadResult) => void) | undefined;
    mocks.read.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    const load = button("โหลดข้อมูลล่าสุด");
    await act(async () => {
      load?.click();
      load?.click();
    });
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(email().disabled).toBe(true);
    await act(async () => answer?.({ status: "SUCCESS", email: "other@example.test", version: 7 }));
    expect(button("ใช้ข้อมูลที่บันทึกไว้")).toBeDefined();
  });
});

describe("the medication reminder preference", () => {
  const section = (): HTMLElement => query<HTMLElement>('[aria-labelledby="medication-line-reminder-heading"]');
  async function turnOn(): Promise<void> {
    act(() => root.render(createElement(ContactSettingsForm, {
      initial: { email: null, version: 0 },
      patient: { appointment: { enabled: false, canEnable: true }, medication: { enabled: false, canEnable: true } },
    })));
    await act(async () => section().querySelector("button")?.click());
  }

  it("asks for a reload, and offers no other try, when the outcome is open", async () => {
    mocks.setReminders.mockResolvedValue({ status: "ERROR", code: "UNAVAILABLE", message: "ข้อความจากระบบ" });
    await turnOn();
    expect(section().textContent).toContain("ยังยืนยันผลรายการนี้ไม่ได้");
    expect(section().textContent).not.toContain("ข้อความจากระบบ");
    expect(section().textContent).toContain("สถานะ: ปิด");
    expect(section().querySelectorAll<HTMLButtonElement>("button")[1]?.disabled).toBe(true);
  });

  it("shows a known refusal and allows another try", async () => {
    mocks.setReminders.mockResolvedValue({ status: "ERROR", message: "กรุณาตรวจสอบการเชื่อม LINE" });
    await turnOn();
    expect(section().textContent).toContain("กรุณาตรวจสอบการเชื่อม LINE");
    expect(section().textContent).not.toContain("ยังยืนยันผลรายการนี้ไม่ได้");
    expect(section().querySelector<HTMLButtonElement>("button")?.disabled).toBe(false);
  });
});
