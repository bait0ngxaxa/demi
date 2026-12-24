// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ reconcile: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock("@/modules/account-security/transport/server-actions", () => ({ reconcileFirstActivationAction: mocks.reconcile }));

import { StuckFirstActivations, type StuckFirstActivationRow } from "./stuck-first-activations";

const row: StuckFirstActivationRow = {
  userId: "11111111-1111-4111-8111-111111111111", displayName: "สมชาย ใจดี", hospitalName: "โรงพยาบาลหนึ่ง", kind: "OSM",
  since: "2026-12-24T03:00:00.000Z",
};
const RELEASE = "ตรวจสอบและปลดล็อก";
const RELEASED = "ปลดล็อกแล้ว ลิงก์เดิมใช้ไม่ได้ ให้ออกลิงก์ใหม่ หรือให้เจ้าของบัญชีลงทะเบียนใหม่";

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom has no modal dialogs.
  HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
  HTMLDialogElement.prototype.close = function close() { this.open = false; };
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

const render = (activations: StuckFirstActivationRow[], hasMore = false): Promise<void> =>
  act(async () => root.render(<StuckFirstActivations activations={activations} hasMore={hasMore} />));
const page = (): string => document.body.textContent ?? "";
const dialog = (): Element | null => document.querySelector('dialog, [role="dialog"]');

function button(scope: ParentNode, label: string): HTMLButtonElement {
  const found = [...scope.querySelectorAll("button")].find(({ textContent }) => textContent?.trim() === label);
  if (!found) throw new Error(`Missing button ${label}`);
  return found;
}

async function confirmRelease(): Promise<void> {
  await act(async () => button(container.querySelector("ul")!, RELEASE).click());
  await act(async () => button(dialog()!, RELEASE).click());
}

describe("stuck first activations panel", () => {
  it("shows the empty state", async () => {
    await render([]);
    expect(page()).toContain("บัญชีที่เปิดใช้งานครั้งแรกไม่สำเร็จ");
    expect(page()).toContain("ไม่มีบัญชีที่ค้าง");
  });

  it("names the person, Hospital and kind, and says when more accounts exist", async () => {
    await render([row, { ...row, userId: "2", hospitalName: null, kind: "SELF_REGISTRATION" }], true);
    expect(page()).toContain("สมชาย ใจดี · โรงพยาบาลหนึ่ง");
    expect(page()).toContain("อสม.");
    expect(page()).toContain("ลงทะเบียนด้วยตนเอง");
    expect(page()).toContain("ยังมีรายการอื่นอีก");
  });

  it("asks for confirmation first and does nothing when it is cancelled", async () => {
    await render([row]);
    await act(async () => button(container, RELEASE).click());
    expect(dialog()?.textContent).toContain("ลิงก์เดิมจะใช้ไม่ได้");
    expect(mocks.reconcile).not.toHaveBeenCalled();
    await act(async () => button(dialog()!, "ยกเลิก").click());
    expect(mocks.reconcile).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();
  });

  it("blocks a second request while one is pending and keeps the success message after the row disappears", async () => {
    let finish: (value: { status: "SUCCESS" }) => void = () => undefined;
    mocks.reconcile.mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    await render([row]);
    await confirmRelease();
    expect(button(container.querySelector("ul")!, "กำลังตรวจสอบ…").disabled).toBe(true);
    await act(async () => finish({ status: "SUCCESS" }));
    expect(mocks.reconcile).toHaveBeenCalledExactlyOnceWith(row.userId);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    await render([]);
    expect(page()).toContain(RELEASED);
    expect(page()).toContain("ไม่มีบัญชีที่ค้าง");
  });

  it("shows a refusal on its row, keeps the row and allows another try", async () => {
    mocks.reconcile.mockResolvedValueOnce({ status: "ERROR", message: "เพิ่งมีการตั้งรหัสผ่าน" });
    mocks.reconcile.mockRejectedValueOnce(new Error("offline"));
    await render([row]);
    await confirmRelease();
    expect(container.querySelector("li")?.textContent).toContain("เพิ่งมีการตั้งรหัสผ่าน");
    expect(mocks.refresh).not.toHaveBeenCalled();
    await confirmRelease();
    expect(container.querySelector("li")?.textContent).toContain("ระบบไม่พร้อมตรวจสอบ กรุณาลองอีกครั้ง");
  });
});
