// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const liff = vi.hoisted(() => ({ init: vi.fn(), isLoggedIn: vi.fn(), getIDToken: vi.fn() }));
vi.mock("@line/liff", () => ({ default: liff }));

const token = "a".repeat(43);
let container: HTMLDivElement;
let root: Root;

const heading = (): string | null => {
  const headings = container.querySelectorAll("h1");
  expect(headings).toHaveLength(1);
  expect(container.querySelectorAll("main")).toHaveLength(1);
  expect(container.querySelector("ol")).toBeNull();
  return headings[0]?.textContent ?? null;
};
const answers = (...bodies: unknown[]): void => {
  const queue = bodies.map((body) => new Response(JSON.stringify(body), { status: 200 }));
  vi.stubGlobal("fetch", vi.fn(async () => queue.shift()));
};
async function open(finishInit: Promise<void> = Promise.resolve()): Promise<void> {
  // The LIFF initialization is shared by one document, so each case loads the module anew.
  vi.resetModules();
  liff.init.mockReturnValue(finishInit);
  window.history.replaceState(null, "", `/line/account/recover#${token}`);
  const { LinePasswordRecoveryClient } = await import("./line-password-recovery-client");
  await act(async () => root.render(<LinePasswordRecoveryClient liffId="1234567890-states" />));
}
async function submit(): Promise<void> {
  for (const input of container.querySelectorAll("input")) input.value = "correct horse battery";
  await act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  liff.isLoggedIn.mockReset().mockReturnValue(true);
  liff.getIDToken.mockReset().mockReturnValue("line-id-token");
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

describe("LINE password form: one h1 in each state", () => {
  it("LOADING, READY and COMPLETED share one shell that stays mounted", async () => {
    let finishInit = (): void => undefined;
    answers({ status: "READY" }, { status: "COMPLETED" });
    await open(new Promise((done) => { finishInit = done; }));
    const main = container.querySelector("main");
    expect(heading()).toBe("กำลังยืนยันบัญชี LINE…");
    expect(container.querySelector('[role="status"] h1')).not.toBeNull();

    await act(async () => finishInit());
    expect(heading()).toBe("ตั้งรหัสผ่านใหม่");
    expect(window.location.hash).toBe("");
    for (const input of container.querySelectorAll("input")) expect(container.querySelector(`label[for="${input.id}"]`)).not.toBeNull();

    await submit();
    expect(heading()).toBe("ตั้งรหัสผ่านใหม่แล้ว");
    expect(container.querySelector("main")).toBe(main);
  });

  it.each([
    ["EXPIRED", "ลิงก์นี้ใช้ไม่ได้แล้ว"],
    ["OTHER_LINE", "บัญชี LINE นี้ใช้ยืนยันลิงก์ไม่ได้"],
    ["INELIGIBLE", "ใช้การตั้งรหัสผ่านทาง LINE ไม่ได้"],
  ])("%s", async (status, title) => {
    answers({ status });
    await open();
    expect(heading()).toBe(title);
  });

  it.each([
    ["the server could not check the link", async (): Promise<Response> => Response.json({ status: "UNAVAILABLE" }, { status: 503 })],
    ["the request was lost", async (): Promise<Response> => { throw new TypeError("Failed to fetch"); }],
    ["the answer was unreadable", async (): Promise<Response> => new Response("<html>", { status: 502 })],
  ])("%s: the link is not called expired, and the retry uses the same link", async (_name, first) => {
    const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(first).mockResolvedValueOnce(Response.json({ status: "READY" }));
    vi.stubGlobal("fetch", fetcher);
    await open();
    expect(heading()).toBe("ตรวจสอบลิงก์ไม่สำเร็จ");
    expect(container.textContent).not.toContain("หมดอายุ");
    expect(window.location.hash).toBe("");

    await act(async () => container.querySelector("button")?.click());
    expect(heading()).toBe("ตั้งรหัสผ่านใหม่");
    expect(fetcher.mock.calls.map(([, init]) => (JSON.parse(String(init?.body)) as { token: string }).token)).toEqual([token, token]);
  });

  it("LIFF did not start: the retry starts it again and still finds the link", async () => {
    answers({ status: "READY" });
    await open(Promise.reject(new Error("LIFF init failed")));
    expect(heading()).toBe("ตรวจสอบลิงก์ไม่สำเร็จ");

    liff.init.mockResolvedValue(undefined);
    await act(async () => container.querySelector("button")?.click());
    expect(heading()).toBe("ตั้งรหัสผ่านใหม่");
  });

  it("LINE_UNAVAILABLE keeps the link that reopens it in LINE", async () => {
    liff.isLoggedIn.mockReturnValue(false);
    await open();
    expect(heading()).toBe("เปิดลิงก์ใน LINE");
    expect(container.querySelector(`a[href="https://liff.line.me/1234567890-states/recover#${token}"]`)?.textContent).toBe("เปิดลิงก์ใน LINE");
  });

  it("UNCERTAIN", async () => {
    answers({ status: "READY" }, { status: "ERROR", code: "OUTCOME_UNCERTAIN" });
    await open();
    await submit();
    expect(heading()).toBe("ยังยืนยันผลการตั้งรหัสผ่านไม่ได้");
  });
});

describe("LINE password form: what was typed stays", () => {
  const inputs = (): HTMLInputElement[] => [...container.querySelectorAll("input")];
  const type = (...values: string[]): void => inputs().forEach((input, index) => { input.value = values[index] ?? ""; });
  const send = async (): Promise<void> => act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());

  it("different passwords: the error is at the confirmation field, and both passwords stay", async () => {
    answers({ status: "READY" });
    await open();
    type("correct horse battery", "correct horse batterz");
    await send();

    const [, confirmation] = inputs();
    expect(confirmation?.getAttribute("aria-invalid")).toBe("true");
    expect(container.querySelector(`[id="${confirmation?.getAttribute("aria-describedby")}"]`)?.textContent).toBe("รหัสผ่านไม่ตรงกัน กรุณากรอกให้ตรงกัน");
    expect(document.activeElement).toBe(confirmation);
    expect(inputs().map(({ value }) => value)).toEqual(["correct horse battery", "correct horse batterz"]);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("shows the busy state while the request runs, and keeps the passwords after a refusal", async () => {
    let answer: (response: Response) => void = () => undefined;
    vi.stubGlobal("fetch", vi.fn()
      .mockResolvedValueOnce(Response.json({ status: "READY" }))
      .mockReturnValueOnce(new Promise<Response>((resolve) => { answer = resolve; })));
    await open();
    type("correct horse battery", "correct horse battery");
    await send();
    expect(container.querySelector("form")?.getAttribute("aria-busy")).toBe("true");
    expect(container.textContent).toContain("กำลังตั้งรหัสผ่าน…");

    await act(async () => answer(Response.json({ status: "ERROR", code: "PASSWORD_REJECTED" }, { status: 400 })));
    expect(container.querySelector("form")?.getAttribute("aria-busy")).toBe("false");
    expect(container.textContent).toContain("ระบบไม่ยอมรับรหัสผ่านนี้");
    expect(inputs().map(({ value }) => value)).toEqual(["correct horse battery", "correct horse battery"]);
  });
});
