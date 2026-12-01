// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PersonalMedicationActionState } from "@/modules/medications/transport/action-state";

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), create: vi.fn() }));
vi.mock("@/modules/medications/transport/server-actions", () => ({
  createPersonalMedicationAction: mocks.create, updatePersonalMedicationAction: vi.fn(),
  stopPersonalMedicationAction: vi.fn(), replacePersonalMedicationSchedulesAction: vi.fn(),
}));
import { PersonalMedicationWorkspace } from "./personal-medication-workspace";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const empty = { items: [], nextCursor: null };
let host: HTMLDivElement;
let root: Root;
beforeEach(async () => {
  mocks.create.mockReset();
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  await act(() => root.render(<PersonalMedicationWorkspace active={empty} stopped={empty} selected={null} />));
});
afterEach(() => { act(() => root.unmount()); host.remove(); });
function disclosure(): HTMLDetailsElement {
  const element = host.querySelector("details");
  if (!element) throw new Error("Missing create disclosure");
  return element;
}
async function toggle(): Promise<void> {
  await act(() => disclosure().querySelector("summary")?.click());
}
function name(): HTMLInputElement {
  const input = host.querySelector<HTMLInputElement>('[name="medicationName"]');
  if (!input) throw new Error("Missing name");
  return input;
}
async function typeName(): Promise<void> {
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(name(), "ยาที่จดไว้");
    name().dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function submit(): Promise<void> {
  await act(async () => { host.querySelector("form")?.requestSubmit(); });
}
describe("medication creation disclosure interactions", () => {
  it("collapses empty and dirty forms without replacing the editor or draft", async () => {
    const input = name();
    await toggle(); expect(disclosure().open).toBe(false);
    await toggle(); await typeName(); await toggle(); await toggle();
    expect(name()).toBe(input); expect(name().value).toBe("ยาที่จดไว้");
    expect(mocks.create).not.toHaveBeenCalled();
  });
  it.each([
    { status: "CONFLICT", message: "รายการเปลี่ยนแล้ว" },
    { status: "ERROR", refreshRequired: true, message: "ยังยืนยันไม่ได้" },
    { status: "ERROR", loginHref: "/login", message: "หมดเวลาเข้าสู่ระบบ" },
    { status: "ERROR", message: "บัญชีนี้ไม่สามารถเข้าถึงรายการได้" },
  ] satisfies PersonalMedicationActionState[])("keeps pending and review-required $message visible without retry", async (result) => {
    let resolve: (value: PersonalMedicationActionState) => void = () => undefined;
    mocks.create.mockReturnValue(new Promise((done) => { resolve = done; }));
    await typeName(); await submit();
    await toggle(); expect(disclosure().open).toBe(true);
    expect(host.querySelector('[aria-busy="true"]')).not.toBeNull();
    await act(() => resolve(result));
    await toggle(); expect(disclosure().open).toBe(true);
    expect(disclosure().textContent).toContain(result.message);
    expect(host.querySelector('[data-navigation-guard="unknown-outcome"]') !== null).toBe(Boolean("refreshRequired" in result && result.refreshRequired));
    // Also recover a native toggle that did not originate from a summary click.
    await act(() => { disclosure().open = false; disclosure().dispatchEvent(new Event("toggle")); });
    expect(disclosure().open).toBe(true);
    expect(mocks.create).toHaveBeenCalledTimes(1);
    expect(name().value).toBe("ยาที่จดไว้");
    expect(document.activeElement?.closest("details")).toBe(disclosure());
  });
  it("permits collapse after validation and authoritative success without auto-closing", async () => {
    mocks.create.mockResolvedValueOnce({ status: "ERROR", message: "ตรวจสอบชื่อ", fieldErrors: { medicationName: "ตรวจสอบชื่อ" } });
    await typeName(); await submit();
    expect(disclosure().open).toBe(true);
    await toggle(); expect(disclosure().open).toBe(false); await toggle();
    mocks.create.mockResolvedValueOnce({ status: "SUCCESS", message: "บันทึกรายการแล้ว" });
    await submit(); expect(disclosure().open).toBe(true);
    expect(host.textContent).toContain("บันทึกรายการแล้ว");
    await toggle(); expect(disclosure().open).toBe(false);
    expect(mocks.create).toHaveBeenCalledTimes(2);
    const refresh = [...host.querySelectorAll("button")].find((button) => button.textContent === "กลับไปดูรายการล่าสุด");
    expect(refresh).toBeDefined();
    await act(() => refresh?.click());
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.create).toHaveBeenCalledTimes(2);
  });
  it("uses a native summary with a visible focus style and accessible name", () => {
    const summary = disclosure().querySelector("summary");
    expect(summary?.textContent).toContain("เพิ่มรายการยา");
    expect(summary?.className).toContain("focus-visible:ring-4");
    summary?.focus(); expect(document.activeElement).toBe(summary);
    expect(summary?.getAttribute("role")).toBeNull();
  });
  it.each([1, 5, 24, 60])("keeps a %i-time schedule keyboard focusable with native list semantics", async (count) => {
    const schedules = Array.from({ length: count }, (_, index) => ({ localTime: `08:${String(index).padStart(2, "0")}` }));
    const item = { id: "11111111-1111-4111-8111-111111111111", medicationName: "ยาที่จดไว้", instructionText: null, status: "STOPPED" as const, stoppedAt: "2026-10-03T00:00:00Z", createdAt: "2026-10-03T00:00:00Z", updatedAt: "2026-10-03T00:00:00Z", schedules };
    await act(() => root.render(<PersonalMedicationWorkspace active={empty} stopped={{ items: [item], nextCursor: null }} selected={item} />));
    const list = host.querySelector<HTMLUListElement>('ul[aria-label="เวลาที่บันทึกไว้ก่อนหยุดติดตาม"]');
    expect(list?.tabIndex).toBe(0);
    expect(list?.getAttribute("role")).toBeNull();
    expect(list?.querySelectorAll(":scope > li")).toHaveLength(count);
    expect([...list?.querySelectorAll("time") ?? []].map((time) => time.dateTime)).toEqual(schedules.map((time) => time.localTime));
    list?.focus(); expect(document.activeElement).toBe(list);
    expect(list?.className).toContain("focus-visible:ring-4");
    expect(list?.className).toContain("overflow-x-hidden");
  });
});

