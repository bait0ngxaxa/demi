import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PatientServiceMutationActionState } from "@/modules/patient-service-requests/transport/action-state";
import type { HospitalPatientServiceRequestPage, HospitalPatientServiceRequestView } from "@/modules/patient-service-requests/services/patient-service-request-service";

const hooks = vi.hoisted(() => ({ state: { status: "IDLE" } as PatientServiceMutationActionState, pending: false, action: vi.fn() }));
vi.mock("react", async (original) => ({
  ...await original<typeof import("react")>(),
  useActionState: () => [hooks.state, hooks.action, hooks.pending],
}));
vi.mock("@/modules/patient-service-requests/transport/server-actions", () => ({
  confirmPatientServiceRequestAction: vi.fn(),
  rejectPatientServiceRequestAction: vi.fn(),
  searchServiceRequestOsmCandidatesAction: vi.fn().mockResolvedValue({
    status: "OK", items: [], page: 1, totalPages: 1, hasPreviousPage: false, hasNextPage: false,
  }),
}));

import { HospitalPatientServiceRequestsWorkspace } from "./hospital-service-requests-workspace";
import { HospitalPatientServiceRequestReviewControls } from "./hospital-service-request-controls";

const request: HospitalPatientServiceRequestView = {
  requestId: "11111111-1111-4111-8111-111111111111",
  appointmentId: null,
  relationshipId: "22222222-2222-4222-8222-222222222222",
  hospitalId: "33333333-3333-4333-8333-333333333333",
  hospitalName: "โรงพยาบาล ก ที่มีชื่อยาวสำหรับทดสอบ",
  hospitalCode: "H-A",
  patientName: "สมใจ ผู้ป่วยชื่อภาษาไทย",
  serviceCode: "SCREENING",
  status: "PENDING",
  preferredOsmName: "สมชาย อสม.",
  preferredOsmUserId: "77777777-7777-4777-8777-777777777777",
  currentOsmUserId: "99999999-9999-4999-8999-999999999999",
  currentOsmName: "สมศรี อสม.",
  preferredOsmEligible: true,
  currentOsmEligible: true,
  preferredDate: "2026-11-02",
  preferredDatePassed: false,
  suggestedVisitTime: "2026-11-02T13:00",
  preferredSlot: "AFTERNOON",
  note: "สะดวกหลังบ่ายสอง",
  rejectionReason: null,
  createdAt: new Date("2026-10-01T00:00:00.000Z"),
};
const nonce = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

function render(requests: readonly HospitalPatientServiceRequestView[], extra: Partial<HospitalPatientServiceRequestPage> = {}): string {
  const submissionNonces = Object.fromEntries(requests.map(({ requestId }) => [requestId, nonce]));
  return renderToStaticMarkup(<HospitalPatientServiceRequestsWorkspace page={{ requests, group: "PENDING", after: undefined, nextCursor: null, ...extra }} submissionNonces={submissionNonces} />);
}

function controls(overrides: Partial<HospitalPatientServiceRequestView> = {}): string {
  return renderToStaticMarkup(
    <HospitalPatientServiceRequestReviewControls
      blocked={false}
      confirmAction={hooks.action}
      onConfirmSubmit={() => undefined}
      onRejectSubmit={() => undefined}
      onReviewOpen={() => undefined}
      pending={false}
      rejectAction={hooks.action}
      request={{ ...request, ...overrides }}
      resolvedMutation={null}
      returnFocusToFeedback={() => null}
      submissionNonce={nonce}
    />,
  );
}

beforeEach(() => {
  hooks.state = { status: "IDLE" };
  hooks.pending = false;
});

function groupLinks(group: HospitalPatientServiceRequestPage["group"]): string[] {
  const nav = /<nav[^>]*aria-label="กลุ่มคำขอบริการ"[^>]*>[\s\S]*?<\/nav>/u.exec(render([], { group }))?.[0] ?? "";
  return [...nav.matchAll(/<a\b[^>]*>/gu)].map(([tag]) => tag);
}

describe("layout contract — DESIGN.md TABS-1", () => {
  it("draws the request groups as tabs, not buttons", () => {
    const links = groupLinks("PENDING");
    expect(links).toHaveLength(3);
    for (const tag of links) {
      expect(tag).toContain("border-b-2");
      expect(tag).not.toMatch(/bg-action|bg-surface|border-border|active:/u);
    }
  });
});

