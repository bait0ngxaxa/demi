// @vitest-environment jsdom

import { CaregiverInvitationStatus } from "@prisma/client";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  createInvitation: vi.fn<(_previous: unknown, formData: FormData) => Promise<unknown>>(),
  revokeInvitation: vi.fn<(_previous: unknown, formData: FormData) => Promise<unknown>>(),
  revokeRelationship: vi.fn<(_previous: unknown, formData: FormData) => Promise<unknown>>(),
  withdrawRelationship: vi.fn<(_previous: unknown, formData: FormData) => Promise<unknown>>(),
  reissueInvitation: vi.fn<(_previous: unknown, formData: FormData) => Promise<unknown>>(),
  updateRelationshipLabel: vi.fn<(_previous: unknown, formData: FormData) => Promise<unknown>>(),
}));

vi.mock("@/modules/family/transport/server-actions", () => ({
  createCaregiverInvitationAction: mocks.createInvitation,
  revokePendingCaregiverInvitationAction: mocks.revokeInvitation,
  revokeCaregiverRelationshipAction: mocks.revokeRelationship,
  withdrawOwnCaregiverRelationshipAction: mocks.withdrawRelationship,
  reissueCaregiverInvitationLinkAction: mocks.reissueInvitation,
  updateCaregiverRelationshipLabelAction: mocks.updateRelationshipLabel,
}));

import type { FamilyManagementOverview } from "@/modules/family/services/caregiver-relationship-query-service";
import { waitForClosedHandoff } from "../../../tests/support/credential-handoff";
import { installDialogSupport, restoreDialogSupport, settle, submitForm } from "../workforce/[kind]/[relationshipId]/controls-test-support";
import { FamilyManagementWorkspace } from "./family-management-workspace";

const emptyOverview: FamilyManagementOverview = {
  patient: { invitations: [], relationships: [], nextInvitationsCursor: null, nextRelationshipsCursor: null },
  caregiver: { invitations: [], relationships: [], nextInvitationsCursor: null, nextRelationshipsCursor: null },
};

let container: HTMLDivElement;
let root: Root;
let committedInvitations: Map<string, { invitationId: string; tokenHash: string }>;
const generatedToken = "plaintext-caregiver-token-that-is-lost";

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  installDialogSupport();
});

afterAll(() => restoreDialogSupport());

