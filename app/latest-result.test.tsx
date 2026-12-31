// @vitest-environment jsdom
// V8: a screen with several mutations shows the result of the latest submission only; every action keeps its own last
// state, so an old error must not stay beside a new success. An unresolved unknown outcome stays until it is resolved.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { HospitalPatientServiceRequestView } from "@/modules/patient-service-requests/services/patient-service-request-service";

import { clickButton, findButton, installFormContractEnvironment, setFieldValue, settleForm, submitForm } from "../tests/support/form-contract";

const actions = vi.hoisted(() => ({
  acknowledge: vi.fn(),
  requestCancellation: vi.fn(),
  coordinate: vi.fn(),
  approve: vi.fn(),
  rejectCancellation: vi.fn(),
  cancel: vi.fn(),
  complete: vi.fn(),
  noShow: vi.fn(),
  acknowledgeOwn: vi.fn(),
  requestOwnCancellation: vi.fn(),
  confirmService: vi.fn(),
  rejectService: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => {
  const router = { refresh: actions.refresh };
  return { usePathname: () => "/app", useRouter: () => router, unstable_rethrow: vi.fn() };
});
vi.mock("@/modules/appointments/transport/server-actions", () => ({
  acknowledgeAppointmentOnBehalfOfPatientAction: actions.acknowledge,
  requestAppointmentCancellationOnBehalfOfPatientAction: actions.requestCancellation,
  recordAppointmentCoordinationAction: actions.coordinate,
  approveAppointmentCancellationRequestAction: actions.approve,
  rejectAppointmentCancellationRequestAction: actions.rejectCancellation,
  cancelAppointmentAction: actions.cancel,
  completeAppointmentAction: actions.complete,
  markAppointmentNoShowAction: actions.noShow,
  acknowledgeOwnPatientAppointmentAction: actions.acknowledgeOwn,
  requestOwnPatientAppointmentCancellationAction: actions.requestOwnCancellation,
}));
vi.mock("@/modules/appointments/transport/reschedule-request-actions", () => ({
  submitRescheduleRequestAction: vi.fn(),
  rejectRescheduleRequestAction: vi.fn(),
}));
vi.mock("@/modules/patient-service-requests/transport/server-actions", () => ({
  confirmPatientServiceRequestAction: actions.confirmService,
  rejectPatientServiceRequestAction: actions.rejectService,
  searchServiceRequestOsmCandidatesAction: vi.fn().mockResolvedValue({ status: "OK", items: [], page: 1, totalPages: 1, hasPreviousPage: false, hasNextPage: false }),
}));

import { AppointmentInteractionControls } from "./app/patients/[relationshipId]/appointments/[appointmentId]/appointment-interaction-controls";
import { AppointmentMutationControls } from "./app/patients/[relationshipId]/appointments/[appointmentId]/appointment-mutation-controls";
import { HospitalPatientServiceRequestsWorkspace } from "./app/patients/service-requests/hospital-service-requests-workspace";
import { PatientAppointmentInteractionControls } from "./app/personal/appointments/patient-appointment-interaction-controls";

const relationshipId = "11111111-1111-4111-8111-111111111111";
const appointmentId = "22222222-2222-4222-8222-222222222222";
const updatedAt = new Date("2026-10-13T03:00:00.000Z");
const nonce = "33333333-3333-4333-8333-333333333333";
const refused = { status: "ERROR", code: "CONFLICT", message: "รายการแรกถูกปฏิเสธ" };
const interaction = (operation: string) => ({ status: "SUCCESS", operation, appointmentId, patientHospitalRelationshipId: relationshipId });
const mutated = (status: string) => ({ status: "SUCCESS", result: { appointmentId, patientHospitalRelationshipId: relationshipId, status, updatedAt: updatedAt.toISOString() } });

let container: HTMLDivElement;
let root: Root;

beforeAll(() => installFormContractEnvironment());
beforeEach(() => {
  for (const mock of Object.values(actions)) mock.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(node: ReactNode): Promise<void> {
  act(() => root.render(node));
  await settleForm();
}

async function submit(label: string): Promise<void> {
  const button = findButton(container, label);
  submitForm(button.form, button);
  await settleForm();
}

async function confirm(label: string): Promise<void> {
  const dialog = document.querySelector("dialog[open]");
  if (!dialog) throw new Error("Missing open dialog");
  clickButton(dialog, label);
  await settleForm();
}

const mutations = (status = "SCHEDULED") => (
  <AppointmentMutationControls appointmentId={appointmentId} canManage expectedUpdatedAt={updatedAt.toISOString()} relationshipId={relationshipId} status={status} />
);

const cancellationRequest = {
  requestId: nonce, source: "PATIENT_SELF" as const, status: "PENDING" as const,
  submittedAt: updatedAt, resolvedAt: null, submittedByDisplayName: "ผู้ป่วยทดสอบ", resolvedByDisplayName: null,
};
const interactions = (requestStatus: "PENDING" | "APPROVED" | "REJECTED" | "SUPERSEDED" | null = null) => (
  <AppointmentInteractionControls
    acknowledgement={null}
    appointmentId={appointmentId}
    canManage
    canProxyPatientActions
    canRecordCoordination
    canRequestCancellationOnBehalf
    cancellationRequestNonce={nonce}
    cancellationRequests={requestStatus ? [{ ...cancellationRequest, status: requestStatus }] : []}
    coordinationEvents={[]}
    coordinationSubmissionNonce={nonce}
    expectedUpdatedAt={updatedAt.toISOString()}
    relationshipId={relationshipId}
    status="SCHEDULED"
  />
);

describe("staff appointment status", () => {
  it("a refused completion leaves the screen when the cancellation succeeds", async () => {
    actions.complete.mockResolvedValue(refused);
    actions.cancel.mockResolvedValue(mutated("CANCELLED"));
    await render(mutations());
    await submit("ทำเครื่องหมายว่าเสร็จสิ้น");
    await confirm("ยืนยันผลนัดหมาย");
    expect(container.textContent).toContain(refused.message);

    await submit("ยกเลิกนัดหมาย");
    await confirm("ยกเลิกนัดหมาย");
    expect(container.textContent).toContain("บันทึกสถานะนัดหมายแล้ว");
    expect(container.textContent).not.toContain(refused.message);
  });

  it("retains operational success feedback when refreshed appointment becomes terminal", async () => {
    actions.complete.mockResolvedValue(mutated("COMPLETED"));
    await render(mutations());
    await submit("ทำเครื่องหมายว่าเสร็จสิ้น");
    await confirm("ยืนยันผลนัดหมาย");
    await render(mutations("COMPLETED"));

    expect(container.textContent).toContain("บันทึกสถานะนัดหมายแล้ว: เสร็จสิ้น");
    expect(container.querySelectorAll("button")).toHaveLength(0);
    expect(actions.refresh).toHaveBeenCalledOnce();
  });

  it("an unknown outcome replaces the old error and stays", async () => {
    actions.complete.mockResolvedValue(refused);
    actions.noShow.mockRejectedValue(new Error("connection lost"));
    await render(mutations());
    await submit("ทำเครื่องหมายว่าเสร็จสิ้น");
    await confirm("ยืนยันผลนัดหมาย");
    await submit("ทำเครื่องหมายว่าไม่มาตามนัด");

    expect(container.textContent).toContain("ยังยืนยันผลรายการนี้ไม่ได้");
    expect(container.textContent).not.toContain(refused.message);
    expect(findButton(container, "ยกเลิกนัดหมาย").disabled).toBe(true);
  });
});

describe("staff appointment interactions", () => {
  it("shows only the coordination success after a refused acknowledgement", async () => {
    actions.acknowledge.mockResolvedValue(refused);
    actions.coordinate.mockResolvedValue(interaction("COORDINATION_RECORDED"));
    await render(interactions());
    await submit("บันทึกว่าผู้ป่วยรับทราบนัดหมายแล้ว");
    expect(container.textContent).toContain(refused.message);

    await submit("บันทึกว่าประสานงานแล้ว");
    expect(container.textContent).toContain("บันทึกเวลาและผู้ประสานงานแล้ว");
    expect(container.textContent).not.toContain(refused.message);
  });

  it.each([
    ["CANCELLATION_APPROVED", "APPROVED", "อนุมัติและยกเลิกนัดหมายแล้ว"],
    ["CANCELLATION_REJECTED", "REJECTED", "ปฏิเสธคำขอแล้ว โดยไม่เปลี่ยนสถานะนัดหมาย"],
    ["CANCELLATION_SUPERSEDED", "SUPERSEDED", "คำขอนี้สิ้นผลแล้ว"],
  ] as const)("keeps %s review feedback after persisted request readback", async (operation, status, message) => {
    actions.rejectCancellation.mockResolvedValue(interaction(operation));
    await render(interactions("PENDING"));
    await submit("ปฏิเสธคำขอ");
    await render(interactions(status));

    expect(container.textContent).toContain(message);
    expect(container.querySelector(operation === "CANCELLATION_SUPERSEDED" ? ".bg-warning-soft" : ".bg-success-soft")?.textContent).toContain(message);
    expect(actions.refresh).toHaveBeenCalledOnce();
  });
});

describe("the patient's own appointment", () => {
  it("shows only the cancellation request after a refused acknowledgement", async () => {
    actions.acknowledgeOwn.mockResolvedValue(refused);
    actions.requestOwnCancellation.mockResolvedValue(interaction("CANCELLATION_REQUESTED"));
    await render(
      <PatientAppointmentInteractionControls
        appointment={{ appointmentId, updatedAt, acknowledgement: null, cancellationRequests: [] }}
        appointmentSummary="ติดตามอาการ"
        cancellationRequestNonce={nonce}
        relationshipId={relationshipId}
        reschedule={null}
      />,
    );
    await submit("รับทราบนัดหมาย");
    expect(container.textContent).toContain(refused.message);

    clickButton(container, "ขอยกเลิกนัด");
    await confirm("ส่งคำขอยกเลิก");
    expect(container.textContent).toContain("ส่งคำขอยกเลิกแล้ว");
    expect(container.textContent).not.toContain(refused.message);
  });
});

describe("Hospital service requests", () => {
  const request: HospitalPatientServiceRequestView = {
    requestId: "44444444-4444-4444-8444-444444444444", appointmentId: null, relationshipId,
    hospitalId: "55555555-5555-4555-8555-555555555555", hospitalName: "โรงพยาบาล ก", hospitalCode: "H-A",
    patientName: "สมใจ ผู้ป่วย", serviceCode: "SCREENING", status: "PENDING",
    preferredOsmName: "สมชาย อสม.", preferredOsmUserId: "77777777-7777-4777-8777-777777777777",
    currentOsmUserId: null, currentOsmName: null, preferredOsmEligible: true, currentOsmEligible: false,
    preferredDate: "2026-11-02", preferredDatePassed: false, suggestedVisitTime: "2026-11-02T13:00", preferredSlot: "AFTERNOON",
    note: null, rejectionReason: null, createdAt: updatedAt,
  };
  const workspace = (requests: readonly HospitalPatientServiceRequestView[]) => (
    <HospitalPatientServiceRequestsWorkspace page={{ requests, group: "PENDING", after: undefined, nextCursor: null }} submissionNonces={{ [request.requestId]: nonce }} />
  );
  const feedback = (): HTMLElement => {
    const found = container.querySelector<HTMLElement>('[aria-live="polite"][aria-atomic="true"]');
    if (!found) throw new Error("Missing feedback region");
    return found;
  };

  async function confirmVisit(): Promise<void> {
    clickButton(container, "ยืนยันนัด");
    await settleForm();
    submitForm(document.querySelector<HTMLFormElement>(`#confirm-request-${request.requestId}`));
    await settleForm();
  }
  async function rejectRequest(): Promise<void> {
    clickButton(container, "ไม่อนุมัติคำขอ");
    await settleForm();
    const reason = document.querySelector<HTMLTextAreaElement>('dialog[open] textarea[name="reason"]');
    setFieldValue(reason, "ไม่มีผู้ให้บริการ");
    submitForm(reason?.form ?? null);
    await settleForm();
  }

  it("shows only the rejection after a refused confirmation", async () => {
    actions.confirmService.mockResolvedValue({ status: "ERROR", conflict: true, message: refused.message });
    actions.rejectService.mockResolvedValue({ status: "SUCCESS", message: "บันทึกผลไม่อนุมัติแล้ว" });
    await render(workspace([request]));
    await confirmVisit();
    expect(feedback().textContent).toContain(refused.message);

    await rejectRequest();
    expect(feedback().textContent).toContain("บันทึกผลไม่อนุมัติแล้ว");
    expect(feedback().textContent).not.toContain(refused.message);
  });

  it("preserves success feedback when readback removes the acted-on card", async () => {
    actions.rejectService.mockResolvedValue({ status: "SUCCESS", message: "บันทึกผลไม่อนุมัติแล้ว" });
    await render(workspace([request]));
    await rejectRequest();
    await render(workspace([]));

    expect(feedback().textContent).toContain("บันทึกผลไม่อนุมัติแล้ว");
    expect(feedback().querySelector('[role="status"]')).not.toBeNull();
    expect(container.querySelector("button")).toBeNull();
  });

  it("distinguishes conflicts from ordinary errors and renders fresh status without stale actions", async () => {
    actions.rejectService.mockResolvedValueOnce({ status: "ERROR", message: "ไม่มีสิทธิ์" });
    actions.rejectService.mockResolvedValueOnce({ status: "ERROR", conflict: true, message: "กรุณาตรวจสอบรายการอีกครั้ง" });
    await render(workspace([request]));
    await rejectRequest();
    expect(feedback().textContent).toContain("บันทึกไม่สำเร็จ");
    expect(feedback().querySelector('[role="alert"]')).not.toBeNull();
    expect(feedback().textContent).not.toContain("อ่านสถานะล่าสุด");

    submitForm(document.querySelector<HTMLTextAreaElement>('dialog[open] textarea[name="reason"]')?.form ?? null);
    await settleForm();
    await render(workspace([]));
    expect(feedback().textContent).toContain("สถานะคำขอเปลี่ยนไปแล้ว");
    expect(feedback().textContent).toContain("อ่านสถานะล่าสุดจากระบบแล้ว");
    expect(container.querySelector("button")).toBeNull();
  });

  it("SR-C keeps the created appointment link above the queue after confirmation removes the request", async () => {
    actions.confirmService.mockResolvedValue({ status: "SUCCESS", message: "ยืนยันนัดแล้ว", appointment: { relationshipId, appointmentId: "booked" } });
    await render(workspace([request]));
    await confirmVisit();
    await render(workspace([]));

    expect(feedback().querySelector(`a[href="/app/patients/${relationshipId}/appointments/booked"]`)?.textContent).toBe("เปิดนัดหมายที่ยืนยันแล้ว");
  });
});