describe("Hospital request review workspace", () => {
  it("marks pending review rows and clears the dot when the record leaves PENDING", () => {
    expect(render([request])).toContain("คำขอรับบริการรอพิจารณา 1 รายการ");
    expect(render([{ ...request, status: "APPROVED" }], { group: "APPROVED" })).not.toContain("animate-pulse");
    expect(render([])).not.toContain("animate-pulse");
  });
  it("prioritizes reviewable navigation and keeps empty groups discoverable without false totals", () => {
    const markup = render([]);
    expect(markup.indexOf('group=PENDING')).toBeLessThan(markup.indexOf('group=APPROVED'));
    expect(markup.indexOf('group=APPROVED')).toBeLessThan(markup.indexOf('group=HISTORY'));
    expect(markup).toContain('aria-current="page"');
    expect(markup).toContain("ไม่มีคำขอรอตรวจสอบในกลุ่มนี้");
    expect(markup).not.toContain("ที่คุณมีสิทธิ์ตรวจสอบ");
    expect(markup).not.toContain("หน้านี้ไม่ได้กรองตามโรงพยาบาล");
    expect(markup).not.toContain("พบ 0");
    expect(markup).not.toContain("hospitalId=");
  });

  it("shows the groups as links with the open group current", () => {
    const links = groupLinks("APPROVED");
    expect(links.map((tag) => [/group=(\w+)/u.exec(tag)?.[1], tag.includes('aria-current="page"')])).toEqual([
      ["PENDING", false],
      ["APPROVED", true],
      ["HISTORY", false],
    ]);
  });

  it.each([
    ["APPROVED", "ไม่มีคำขอที่อยู่ในสถานะอนุมัติแล้ว"],
    ["HISTORY", "ยังไม่มีคำขอที่ยืนยันนัด"],
  ] as const)("explains empty %s", (group, copy) => {
    expect(render([], { group })).toContain(copy);
  });

  it.each([
    ["PENDING", ["ยืนยันนัด", "ไม่อนุมัติคำขอ"]],
    ["APPROVED", ["ยืนยันนัด"]],
    ["STARTED", []],
    ["REJECTED", []],
    ["WITHDRAWN", []],
  ] as const)("exposes exactly the persisted %s actions (ADR-0023)", (status, actions) => {
    const markup = controls({ status });
    const buttons = [...markup.matchAll(/<button\b[^>]*>([^<]*)<\/button>/g)].map(([, label]) => label);
    expect(buttons).toEqual(actions);
    if (actions.length > 0) {
      expect(markup).not.toContain("<form");
      expect(markup).not.toContain("name=\"scheduledAt\"");
    } else {
      expect(markup).toBe("");
    }
    expect(markup).not.toContain("confirmReassignment");
  });

  it("keeps the inline request summary compact while retaining clear action labels", () => {
    const markup = render([request]);
    expect(markup).toContain("สะดวกหลังบ่ายสอง");
    expect(markup).toContain("ยืนยันนัด");
    expect(markup).toContain("ไม่อนุมัติคำขอ");
    expect(markup).not.toContain("confirm-at-");
    expect(markup).not.toContain("confirm-duration-");
    expect(markup).not.toContain("reject-reason-");
  });

  it("keeps the same Patient distinct across Hospitals and links a started request to its exact appointment", () => {
    const other = { ...request, requestId: "44444444-4444-4444-8444-444444444444", relationshipId: "55555555-5555-4555-8555-555555555555", hospitalId: "66666666-6666-4666-8666-666666666666", hospitalName: "โรงพยาบาล ข", hospitalCode: "H-B", status: "STARTED" as const, appointmentId: "88888888-8888-4888-8888-888888888888" };
    const markup = render([{ ...request, status: "STARTED" }, other], { group: "HISTORY" });
    expect(markup).toContain(request.hospitalName);
    expect(markup).toContain(other.hospitalName);
    for (const row of [request, other]) {
      expect(markup).toContain(`id="service-request-${row.requestId}"`);
      expect(markup).not.toContain(`href="/app/patients/${row.requestId}`);
    }
    expect(markup).toContain(`href="/app/patients/${other.relationshipId}/appointments/${other.appointmentId}"`);
    expect(markup).not.toContain("/programs/");
    expect(markup).not.toContain("nationalId");
  });

  it.each(["APPROVED", "STARTED"] as const)("keeps %s handoff truthful and preference separate from assignment", (status) => {
    const markup = render([{ ...request, status }], { group: status === "APPROVED" ? "APPROVED" : "HISTORY" });
    expect(markup).toContain(status === "APPROVED" ? "ยืนยันนัดเพื่อสร้างนัดหมายให้ อสม." : "ยืนยันนัดจากคำขอนี้แล้ว");
    expect(markup).toContain("ไม่ใช่ผู้รับผิดชอบที่ได้รับมอบหมายหรือการตอบรับงาน");
    expect(markup).toContain("2 พฤศจิกายน 2569 · บ่าย");
    expect(markup).toContain("สะดวกหลังบ่ายสอง");
    // ADR-0023: no separate "create appointment from this request" step any more.
    expect(markup).not.toContain("appointments/new?serviceRequestId=");
    if (status === "STARTED") expect(markup).toContain("สถานะไม่ได้ยืนยันว่าบริการเสร็จสิ้น");
  });

  it("shows the rejection reason on a rejected request", () => {
    const markup = render([{ ...request, status: "REJECTED", rejectionReason: "ไม่มี อสม. ว่าง" }], { group: "HISTORY" });
    expect(markup).toContain("เหตุผลที่ไม่อนุมัติ");
    expect(markup).toContain("ไม่มี อสม. ว่าง");
  });

  it.each(["STARTED", "REJECTED", "WITHDRAWN"] as const)("renders %s history read-only", (status) => {
    const markup = render([{ ...request, status }], { group: "HISTORY" });
    expect(markup).toContain("ประวัติคำขอ");
    expect(markup).not.toContain("<button");
    if (status !== "STARTED") expect(markup).not.toContain("#patient-care");
  });

  it("disables every review control during a mutation", () => {
    hooks.pending = true;
    const markup = render([request, { ...request, requestId: "other" }]);
    // Two decision triggers per PENDING card; editing stays inside the modal.
    expect(markup.match(/disabled=""/g)).toHaveLength(4);
    expect(markup).toContain("กำลังบันทึกผลการดำเนินการ");
  });

  it("preserves success feedback when readback removes the acted-on card", () => {
    hooks.state = { status: "SUCCESS", message: "อนุมัติคำขอแล้ว" };
    const markup = render([]);
    expect(markup).toContain("อนุมัติคำขอแล้ว");
    expect(markup).toContain('role="status"');
    expect(markup).not.toContain("<button");
  });

  it("distinguishes conflicts from ordinary errors and renders fresh status without stale actions", () => {
    hooks.state = { status: "ERROR", conflict: true, message: "กรุณาตรวจสอบรายการอีกครั้ง" };
    const conflict = render([]);
    expect(conflict).toContain("สถานะคำขอเปลี่ยนไปแล้ว");
    expect(conflict).toContain("อ่านสถานะล่าสุดจากระบบแล้ว");
    expect(conflict).not.toContain("<button");
    hooks.state = { status: "ERROR", message: "ไม่มีสิทธิ์" };
    const denied = render([request]);
    expect(denied).toContain("บันทึกไม่สำเร็จ");
    expect(denied).toContain('role="alert"');
    expect(denied).not.toContain("อ่านสถานะล่าสุด");
  });

  it("retains group in cursor navigation and offers recovery for an empty later page", () => {
    const after = { createdAt: request.createdAt.toISOString(), requestId: request.requestId };
    const markup = render([], { group: "HISTORY", after, nextCursor: after });
    expect(markup).toContain("ไม่มีคำขอถัดจากตำแหน่งนี้");
    expect(markup).toContain("กลับหน้าแรกของกลุ่ม");
    expect(markup).toContain("group=HISTORY&amp;afterDate=");
    expect(markup).toContain(`afterId=${request.requestId}`);
  });
});