beforeEach(() => {
  committedInvitations = new Map();
  mocks.createInvitation.mockReset().mockImplementation(async (_previous, formData) => {
    const nationalId = String(formData.get("nationalId"));
    if (committedInvitations.has(nationalId)) {
      return {
        status: "ERROR",
        message: "ไม่สามารถสร้างคำเชิญได้ กรุณาตรวจสอบรายการคำเชิญที่รอตอบรับ",
      };
    }

    committedInvitations.set(nationalId, {
      invitationId: "invitation-1",
      tokenHash: "one-way-token-hash",
    });
    throw new TypeError(`Failed to fetch after committing ${generatedToken}`);
  });
  mocks.revokeInvitation.mockReset().mockResolvedValue({ status: "SUCCESS", message: "ยกเลิกคำเชิญแล้ว" });
  mocks.revokeRelationship.mockReset().mockResolvedValue({ status: "SUCCESS", message: "ยกเลิกการเชื่อมต่อกับผู้ดูแลแล้ว" });
  mocks.withdrawRelationship.mockReset().mockResolvedValue({ status: "SUCCESS", message: "หยุดการเป็นผู้ดูแลแล้ว" });
  mocks.reissueInvitation.mockReset().mockResolvedValue({ status: "SUCCESS", invitationUrl: `https://canonical.example/app/family/invitations#${"b".repeat(43)}`, expiresAt: "2026-10-17T00:00:00.000Z" });
  mocks.updateRelationshipLabel.mockReset().mockResolvedValue({ status: "SUCCESS", message: "บันทึกความสัมพันธ์แล้ว" });

  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

function buttonByText(text: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll("button")).find(
    (item) => item.textContent?.trim() === text,
  );
  if (!button) throw new Error(`Missing button: ${text}`);
  return button;
}

describe("adding a caregiver", () => {
  it("names a wrong ID and a missing relationship at their fields, and sends nothing until both are right", async () => {
    await act(async () => root.render(createElement(FamilyManagementWorkspace, { overview: emptyOverview })));
    const field = (name: string): HTMLInputElement | HTMLSelectElement => {
      const found = container.querySelector<HTMLInputElement | HTMLSelectElement>(`form [name="${name}"]`);
      if (!found) throw new Error(`Missing ${name}`);
      return found;
    };
    const errorAt = (name: string): string | undefined => field(name).getAttribute("aria-describedby")?.split(" ")
      .map((id) => container.querySelector(`[id="${id}"].text-danger`)?.textContent).find(Boolean) ?? undefined;
    const change = (name: string, value: string): void => {
      const element = field(name);
      const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(element, value);
      element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? "change" : "input", { bubbles: true }));
    };

    await act(async () => change("nationalId", "9000000000009"));
    await act(async () => buttonByText("สร้างลิงก์คำเชิญ").click());
    expect(mocks.createInvitation).not.toHaveBeenCalled();
    expect(errorAt("nationalId")).toBe("เลขบัตรประชาชนต้องขึ้นต้นด้วยเลข 1–8");
    expect(errorAt("relationshipLabel")).toBe("กรุณาเลือกความสัมพันธ์");

    await act(async () => change("nationalId", "1000000000009"));
    await act(async () => change("relationshipLabel", "OTHER"));
    await act(async () => buttonByText("สร้างลิงก์คำเชิญ").click());
    expect(mocks.createInvitation).not.toHaveBeenCalled();
    expect(errorAt("nationalId")).toBeUndefined();
    expect(errorAt("relationshipLabelOther")).toBe("กรุณาระบุความสัมพันธ์");
  });
});

function dialogButtonByText(text: string): HTMLButtonElement {
  const dialog = container.querySelector<HTMLDialogElement>("dialog[open]");
  const button = Array.from(dialog?.querySelectorAll<HTMLButtonElement>("button") ?? []).find(
    (item) => item.textContent?.trim() === text,
  );
  if (!button) throw new Error(`Missing dialog button: ${text}`);
  return button;
}

