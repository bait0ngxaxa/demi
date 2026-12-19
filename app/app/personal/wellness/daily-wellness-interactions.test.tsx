// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DailyWellnessRead } from "./daily-wellness-action";
const mock = vi.hoisted(() => ({ refresh: vi.fn(), daily: vi.fn(), create: vi.fn(), list: vi.fn(), exerciseCreate: vi.fn(), exerciseList: vi.fn() }));
vi.mock("./daily-wellness-action", () => ({ readDailyWellnessAction: mock.daily }));
vi.mock("@/modules/meals/transport/server-actions", () => ({ createPersonalMealAction: mock.create, updatePersonalMealAction: vi.fn(), deletePersonalMealAction: vi.fn(), listPersonalMealsAction: mock.list }));
vi.mock("@/modules/exercises/transport/server-actions", () => ({ createPersonalExerciseAction: mock.exerciseCreate, updatePersonalExerciseAction: vi.fn(), deletePersonalExerciseAction: vi.fn(), listPersonalExercisesAction: mock.exerciseList }));
vi.mock("@/modules/weight-goals/transport/server-actions", () => ({ createPersonalWeightGoalAction: vi.fn(), updatePersonalWeightGoalAction: vi.fn(), removePersonalWeightGoalAction: vi.fn(), readPersonalWeightGoalAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mock.refresh }) }));
import { InPlaceRefreshBoundary } from "@/components/ui/in-place-refresh";
import { PersonalWellnessWorkspace } from "./personal-wellness-workspace";
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let host: HTMLDivElement;
let root: Root;
const date = "2026-10-29";
const nonce = "11111111-1111-4111-8111-111111111111";
const props = { today: date, mealNonce: nonce, exerciseNonce: "22222222-2222-4222-8222-222222222222", weightGoalNonce: "33333333-3333-4333-8333-333333333333", weightGoal: null,
  mealPage: { items: [], nextCursor: null, dailySummary: { occurredOn: date, count: 61 } },
  exercisePage: { items: [], nextCursor: null, dailySummary: { occurredOn: date, count: 3, recordedDurationCount: 2, durationMinutes: 25 } } };