it("SR-C keeps the created appointment link above the queue after confirmation removes the request", () => {
  hooks.state = { status: "SUCCESS", message: "ยืนยันนัดแล้ว", appointment: { relationshipId: request.relationshipId, appointmentId: "booked" } };
  const markup = render([]);
  expect(markup).toContain(`href="/app/patients/${request.relationshipId}/appointments/booked"`);
  expect(markup).toContain("เปิดนัดหมายที่ยืนยันแล้ว");
});

it("SR-C renders the service-ordered queue and retains the null-date cursor in its next link", () => {
  const rows = [
    { ...request, requestId: "near", preferredDate: "2026-11-02" },
    { ...request, requestId: "far", preferredDate: "2026-11-09" },
    { ...request, requestId: "legacy", preferredDate: null, preferredSlot: null },
  ];
  const markup = render(rows, { nextCursor: { requestId: request.requestId, createdAt: request.createdAt.toISOString(), preferredDate: null } });
  expect(markup.indexOf('id="service-request-near"')).toBeLessThan(markup.indexOf('id="service-request-far"'));
  expect(markup.indexOf('id="service-request-far"')).toBeLessThan(markup.indexOf('id="service-request-legacy"'));
  for (const text of ["คัดกรอง", "บ่าย", "สมชาย อสม.", "สะดวกหลังบ่ายสอง", "afterPreferredDate=none"]) expect(markup).toContain(text);
});