describe("Caregiver invitation lost-response recovery", () => {
  it("does not repeat CREATE after a committed invitation response is lost", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    act(() => root.render(createElement(FamilyManagementWorkspace, { overview: emptyOverview })));

    container.querySelector<HTMLInputElement>('input[name="nationalId"]')!.value = "1000000000009";
    const label = container.querySelector<HTMLSelectElement>('select[name="relationshipLabel"]')!;
    await act(async () => {
      label.value = "CHILD";
      label.dispatchEvent(new Event("change", { bubbles: true }));
    });
    await act(async () => buttonByText("สร้างลิงก์คำเชิญ").click());

    expect(committedInvitations.size).toBe(1);
    expect(committedInvitations.get("1000000000009")).toEqual({
      invitationId: "invitation-1",
      tokenHash: "one-way-token-hash",
    });
    expect(mocks.createInvitation).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("ระบบอาจสร้างคำเชิญแล้ว");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("ลิงก์เดิมแสดงซ้ำไม่ได้");
    expect(container.innerHTML).not.toContain(generatedToken);

    await act(async () => buttonByText("ตรวจสอบคำเชิญล่าสุด").click());

    expect(reload).toHaveBeenCalledOnce();
    expect(mocks.createInvitation).toHaveBeenCalledOnce();
    expect(committedInvitations.size).toBe(1);
  });

  it("shows a pending invitation in the existing management list with its authorized revoke action", () => {
    const overview: FamilyManagementOverview = {
      ...emptyOverview,
      patient: {
        invitations: [
          {
            invitationId: "invitation-1",
            participant: { givenName: "ผู้ดูแล", familyName: "ทดสอบ", nameIsSelfAsserted: false },
            status: CaregiverInvitationStatus.PENDING,
            issuedAt: new Date("2026-10-16T00:00:00.000Z"),
            expiresAt: new Date("2026-10-17T00:00:00.000Z"),
          },
        ],
        relationships: [],
        nextInvitationsCursor: null,
        nextRelationshipsCursor: null,
      },
    };

    act(() => root.render(createElement(FamilyManagementWorkspace, { overview })));

    expect(container.textContent).toContain("คำเชิญที่คุณสร้าง");
    expect(container.textContent).toContain("ผู้ดูแล ทดสอบ");
    expect(container.querySelector('input[name="invitationId"]')?.getAttribute("value")).toBe("invitation-1");
    expect(buttonByText("ยกเลิกคำเชิญ")).toBeDefined();
    expect(buttonByText("แสดงคิวอาร์โค้ด")).toBeDefined();
  });

  it("shows a pending invitation as a QR of its reissued acceptance link and expiry (E2)", async () => {
    const overview: FamilyManagementOverview = {
      ...emptyOverview,
      patient: {
        invitations: [
          {
            invitationId: "invitation-1",
            participant: { givenName: "ผู้ดูแล", familyName: "ทดสอบ", nameIsSelfAsserted: false },
            status: CaregiverInvitationStatus.PENDING,
            issuedAt: new Date("2026-10-16T00:00:00.000Z"),
            expiresAt: new Date("2026-10-17T00:00:00.000Z"),
          },
        ],
        relationships: [],
        nextInvitationsCursor: null,
        nextRelationshipsCursor: null,
      },
    };

    act(() => root.render(createElement(FamilyManagementWorkspace, { overview })));
    expect(container.textContent).toContain("ใช้เมื่อพบผู้รับต่อหน้า");
    // The consequence lives only in the confirmation dialog (COPY-DISTILL R3).
    expect(container.textContent).not.toContain("ใช้ไม่ได้อีก");
    await act(async () => buttonByText("แสดงคิวอาร์โค้ด").click());

    expect(mocks.reissueInvitation).not.toHaveBeenCalled();
    expect(container.querySelector("dialog[open]")?.textContent).toContain("ลิงก์และ QR เดิมจะใช้ไม่ได้ทันที");
    await act(async () => dialogButtonByText("สร้างลิงก์ใหม่").click());

    expect(mocks.reissueInvitation).toHaveBeenCalledOnce();
    expect(mocks.reissueInvitation.mock.calls[0]?.[1].get("invitationId")).toBe("invitation-1");
    // The confirmation closes before the hand-off dialog opens: never two dialogs at once.
    await act(async () => { await Promise.resolve(); });
    const dialogs = container.querySelectorAll("dialog");
    expect(dialogs).toHaveLength(1);
    const handoff = dialogs[0];
    expect(handoff?.querySelector("h2")?.textContent).toBe("คิวอาร์โค้ดคำเชิญ");
    const link = Array.from(container.querySelectorAll<HTMLInputElement>("input[readonly]")).map((input) => input.value);
    expect(link).toEqual([`https://canonical.example/app/family/invitations#${"b".repeat(43)}`]);
    expect(handoff?.textContent).toContain("ลิงก์หมดอายุ");
    expect(handoff?.textContent).toContain("บันทึกรูป QR Code");
    expect(handoff?.textContent).toContain("ส่งให้เจ้าของบัญชีเท่านั้น ห้ามโพสต์ในกลุ่ม และลบรูปเมื่อใช้งานเสร็จ");
    expect(buttonByText("สร้างคิวอาร์โค้ดใหม่")).toBeDefined();

    await act(async () => dialogButtonByText("ส่งมอบแล้ว").click());
    await waitForClosedHandoff();
    expect(container.querySelector("dialog")).toBeNull();
    expect(container.textContent).toContain("ส่งมอบลิงก์แล้ว");
    expect(container.innerHTML).not.toContain("b".repeat(43));
  });

  it("requires confirmation to revoke the exact pending invitation and leaves cancel mutation-free", async () => {
    const overview: FamilyManagementOverview = {
      ...emptyOverview,
      patient: {
        invitations: [{
          invitationId: "invitation-selected",
          participant: { givenName: "ผู้ดูแล", familyName: "ทดสอบ", nameIsSelfAsserted: false },
          status: CaregiverInvitationStatus.PENDING,
          issuedAt: new Date("2026-10-16T00:00:00.000Z"),
          expiresAt: new Date("2026-10-17T00:00:00.000Z"),
        }],
        relationships: [],
        nextInvitationsCursor: null,
        nextRelationshipsCursor: null,
      },
    };
    act(() => root.render(createElement(FamilyManagementWorkspace, { overview })));
    const trigger = buttonByText("ยกเลิกคำเชิญ");

    await act(async () => trigger.click());
    expect(mocks.revokeInvitation).not.toHaveBeenCalled();
    expect(container.querySelector("dialog[open]")?.textContent).toContain("ผู้ดูแล ทดสอบ");
    expect(container.querySelector("dialog[open]")?.textContent).toContain("คำเชิญนี้จะใช้ไม่ได้ทันที");
    await act(async () => dialogButtonByText("ยกเลิก").click());
    expect(mocks.revokeInvitation).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);

    await act(async () => trigger.click());
    await act(async () => dialogButtonByText("ยกเลิกคำเชิญ").click());
    await settle();

    expect(mocks.revokeInvitation).toHaveBeenCalledOnce();
    expect(mocks.revokeInvitation.mock.calls[0]?.[1].get("invitationId")).toBe("invitation-selected");
    expect(container.querySelector("dialog[open]")).toBeNull();
    expect(container.querySelector('button[aria-label^="ยกเลิกคำเชิญ:"]')).toBeNull();
  });

  it("keeps an uncertain invitation revocation locked until the user reloads", async () => {
    const reload = vi.fn();
    vi.stubGlobal("location", { ...window.location, reload });
    const overview: FamilyManagementOverview = {
      ...emptyOverview,
      patient: {
        invitations: [{
          invitationId: "invitation-uncertain",
          participant: { givenName: "ผู้ดูแล", familyName: "ทดสอบ", nameIsSelfAsserted: false },
          status: CaregiverInvitationStatus.PENDING,
          issuedAt: new Date("2026-10-16T00:00:00.000Z"),
          expiresAt: new Date("2026-10-17T00:00:00.000Z"),
        }],
        relationships: [],
        nextInvitationsCursor: null,
        nextRelationshipsCursor: null,
      },
    };
    mocks.revokeInvitation.mockReset().mockRejectedValue(new TypeError("network response was lost"));
    act(() => root.render(createElement(FamilyManagementWorkspace, { overview })));
    await act(async () => buttonByText("ยกเลิกคำเชิญ").click());
    await act(async () => dialogButtonByText("ยกเลิกคำเชิญ").click());
    await settle();

    expect(mocks.revokeInvitation).toHaveBeenCalledOnce();
    const confirm = dialogButtonByText("ยกเลิกคำเชิญ");
    expect(confirm.disabled).toBe(true);
    expect(container.querySelector("dialog[open]")?.textContent).toContain("ยังยืนยันผลรายการนี้ไม่ได้");
    await act(async () => confirm.click());
    expect(mocks.revokeInvitation).toHaveBeenCalledOnce();
    await act(async () => dialogButtonByText("ปิดหน้าต่าง").click());
    expect(container.querySelector("dialog[open]")).toBeNull();
    await act(async () => buttonByText("ดูข้อมูลล่าสุด").click());
    expect(reload).toHaveBeenCalledOnce();
    expect(mocks.revokeInvitation).toHaveBeenCalledOnce();
  });

  it("separates patient revocation from caregiver withdrawal and restores focus after the terminal action", async () => {
    const patientRelationship = {
      relationshipId: "patient-owned-relationship",
      participant: { givenName: "ผู้ดูแล", familyName: "ทดสอบ", nameIsSelfAsserted: false },
      status: "ACTIVE" as const,
      activatedAt: new Date("2026-10-16T00:00:00.000Z"),
      revokedAt: null,
      withdrawnAt: null,
      relationshipLabel: "CHILD" as const,
      relationshipLabelOther: null,
      relationshipLabelVersion: 1,
    };
    const caregiverRelationship = {
      ...patientRelationship,
      relationshipId: "caregiver-owned-relationship",
      participant: { givenName: "ผู้ป่วย", familyName: "ทดสอบ", nameIsSelfAsserted: false },
    };
    const overview: FamilyManagementOverview = {
      patient: { invitations: [], relationships: [patientRelationship], nextInvitationsCursor: null, nextRelationshipsCursor: null },
      caregiver: { invitations: [], relationships: [caregiverRelationship], nextInvitationsCursor: null, nextRelationshipsCursor: null },
    };
    act(() => root.render(createElement(FamilyManagementWorkspace, { overview })));

    const revoke = buttonByText("ยกเลิกการเชื่อมต่อกับผู้ดูแล");
    await act(async () => revoke.click());
    expect(mocks.revokeRelationship).not.toHaveBeenCalled();
    expect(container.querySelector("dialog[open]")?.textContent).toContain("ผู้ดูแล ทดสอบ");
    expect(container.querySelector("dialog[open]")?.textContent).toContain("การแชร์ทั้งหมดกับผู้ดูแลรายนี้จะหยุดทันที");
    await act(async () => dialogButtonByText("ยกเลิก").click());
    expect(mocks.revokeRelationship).not.toHaveBeenCalled();
    await act(async () => revoke.click());
    await act(async () => dialogButtonByText("ยกเลิกการเชื่อมต่อ").click());
    await settle();
    expect(mocks.revokeRelationship.mock.calls[0]?.[1].get("relationshipId")).toBe("patient-owned-relationship");
    expect(container.querySelector('button[aria-label^="ยกเลิกการเชื่อมต่อกับผู้ดูแล:"]')).toBeNull();
    expect(document.activeElement).toBe(container.querySelector("#patient-relationships-heading"));

    const withdraw = buttonByText("หยุดดูแลผู้ป่วยรายนี้");
    await act(async () => withdraw.click());
    expect(mocks.withdrawRelationship).not.toHaveBeenCalled();
    expect(container.querySelector("dialog[open]")?.textContent).toContain("คุณจะดูข้อมูลที่ผู้ป่วยแชร์ไว้ไม่ได้อีก");
    await act(async () => dialogButtonByText("หยุดดูแลผู้ป่วยรายนี้").click());
    await settle();
    expect(mocks.withdrawRelationship).toHaveBeenCalledOnce();
    expect(mocks.withdrawRelationship.mock.calls[0]?.[1].get("relationshipId")).toBe("caregiver-owned-relationship");
    expect(container.querySelector("dialog[open]")).toBeNull();
    expect(document.activeElement).toBe(container.querySelector("#caregiver-relationships-heading"));
  });

  it("keeps the relationship label draft and submits its snapshotted version", async () => {
    const relationship = {
      relationshipId: "relationship-selected",
      participant: { givenName: "ผู้ดูแล", familyName: "ทดสอบ", nameIsSelfAsserted: false },
      status: "ACTIVE" as const,
      activatedAt: new Date("2026-10-16T00:00:00.000Z"),
      revokedAt: null,
      withdrawnAt: null,
      relationshipLabel: "CHILD" as const,
      relationshipLabelOther: null,
      relationshipLabelVersion: 7,
    };
    const overview: FamilyManagementOverview = {
      ...emptyOverview,
      patient: { invitations: [], relationships: [relationship], nextInvitationsCursor: null, nextRelationshipsCursor: null },
    };
    mocks.updateRelationshipLabel.mockReset()
      .mockResolvedValueOnce({ status: "ERROR", message: "บันทึกไม่ได้ กรุณาตรวจสอบข้อมูลล่าสุด" })
      .mockResolvedValueOnce({ status: "SUCCESS", message: "บันทึกความสัมพันธ์แล้ว" });
    act(() => root.render(createElement(FamilyManagementWorkspace, { overview })));
    const trigger = buttonByText("แก้ไขความสัมพันธ์");
    await act(async () => trigger.click());

    const label = container.querySelector<HTMLDialogElement>("dialog[open]")!.querySelector<HTMLSelectElement>('select[name="relationshipLabel"]')!;
    await act(async () => {
      label.value = "OTHER";
      label.dispatchEvent(new Event("change", { bubbles: true }));
    });
    let other = container.querySelector<HTMLDialogElement>("dialog[open]")!.querySelector<HTMLInputElement>('input[name="relationshipLabelOther"]')!;
    other.value = "ญาติ";
    other.dispatchEvent(new Event("input", { bubbles: true }));

    await act(async () => dialogButtonByText("ยกเลิก").click());
    expect(mocks.updateRelationshipLabel).not.toHaveBeenCalled();
    await act(async () => trigger.click());
    expect(container.querySelector<HTMLDialogElement>("dialog[open]")?.querySelector<HTMLSelectElement>('select[name="relationshipLabel"]')?.value).toBe("OTHER");
    other = container.querySelector<HTMLDialogElement>("dialog[open]")!.querySelector<HTMLInputElement>('input[name="relationshipLabelOther"]')!;
    expect(other.value).toBe("ญาติ");

    await act(async () => submitForm(container, "บันทึกความสัมพันธ์"));
    expect(mocks.updateRelationshipLabel.mock.calls[0]?.[1].get("relationshipId")).toBe("relationship-selected");
    expect(mocks.updateRelationshipLabel.mock.calls[0]?.[1].get("expectedVersion")).toBe("7");
    expect(mocks.updateRelationshipLabel.mock.calls[0]?.[1].get("relationshipLabel")).toBe("OTHER");
    expect(mocks.updateRelationshipLabel.mock.calls[0]?.[1].get("relationshipLabelOther")).toBe("ญาติ");
    expect(container.querySelector('[role="alert"]')?.textContent).toContain("ตรวจสอบข้อมูลล่าสุด");
    expect(container.querySelector<HTMLDialogElement>("dialog[open]")?.querySelector<HTMLInputElement>('input[name="relationshipLabelOther"]')?.value).toBe("ญาติ");

    other = container.querySelector<HTMLDialogElement>("dialog[open]")!.querySelector<HTMLInputElement>('input[name="relationshipLabelOther"]')!;
    other.value = "ผู้ดูแลใกล้ชิด";
    other.dispatchEvent(new Event("input", { bubbles: true }));
    await act(async () => submitForm(container, "บันทึกความสัมพันธ์"));
    expect(mocks.updateRelationshipLabel).toHaveBeenCalledTimes(2);
    expect(mocks.updateRelationshipLabel.mock.calls[1]?.[1].get("relationshipLabelOther")).toBe("ผู้ดูแลใกล้ชิด");
    expect(container.querySelector("dialog[open]")).toBeNull();
    expect(container.textContent).toContain("บันทึกความสัมพันธ์แล้ว");
    expect(document.activeElement).toBe(trigger);
  });

  it.each([CaregiverInvitationStatus.ACCEPTED, CaregiverInvitationStatus.EXPIRED, CaregiverInvitationStatus.REVOKED])(
    "offers no QR for a %s invitation",
    (status) => {
      const overview: FamilyManagementOverview = {
        ...emptyOverview,
        patient: {
          invitations: [{
            invitationId: "invitation-1",
            participant: { givenName: "ผู้ดูแล", familyName: "ทดสอบ", nameIsSelfAsserted: false },
            status,
            issuedAt: new Date("2026-10-16T00:00:00.000Z"),
            expiresAt: new Date("2026-10-17T00:00:00.000Z"),
          }],
          relationships: [],
          nextInvitationsCursor: null,
          nextRelationshipsCursor: null,
        },
      };

      act(() => root.render(createElement(FamilyManagementWorkspace, { overview })));
      expect(container.textContent).not.toContain("แสดงคิวอาร์โค้ด");
    },
  );
});

