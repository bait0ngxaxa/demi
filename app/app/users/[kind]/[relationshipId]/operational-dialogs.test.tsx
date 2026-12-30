// @vitest-environment jsdom

import { UserTakeoverProviderState } from "@prisma/client";
import { act, Component, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ delete: vi.fn(), takeover: vi.fn(), refresh: vi.fn(), success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() }));

vi.mock("next/navigation", async (original) => ({ unstable_rethrow: (await original<typeof import("next/navigation")>()).unstable_rethrow, useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/components/ui/notify", () => ({ notify: { success: mocks.success, warning: mocks.warning, error: mocks.error, info: mocks.info } }));
vi.mock("@/modules/user-management/transport/server-actions", () => ({
  deleteUserRecordAction: mocks.delete,
  lockSuspectedTakeoverAction: mocks.takeover,
}));

import {
  deferred,
  findButton,
  installDialogSupport,
  restoreDialogSupport,
  settle,
  submitForm,
} from "../../../workforce/[kind]/[relationshipId]/controls-test-support";
import { UserRecordDeleteControl } from "./user-record-delete-control";
import { UserTakeoverControl } from "./user-takeover-control";
import type { UserTakeoverActionState } from "@/modules/user-management/transport/action-state";

const RELATIONSHIP_ID = "relationship-private-1";
const HOSPITAL_ID = "hospital-private-1";
const V1 = "2026-10-01T00:00:00.000Z";

/** What the App Router's own boundary receives: each navigation signal ends the page once. */
const signals: unknown[] = [];
class RedirectBoundary extends Component<{ children: ReactNode }, { left: boolean }> {
  override state = { left: false };
  static getDerivedStateFromError(): { left: boolean } { return { left: true }; }
  override componentDidCatch(error: unknown): void { signals.push(error); }
  override render(): ReactNode { return this.state.left ? null : this.props.children; }
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  installDialogSupport();
});

afterAll(() => restoreDialogSupport());

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  signals.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function renderDelete(): void {
  act(() => root.render(createElement(RedirectBoundary, null, createElement(UserRecordDeleteControl, {
    kind: "staff",
    relationshipId: RELATIONSHIP_ID,
    hospitalId: HOSPITAL_ID,
    updatedAt: V1,
    resourceName: "สมชาย ใจดี",
  }))));
}

function renderTakeover(retry = false, kind: "staff" | "osm" | "patient" = "staff"): void {
  act(() => root.render(createElement(UserTakeoverControl, {
    kind,
    relationshipId: RELATIONSHIP_ID,
    hospitalId: HOSPITAL_ID,
    updatedAt: V1,
    retry,
    resourceName: "สมชาย ใจดี",
    hospitalName: "โรงพยาบาลชุมชน",
  })));
}

function openDialog(label: string): HTMLDialogElement {
  act(() => findButton(container, label).click());
  const dialog = container.querySelector("dialog");
  if (!dialog) throw new Error(`Missing dialog after opening ${label}`);
  return dialog;
}

function confirmInput(dialog: ParentNode, name: string): HTMLInputElement {
  const input = dialog.querySelector<HTMLInputElement>(`input[name='${name}']`);
  if (!input) throw new Error(`Missing ${name} confirmation field`);
  return input;
}

describe("UserRecordDeleteControl destructive dialog", () => {
  it("identifies the record and cancels without mutation", () => {
    renderDelete();
    const trigger = findButton(container, "ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน");
    const dialog = openDialog("ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน");

    expect(dialog.textContent).toContain("สมชาย ใจดี");
    expect(dialog.textContent).toContain("ย้อนกลับไม่ได้");
    expect(dialog.querySelectorAll("form")).toHaveLength(1);
    expect(document.activeElement).toBe(findButton(dialog, "ยกเลิก"));
    expect(mocks.delete).not.toHaveBeenCalled();
    act(() => findButton(dialog, "ยกเลิก").click());
    expect(container.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("retains the typed phrase, reports deletion blockers, and stays open after rejection", async () => {
    mocks.delete.mockResolvedValueOnce({
      outcome: "NOT_DELETABLE",
      blockers: ["HAS_DATA"],
      message: "ลบข้อมูลผู้ใช้นี้ไม่ได้ โปรดดูเหตุผลด้านบน",
    });
    renderDelete();
    const dialog = openDialog("ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน");
    const confirmation = confirmInput(dialog, "confirmation");
    confirmation.value = "ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน";

    await act(async () => submitForm(dialog, "ยืนยันลบข้อมูลผู้ใช้ถาวร"));
    await settle();

    expect(mocks.delete).toHaveBeenCalledOnce();
    expect(mocks.delete.mock.calls[0]?.[1].get("kind")).toBe("staff");
    expect(mocks.delete.mock.calls[0]?.[1].get("relationshipId")).toBe(RELATIONSHIP_ID);
    expect(mocks.delete.mock.calls[0]?.[1].get("targetHospitalId")).toBe(HOSPITAL_ID);
    expect(mocks.delete.mock.calls[0]?.[1].get("expectedUpdatedAt")).toBe(V1);
    expect(mocks.delete.mock.calls[0]?.[1].get("confirmation")).toBe("ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน");
    expect(container.querySelector("dialog")).not.toBeNull();
    expect(dialog.textContent).toContain("มีข้อมูลการดูแล");
    expect(dialog.textContent).toContain("ข้อมูลการดูแล นัดหมาย");
    expect(dialog.textContent).toContain("ลบข้อมูลผู้ใช้นี้ไม่ได้ โปรดดูเหตุผลด้านบน");
  });

  it("passes the redirect of a confirmed deletion on once and says so without personal data", async () => {
    const { redirect } = await vi.importActual<typeof import("next/navigation")>("next/navigation");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.delete.mockImplementationOnce(async () => redirect("/app/users?hospitalId=hospital-private-1&tab=staff"));
    renderDelete();
    const dialog = openDialog("ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน");
    confirmInput(dialog, "confirmation").value = "ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน";

    await act(async () => submitForm(dialog, "ยืนยันลบข้อมูลผู้ใช้ถาวร"));
    await settle();

    expect(mocks.delete).toHaveBeenCalledOnce();
    expect(signals.map((signal) => (signal as { digest?: string }).digest)).toEqual([expect.stringContaining("/app/users?hospitalId=hospital-private-1&tab=staff")]);
    expect(mocks.success.mock.calls).toEqual([["ลบข้อมูลผู้ใช้แล้ว"]]);
    expect(mocks.warning).not.toHaveBeenCalled();
    expect(mocks.error).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it.each([
    ["a conflict", { outcome: "CONFLICT", blockers: [], message: "ข้อมูลเปลี่ยนแปลงแล้ว กรุณาโหลดหน้าใหม่ก่อนลบ" }, "ข้อมูลเปลี่ยนแปลงแล้ว"],
    ["a refusal", { outcome: "FORBIDDEN", blockers: [], message: "ลบข้อมูลผู้ใช้ไม่ได้" }, "ลบข้อมูลผู้ใช้ไม่ได้"],
    ["a lost request", new Error("network"), "ดูข้อมูลล่าสุด"],
  ])("stays on the page after %s and never reports a success", async (_name, result, text) => {
    if (result instanceof Error) mocks.delete.mockRejectedValueOnce(result);
    else mocks.delete.mockResolvedValueOnce(result);
    renderDelete();
    const dialog = openDialog("ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน");
    confirmInput(dialog, "confirmation").value = "ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน";

    await act(async () => submitForm(dialog, "ยืนยันลบข้อมูลผู้ใช้ถาวร"));
    await settle();

    expect(container.querySelector("dialog")?.textContent).toContain(text);
    expect(signals).toEqual([]);
    expect(mocks.success).not.toHaveBeenCalled();
  });

  it("keeps an unknown deletion outcome locked with reload recovery", async () => {
    mocks.delete.mockResolvedValueOnce({ outcome: "UNAVAILABLE", blockers: [], message: "private error" });
    renderDelete();
    const dialog = openDialog("ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน");
    confirmInput(dialog, "confirmation").value = "ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน";

    await act(async () => submitForm(dialog, "ยืนยันลบข้อมูลผู้ใช้ถาวร"));
    await settle();

    expect(dialog.textContent).toContain("ดูข้อมูลล่าสุด");
    expect(dialog.textContent).not.toContain("private error");
    expect(findButton(dialog, "ยืนยันลบข้อมูลผู้ใช้ถาวร").disabled).toBe(true);
    await act(async () => submitForm(dialog, "ยืนยันลบข้อมูลผู้ใช้ถาวร"));
    expect(mocks.delete).toHaveBeenCalledOnce();
  });
});

describe("UserTakeoverControl security dialog", () => {
  it("opens and cancels without a mutation", () => {
    renderTakeover();
    const trigger = findButton(container, "แจ้งสงสัยว่ามีผู้อื่นใช้บัญชีนี้");
    const dialog = openDialog("แจ้งสงสัยว่ามีผู้อื่นใช้บัญชีนี้");
    expect(dialog.textContent).toContain("บัญชีนี้จะเข้าใช้ DEMI ไม่ได้ทันที");
    expect(dialog.textContent).toContain("สิทธิ์ทำงานที่ “โรงพยาบาลชุมชน” จะถูกพัก");
    expect(dialog.textContent).toContain("ระบบจะขอให้บริการภายนอกระงับการเข้าใช้");
    expect(dialog.textContent).toContain("อาจยังไม่ได้รับการยืนยัน");
    expect(dialog.textContent).toContain("อุปกรณ์ที่เปิดบัญชีไว้ก่อนหน้าอาจยังแสดงว่ากำลังเข้าสู่ระบบ");
    expect(dialog.textContent).toContain("แต่ DEMI จะปฏิเสธบัญชีนี้");
    expect(dialog.textContent).not.toContain("ออกจากระบบทุกอุปกรณ์");
    expect(dialog.textContent).toContain("การเชื่อม LINE ที่เกิดหลังเปิดใช้งานจะถูกยกเลิก");
    expect(dialog.textContent).toContain("การกู้คืนต้องยืนยันตัวตนและตั้งรหัสผ่านใหม่");
    expect(mocks.takeover).not.toHaveBeenCalled();

    act(() => findButton(dialog, "ยกเลิก").click());
    expect(document.activeElement).toBe(trigger);
    expect(mocks.takeover).not.toHaveBeenCalled();
  });

  it("does not describe a Patient account lock as suspending workforce or ending care", () => {
    renderTakeover(false, "patient");
    const dialog = openDialog("แจ้งสงสัยว่ามีผู้อื่นใช้บัญชีนี้");

    expect(dialog.textContent).toContain("ข้อมูลการดูแลผู้ป่วยของ “โรงพยาบาลชุมชน” จะยังคงอยู่");
    expect(dialog.textContent).not.toContain("พักสิทธิ์การทำงาน");
    expect(dialog.textContent).not.toContain("สิ้นสุดการดูแล");
  });

  it("keeps retry mode scoped to external sign-in confirmation and never repeats local account changes", async () => {
    const retryProviderBan = deferred<UserTakeoverActionState>();
    mocks.takeover
      .mockReturnValueOnce(retryProviderBan.promise)
      .mockResolvedValueOnce({
        success: true,
        outcome: "LOCKED",
        providerState: UserTakeoverProviderState.CONFIRMED,
        message: "ระงับบัญชีใน DEMI แล้ว และบริการภายนอกยืนยันการป้องกันการเข้าสู่ระบบใหม่แล้ว",
      });
    renderTakeover(true);
    expect(container.querySelector("dialog")).toBeNull();
    const retryTrigger = findButton(container, "ส่งคำขอป้องกันการเข้าสู่ระบบอีกครั้ง");
    expect(mocks.takeover).not.toHaveBeenCalled();
    act(() => retryTrigger.click());
    const dialog = container.querySelector("dialog");
    if (!dialog) throw new Error("Retry mode should open its security dialog after user action");
    expect(dialog.textContent).toContain("จะส่งคำขอไปยังบริการภายนอกเพื่อป้องกันการเข้าสู่ระบบใหม่อีกครั้ง");
    expect(dialog.textContent).toContain("สิทธิ์ทำงานที่ “โรงพยาบาลชุมชน” ถูกพักไว้แล้ว และจะไม่เปลี่ยนซ้ำ");
    expect(mocks.takeover).not.toHaveBeenCalled();
    const confirmation = confirmInput(dialog, "confirmation");
    confirmation.value = "สงสัยว่ามีผู้อื่นใช้บัญชีนี้";

    await act(async () => {
      submitForm(dialog, "ส่งคำขออีกครั้ง");
      await Promise.resolve();
    });

    expect(findButton(dialog, "กำลังส่งคำขอ...").disabled).toBe(true);
    await act(async () => {
      retryProviderBan.resolve({
        success: true,
        outcome: "LOCKED",
        providerState: UserTakeoverProviderState.RECONCILIATION_REQUIRED,
        message: "ระงับบัญชีใน DEMI แล้ว แต่ยังยืนยันการป้องกันการเข้าสู่ระบบใหม่กับบริการภายนอกไม่ได้",
      });
      await retryProviderBan.promise;
    });
    await settle();

    expect(mocks.takeover).toHaveBeenCalledOnce();
    expect(mocks.takeover.mock.calls[0]?.[1].get("relationshipId")).toBe(RELATIONSHIP_ID);
    expect(mocks.takeover.mock.calls[0]?.[1].get("expectedUpdatedAt")).toBe(V1);
    expect(mocks.takeover.mock.calls[0]?.[1].get("confirmation")).toBe("สงสัยว่ามีผู้อื่นใช้บัญชีนี้");
    expect(mocks.takeover.mock.calls[0]?.[1].has("retry")).toBe(false);
    expect(dialog.textContent).toContain("ระงับบัญชีใน DEMI แล้ว แต่ยังยืนยันการป้องกันการเข้าสู่ระบบใหม่กับบริการภายนอกไม่ได้");
    expect(dialog.textContent).toContain("ส่งคำขอไปยังบริการภายนอกเพื่อป้องกันการเข้าสู่ระบบใหม่อีกครั้ง");
    expect(dialog.textContent).toContain("อุปกรณ์ที่เข้าสู่ระบบไว้ก่อนหน้านี้อาจยังแสดงว่าเข้าสู่ระบบอยู่");
    expect(dialog.textContent).not.toContain("ออกจากระบบทุกอุปกรณ์");
    expect(findButton(dialog, "ส่งคำขออีกครั้ง").disabled).toBe(false);

    await act(async () => submitForm(dialog, "ส่งคำขออีกครั้ง"));
    await settle();

    expect(mocks.takeover).toHaveBeenCalledTimes(2);
    expect(mocks.takeover.mock.calls[1]?.[1].get("expectedUpdatedAt")).toBe(V1);
    expect(container.querySelector("dialog")).toBeNull();
    expect(container.textContent).toContain("บริการภายนอกยืนยันการป้องกันการเข้าสู่ระบบใหม่แล้ว");
    expect(container.querySelector("details > summary")?.textContent).toBe("เกี่ยวกับอุปกรณ์ที่เข้าสู่ระบบอยู่");
    expect(container.querySelector("details")?.textContent).toContain("อุปกรณ์ที่เข้าสู่ระบบไว้ก่อนหน้านี้อาจยังแสดงว่าเข้าสู่ระบบอยู่");
    expect(container.querySelector("details")?.textContent).toContain("DEMI จะไม่อนุญาตให้บัญชีที่ถูกระงับใช้งานระบบ");
    expect(container.querySelectorAll('[role="status"]')).toHaveLength(1);
    expect(mocks.success).not.toHaveBeenCalled();
    expect(container.textContent).not.toContain("ออกจากระบบทุกอุปกรณ์");
    expect(container.textContent).not.toContain("ทุกอุปกรณ์");
    expect(container.textContent).not.toContain("JWT");
    expect(Array.from(container.querySelectorAll("button")).some((button) => button.textContent?.includes("แจ้งสงสัยว่ามีผู้อื่นใช้บัญชีนี้"))).toBe(false);
  });

  it("keeps unknown outcomes recoverable without repeating the lock", async () => {
    mocks.takeover.mockResolvedValueOnce({ success: false, outcome: "UNAVAILABLE", providerState: null, message: "private error" });
    renderTakeover();
    const dialog = openDialog("แจ้งสงสัยว่ามีผู้อื่นใช้บัญชีนี้");
    confirmInput(dialog, "confirmation").value = "สงสัยว่ามีผู้อื่นใช้บัญชีนี้";

    await act(async () => submitForm(dialog, "ยืนยันระงับบัญชี"));
    await settle();

    expect(dialog.textContent).toContain("ดูข้อมูลล่าสุด");
    expect(dialog.textContent).not.toContain("private error");
    expect(findButton(dialog, "ยืนยันระงับบัญชี").disabled).toBe(true);
    await act(async () => submitForm(dialog, "ยืนยันระงับบัญชี"));
    expect(mocks.takeover).toHaveBeenCalledOnce();
  });
});
