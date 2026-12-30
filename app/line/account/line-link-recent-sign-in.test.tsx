// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  init: vi.fn(), isLoggedIn: vi.fn(), isInClient: vi.fn(), getContext: vi.fn(), getIDToken: vi.fn(),
  getDecodedIDToken: vi.fn(), getAccessToken: vi.fn(), closeWindow: vi.fn(), login: vi.fn(),
}));
vi.mock("@line/liff", () => ({ default: h }));
vi.mock("@/modules/auth/transport/server-actions", () => ({ switchDemiAccountForLineAction: vi.fn() }));
import { LineAccountClient } from "./line-account-client";

const demiName = "สมหญิง ทดสอบ";
const lineName = "Somying LINE";
const requiredMessage = "กรุณากรอกรหัสผ่านบัญชี DEMI";
const intent = { intentId: "intent-1", challenge: "challenge-1" };
const fetcher = vi.fn<typeof fetch>();
let container: HTMLDivElement;
let root: Root;

function button(label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((item) => item.textContent === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}
const click = async (label: string): Promise<void> => { await act(async () => button(label).click()); };
const password = (): HTMLInputElement | null => container.querySelector('input[name="currentPassword"]');
const rows = (): string[][] => [...container.querySelectorAll("dt")].map((term) => [term.textContent ?? "", term.nextElementSibling?.textContent ?? ""]);
function linkBodies(): unknown[] {
  return fetcher.mock.calls.filter(([url]) => url === "/api/line/account/link").map(([, init]) => JSON.parse(String(init?.body)) as unknown);
}
function reply(intentFields: Record<string, unknown>, ...links: Response[]): void {
  fetcher.mockImplementation(async (url) => {
    if (url === "/api/line/account/intents") return Response.json({ ...intent, demiAccountName: demiName, ...intentFields }, { status: 201 });
    if (url === "/api/line/account/link") return links.shift() ?? Response.json({ error: "unexpected" }, { status: 503 });
    return Response.json({ error: "unavailable" }, { status: 503 });
  });
}
const linked = (): Response => Response.json({ status: "LINKED", presentation: "UNKNOWN" });
async function openConfirmation(): Promise<void> {
  await act(async () => root.render(<LineAccountClient initial={{ status: "UNLINKED", canUnlink: false, reachability: null, menuState: null, cleanupState: null }}
    liffId="123-app" publicOrigin="https://demi.example.org" linePasswordRecoveryAvailable={false}
    lifecycleReadiness={{ state: "READY" }} disconnection={{ state: "NONE", canRelink: true, obligations: [] }} />));
  await click("เชื่อมบัญชี LINE นี้");
}
async function typePassword(value: string): Promise<void> {
  const input = password();
  if (!input) throw new Error("Missing password input");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

beforeAll(() => { (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true; });
beforeEach(() => {
  vi.resetAllMocks();
  h.init.mockResolvedValue(undefined); h.isLoggedIn.mockReturnValue(true); h.isInClient.mockReturnValue(true);
  h.getContext.mockReturnValue({ viewType: "full" }); h.getIDToken.mockReturnValue("id-proof"); h.getAccessToken.mockReturnValue(null);
  h.getDecodedIDToken.mockReturnValue({ name: lineName });
  vi.stubGlobal("fetch", fetcher);
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

describe("LINE link confirmation after a recent sign-in", () => {
  it("names both accounts, asks for no password, and links only after the explicit confirmation", async () => {
    reply({ passwordRequired: false }, linked());
    await openConfirmation();

    expect(password()).toBeNull();
    expect(container.textContent).not.toContain("กรุณายืนยันรหัสผ่าน DEMI");
    expect(container.textContent).toContain("ตรวจสอบว่าเป็นบัญชีของผู้ใช้คนเดียวกัน");
    expect(rows()).toEqual([["บัญชี DEMI", demiName], ["บัญชี LINE", lineName]]);
    expect(document.activeElement?.id).toBe("link-confirm-title");
    expect(button("กลับ").disabled).toBe(false);
    expect(button("ใช้บัญชี DEMI อื่น").disabled).toBe(false);
    expect(button("ยืนยันเชื่อมบัญชี").disabled).toBe(false);
    expect(linkBodies()).toEqual([]);

    await click("ยืนยันเชื่อมบัญชี");
    expect(linkBodies()).toEqual([{ ...intent, idToken: "id-proof" }]);
    expect(container.textContent).toContain("เชื่อมบัญชี LINE แล้ว");
  });

  it.each([
    ["true", { passwordRequired: true }],
    ["missing", {}],
    ["null", { passwordRequired: null }],
    ["the text false", { passwordRequired: "false" }],
    ["zero", { passwordRequired: 0 }],
  ])("keeps the password form and both names when passwordRequired is %s", async (_label, fields) => {
    reply(fields, linked());
    await openConfirmation();
    expect(password()).not.toBeNull();
    expect(button("ยืนยันเชื่อมบัญชี").disabled).toBe(true);
    expect(rows()).toEqual([["บัญชี DEMI", demiName], ["บัญชี LINE", lineName]]);
    expect(document.activeElement?.id).toBe("link-confirm-title");

    await typePassword("synthetic-password");
    await click("ยืนยันเชื่อมบัญชี");
    expect(linkBodies()).toEqual([{ ...intent, idToken: "id-proof", currentPassword: "synthetic-password" }]);
  });

  it.each([
    ["missing", undefined],
    ["null", null],
    ["blank", "  "],
    ["not text", { name: demiName }],
  ])("asks for the password when the DEMI name in the intent is %s", async (_label, demiAccountName) => {
    reply({ passwordRequired: false, demiAccountName });
    await openConfirmation();
    expect(password()).not.toBeNull();
    expect(rows()).toEqual([["บัญชี LINE", lineName]]);
  });

  it.each([
    ["no decoded token", () => null],
    ["a blank name", () => ({ name: "  " })],
    ["a failing SDK", () => { throw new Error("not initialized"); }],
  ])("leaves the LINE row out with %s", async (_label, decoded) => {
    h.getDecodedIDToken.mockImplementation(decoded);
    reply({ passwordRequired: false });
    await openConfirmation();
    expect(rows()).toEqual([["บัญชี DEMI", demiName]]);
    expect(password()).toBeNull();
  });

  it("continues with the same intent and a focused password field after CURRENT_PASSWORD_REQUIRED", async () => {
    reply({ passwordRequired: false },
      Response.json({ error: requiredMessage, code: "CURRENT_PASSWORD_REQUIRED", fieldErrors: { currentPassword: requiredMessage } }, { status: 401 }),
      linked());
    await openConfirmation();
    await click("ยืนยันเชื่อมบัญชี");

    const input = password();
    expect(input?.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(input?.getAttribute("aria-describedby") ?? "")?.textContent).toBe(requiredMessage);
    expect(document.activeElement).toBe(input);
    expect(rows()).toHaveLength(2);

    await typePassword("synthetic-password");
    await click("ยืนยันเชื่อมบัญชี");
    expect(linkBodies()).toEqual([
      { ...intent, idToken: "id-proof" },
      { ...intent, idToken: "id-proof", currentPassword: "synthetic-password" },
    ]);
    expect(fetcher.mock.calls.filter(([url]) => url === "/api/line/account/intents")).toHaveLength(1);
    expect(container.textContent).toContain("เชื่อมบัญชี LINE แล้ว");
  });
});