function button(label: string): HTMLButtonElement {
  const element = [...host.querySelectorAll("button")].find((item) => item.textContent === label);
  if (!element) throw new Error(`Missing button ${label}`);
  return element;
}
async function chooseDate(value: string): Promise<void> {
  await act(() => {
    const input = host.querySelector<HTMLInputElement>("#wellness-date");
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input?.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(() => button("ดูบันทึกตามวันที่").click());
}
beforeEach(async () => { vi.resetAllMocks(); host = document.createElement("div"); document.body.append(host); root = createRoot(host); await act(() => root.render(<InPlaceRefreshBoundary requestId="initial"><PersonalWellnessWorkspace {...props} /></InPlaceRefreshBoundary>)); });
afterEach(async () => { await act(() => root.unmount()); host.remove(); });
describe("Daily Wellness interactions", () => {
  it("puts daily overview first and uses confirmed server totals in the activity footer, never draft duration", async () => {
    const overview = host.querySelector('[aria-label="ภาพรวมรายวัน"]');
    const navigation = host.querySelector('[aria-label="หัวข้อสุขภาพ"]');
    expect(overview && navigation && Boolean(overview.compareDocumentPosition(navigation) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    const footer = (): Element | null => host.querySelector('[aria-label="สรุปกิจกรรมที่บันทึกแล้ว"]');
    expect(footer()?.textContent).toContain("3 รายการ");
    expect(footer()?.textContent).toContain("25 นาที");
    await act(() => button("เดิน").click());
    await act(() => {
      const duration = host.querySelector('[name="durationMinutes"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(duration, "90");
      duration?.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(footer()?.textContent).toContain("25 นาที");
    expect(footer()?.textContent).not.toContain("90 นาที");
    mock.exerciseCreate.mockResolvedValue({ status: "SUCCESS", message: "บันทึกแล้ว", result: { outcome: "CREATED", item: { id: nonce, activityName: "เดิน", occurredOn: date, durationMinutes: 90, note: null, createdAt: `${date}T00:00:00.000Z`, updatedAt: `${date}T00:00:00.000Z` } } });
    mock.exerciseList.mockRejectedValue(new Error("offline"));
    await act(() => button("บันทึกการออกกำลังกาย").click());
    expect(footer()?.textContent).toContain("ข้อมูลสรุปล่าสุดยังไม่พร้อม");
    expect(footer()?.textContent).not.toContain("25 นาที");
    expect(host.textContent).toContain("บันทึกแล้ว");
    expect(host.querySelector('[aria-label="ข้อมูลที่บันทึกแล้ว"]')?.textContent).toContain("90 นาที");
  });
  it("rejects tomorrow and invalid recording dates before requesting data", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-29T12:00:00Z"));
    try {
      await chooseDate("2026-10-30");
      expect(mock.daily).not.toHaveBeenCalled();
      expect(host.querySelector<HTMLInputElement>("#wellness-date")?.max).toBe(date);
      const form = host.querySelector<HTMLInputElement>("#wellness-date")?.form;
      await chooseDate("");
      await act(() => form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
      expect(mock.daily).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
  it.each(["2026-10-30", "2026-10-29"])("accepts Bangkok today/yesterday %s in another browser timezone", async (chosen) => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-29T17:30:00Z"));
    const formatter = Intl.DateTimeFormat;
    // Emulate a browser whose default calendar day is still October 29.
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function (locales, options) {
      return new formatter(locales, { timeZone: "America/Los_Angeles", ...options });
    });
    try {
      expect(new Intl.DateTimeFormat("en-CA").format(new Date())).toBe("2026-10-29");
      mock.daily.mockResolvedValue({ status: "SUCCESS", mealPage: props.mealPage, exercisePage: props.exercisePage });
      await act(() => window.dispatchEvent(new Event("focus")));
      await chooseDate(chosen);
      expect(mock.daily.mock.calls[0][0].get("occurredOn")).toBe(chosen);
      expect(host.querySelector<HTMLInputElement>("#wellness-date")?.max).toBe("2026-10-30");
    } finally { vi.restoreAllMocks(); vi.useRealTimers(); }
  });
  it("updates Bangkok recording limits at midnight without changing drafts or weight target rules", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-29T16:59:59Z"));
    try {
      await act(() => { root.render(<PersonalWellnessWorkspace {...props} key="midnight" />); });
      await act(async () => { await vi.advanceTimersByTimeAsync(1001); });
      expect(host.querySelector<HTMLInputElement>("#wellness-date")?.max).toBe("2026-10-30");
      expect([...host.querySelectorAll<HTMLInputElement>('[name="occurredOn"]')].map((input) => input.max)).toEqual(["2026-10-30", "2026-10-30"]);
      expect(host.querySelector<HTMLInputElement>("#wellness-date")?.value).toBe(date);
    } finally { vi.useRealTimers(); }
  });
  it("allows date navigation after a confirmed write followed by a failed aggregate read", async () => {
    const item = { id: nonce, category: "SNACK", occurredOn: date, description: null, createdAt: `${date}T00:00:00.000Z`, updatedAt: `${date}T00:00:00.000Z` };
    mock.create.mockResolvedValue({ status: "SUCCESS", message: "บันทึกยืนยันแล้ว", result: { outcome: "CREATED", item } });
    mock.list.mockRejectedValue(new Error("offline"));
    await act(() => host.querySelector<HTMLInputElement>('[name="category"][value="SNACK"]')?.click());
    await act(() => button("บันทึกมื้ออาหาร").click());
    expect(host.textContent).toContain("บันทึกยืนยันแล้ว");
    expect(host.textContent).not.toContain("61 รายการ");
    expect(host.textContent).toContain("ข้อมูลสรุปล่าสุดยังไม่พร้อม");
    mock.daily.mockResolvedValue({ status: "SUCCESS", mealPage: { items: [], nextCursor: null }, exercisePage: { items: [], nextCursor: null } });
    await chooseDate("2026-10-01");
    expect(mock.daily).toHaveBeenCalledOnce();
    expect(host.querySelector('h2 time[datetime="2026-10-01"]')?.textContent).toBe("1 ตุลาคม 2569");
  });
  it("uses server totals, shows partial duration and loads an older day into both editors", async () => {
    expect(host.textContent).toContain("61 รายการ"); expect(host.textContent).toContain("รวมเฉพาะเวลาที่ระบุ 25 นาที"); expect(host.textContent).toContain("ไม่ระบุเวลา 1 รายการ");
    mock.daily.mockResolvedValue({ status: "SUCCESS", mealPage: { items: [], nextCursor: null, dailySummary: { occurredOn: "2026-10-01", count: 0 } }, exercisePage: { items: [], nextCursor: null, dailySummary: { occurredOn: "2026-10-01", count: 0, recordedDurationCount: 0, durationMinutes: null } } });
    await chooseDate("2026-10-01");
    expect(mock.daily.mock.calls[0][0].get("occurredOn")).toBe("2026-10-01");
    expect([...host.querySelectorAll<HTMLInputElement>('[name="occurredOn"]')].map((item) => item.value)).toEqual(["2026-10-01", "2026-10-01"]);
    expect(host.textContent).not.toContain("61 รายการ");
  });
  it("refreshes the full date aggregate after a confirmed create", async () => {
    const item = { id: nonce, category: "SNACK", occurredOn: date, description: null, createdAt: `${date}T00:00:00.000Z`, updatedAt: `${date}T00:00:00.000Z` };
    mock.create.mockResolvedValue({ status: "SUCCESS", message: "บันทึกมื้ออาหารแล้ว", result: { outcome: "CREATED", item } });
    mock.list.mockResolvedValue({ status: "SUCCESS", page: { items: [item], nextCursor: null, dailySummary: { occurredOn: date, count: 62 } } });
    await act(() => host.querySelector<HTMLInputElement>('[name="category"][value="SNACK"]')?.click());
    await act(() => button("บันทึกมื้ออาหาร").click());
    expect(mock.create).toHaveBeenCalledOnce(); expect(mock.list.mock.calls[0][0].get("occurredOn")).toBe(date);
    expect(host.textContent).toContain("62 รายการ"); expect(host.textContent).toContain("บันทึกมื้ออาหารแล้ว");
  });
  it("clears all private data on denial and ignores a late date response after pagehide", async () => {
    let resolve: (result: DailyWellnessRead) => void = () => undefined;
    mock.daily.mockReturnValue(new Promise<DailyWellnessRead>((done) => { resolve = done; }));
    await chooseDate("2026-10-01");
    await act(() => window.dispatchEvent(new Event("pagehide")));
    await act(() => resolve({ status: "SUCCESS", mealPage: props.mealPage, exercisePage: props.exercisePage }));
    expect(host.textContent).toContain("ยืนยันสิทธิ์"); expect(host.textContent).not.toContain("61 รายการ"); expect(host.querySelector("form")).toBeNull();
  });
  it("reopens invalidated wellness only after refreshed server data arrives", async () => {
    await act(() => window.dispatchEvent(new Event("pagehide")));
    expect(host.querySelector("#wellness-date")).toBeNull();
    expect(host.querySelector('a[href="/app/personal/wellness"]')).toBeNull();
    await act(() => button("เปิดหน้าสุขภาพ").click());
    expect(mock.refresh).toHaveBeenCalledOnce();
    expect(host.querySelector("#wellness-date")).toBeNull();
    await act(() => root.render(<InPlaceRefreshBoundary requestId="fresh"><PersonalWellnessWorkspace {...props} /></InPlaceRefreshBoundary>));
    expect(host.querySelector("#wellness-date")).not.toBeNull();
    expect(host.textContent).not.toContain("กรุณาเปิดหน้าสุขภาพใหม่เพื่อยืนยันสิทธิ์");
  });
  it("fails closed for a denied daily response", async () => {
    mock.daily.mockResolvedValue({ status: "DENIED", message: "ยืนยันสิทธิ์" });
    await chooseDate("2026-10-01");
    expect(host.textContent).not.toContain("61 รายการ"); expect(host.querySelector("form")).toBeNull();
  });
  it.each(["meal", "exercise"])("keeps an uncertain %s create on the same nonce and blocks changing date until reviewed", async (kind) => {
    const create = kind === "meal" ? mock.create : mock.exerciseCreate;
    const initialNonce = kind === "meal" ? nonce : props.exerciseNonce;
    create.mockResolvedValue({ status: "UNCONFIRMED", message: "ยังยืนยันผลไม่ได้" });
    await act(() => kind === "meal" ? host.querySelector<HTMLInputElement>('[name="category"][value="SNACK"]')?.click() : button("เดิน").click());
    await act(() => button(kind === "meal" ? "บันทึกมื้ออาหาร" : "บันทึกการออกกำลังกาย").click());
    await chooseDate("2026-10-01");
    expect(mock.daily).not.toHaveBeenCalled(); expect(host.textContent).toContain("กรุณารอให้บันทึกเสร็จก่อนเปลี่ยนวัน");
    await act(() => button("ตรวจสอบผลการบันทึก").click());
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls.map((args) => args[1].get("submissionNonce"))).toEqual([initialNonce, initialNonce]);
  });
});
