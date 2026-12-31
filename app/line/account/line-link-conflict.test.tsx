// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  init: vi.fn(), isLoggedIn: vi.fn(), isInClient: vi.fn(), getContext: vi.fn(),
  getIDToken: vi.fn(), getAccessToken: vi.fn(), closeWindow: vi.fn(), login: vi.fn(), switchAccount: vi.fn(),
}));
vi.mock("@line/liff", () => ({ default: h }));
vi.mock("@/modules/auth/transport/server-actions", () => ({ switchDemiAccountForLineAction: h.switchAccount }));
import { LineAccountClient } from "./line-account-client";

type Initial = Parameters<typeof LineAccountClient>[0]["initial"];
const unlinked: Initial = { status: "UNLINKED", canUnlink: false, reachability: null, menuState: null, cleanupState: null };
const linked: Initial = { status: "LINKED", canUnlink: true, reachability: "FRIEND", menuState: "APPLIED", cleanupState: null };
const conflictMessage = "LINE นี้หรือบัญชี DEMI นี้เชื่อมกับอีกบัญชีหนึ่งอยู่ หากต้องการเปลี่ยนบัญชี ให้เข้าสู่ระบบด้วยบัญชี DEMI ที่เชื่อมอยู่เดิม แล้วกด “ยกเลิกการเชื่อมต่อ LINE” ก่อน จากนั้นเข้าสู่ระบบด้วยบัญชีใหม่แล้วเชื่อมอีกครั้ง";
const serverText = "ข้อความจากระบบ";
let container: HTMLDivElement;
let root: Root;
const fetcher = vi.fn<typeof fetch>();

