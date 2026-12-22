// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AccountSessionPage, AccountSessionSummary } from "@/modules/auth/services/account-session-management-service";

const mocks = vi.hoisted(() => ({ list: vi.fn(), revoke: vi.fn(), revokeAll: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ replace: mocks.replace, refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("@/modules/auth/transport/account-session-actions", () => ({
  listMyAccountSessionsAction: mocks.list,
  revokeMyAccountSessionAction: mocks.revoke,
  revokeAllOtherMyAccountSessionsAction: mocks.revokeAll,
}));

import { AccountDeviceManager } from "./account-device-manager";

const SIGN_OUT_ALL = "ออกจากระบบอุปกรณ์อื่นทั้งหมด";
const PARTIAL = "ยังยืนยันการออกจากระบบทั้งหมดไม่ได้";
const CONFIRMED = "ออกจากระบบอุปกรณ์อื่นทั้งหมดแล้ว";
const TEMPORARY = "ยังดำเนินการไม่ได้ในขณะนี้";
const UNCERTAIN = "จึงยังยืนยันผลไม่ได้";

function session(id: string, overrides: Partial<AccountSessionSummary> = {}): AccountSessionSummary {
  return {
    id, isCurrent: false, deviceType: "MOBILE", browserName: "Safari", osName: "iOS", clientType: "WEB",
    firstObservedAt: "2026-12-20T02:30:00.000Z", lastObservedAt: "2026-12-22T03:24:00.000Z", ...overrides,
  };
}

const current = session("id-current", { isCurrent: true, deviceType: "DESKTOP", browserName: "Chrome", osName: "Windows" });
const page = (others: readonly AccountSessionSummary[], nextCursor: string | null = null): AccountSessionPage => ({ sessions: [current, ...others], nextCursor });
const success = <T,>(data: T): { status: "SUCCESS"; data: T } => ({ status: "SUCCESS", data });
const failure = (code: string): { status: "ERROR"; code: string } => ({ status: "ERROR", code });

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal = function showModal(): void { this.open = true; };
  HTMLDialogElement.prototype.close = function close(): void { this.open = false; };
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
});

async function render(initialPage: AccountSessionPage | null): Promise<void> {
  await act(async () => root.render(createElement(AccountDeviceManager, { initialPage })));
}

const text = (): string => container.textContent ?? "";
const rows = (): HTMLLIElement[] => [...container.querySelectorAll("li")];
const dialog = (): HTMLDialogElement | null => container.querySelector("dialog");

function button(label: string, scope: ParentNode = container): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find((item) => item.textContent === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

async function click(target: HTMLElement): Promise<void> {
  await act(async () => target.click());
}

async function openRow(index: number): Promise<HTMLButtonElement> {
  const trigger = button("ออกจากระบบ", rows()[index]);
  trigger.focus();
  await click(trigger);
  return trigger;
}

async function confirmDialog(label: string): Promise<void> {
  const open = dialog();
  if (!open) throw new Error("Missing dialog");
  await click(button(label, open));
}

async function openSignOutAll(): Promise<void> {
  await click(button(SIGN_OUT_ALL));
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe("device list", () => {
  it("shows the current device first, without a sign-out button, and fetches nothing on load", async () => {
    await render(page([session("id-a")]));

    const sections = [...container.querySelectorAll("section")];
    expect(sections[0]?.querySelector("h2")?.textContent).toBe("อุปกรณ์นี้");
    expect(sections[0]?.textContent).toContain("Windows · Chrome");
    expect(sections[0]?.querySelector("button")).toBeNull();
    expect(rows()).toHaveLength(1);
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("keeps sessions with identical metadata apart and shows no internal value", async () => {
    await render(page([session("id-a"), session("id-b", { lastObservedAt: "2026-12-21T03:24:00.000Z" })]));

    expect(rows()).toHaveLength(2);
    expect(new Set(rows().map((row) => row.querySelector("button")?.getAttribute("aria-label"))).size).toBe(2);
    expect(text()).toContain("พบการใช้งานล่าสุด22 ธ.ค. 2569 เวลา 10:24 น.");
    expect(text()).toContain("พบครั้งแรก20 ธ.ค. 2569 เวลา 09:30 น.");
    expect(text()).not.toMatch(/id-|T\d\d:\d\d|MOBILE|DESKTOP|WEB|ออนไลน์|เข้าสู่ระบบเมื่อ|online/iu);
    // The machine-readable time is the only place for an ISO value; ids are nowhere in the markup.
    expect(container.innerHTML).not.toContain("id-");
  });

  it("explains an empty list and still offers to sign out everything else", async () => {
    await render(page([]));

    expect(text()).toContain("ไม่มีอุปกรณ์อื่นในรายการ");
    expect(button(SIGN_OUT_ALL).disabled).toBe(false);
  });

  it("reports an unavailable list as an error and loads it on request", async () => {
    await render(null);
    expect(text()).toContain("ยังแสดงรายการอุปกรณ์ไม่ได้ในขณะนี้");
    expect(text()).not.toContain("ไม่มีอุปกรณ์อื่นในรายการ");

    mocks.list.mockResolvedValue(success(page([session("id-a")])));
    await click(button("ลองอีกครั้ง"));
    expect(rows()).toHaveLength(1);
  });

  it("server-renders the same content", () => {
    expect(renderToStaticMarkup(createElement(AccountDeviceManager, { initialPage: page([session("id-a")]) }))).toContain("22 ธ.ค. 2569 เวลา 10:24 น.");
  });
});

describe("signing out one device", () => {
  it("asks first, names the device, and does nothing on cancel", async () => {
    await render(page([session("id-a"), session("id-b", { osName: "Android", clientType: "LINE_IN_APP" })]));
    const trigger = await openRow(1);

    const open = dialog();
    expect(open?.querySelector("h2")?.textContent).toBe("ออกจากระบบอุปกรณ์นี้หรือไม่?");
    expect(open?.getAttribute("aria-labelledby")).toBe(open?.querySelector("h2")?.id);
    expect(open?.textContent).toContain("Android · LINE");
    expect(open?.textContent).toContain("22 ธ.ค. 2569 เวลา 10:24 น.");
    expect(document.activeElement?.textContent).toBe("ยกเลิก");

    await act(async () => { open?.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(dialog()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(mocks.revoke).not.toHaveBeenCalled();
  });

  it("sends the chosen session once and removes it only after the server confirms", async () => {
    const pending = deferred<unknown>();
    mocks.revoke.mockReturnValue(pending.promise);
    await render(page([session("id-a"), session("id-b")]));
    await openRow(1);
    const confirm = button("ออกจากระบบ", dialog() ?? container);
    await act(async () => { confirm.click(); confirm.click(); });

    expect(mocks.revoke.mock.calls).toEqual([["id-b"]]);
    expect(rows()).toHaveLength(2);
    expect(button("กำลังออกจากระบบ...", dialog() ?? container).getAttribute("aria-busy")).toBe("true");
    await act(async () => { dialog()?.dispatchEvent(new Event("cancel", { cancelable: true })); });
    expect(dialog()).not.toBeNull();
    expect(button(SIGN_OUT_ALL).disabled).toBe(true);

    await act(async () => pending.resolve(success({ status: "REVOKED" })));
    expect(dialog()).toBeNull();
    expect(rows()).toHaveLength(1);
    expect(text()).toContain("ออกจากระบบ DEMI บนอุปกรณ์ที่เลือกแล้ว");
    expect(document.activeElement?.id).toBe("other-devices-heading");
    // The revalidated page arrives with the action's own response, so no second list request is made.
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it("removes a session that is already gone without alarming the person", async () => {
    mocks.revoke.mockResolvedValue(success({ status: "NOT_ACTIVE" }));
    await render(page([session("id-a")]));
    await openRow(0);
    await confirmDialog("ออกจากระบบ");

    expect(rows()).toHaveLength(0);
    expect(text()).toContain("อุปกรณ์นี้ออกจากระบบไปแล้ว หรือไม่มีอยู่ในรายการล่าสุด");
  });

  it("points to the ordinary sign-out when the target is this device", async () => {
    mocks.revoke.mockResolvedValue(success({ status: "CURRENT_SESSION" }));
    await render(page([session("id-a")]));
    await openRow(0);
    await confirmDialog("ออกจากระบบ");

    expect(text()).toContain("กรุณาใช้เมนูออกจากระบบ");
    expect(mocks.revokeAll).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("keeps the list after a temporary failure and lets the person try again", async () => {
    mocks.revoke.mockResolvedValueOnce(failure("UNAVAILABLE")).mockResolvedValueOnce(success({ status: "REVOKED" }));
    await render(page([session("id-a")]));
    await openRow(0);
    await confirmDialog("ออกจากระบบ");
    expect(rows()).toHaveLength(1);
    expect(text()).toContain(TEMPORARY);
    expect(mocks.revoke).toHaveBeenCalledTimes(1);

    await openRow(0);
    expect(text()).not.toContain(TEMPORARY);
    await confirmDialog("ออกจากระบบ");
    expect(rows()).toHaveLength(0);
  });

  it("claims nothing after a lost connection, reloads the list and does not repeat the sign-out", async () => {
    mocks.revoke.mockRejectedValue(new TypeError("Failed to fetch"));
    mocks.list.mockResolvedValue(success(page([session("id-b")])));
    await render(page([session("id-a"), session("id-b")]));
    await openRow(0);
    await confirmDialog("ออกจากระบบ");

    expect(text()).toContain(UNCERTAIN);
    expect(text()).not.toContain("Failed to fetch");
    expect(mocks.list.mock.calls).toEqual([[]]);
    expect(rows()).toHaveLength(1);
    expect(mocks.revoke).toHaveBeenCalledTimes(1);
  });

  it("reloads the list when the reference is not accepted", async () => {
    mocks.revoke.mockResolvedValue(failure("INVALID_INPUT"));
    mocks.list.mockResolvedValue(success(page([])));
    await render(page([session("id-a")]));
    await openRow(0);
    await confirmDialog("ออกจากระบบ");

    expect(text()).toContain("กรุณาตรวจสอบรายการล่าสุด");
    expect(rows()).toHaveLength(0);
  });

  it.each([
    ["UNAUTHENTICATED", "/login", 1],
    ["FORBIDDEN", "/app", 0],
  ])("removes private data from the screen on %s", async (code, href, redirects) => {
    mocks.revoke.mockResolvedValue(failure(code));
    await render(page([session("id-a")]));
    await openRow(0);
    await confirmDialog("ออกจากระบบ");

    expect(text()).not.toContain("Windows · Chrome");
    expect(container.querySelector("dialog, li, button")).toBeNull();
    expect(container.querySelector("a")?.getAttribute("href")).toBe(href);
    expect(mocks.replace).toHaveBeenCalledTimes(redirects);
    expect(mocks.list).not.toHaveBeenCalled();
  });
});

describe("signing out every other device", () => {
  it("explains that this device stays signed in and does nothing on cancel", async () => {
    await render(page([session("id-a")]));
    await openSignOutAll();
    expect(dialog()?.textContent).toContain("คุณยังคงใช้งานบนอุปกรณ์นี้ได้ตามปกติ");
    expect(dialog()?.textContent).not.toMatch(/\d/u);
    await confirmDialog("ยกเลิก");
    expect(mocks.revokeAll).not.toHaveBeenCalled();
  });

  it.each([2, 0])("uses one request and reports success when %i sessions were newly revoked", async (revokedCount) => {
    mocks.revokeAll.mockResolvedValue(success({ revokedCount, providerInvalidation: "CONFIRMED" }));
    await render(page([session("id-a"), session("id-b")], "id-b"));
    await openSignOutAll();
    await confirmDialog(SIGN_OUT_ALL);

    expect(mocks.revokeAll).toHaveBeenCalledTimes(1);
    expect(mocks.revoke).not.toHaveBeenCalled();
    expect(text()).toContain(CONFIRMED);
    expect(text()).not.toContain("แสดงเพิ่มเติม");
    expect(rows()).toHaveLength(0);
    expect(text()).toContain("Windows · Chrome");
  });

  it.each(["FAILED", "UNCONFIRMED"])("keeps the warning and an explicit retry after %s", async (providerInvalidation) => {
    mocks.revokeAll.mockResolvedValueOnce(success({ revokedCount: 1, providerInvalidation }));
    await render(page([session("id-a")]));
    await openSignOutAll();
    await confirmDialog(SIGN_OUT_ALL);
    expect(text()).toContain(PARTIAL);
    expect(text()).not.toContain(CONFIRMED);
    expect(rows()).toHaveLength(0);

    // Neither the revalidated page nor a refresh clears it, and neither repeats the operation.
    await render(page([]));
    mocks.list.mockResolvedValue(success(page([])));
    await click(button("รีเฟรชรายการ"));
    expect(text()).toContain(PARTIAL);
    expect(mocks.revokeAll).toHaveBeenCalledTimes(1);

    mocks.revokeAll.mockResolvedValueOnce(success({ revokedCount: 0, providerInvalidation: "CONFIRMED" }));
    await click(button("ลองอีกครั้ง"));
    expect(mocks.revokeAll).toHaveBeenCalledTimes(1);
    expect(dialog()?.textContent).toContain("รวมถึงอุปกรณ์ที่เพิ่งเข้าสู่ระบบใหม่");
    await confirmDialog(SIGN_OUT_ALL);
    expect(mocks.revokeAll).toHaveBeenCalledTimes(2);
    expect(text()).not.toContain(PARTIAL);
    expect(text()).toContain(CONFIRMED);
  });

  it("claims no success after a temporary failure or a lost connection", async () => {
    mocks.revokeAll.mockResolvedValueOnce(failure("UNAVAILABLE")).mockRejectedValueOnce(new TypeError("Failed to fetch"));
    mocks.list.mockResolvedValue(success(page([session("id-a")])));
    await render(page([session("id-a")]));
    for (const message of [TEMPORARY, UNCERTAIN]) {
      await openSignOutAll();
      await confirmDialog(SIGN_OUT_ALL);
      expect(text()).toContain(message);
      expect(text()).not.toContain(CONFIRMED);
      expect(rows()).toHaveLength(1);
    }
    expect(mocks.revokeAll).toHaveBeenCalledTimes(2);
  });
});

describe("pages and refresh", () => {
  it("adds the next page once, moves focus to it and ends at the last page", async () => {
    const pending = deferred<unknown>();
    mocks.list.mockReturnValue(pending.promise);
    await render(page([session("id-a"), session("id-b")], "id-b"));
    const more = button("แสดงเพิ่มเติม");
    await act(async () => { more.click(); more.click(); });
    expect(mocks.list.mock.calls).toEqual([["id-b"]]);
    expect(rows()).toHaveLength(2);

    await act(async () => pending.resolve(success({ sessions: [session("id-b"), session("id-c")], nextCursor: null })));
    expect(rows()).toHaveLength(3);
    expect(document.activeElement).toBe(rows()[2]);
    expect(text()).not.toContain("แสดงเพิ่มเติม");
  });

  it("keeps what is shown when the next page fails", async () => {
    mocks.list.mockResolvedValue(failure("UNAVAILABLE"));
    await render(page([session("id-a")], "id-a"));
    await click(button("แสดงเพิ่มเติม"));

    expect(rows()).toHaveLength(1);
    expect(text()).toContain("ยังแสดงรายการเพิ่มเติมไม่ได้");
    expect(button("แสดงเพิ่มเติม").disabled).toBe(false);
  });

  it("does not bring a signed-out device back from a late page", async () => {
    mocks.revoke.mockResolvedValue(success({ status: "REVOKED" }));
    await render(page([session("id-a"), session("id-b")], "id-b"));
    await openRow(0);
    await confirmDialog("ออกจากระบบ");

    await render(page([session("id-a"), session("id-b")], "id-b"));
    expect(rows()).toHaveLength(1);
    expect(text()).toContain("ออกจากระบบ DEMI บนอุปกรณ์ที่เลือกแล้ว");
  });

  it("allows no sign-out while a page is loading, and drops that page once the list restarts", async () => {
    const pending = deferred<unknown>();
    mocks.list.mockReturnValue(pending.promise);
    await render(page([session("id-a")], "id-a"));
    await click(button("แสดงเพิ่มเติม"));
    expect(button("ออกจากระบบ", rows()[0]).disabled).toBe(true);
    expect(button(SIGN_OUT_ALL).disabled).toBe(true);

    await render(page([session("id-c")]));
    await act(async () => pending.resolve(success({ sessions: [session("id-b")], nextCursor: "id-b" })));
    expect(rows()).toHaveLength(1);
    expect(text()).not.toContain("แสดงเพิ่มเติม");
  });

  it("says when a refresh failed and keeps the list", async () => {
    mocks.list.mockResolvedValue(failure("UNAVAILABLE"));
    await render(page([session("id-a")]));
    await click(button("รีเฟรชรายการ"));

    expect(rows()).toHaveLength(1);
    expect(text()).toContain("รายการด้านล่างอาจไม่เป็นปัจจุบัน");
    expect(mocks.revokeAll).not.toHaveBeenCalled();
  });
});