describe("caregiver invitation form (StickyActionBar)", () => {
  it("keeps the submit button inside its form, last, and submits the same FormData", async () => {
    vi.stubGlobal("location", { ...window.location, reload: vi.fn() });
    act(() => root.render(createElement(FamilyManagementWorkspace, {
      overview: emptyOverview,
      sharingOptions: { hospitals: [{ relationshipId: "hospital-relationship-1", hospitalName: "โรงพยาบาลทดสอบ" }], resources: ["MEDICATION"] },
    })));

    const submit = buttonByText("สร้างลิงก์คำเชิญ");
    const form = submit.closest("form");
    expect(form).not.toBeNull();
    expect(submit.type).toBe("submit");
    expect(submit.closest(".app-sticky-action-bar")?.parentElement).toBe(form);
    expect(form?.lastElementChild?.contains(submit)).toBe(true);

    container.querySelector<HTMLInputElement>('input[name="nationalId"]')!.value = "1000000000009";
    const label = container.querySelector<HTMLSelectElement>('select[name="relationshipLabel"]')!;
    await act(async () => {
      label.value = "CHILD";
      label.dispatchEvent(new Event("change", { bubbles: true }));
    });
    container.querySelector<HTMLInputElement>('input[name="appointmentRelationshipIds"]')!.checked = true;
    container.querySelector<HTMLInputElement>('input[name="resources"]')!.checked = true;
    await act(async () => submit.click());

    expect(mocks.createInvitation).toHaveBeenCalledOnce();
    const formData = mocks.createInvitation.mock.calls[0][1];
    expect([...formData.entries()]).toEqual([
      ["nationalId", "1000000000009"],
      ["relationshipLabel", "CHILD"],
      ["appointmentRelationshipIds", "hospital-relationship-1"],
      ["resources", "MEDICATION"],
    ]);
  });
});

