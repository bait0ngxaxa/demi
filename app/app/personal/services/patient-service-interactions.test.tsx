// @vitest-environment jsdom

import { act, createElement, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { PatientServiceRelationshipView, PatientServiceRequestStatusView } from "@/modules/patient-service-requests/services/patient-service-request-service";
import type { PatientServiceMutationActionState } from "@/modules/patient-service-requests/transport/action-state";
import type { AssigneeSearchResult } from "@/shared/search/assignee-search";

type MutationAction = (
  previous: PatientServiceMutationActionState,
  formData: FormData,
) => Promise<PatientServiceMutationActionState>;

const serverActions = vi.hoisted(() => ({
  create: vi.fn<MutationAction>(),
  withdraw: vi.fn<MutationAction>(),
  search: vi.fn<(relationshipId: string, value: string, page: number) => Promise<AssigneeSearchResult>>(async () => ({
    status: "OK",
    items: [],
    page: 1,
    totalPages: 1,
    hasPreviousPage: false,
    hasNextPage: false,
  })),
}));

vi.mock("@/modules/patient-service-requests/transport/server-actions", () => ({
  createPatientServiceRequestAction: serverActions.create,
  withdrawOwnPatientServiceRequestAction: serverActions.withdraw,
  searchOwnServiceRequestOsmChoicesAction: serverActions.search,
}));

import { PatientServiceRequestForm, PatientServiceRequestHistoryItem } from "./patient-service-request-controls";
import { PatientServicesWorkspace } from "./patient-services-workspace";

const pendingRequest: PatientServiceRequestStatusView = {
  requestId: "11111111-1111-4111-8111-111111111111",
  relationshipId: "22222222-2222-4222-8222-222222222222",
  appointmentId: null,
  serviceCode: "SCREENING",
  status: "PENDING",
  preferredOsmName: "สมชาย อสม.",
  preferredDate: "2026-11-03",
  preferredDatePassed: false,
  preferredSlot: "MORNING",
  note: "โทรก่อนถึง",
  rejectionReason: null,
  createdAt: new Date("2026-10-30T00:00:00.000Z"),
};

function serviceRequest(overrides: Partial<PatientServiceRequestStatusView>): PatientServiceRequestStatusView {
  return { ...pendingRequest, ...overrides };
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let originalActEnvironment: boolean | undefined;
let originalShowModal: PropertyDescriptor | undefined;
let originalClose: PropertyDescriptor | undefined;
let originalRequestSubmit: PropertyDescriptor | undefined;

function mount(node: ReactNode): void {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root?.render(node));
}

function button(label: string, parent: ParentNode = container ?? document): HTMLButtonElement {
  const found = Array.from(parent.querySelectorAll<HTMLButtonElement>("button"))
    .find((candidate) => candidate.textContent?.trim() === label);
  if (!found) throw new Error(`Missing button: ${label}`);
  return found;
}

async function settle(): Promise<void> {
  await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
}

beforeAll(() => {
  const globalWithActFlag = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  originalActEnvironment = globalWithActFlag.IS_REACT_ACT_ENVIRONMENT;
  globalWithActFlag.IS_REACT_ACT_ENVIRONMENT = true;
  originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
  originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
  originalRequestSubmit = Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, "requestSubmit");
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement): void { this.setAttribute("open", ""); },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement): void {
      this.removeAttribute("open");
      this.dispatchEvent(new Event("close"));
    },
  });
  Object.defineProperty(HTMLFormElement.prototype, "requestSubmit", {
    configurable: true,
    value(this: HTMLFormElement, submitter?: HTMLButtonElement | HTMLInputElement): void {
      this.dispatchEvent(new SubmitEvent("submit", {
        bubbles: true,
        cancelable: true,
        submitter: submitter ?? null,
      }));
    },
  });
});

afterAll(() => {
  const globalWithActFlag = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
  if (originalActEnvironment === undefined) Reflect.deleteProperty(globalWithActFlag, "IS_REACT_ACT_ENVIRONMENT");
  else globalWithActFlag.IS_REACT_ACT_ENVIRONMENT = originalActEnvironment;
  for (const [prototype, key, descriptor] of [
    [HTMLDialogElement.prototype, "showModal", originalShowModal],
    [HTMLDialogElement.prototype, "close", originalClose],
    [HTMLFormElement.prototype, "requestSubmit", originalRequestSubmit],
  ] as const) {
    if (descriptor) Object.defineProperty(prototype, key, descriptor);
    else Reflect.deleteProperty(prototype, key);
  }
});

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  container?.remove();
  container = null;
  serverActions.create.mockReset();
  serverActions.withdraw.mockReset();
  serverActions.search.mockReset();
});