function buttons(label: string): HTMLButtonElement[] {
  return [...container.querySelectorAll("button")].filter((item) => item.textContent === label);
}
async function click(label: string): Promise<void> {
  const [found] = buttons(label);
  if (!found) throw new Error(`Missing button: ${label}`);
  await act(async () => found.click());
}
function password(): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>('input[name="currentPassword"]');
  if (!input) throw new Error("Missing password input");
  return input;
}
async function mount(initial: Initial): Promise<void> {
  await act(async () => root.render(<LineAccountClient initial={initial} liffId="123-app" publicOrigin="https://demi.example.org" linePasswordRecoveryAvailable={false}
    lifecycleReadiness={{ state: "READY" }} disconnection={{ state: "NONE", canRelink: true, obligations: [] }} />));
}
/** Intents succeed with a new ID each time; every other request gets `respond`. */
function route(respond: () => Promise<Response>): void {
  let issued = 0;
  fetcher.mockImplementation(async (url) => {
    if (url !== "/api/line/account/intents") return respond();
    issued += 1;
    return Response.json({ intentId: `intent-${issued}`, challenge: `challenge-${issued}` });
  });
}
async function submitLink(): Promise<void> {
  await click("เชื่อมบัญชี LINE นี้");
  const input = password();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, "synthetic-password");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("ยืนยันเชื่อมบัญชี");
}
function expectOrdinaryFailure(message: string): void {
  const alert = container.querySelector('[role="alert"]');
  expect(alert?.textContent).toBe(message);
  expect(document.activeElement).toBe(alert);
  expect(container.textContent).not.toContain(conflictMessage);
  expect(buttons("ใช้บัญชี DEMI อื่น")).toHaveLength(0);
  expect(buttons("ลองใหม่")).toHaveLength(1);
}

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  vi.resetAllMocks();
  h.init.mockResolvedValue(undefined); h.isLoggedIn.mockReturnValue(true); h.isInClient.mockReturnValue(true);
  h.getContext.mockReturnValue({ viewType: "full" }); h.getIDToken.mockReturnValue("id-proof"); h.getAccessToken.mockReturnValue("access-proof");
  vi.stubGlobal("fetch", fetcher);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("LINE link conflict", () => {
  it("explains the change, focuses the message and offers another DEMI account first, then a retry", async () => {
    route(async () => Response.json({ error: serverText, code: "LINE_BINDING_CONFLICT" }, { status: 409 }));
    h.switchAccount.mockResolvedValue({ status: "ERROR", message: "ทดสอบการออกจากระบบ" });
    await mount(unlinked);
    await submitLink();

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe(conflictMessage);
    expect(document.activeElement).toBe(alert);
    expect(container.textContent).not.toContain(serverText);
    const [accountSwitch, retry] = [buttons("ใช้บัญชี DEMI อื่น"), buttons("ลองใหม่")];
    expect([accountSwitch.length, retry.length]).toEqual([1, 1]);
    const order = [...container.querySelectorAll("button")];
    expect(order.indexOf(accountSwitch[0] as HTMLButtonElement)).toBeLessThan(order.indexOf(retry[0] as HTMLButtonElement));
    expect(container.textContent).toContain("ออกจากระบบ แล้วเข้าสู่ระบบด้วยบัญชีอื่น");
    await click("ใช้บัญชี DEMI อื่น");
    expect(h.switchAccount).toHaveBeenCalledOnce();
  });

  it("drops the password and the used intent before a retry", async () => {
    route(async () => Response.json({ error: serverText, code: "LINE_BINDING_CONFLICT" }, { status: 409 }));
    await mount(unlinked);
    await submitLink();
    expect(container.querySelector('input[name="currentPassword"]')).toBeNull();

    await click("ลองใหม่");
    expect(container.textContent).not.toContain(conflictMessage);
    await click("เชื่อมบัญชี LINE นี้");
    expect(password().value).toBe("");
    await click("กลับ");
    await submitLink();
    const linkBodies = fetcher.mock.calls.filter(([url]) => url === "/api/line/account/link").map(([, init]) => JSON.parse(String(init?.body)) as { intentId: string });
    expect(linkBodies.map(({ intentId }) => intentId)).toEqual(["intent-1", "intent-3"]);
  });

  it("names the button that a linked account really shows", async () => {
    await mount(linked);
    const label = /กด “([^”]+)”/u.exec(conflictMessage)?.[1] ?? "";
    expect(buttons(label)).toHaveLength(1);
  });

  it.each([
    ["LINE_RECOVERY_REQUIRED, which has no code", { error: serverText }],
    ["an unknown code", { error: serverText, code: "SOMETHING_ELSE" }],
    ["a code that is not text", { error: serverText, code: ["LINE_BINDING_CONFLICT"] }],
  ])("keeps the ordinary failure for a 409 with %s", async (_name, body) => {
    route(async () => Response.json(body, { status: 409 }));
    await mount(unlinked);
    await submitLink();
    expectOrdinaryFailure(serverText);
  });

  it.each([
    ["a rejected request", async (): Promise<Response> => { throw new TypeError("Failed to fetch"); }],
    ["a timeout", async (): Promise<Response> => { throw new DOMException("signal timed out", "TimeoutError"); }],
    ["an unreadable answer", async (): Promise<Response> => new Response("<html>", { status: 200 })],
    ["an answer that does not say what happened", async (): Promise<Response> => Response.json({})],
    ["a 5xx", async (): Promise<Response> => Response.json({ error: serverText }, { status: 503 })],
  ])("does not call the link failed after %s: it offers only the reload and never sends the link again", async (_name, respond) => {
    route(respond);
    await mount(unlinked);
    await submitLink();

    const alert = container.querySelector('[role="alert"]');
    expect(alert?.textContent).toBe("ยังยืนยันผลการเชื่อมบัญชี LINE ไม่ได้ กรุณาโหลดหน้าอีกครั้งเพื่อดูสถานะล่าสุด");
    expect(document.activeElement).toBe(alert);
    expect(buttons("โหลดหน้าอีกครั้ง")).toHaveLength(1);
    expect(buttons("ลองใหม่")).toHaveLength(0);
    expect(buttons("เชื่อมบัญชี LINE นี้")).toHaveLength(0);
    expect(container.querySelector('input[name="currentPassword"]')).toBeNull();
    expect(container.textContent).not.toMatch(/fetch|signal/i);
    expect(fetcher.mock.calls.filter(([url]) => url === "/api/line/account/link")).toHaveLength(1);
  });

  it.each([["LINK", unlinked, "เชื่อมบัญชี LINE นี้"], ["UNLINK", linked, "ยกเลิกการเชื่อมต่อ LINE"]] as const)(
    "a lost connection before the %s confirmation is an ordinary retry in Thai", async (_action, initial, label) => {
      fetcher.mockRejectedValue(new TypeError("Failed to fetch"));
      await mount(initial);
      await click(label);
      expectOrdinaryFailure("เชื่อมต่อระบบไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง");
    });

  it("sends nothing when LINE gives no identity token, and hides the LIFF error text", async () => {
    route(async () => Response.json({ presentation: "APPLIED" }));
    await mount(unlinked);
    h.getIDToken.mockImplementation(() => { throw new Error("LIFF internal error"); });
    await submitLink();
    expectOrdinaryFailure("กรุณาเปิดหน้านี้ผ่าน LINE แล้วลองใหม่");
    expect(fetcher.mock.calls.filter(([url]) => url === "/api/line/account/link")).toHaveLength(0);
  });

  it("keeps a password error in the confirmation", async () => {
    route(async () => Response.json({ error: serverText, fieldErrors: { currentPassword: "รหัสผ่านปัจจุบันไม่ถูกต้อง" } }, { status: 401 }));
    await mount(unlinked);
    await submitLink();
    expect(password().getAttribute("aria-invalid")).toBe("true");
    expect(container.textContent).toContain("รหัสผ่านปัจจุบันไม่ถูกต้อง");
    expect(container.textContent).not.toContain(conflictMessage);
    expect(buttons("ลองใหม่")).toHaveLength(0);
  });

  it("keeps the ordinary failure for unlink, even with the conflict code", async () => {
    route(async () => Response.json({ error: serverText, code: "LINE_BINDING_CONFLICT" }, { status: 409 }));
    await mount(linked);
    await click("ยกเลิกการเชื่อมต่อ LINE");
    await click("ยืนยันยกเลิก");
    expectOrdinaryFailure(serverText);
  });
});