describe("M4b-2 sticky add bar (below lg) and LINE reminder row", () => {
  const saved = { id: "11111111-1111-4111-8111-111111111111", medicationName: "ยาที่จดไว้", instructionText: null, status: "ACTIVE" as const, stoppedAt: null, createdAt: "2026-10-03T00:00:00Z", updatedAt: "2026-10-03T00:00:00Z", schedules: [] };
  function addBarButton(): HTMLButtonElement | undefined {
    return [...host.querySelectorAll<HTMLButtonElement>(".app-sticky-action-bar button")].find((button) => button.textContent === "เพิ่มรายการยา");
  }

  it("opens the collapsed disclosure, scrolls to it, focuses its summary and then hides itself", async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scrollIntoView });
    try {
      await act(() => root.render(<PersonalMedicationWorkspace key="with-item" active={{ items: [saved], nextCursor: null }} stopped={empty} selected={null} />));
      expect(disclosure().open).toBe(false);
      const button = addBarButton();
      expect(button?.type).toBe("button");
      // The bar is the page container's last child, so it sticks across the whole page.
      expect(button?.closest(".app-sticky-action-bar")?.nextElementSibling).toBeNull();

      await act(() => button?.click());

      expect(disclosure().open).toBe(true);
      expect(scrollIntoView).toHaveBeenCalledOnce();
      expect(document.activeElement).toBe(disclosure().querySelector("summary"));
      await act(async () => { disclosure().dispatchEvent(new Event("toggle")); });
      expect(addBarButton()).toBeUndefined();
      expect(mocks.create).not.toHaveBeenCalled();

      // Collapsing the disclosure brings the bar back.
      await toggle();
      await act(async () => { disclosure().dispatchEvent(new Event("toggle")); });
      expect(addBarButton()).toBeDefined();
    } finally {
      Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    }
  });

  it("comes back when a closed disclosure remounts after an item was open", async () => {
    const list = (selected: typeof saved | null) => <PersonalMedicationWorkspace key="list" active={{ items: [saved], nextCursor: null }} stopped={empty} selected={selected} />;
    await act(() => root.render(list(null)));
    await act(() => disclosure().querySelector("summary")?.click());
    await act(async () => { disclosure().dispatchEvent(new Event("toggle")); });
    expect(addBarButton()).toBeUndefined();
    await act(() => root.render(list(saved)));
    await act(() => root.render(list(null)));
    expect(disclosure().open).toBe(false);
    expect(addBarButton()).toBeDefined();
  });

  it("is not rendered while an item is selected or while the disclosure starts open", async () => {
    await act(() => root.render(<PersonalMedicationWorkspace active={{ items: [saved], nextCursor: null }} stopped={empty} selected={saved} />));
    expect(host.querySelector("details")).toBeNull();
    expect(addBarButton()).toBeUndefined();
    // beforeEach rendered the empty page, whose disclosure starts open.
    await act(() => root.render(<PersonalMedicationWorkspace key="empty" active={empty} stopped={empty} selected={null} />));
    expect(disclosure().open).toBe(true);
    expect(addBarButton()).toBeUndefined();
  });

  it.each([
    { reminder: { enabled: true, canEnable: true }, state: "เปิด", needsLine: false },
    { reminder: { enabled: false, canEnable: true }, state: "ปิด", needsLine: false },
    { reminder: { enabled: false, canEnable: false }, state: "ปิด", needsLine: true },
  ])("reads the reminder ($state) as one read-only row linking to Settings", async ({ reminder, state, needsLine }) => {
    await act(() => root.render(<PersonalMedicationWorkspace active={empty} stopped={empty} selected={null} reminder={reminder} />));
    const section = host.querySelector('section[aria-labelledby="medication-reminder-status-heading"]');
    const links = [...(section?.querySelectorAll("a") ?? [])];
    expect(links).toHaveLength(1);
    expect(links[0].getAttribute("href")).toBe("/app/settings");
    expect(links[0].hasAttribute("aria-label")).toBe(false);
    // The below-lg row content; its text alternative names the state and the destination.
    const row = [...links[0].children].filter((child) => child.classList.contains("lg:hidden")).map((child) => child.textContent).join("");
    expect(row).toBe(`แจ้งเตือนทาง LINE: ${state}${needsLine ? "ต้องเชื่อม LINE ก่อน" : ""} · ตั้งค่า`);
    expect(section?.querySelector("button, input")).toBeNull();
  });
});

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
