// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetCurrentDocumentLiffAppForTests } from "@/components/line/liff-browser-context-store";

import { WorkspaceLiffEntry } from "./workspace-liff-entry";
import { resetWorkspaceLiffInitializationForTests, WORKSPACE_LIFF_INIT_TIMEOUT_MS, type WorkspaceLiffSdk } from "./workspace-liff-gateway";

// Real React rendering for the root entry's close action; the hook-level harness in
// workspace-liff-entry.test.tsx replaces useState/useEffect and cannot click.
const ID = "1234567890-Workspace";
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetWorkspaceLiffInitializationForTests();
  resetCurrentDocumentLiffAppForTests();
  window.sessionStorage.clear();
  window.history.replaceState(null, "", "/?liff.state=%2Fapp");
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

function closeButton(): HTMLButtonElement | null {
  return [...container.querySelectorAll("button")].find((button) => button.textContent === "ปิดหน้านี้") ?? null;
}

async function mount(load: () => Promise<WorkspaceLiffSdk>): Promise<void> {
  await act(async () => root.render(<WorkspaceLiffEntry mode="LIFF" liffId={ID} destination="/app" fallbackHref="/app" load={load} />));
}

describe("Workspace LIFF root entry close action", () => {
  it("offers LINE's close after an init timeout inside the LINE client, without initializing again", async () => {
    vi.useFakeTimers();
    const init = vi.fn(() => new Promise<void>(() => undefined));
    const closeWindow = vi.fn();
    const load = vi.fn(async () => ({ id: null, isInClient: () => true, init, closeWindow }));
    await mount(load);
    // Busy: never a control while SDK work runs.
    expect(container.querySelector("a,button")).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(WORKSPACE_LIFF_INIT_TIMEOUT_MS + 1); });
    expect(container.querySelector("h1")?.textContent).toBe("เปิดผ่าน LINE ไม่สำเร็จ");
    const button = closeButton();
    expect(button).not.toBeNull();
    expect(container.querySelectorAll("a,button")).toHaveLength(1);
    await act(async () => { button?.click(); });
    expect(closeWindow).toHaveBeenCalledOnce();
    expect(init).toHaveBeenCalledOnce();
  });

  it("offers LINE's close after init rejects inside the LINE client", async () => {
    const closeWindow = vi.fn();
    const init = vi.fn(async () => { throw new Error("Provider rejected initialization"); });
    await mount(async () => ({ id: null, isInClient: () => true, init, closeWindow }));
    expect(container.querySelector("h1")?.textContent).toBe("เปิดผ่าน LINE ไม่สำเร็จ");
    await act(async () => { closeButton()?.click(); });
    expect(closeWindow).toHaveBeenCalledOnce();
    expect(init).toHaveBeenCalledOnce();
  });

  it("offers no close outside the LINE client", async () => {
    await mount(async () => ({ id: null, isInClient: () => false, init: async () => { throw new Error("Provider rejected initialization"); }, closeWindow: vi.fn() }));
    expect(container.querySelector("h1")?.textContent).toBe("เปิดผ่าน LINE ไม่สำเร็จ");
    expect(container.querySelector("a,button")).toBeNull();
  });

  it("offers no close when the LINE Login return loop stops before the SDK is loaded", async () => {
    window.history.replaceState(null, "", "/?liff.state=%2Fapp&code=synthetic&liffClientId=1234567890");
    const now = Date.now();
    window.sessionStorage.setItem("demi.line.workspace.entryAttempts", JSON.stringify([now - 4, now - 3, now - 2, now - 1]));
    const load = vi.fn();
    await mount(load);
    expect(container.querySelector("h1")?.textContent).toBe("เปิดผ่าน LINE ซ้ำหลายครั้ง");
    expect(load).not.toHaveBeenCalled();
    expect(container.querySelector("a,button")).toBeNull();
  });

  it("offers no close for invalid navigation", async () => {
    const load = vi.fn();
    await act(async () => root.render(<WorkspaceLiffEntry mode="NAVIGATION_INVALID" liffId={ID} destination={null} fallbackHref="/app" load={load} />));
    expect(container.querySelector("h1")?.textContent).toBe("ลิงก์นี้ไม่ถูกต้อง");
    expect(load).not.toHaveBeenCalled();
    expect(container.querySelector("a,button")).toBeNull();
  });
});
