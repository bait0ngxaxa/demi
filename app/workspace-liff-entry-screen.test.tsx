// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getArtwork } from "@/lib/artwork/registry";
import { SLOW_LOADING_HINT } from "@/components/line/use-slow-loading-hint";

import { WorkspaceLiffEntryScreen, type WorkspaceLiffEntryState } from "./workspace-liff-entry";

// The reviewed Thai copy at 98c194f0, restated here so a presentation change cannot silently edit it.
const states: readonly { state: WorkspaceLiffEntryState; title: string; body: string; busy: boolean }[] = [
  { state: "CONTINUING", title: "กำลังเปิด DEMI", body: "กรุณารอสักครู่", busy: true },
  { state: "INITIALIZING", title: "กำลังเชื่อมต่อกับ LINE", body: "กรุณารอสักครู่", busy: true },
  { state: "REDIRECTING", title: "กำลังเปิดหน้า DEMI", body: "กรุณารอสักครู่", busy: true },
  { state: "INIT_FAILED", title: "เปิดผ่าน LINE ไม่สำเร็จ", body: "กรุณาปิดหน้านี้แล้วเปิดจากเมนู DEMI ใน LINE อีกครั้ง", busy: false },
  { state: "UNAVAILABLE", title: "ยังเปิด DEMI ผ่าน LINE ไม่ได้", body: "บริการนี้ยังไม่พร้อมใช้งานใน LINE คุณยังใช้ DEMI บนเว็บได้ตามปกติ", busy: false },
  { state: "NAVIGATION_INVALID", title: "ลิงก์นี้ไม่ถูกต้อง", body: "กรุณาปิดหน้านี้แล้วเปิดจากเมนู DEMI ใน LINE อีกครั้ง", busy: false },
  { state: "LOOP_STOPPED", title: "เปิดผ่าน LINE ซ้ำหลายครั้ง", body: "ระบบหยุดการเปิดซ้ำไว้ก่อน กรุณาปิดหน้านี้แล้วเปิดจากเมนู DEMI ใน LINE อีกครั้ง", busy: false },
  { state: "CONTINUATION_FAILED", title: "เชื่อมต่อ DEMI ไม่สำเร็จ", body: "ระบบหยุดการโหลดซ้ำไว้ก่อน กรุณาตรวจสอบการเชื่อมต่อแล้วลองเปิดอีกครั้งภายหลัง หากเปิดจาก LINE ให้ปิดหน้านี้แล้วเปิดจากเมนู DEMI ใน LINE", busy: false },
];

let root: Root;
let container: HTMLDivElement;

function render(state: WorkspaceLiffEntryState): void {
  act(() => root.render(<WorkspaceLiffEntryScreen state={state} />));
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

describe("Workspace LIFF entry presentation", () => {
  it("covers every presentation state exactly once", () => {
    expect(states.map(({ state }) => state)).toEqual([
      "CONTINUING", "INITIALIZING", "REDIRECTING",
      "INIT_FAILED", "UNAVAILABLE", "NAVIGATION_INVALID", "LOOP_STOPPED", "CONTINUATION_FAILED",
    ]);
  });

  it.each(states)("$state keeps its copy, status semantics and control-free shell", ({ state, title, body, busy }) => {
    render(state);
    const section = container.querySelector("section");
    const status = container.querySelector('[role="status"]');
    const heading = container.querySelector("h1");
    expect(heading?.textContent).toBe(title);
    expect(heading?.id).toBe("workspace-liff-status");
    expect(section?.getAttribute("aria-labelledby")).toBe("workspace-liff-status");
    expect(section?.getAttribute("aria-busy")).toBe(busy ? "true" : null);
    expect(status?.getAttribute("aria-live")).toBe("polite");
    expect(status?.textContent).toBe(`${title}${body}`);
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    // Busy states keep the real progress mark; failures replace it with a static attention mark.
    expect(Boolean(container.querySelector(".motion-safe\\:animate-spin"))).toBe(busy);
    const decorative = status?.firstElementChild;
    expect(decorative?.getAttribute("aria-hidden")).toBe("true");
    expect(decorative?.querySelector("svg") !== null).toBe(!busy);
    // No retry, reload, continue, close or link control may interrupt SDK work or recreate a loop.
    expect(container.querySelectorAll("a,button,input,select,textarea,form,[tabindex],[role=button],[role=link],[href],[onclick]")).toHaveLength(0);
  });

  it.each(states)("$state shows only the neutral, decorative Workspace entry artwork", ({ state }) => {
    render(state);
    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(1);
    const image = images[0];
    expect(image?.getAttribute("src")).toBe(getArtwork("workspace-entry").path);
    expect(image?.getAttribute("src")).toMatch(/^\/assets\/artwork\/[a-z-]+\.svg$/u);
    expect(image?.getAttribute("alt")).toBe("");
    expect(image?.getAttribute("aria-hidden")).toBe("true");
    expect(image?.getAttribute("width")).toBe("40");
    expect(image?.getAttribute("height")).toBe("40");
    expect(image?.closest("header")?.textContent).toBe("DEMI");
    expect(image?.closest('[role="status"]')).toBeNull();
  });

  it.each(states.filter(({ busy }) => busy))("$state reveals the slow-loading hint only after its existing five-second wait", ({ state }) => {
    render(state);
    expect(container.textContent).not.toContain(SLOW_LOADING_HINT);
    act(() => { vi.advanceTimersByTime(4_999); });
    expect(container.textContent).not.toContain(SLOW_LOADING_HINT);
    act(() => { vi.advanceTimersByTime(1); });
    expect(container.querySelector('[role="status"]')?.textContent).toContain(SLOW_LOADING_HINT);
  });

  it.each(states.filter(({ busy }) => !busy))("$state never shows the slow-loading hint", ({ state }) => {
    render(state);
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(container.textContent).not.toContain(SLOW_LOADING_HINT);
  });

  it("restarts the hint wait on a stage change and drops a revealed hint on failure", () => {
    render("INITIALIZING");
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(container.textContent).toContain(SLOW_LOADING_HINT);
    render("REDIRECTING");
    expect(container.textContent).not.toContain(SLOW_LOADING_HINT);
    render("INIT_FAILED");
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(container.textContent).not.toContain(SLOW_LOADING_HINT);
  });

  it("renders no protected actor, Hospital, Patient or LINE identity data in the public shell", () => {
    for (const { state } of states) {
      render(state);
      const text = container.textContent ?? "";
      expect(text).not.toMatch(/โรงพยาบาล|ผู้ป่วย|อสม|นัดหมาย|ยา|token|@/u);
      expect(container.innerHTML).not.toMatch(/data-(?:user|actor|role|hospital|patient)/u);
    }
  });
});