describe("Patient service request interactions", () => {
  it("groups readable request records by Hospital and keeps new-request eligibility unchanged", () => {
    const longNote = "โปรดโทรแจ้งก่อนถึงบ้าน เพราะต้องจัดเตรียมผู้ดูแล ".repeat(18);
    const active: PatientServiceRelationshipView = {
      relationshipId: "active-hospital-relationship",
      hospitalName: "โรงพยาบาลที่รับคำขอได้",
      hospitalActive: true,
      careEnded: false,
      services: ["SCREENING", "FOLLOW_UP", "EMPOWERMENT"],
      assignedOsm: { relationshipId: "assigned-osm", displayName: "สมชาย อสม." },
      requests: [
        serviceRequest({ requestId: "rejected", status: "REJECTED", serviceCode: "EMPOWERMENT", rejectionReason: "ยังไม่มีเจ้าหน้าที่ให้บริการตามช่วงเวลาที่ระบุ" }),
        serviceRequest({ requestId: "started", status: "STARTED", appointmentId: "appointment/selected", serviceCode: "SCREENING", preferredOsmName: null, note: longNote }),
        serviceRequest({ requestId: "approved", status: "APPROVED", serviceCode: "FOLLOW_UP", preferredOsmName: null, preferredDate: "2026-11-04", preferredSlot: "AFTERNOON" }),
        serviceRequest({ requestId: "pending", status: "PENDING", serviceCode: "SCREENING", preferredDate: "2026-11-05", preferredSlot: "MORNING" }),
      ],
    };
    const inactive: PatientServiceRelationshipView = {
      relationshipId: "inactive-hospital-relationship",
      hospitalName: "โรงพยาบาลที่ยังไม่พร้อม",
      hospitalActive: false,
      careEnded: false,
      services: [],
      assignedOsm: null,
      requests: [],
    };
    const careEnded: PatientServiceRelationshipView = {
      relationshipId: "ended-hospital-relationship",
      hospitalName: "โรงพยาบาลที่สิ้นสุดการดูแล",
      hospitalActive: true,
      careEnded: true,
      services: [],
      assignedOsm: null,
      requests: [serviceRequest({ requestId: "ended-history", status: "WITHDRAWN" })],
    };
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(createElement(PatientServicesWorkspace, {
      relationships: [active, inactive, careEnded],
      preferredDateBounds: { min: "2026-11-03", max: "2027-01-02" },
    }));

    expect(host.querySelectorAll('section[aria-labelledby$="-history"]')).toHaveLength(3);
    // Only the active Hospital offers the form; its service choice is one radio group.
    expect(host.querySelectorAll('input[name="preferredDate"]')).toHaveLength(1);
    expect(host.querySelectorAll('input[type="radio"][name="serviceCode"]')).toHaveLength(3);
    const activeHistory = host.querySelector<HTMLElement>('[aria-labelledby="patient-service-0-history"]');
    const activeRows = Array.from(activeHistory?.querySelectorAll("ul > li") ?? []);
    expect(activeRows.map((row) => row.querySelector("h4")?.textContent)).toEqual(["ติดตาม", "คัดกรอง", "เสริมพลังใจ", "คัดกรอง"]);
    expect(activeRows.slice(0, 2).map((row) => row.querySelector("span")?.textContent)).toEqual([
      "อนุมัติคำขอแล้ว รอยืนยันนัด",
      "รอโรงพยาบาลยืนยัน",
    ]);
    expect(activeHistory?.textContent).toContain("สมชาย อสม.");
    expect(activeHistory?.textContent).toContain("ให้โรงพยาบาลเลือก");
    expect(activeHistory?.textContent).toContain("วันที่และช่วงเวลาที่สะดวก");
    expect(activeHistory?.textContent).toContain("เหตุผลที่ไม่อนุมัติ");
    expect(activeHistory?.textContent).toContain("ยังไม่มีเจ้าหน้าที่ให้บริการตามช่วงเวลาที่ระบุ");
    expect(activeHistory?.textContent).toContain(longNote);
    expect(activeHistory?.querySelector('time[datetime="2026-11-04"]')).not.toBeNull();
    expect(activeHistory?.querySelector('time[datetime="2026-10-30T00:00:00.000Z"]')).not.toBeNull();
    expect(activeHistory?.querySelector('a[href="/app/personal/appointments/22222222-2222-4222-8222-222222222222/appointment%2Fselected"]')).not.toBeNull();
    expect(host.textContent).toContain("โรงพยาบาลที่ยังไม่พร้อม");
    expect(host.textContent).toContain("โรงพยาบาลนี้สิ้นสุดการดูแลแล้ว");
    expect(host.textContent).toContain("ถอนคำขอแล้ว");
  });

  it("keeps the no-Hospital empty state free of request forms", () => {
    const markup = renderToStaticMarkup(createElement(PatientServicesWorkspace, {
      relationships: [],
      preferredDateBounds: { min: "2026-11-03", max: "2027-01-02" },
    }));
    expect(markup).toContain("ยังไม่พบโรงพยาบาลที่ดูแลคุณ");
    expect(markup).not.toContain('name="serviceCode"');
    expect(markup).not.toContain("ถอนคำขอ");
  });

  it("keeps request creation on the page with the existing Bangkok date bounds and optional preferences", () => {
    const markup = renderToStaticMarkup(createElement(PatientServiceRequestForm, {
      hospitalName: "โรงพยาบาล ก",
      relationshipId: pendingRequest.relationshipId,
      services: ["SCREENING", "FOLLOW_UP", "EMPOWERMENT"],
      assignedOsm: { relationshipId: "osm-1", displayName: "สมชาย อสม." },
      preferredDateBounds: { min: "2026-11-03", max: "2027-01-02" },
    }));

    expect(markup).toContain('name="preferredDate"');
    expect(markup).toContain('min="2026-11-03"');
    expect(markup).toContain('max="2027-01-02"');
    expect(markup).toContain('name="preferredSlot"');
    expect(markup).toContain('name="preferredOsmRelationshipId"');
    expect(markup).toContain('name="note"');
    expect(markup).toContain("เลือกได้ตั้งแต่พรุ่งนี้ถึง 60 วันข้างหน้า");
    expect(markup).toContain("เลือก อสม. ท่านอื่นได้ สำหรับครั้งนี้เท่านั้น");
    expect(markup).not.toContain("<dialog");
  });

  it("offers the three native services by code and marks one that already has an open request (ADR-0029)", () => {
    const markup = renderToStaticMarkup(createElement(PatientServiceRequestForm, {
      hospitalName: "โรงพยาบาล ก",
      relationshipId: pendingRequest.relationshipId,
      services: ["SCREENING", "FOLLOW_UP", "EMPOWERMENT"],
      openServiceCodes: ["FOLLOW_UP"],
      assignedOsm: null,
      preferredDateBounds: { min: "2026-11-03", max: "2027-01-02" },
    }));

    expect(markup).not.toContain("offeringId");
    const host = document.createElement("div");
    host.innerHTML = markup;
    const options = Array.from(host.querySelectorAll<HTMLInputElement>('input[type="radio"][name="serviceCode"]'));
    expect(options.map((option) => ({
      value: option.value,
      required: option.required,
      disabled: option.disabled,
      label: option.closest("label")?.textContent,
    }))).toEqual([
      { value: "SCREENING", required: true, disabled: false, label: "คัดกรอง" },
      { value: "FOLLOW_UP", required: true, disabled: true, label: "ติดตามมีคำขอที่รอดำเนินการอยู่แล้ว" },
      { value: "EMPOWERMENT", required: true, disabled: false, label: "เสริมพลังใจ" },
    ]);
    expect(host.querySelector("fieldset legend")?.textContent).toBe("บริการที่ต้องการ");
  });

  it("submits exactly one service, slot and date, cannot choose a service that is already open, and keeps the submit inside the form", async () => {
    serverActions.create.mockResolvedValue({ status: "SUCCESS", message: "ส่งคำขอแล้ว" });
    mount(createElement(PatientServiceRequestForm, {
      hospitalName: "โรงพยาบาล ก",
      relationshipId: pendingRequest.relationshipId,
      services: ["SCREENING", "FOLLOW_UP", "EMPOWERMENT"],
      openServiceCodes: ["FOLLOW_UP"],
      assignedOsm: null,
      preferredDateBounds: { min: "2026-11-03", max: "2027-01-02" },
    }));
    const form = container?.querySelector<HTMLFormElement>("form");
    if (!form) throw new Error("Missing patient service request form");
    const radio = (name: string, value: string): HTMLInputElement => {
      const found = form.querySelector<HTMLInputElement>(`input[type="radio"][name="${name}"][value="${value}"]`);
      if (!found) throw new Error(`Missing ${name}=${value}`);
      return found;
    };

    // A disabled radio ignores clicks, so the open service can never become the chosen one.
    act(() => radio("serviceCode", "FOLLOW_UP").click());
    expect(radio("serviceCode", "FOLLOW_UP").checked).toBe(false);
    act(() => radio("serviceCode", "EMPOWERMENT").click());
    act(() => radio("preferredSlot", "AFTERNOON").click());
    const date = form.querySelector<HTMLInputElement>('input[name="preferredDate"]');
    if (!date) throw new Error("Missing preferred date");
    date.value = "2026-11-10";

    const submit = button("ส่งคำขอรับบริการ");
    expect(submit.type).toBe("submit");
    expect(submit.form).toBe(form);
    expect(submit.closest(".app-sticky-action-bar")?.parentElement).toBe(form);
    expect(form.lastElementChild).toBe(submit.closest(".app-sticky-action-bar"));

    await act(async () => {
      form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true, submitter: submit }));
    });
    await settle();

    expect(serverActions.create).toHaveBeenCalledOnce();
    const formData = serverActions.create.mock.calls[0]?.[1];
    if (!formData) throw new Error("Missing submitted form data");
    expect(formData.getAll("serviceCode")).toEqual(["EMPOWERMENT"]);
    expect(formData.getAll("preferredSlot")).toEqual(["AFTERNOON"]);
    expect(formData.getAll("preferredDate")).toEqual(["2026-11-10"]);
    expect(formData.getAll("relationshipId")).toEqual([pendingRequest.relationshipId]);
  });

  it("puts the request form before the request history in the DOM on every screen size", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(createElement(PatientServicesWorkspace, {
      relationships: [{
        relationshipId: "active-hospital-relationship",
        hospitalName: "โรงพยาบาลที่รับคำขอได้",
        hospitalActive: true,
        careEnded: false,
        services: ["SCREENING", "FOLLOW_UP", "EMPOWERMENT"],
        assignedOsm: null,
        requests: [serviceRequest({ requestId: "pending", status: "PENDING" })],
      }],
      preferredDateBounds: { min: "2026-11-03", max: "2027-01-02" },
    }));
    const services = host.querySelector('[aria-labelledby="patient-service-0-services"]');
    const history = host.querySelector('[aria-labelledby="patient-service-0-history"]');
    if (!services || !history) throw new Error("Missing request sections");
    expect(services.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("names each Hospital in its own form's pinned submit bar when the page repeats the form", () => {
    const hospital = (index: number): PatientServiceRelationshipView => ({
      relationshipId: `hospital-${index}`,
      hospitalName: `โรงพยาบาลที่ ${index}`,
      hospitalActive: true,
      careEnded: false,
      services: ["SCREENING", "FOLLOW_UP", "EMPOWERMENT"],
      assignedOsm: null,
      requests: [],
    });
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(createElement(PatientServicesWorkspace, {
      relationships: [hospital(1), hospital(2)],
      preferredDateBounds: { min: "2026-11-03", max: "2027-01-02" },
    }));
    const forms = Array.from(host.querySelectorAll('form:has(input[name="preferredDate"])'));
    expect(forms).toHaveLength(2);
    expect(forms.map((form) => {
      const bar = form.lastElementChild;
      return {
        barIsLastChild: bar?.classList.contains("app-sticky-action-bar") ?? false,
        summary: bar?.querySelector("[data-sticky-action-bar-summary]")?.textContent,
        submit: bar?.querySelector('button[type="submit"]')?.textContent,
      };
    })).toEqual([
      { barIsLastChild: true, summary: "โรงพยาบาลที่ 1", submit: "ส่งคำขอรับบริการ" },
      { barIsLastChild: true, summary: "โรงพยาบาลที่ 2", submit: "ส่งคำขอรับบริการ" },
    ]);
  });

  it.each(["PENDING", "APPROVED"] as const)("requires explicit confirmation before withdrawing a %s request", async (status) => {
    serverActions.withdraw.mockResolvedValue({ status: "SUCCESS", message: "ถอนคำขอแล้ว" });
    const request = { ...pendingRequest, status };
    mount(createElement(PatientServiceRequestHistoryItem, { hospitalName: "โรงพยาบาล ก", request }));
    const trigger = button("ถอนคำขอ");
    trigger.focus();
    act(() => trigger.click());

    const dialog = container?.querySelector<HTMLDialogElement>("dialog");
    expect(dialog?.open).toBe(true);
    expect(dialog?.textContent).toContain("โรงพยาบาล ก");
    expect(dialog?.textContent).toContain("คัดกรอง");
    expect(dialog?.textContent).toContain("นัดหมายที่สร้างแล้วไม่ถูกยกเลิก");
    expect(dialog?.querySelectorAll("form")).toHaveLength(0);
    expect(serverActions.withdraw).not.toHaveBeenCalled();

    act(() => button("ยกเลิก", dialog ?? document).click());
    expect(container?.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(serverActions.withdraw).not.toHaveBeenCalled();
  });

  it("withdraws only after the final confirmation, sends the selected request id, and restores focus to feedback", async () => {
    serverActions.withdraw.mockResolvedValue({ status: "SUCCESS", message: "ถอนคำขอแล้ว" });
    mount(createElement(PatientServiceRequestHistoryItem, { hospitalName: "โรงพยาบาล ก", request: pendingRequest }));
    act(() => button("ถอนคำขอ").click());
    expect(serverActions.withdraw).not.toHaveBeenCalled();
    act(() => button("ยืนยันถอนคำขอ", container?.querySelector("dialog") ?? document).click());
    await settle();

    expect(serverActions.withdraw).toHaveBeenCalledOnce();
    const formData = serverActions.withdraw.mock.calls[0]?.[1];
    expect(formData?.get("requestId")).toBe(pendingRequest.requestId);
    expect(container?.querySelector("dialog")).toBeNull();
    expect(container?.querySelector('[role="status"]')?.textContent).toContain("ถอนคำขอแล้ว");
    expect(document.activeElement).toBe(container?.querySelector('[role="status"]'));
  });

  it("locks the selected request while a confirmed withdrawal is pending", async () => {
    let resolveWithdrawal: ((state: PatientServiceMutationActionState) => void) | undefined;
    serverActions.withdraw.mockReturnValueOnce(new Promise((resolve) => { resolveWithdrawal = resolve; }));
    mount(createElement(PatientServiceRequestHistoryItem, { hospitalName: "โรงพยาบาล ก", request: pendingRequest }));
    act(() => button("ถอนคำขอ").click());
    await act(async () => button("ยืนยันถอนคำขอ", container?.querySelector("dialog") ?? document).click());

    expect(serverActions.withdraw).toHaveBeenCalledOnce();
    expect(button("กำลังถอนคำขอ...", container?.querySelector("dialog") ?? document).disabled).toBe(true);
    expect(container?.querySelector("dialog")?.textContent).toContain("กำลังถอนคำขอ");

    await act(async () => {
      resolveWithdrawal?.({ status: "SUCCESS", message: "ถอนคำขอแล้ว" });
    });
    await settle();
    expect(container?.querySelector("dialog")).toBeNull();
    expect(container?.querySelector('[role="status"]')?.textContent).toBe("ถอนคำขอแล้ว");
  });

  it("keeps a confirmed withdrawal error attached to its request", async () => {
    serverActions.withdraw.mockResolvedValue({ status: "ERROR", message: "คำขอนี้เปลี่ยนแปลงแล้ว กรุณาโหลดรายการล่าสุด" });
    mount(createElement(PatientServiceRequestHistoryItem, { hospitalName: "โรงพยาบาล ก", request: pendingRequest }));
    act(() => button("ถอนคำขอ").click());
    await act(async () => button("ยืนยันถอนคำขอ", container?.querySelector("dialog") ?? document).click());
    await settle();

    expect(serverActions.withdraw).toHaveBeenCalledOnce();
    expect(container?.querySelector("dialog")).toBeNull();
    expect(container?.querySelector('[role="alert"]')?.textContent).toContain("โหลดรายการล่าสุด");
    expect(container?.querySelector("li")?.textContent).toContain("คัดกรอง");
    expect(container?.querySelector("li")?.textContent).toContain("ถอนคำขอ");
  });

  it.each(["STARTED", "REJECTED", "WITHDRAWN"] as const)("does not expose withdrawal for %s requests", (status) => {
    mount(createElement(PatientServiceRequestHistoryItem, {
      hospitalName: "โรงพยาบาล ก",
      request: { ...pendingRequest, status, appointmentId: status === "STARTED" ? "appointment-1" : null },
    }));
    expect(Array.from(container?.querySelectorAll<HTMLButtonElement>("button") ?? [])
      .some((candidate) => candidate.textContent?.includes("ถอนคำขอ"))).toBe(false);
  });

  it("keeps unknown withdrawal outcomes locked and offers reload reconciliation", async () => {
    serverActions.withdraw.mockRejectedValue(new TypeError("Failed to fetch"));
    mount(createElement(PatientServiceRequestHistoryItem, { hospitalName: "โรงพยาบาล ก", request: pendingRequest }));
    act(() => button("ถอนคำขอ").click());
    act(() => button("ยืนยันถอนคำขอ", container?.querySelector("dialog") ?? document).click());
    await settle();

    const dialog = container?.querySelector<HTMLDialogElement>("dialog");
    expect(dialog?.open).toBe(true);
    expect(dialog?.textContent).toContain("ยังยืนยันผลรายการนี้ไม่ได้");
    expect(button("ยืนยันถอนคำขอ", dialog ?? document).disabled).toBe(true);
    expect(button("ถอนคำขอ").disabled).toBe(true);
    expect(serverActions.withdraw).toHaveBeenCalledOnce();

    act(() => button("ปิดหน้าต่าง", dialog ?? document).click());
    expect(container?.querySelector("dialog")).toBeNull();
    expect(container?.textContent).toContain("ดูข้อมูลล่าสุด");
    expect(button("ถอนคำขอ").disabled).toBe(true);
  });

  it("uses review recovery for an uncertain service-request creation without resending", async () => {
    serverActions.create.mockRejectedValue(new TypeError("Failed to fetch"));
    mount(createElement(PatientServiceRequestForm, {
      hospitalName: "โรงพยาบาล ก",
      relationshipId: pendingRequest.relationshipId,
      services: ["SCREENING", "FOLLOW_UP", "EMPOWERMENT"],
      assignedOsm: null,
      preferredDateBounds: { min: "2026-11-03", max: "2027-01-02" },
    }));
    const form = container?.querySelector<HTMLFormElement>("form");
    if (!form) throw new Error("Missing patient service request form");

    await act(async () => {
      form.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
    });
    await settle();

    expect(serverActions.create).toHaveBeenCalledOnce();
    expect(container?.querySelector('[role="alert"]')?.textContent).toContain("กรุณาตรวจสอบรายการล่าสุดก่อนทำรายการใหม่");
    expect(button("ตรวจสอบรายการคำขอล่าสุด").type).toBe("button");
    expect(button("ส่งคำขอรับบริการ").disabled).toBe(true);
    expect(container?.textContent).not.toContain("ส่งคำขอเดิมซ้ำ");
  });
});

describe("layout contract — M4b-1 service request page (DESIGN.md StickyActionBar)", () => {
  it("orders sections by DOM only and shows the bar's Hospital name below lg only", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(createElement(PatientServicesWorkspace, {
      relationships: [{
        relationshipId: "active-hospital-relationship",
        hospitalName: "โรงพยาบาลที่รับคำขอได้",
        hospitalActive: true,
        careEnded: false,
        services: ["SCREENING"],
        assignedOsm: null,
        requests: [],
      }],
      preferredDateBounds: { min: "2026-11-03", max: "2027-01-02" },
    }));
    expect(host.querySelector('[class*="order-first"]')).toBeNull();
    expect(host.querySelector("[data-sticky-action-bar-summary] > span")?.classList.contains("lg:hidden")).toBe(true);
  });
});

describe("Overdue request on the patient's card", () => {
  const hint = "โรงพยาบาลยังยืนยันวันอื่นให้ได้ หรือถอนคำขอนี้แล้วส่งใหม่";
  const card = (preferredDatePassed: boolean): string => renderToStaticMarkup(
    <PatientServiceRequestHistoryItem hospitalName="โรงพยาบาล ก" request={serviceRequest({ preferredDatePassed })} />,
  );

  it("shows the badge and what the patient can do, with the status and the withdraw action unchanged", () => {
    const markup = card(true);
    expect(markup).toContain("เลยวันที่สะดวกแล้ว");
    expect(markup).toContain(hint);
    expect(markup).toContain("รอโรงพยาบาลยืนยัน");
    expect(markup).toContain("ถอนคำขอ");
  });

  it("shows neither before the date has passed", () => {
    const markup = card(false);
    expect(markup).not.toContain("เลยวันที่สะดวกแล้ว");
    expect(markup).not.toContain(hint);
  });
});