describe("layout contract — family records (DESIGN.md StickyActionBar / SavedRecordCard, below lg only)", () => {
  it("pins only the invitation submit, tightens record cards below lg and keeps 44px actions", () => {
    const at = new Date("2026-10-01T00:00:00.000Z");
    const overview: FamilyManagementOverview = {
      ...emptyOverview,
      patient: {
        ...emptyOverview.patient!,
        relationships: [{
          participant: { givenName: "สมหญิง", familyName: "ใจดี", nameIsSelfAsserted: false },
          relationshipId: "22222222-2222-4222-8222-222222222222",
          status: "ACTIVE",
          activatedAt: at,
          revokedAt: null,
          withdrawnAt: null,
          relationshipLabel: "CHILD",
          relationshipLabelOther: null,
          relationshipLabelVersion: 1,
        }],
      },
    };
    act(() => root.render(createElement(FamilyManagementWorkspace, { overview })));

    expect(container.querySelectorAll(".app-sticky-action-bar")).toHaveLength(1);
    const card = container.querySelector('[aria-labelledby="patient-relationships-heading"] li > *');
    expect(card?.className).toContain("p-3");
    expect(card?.className).toContain("lg:p-5");
    // Dates read as one wrapping muted line below lg; from lg they stay the two-column grid.
    expect(card?.querySelector("dl")?.className).toContain("max-lg:flex-wrap");
    expect(card?.querySelector("dl")?.className).toContain("sm:grid-cols-2");
    for (const button of card?.querySelectorAll("button") ?? []) expect(button.className).toContain("min-h-11");
    // No CSS `order` utility: visual order equals DOM order (WCAG 1.3.2 / 2.4.3).
    expect([...container.querySelectorAll("[class]")].some((element) => [...element.classList].some((token) => /(^|:)order-/u.test(token)))).toBe(false);
  });
});
