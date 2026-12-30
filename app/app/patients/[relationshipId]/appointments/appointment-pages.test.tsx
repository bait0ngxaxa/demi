import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { getAppointmentDetail } from "@/modules/appointments/services/appointment-query-service";

const mocks = vi.hoisted(() => ({
  detail: vi.fn(), program: vi.fn(), followups: vi.fn(), standalone: vi.fn(), actor: vi.fn(),
  connection: vi.fn(), refresh: vi.fn(), rescheduleHistory: vi.fn(),
}));
vi.mock("next/server", () => ({ connection: mocks.connection }));
vi.mock("next/navigation", () => ({
  usePathname: () => null,
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ refresh: mocks.refresh }),
  redirect: (path: string) => { throw new Error(`REDIRECT:${path}`); },
  notFound: () => { throw new Error("NOT_FOUND"); },
}));
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: mocks.actor }));
vi.mock("@/modules/appointments/services/appointment-query-service", () => ({ getAppointmentDetail: mocks.detail }));
vi.mock("@/modules/appointments/services/appointment-reschedule-history-service", () => ({ getAppointmentRescheduleHistory: mocks.rescheduleHistory }));
vi.mock("@/modules/patient-program/services/patient-program-query-service", () => ({ getPatientProgramPageContext: mocks.program }));
vi.mock("@/modules/followups/services/followup-query-service", () => ({ getFollowupCreateContext: mocks.standalone, getFollowupHistoryForProgram: mocks.followups }));
vi.mock("@/modules/appointments/transport/server-actions", () => ({
  acknowledgeAppointmentOnBehalfOfPatientAction: vi.fn(),
  acceptAppointmentAssignmentAction: vi.fn(),
  requestAppointmentCancellationOnBehalfOfPatientAction: vi.fn(),
  recordAppointmentCoordinationAction: vi.fn(),
  approveAppointmentCancellationRequestAction: vi.fn(),
  rejectAppointmentCancellationRequestAction: vi.fn(),
  cancelAppointmentAction: vi.fn(), completeAppointmentAction: vi.fn(), markAppointmentNoShowAction: vi.fn(),
}));

import AppointmentDetailPage from "./[appointmentId]/page";
import { ForbiddenError, NotFoundError, UnauthenticatedError } from "@/shared/errors/application-error";
import { personNameMarkup } from "../../../../../tests/support/person-name-markup";

const relationshipId = "11111111-1111-4111-8111-111111111111";
const appointmentId = "22222222-2222-4222-8222-222222222222";
const detail: Awaited<ReturnType<typeof getAppointmentDetail>> = {
  contactPhones: { assignedOsmPhone: null, hospitalPhone: "02-111-1111", patientPhone: "0899999999" },
  patient: { patientHospitalRelationshipId: relationshipId, displayName: "สมใจ ผู้ป่วยทดสอบ", hospitalNumber: "HN-001", hospital: { id: "hospital-a", name: "โรงพยาบาล ก" } },
  source: "HOSPITAL", isOneOffVisit: false, isAppointmentOnlyViewer: false, canRequestCancellationOnBehalf: false,
  appointmentId, canManage: true, canProxyPatientActions: false, canRecordCoordination: false,
  assignedOsmUserId: null, assignedOsmDisplayName: null, currentAssigneeAcceptance: null, canAcceptAssignment: false,
  responsibleUserId: null, responsibleDisplayName: null, responsibleProfession: null,
  osmAtCreationDisplayName: "อสม. เมื่อสร้างนัด", currentAcknowledgement: null, cancellationRequests: [], coordinationEvents: [],
  createdByDisplayName: "เจ้าหน้าที่ผู้สร้าง", appointer: { displayName: "เจ้าหน้าที่ผู้สร้าง", role: "STAFF" }, type: "EDUCATION", serviceCode: null, fromServiceRequest: false, status: "SCHEDULED",
  scheduledAt: new Date("2026-10-14T03:00:00.000Z"), durationMinutes: 30,
  locationType: "CLINIC", locationDetail: "ห้องตรวจ ก", note: null,
  createdAt: new Date("2026-10-13T03:00:00.000Z"), updatedAt: new Date("2026-10-13T03:00:00.000Z"),
};
async function render(): Promise<string> {
  return renderToStaticMarkup(await AppointmentDetailPage({ params: Promise.resolve({ relationshipId, appointmentId }) }));
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.actor.mockResolvedValue({ userId: "actor" });
  mocks.rescheduleHistory.mockResolvedValue({ requests: [], canRequest: false, canReview: true, updatedAt: detail.updatedAt, scheduled: true });
  mocks.standalone.mockResolvedValue({});
  mocks.detail.mockResolvedValue(detail); mocks.program.mockResolvedValue({ active: null });
});

/** The "กลับ…" controls below the page header. */
function backLabels(markup: string): string[] {
  return [...markup.slice(markup.indexOf("</header>")).matchAll(/>(กลับ[^<]*)<\/a>/gu)].map(([, label]) => label ?? "");
}

describe("Work appointment journey", () => {
  it("renders the visiting OSM appointment without entering patient care", async () => {
    mocks.detail.mockResolvedValue({
      ...detail, isOneOffVisit: true, isAppointmentOnlyViewer: true, canManage: false,
      assignedOsmDisplayName: "อสม. เฉพาะนัด", assignedOsmUserId: "actor",
      canAcceptAssignment: true, canProxyPatientActions: true, canRecordCoordination: true,
    });
    mocks.rescheduleHistory.mockResolvedValue({ requests: [], canRequest: true, canReview: false, updatedAt: detail.updatedAt, scheduled: true });
    mocks.program.mockRejectedValue(new NotFoundError());
    const markup = await render();
    expect(mocks.program).not.toHaveBeenCalled();
    expect(mocks.followups).not.toHaveBeenCalled();
    expect(mocks.standalone).not.toHaveBeenCalled();
    expect(markup).not.toMatch(/ส่งคำขอยกเลิกแทนผู้ป่วย|การส่งคำขอไม่ได้ยกเลิกนัดทันที/);
    for (const label of ["ห้องตรวจ ก", "ตอบรับนัดหมาย", "บันทึกว่าผู้ป่วยรับทราบนัดหมายแล้ว", "ขอเลื่อนนัด", "บันทึกว่าประสานงานแล้ว"]) {
      expect(markup).toContain(label);
    }
    expect(backLabels(markup)).toEqual(["กลับไปรายการนัดหมาย"]);
    expect(markup).toMatch(/data-back-button=""[^>]*href="\/app\/appointments"/);
    expect(markup).not.toContain('href="/app/patients/');
  });

  it.each([new ForbiddenError(), new NotFoundError()])("keeps a permitted appointment when program access is denied", async error => {
    mocks.detail.mockResolvedValue({ ...detail, status: "COMPLETED" });
    mocks.program.mockRejectedValue(error);
    const markup = await render();
    expect(markup).toContain("ห้องตรวจ ก");
    expect(markup).toContain("สถานะนัดหมายไม่ได้ยืนยัน");
    expect(markup).not.toMatch(/\/followups\/|\/programs\//);
    expect(mocks.standalone).not.toHaveBeenCalled();
    expect(mocks.followups).not.toHaveBeenCalled();
  });

  it.each(["detail", "program"] as const)("propagates unexpected %s failures", async key => {
    const failure = new Error("database unavailable");
    mocks[key].mockRejectedValue(failure);
    await expect(render()).rejects.toBe(failure);
  });

  it("preserves program read access when follow-up is denied and propagates unexpected failures", async () => {
    mocks.detail.mockResolvedValue({ ...detail, status: "COMPLETED" });
    mocks.program.mockResolvedValue({ active: { programId: "program-a" } });
    mocks.followups.mockRejectedValueOnce(new NotFoundError());
    const markup = await render();
    expect(markup).toContain("ห้องตรวจ ก");
    expect(markup).not.toContain("/followups/");
    expect(markup).toContain(`href="/app/patients/${relationshipId}/programs/program-a"`);
    expect(mocks.standalone).not.toHaveBeenCalled();
    const failure = new Error("follow-up unavailable");
    mocks.followups.mockRejectedValueOnce(failure);
    await expect(render()).rejects.toBe(failure);
  });

  it("offers only the readable program when follow-up recording is unavailable", async () => {
    mocks.detail.mockResolvedValue({ ...detail, status: "COMPLETED" });
    mocks.program.mockResolvedValue({ active: { programId: "program-a" } });
    mocks.followups.mockResolvedValue({ canRecord: false });
    const markup = await render();
    expect(markup).toContain(`href="/app/patients/${relationshipId}/programs/program-a"`);
    expect(markup).not.toContain("/followups/");
  });

  it("requires independent standalone creation access for this completed appointment", async () => {
    mocks.detail.mockResolvedValue({ ...detail, status: "COMPLETED" });
    expect(await render()).toContain(`href="/app/patients/${relationshipId}/followups/new?appointmentId=${appointmentId}"`);
    expect(mocks.standalone).toHaveBeenCalledWith({ userId: "actor" }, relationshipId, appointmentId);
    for (const error of [new ForbiddenError(), new NotFoundError()]) {
      mocks.standalone.mockRejectedValueOnce(error);
      expect(await render()).not.toContain("/followups/");
    }
    const failure = new Error("standalone unavailable");
    mocks.standalone.mockRejectedValueOnce(failure);
    await expect(render()).rejects.toBe(failure);
  });

  it("requires login before any appointment query", async () => {
    mocks.actor.mockRejectedValue(new UnauthenticatedError());
    await expect(render()).rejects.toThrow("REDIRECT:/login");
    expect(mocks.detail).not.toHaveBeenCalled();
  });

  it("shows exact Patient/Hospital context and distinct operational versus interaction sections", async () => {
    const markup = await render();
    expect(mocks.detail).toHaveBeenCalledWith({ userId: "actor" }, relationshipId, appointmentId);
    expect(markup).toContain(personNameMarkup(detail.patient.displayName));
    expect(markup).toContain(detail.patient.hospital.name);
    expect(markup).toContain("HN-001");
    expect(markup).toContain("ห้องตรวจ ก");
    expect(markup).toContain(`href="/app/patients/${relationshipId}/appointments/${appointmentId}/edit"`);
    expect(markup).toContain(`href="/app/patients/${relationshipId}#patient-care"`);
    expect(markup).toContain("จัดการนัดหมาย");
    expect(markup).toContain("ไม่สร้างบันทึกการติดตามผลหรือจบโปรแกรมอัตโนมัติ");
    expect([...markup.matchAll(/id="appointment-acknowledgement-heading"/g)]).toHaveLength(1);
    expect(markup).not.toContain("ส่งคำขอยกเลิกแทนผู้ป่วย");
  });

  it("shows ผู้นัดหมาย with the creator's role and the one assignee with theirs, to staff and อสม. alike (ADR-0027)", async () => {
    const staffView = await render();
    expect(staffView).toContain("ผู้นัดหมาย");
    expect(staffView).toContain("เจ้าหน้าที่ผู้สร้าง · เจ้าหน้าที่");
    expect(staffView).not.toContain(">ผู้สร้าง<");

    mocks.detail.mockResolvedValue({
      ...detail, canManage: false, canHospitalManage: false, canProxyPatientActions: true, isOneOffVisit: true,
      responsibleUserId: null, responsibleDisplayName: null, responsibleProfession: null,
      assignedOsmUserId: "osm", assignedOsmDisplayName: "อสม. ผู้ไปเยี่ยม", appointer: { displayName: "หมอ ก", role: "DOCTOR" },
    });
    const osmView = await render();
    expect(osmView).toContain("หมอ ก · แพทย์");
    expect(osmView).toContain("อสม. ผู้รับผิดชอบนัด");
    expect(osmView).toContain("อสม. ผู้ไปเยี่ยม");
    expect(osmView).toContain("เยี่ยมครั้งนี้เท่านั้น");
  });

  it("shows the server-projected Hospital and Patient phones as call links (E4)", async () => {
    mocks.detail.mockResolvedValue({ ...detail, canHospitalManage: true });
    const markup = await render();
    expect(markup).toContain("เบอร์ติดต่อโรงพยาบาล");
    expect(markup).toContain('href="tel:021111111"');
    expect(markup).toContain("เบอร์ติดต่อผู้ป่วย");
    expect(markup).toContain('href="tel:0899999999"');

    mocks.detail.mockResolvedValue({ ...detail, canHospitalManage: false, canProxyPatientActions: false, contactPhones: { assignedOsmPhone: null, hospitalPhone: "02-111-1111", patientPhone: null } });
    const withoutScope = await render();
    expect(withoutScope).toContain("เบอร์ติดต่อโรงพยาบาล");
    expect(withoutScope).not.toContain("เบอร์ติดต่อผู้ป่วย");
  });

  it("keeps a network reader of a one-off appointment read-only", async () => {
    mocks.detail.mockResolvedValue({ ...detail, isOneOffVisit: true, canManage: false, canHospitalManage: false });
    mocks.rescheduleHistory.mockResolvedValue({ requests: [], canRequest: false, canReview: false, updatedAt: detail.updatedAt, scheduled: true });
    const markup = await render();
    expect(backLabels(markup)).toEqual(["กลับไปประวัตินัดหมาย"]);
    expect(markup).not.toContain("ดูประวัตินัดหมาย");
    expect(markup).not.toMatch(/<button|\/edit"|การส่งคำขอไม่ได้ยกเลิกนัดทันที/);
  });

  it("keeps current-assignment capabilities separate from OSM-at-creation display", async () => {
    mocks.detail.mockResolvedValue({ ...detail, canManage: false, canProxyPatientActions: true, canRecordCoordination: true, canRequestCancellationOnBehalf: true, osmAtCreationDisplayName: null });
    const markup = await render();
    expect(markup).toContain("อสม. ตอนสร้างนัด");
    expect(markup).toContain("ไม่ยืนยันผู้รับผิดชอบปัจจุบันหรือการตอบรับงาน");
    expect(markup).toContain("ส่งคำขอยกเลิกแทนผู้ป่วย");
    expect(markup).toContain("บันทึกว่าประสานงานแล้ว");
    expect(markup).not.toMatch(/\/edit"|ทำเครื่องหมายว่าเสร็จสิ้น|ทำเครื่องหมายว่าไม่มาตามนัด/);
  });

  it.each(["COMPLETED", "CANCELLED", "NO_SHOW"] as const)("keeps %s historical and returns to the exact care journey", async (status) => {
    mocks.detail.mockResolvedValue({ ...detail, status });
    const markup = await render();
    expect(markup).not.toContain("<button");
    expect(markup).not.toContain('/edit"');
    expect(markup).toContain(`href="/app/patients/${relationshipId}/appointments"`);
    expect(markup).toContain(`href="/app/patients/${relationshipId}#patient-care"`);
    if (status === "COMPLETED") expect(markup).toContain("สถานะนัดหมายไม่ได้ยืนยันว่ามีบันทึกการติดตามผลหรือการจบโปรแกรม");
    expect(markup).not.toMatch(/ส่ง LINE|สร้างโปรแกรมแล้ว|บันทึกการติดตามผลแล้ว/);
  });

  it("preserves the existing independently authorized active Program follow-up destination", async () => {
    mocks.detail.mockResolvedValue({ ...detail, status: "COMPLETED" });
    mocks.program.mockResolvedValue({ active: { programId: "program-a" } });
    mocks.followups.mockResolvedValue({ canRecord: true });
    const markup = await render();
    expect(mocks.followups).toHaveBeenCalledWith({ userId: "actor" }, "program-a");
    expect(markup).toContain(`href="/app/patients/${relationshipId}/programs/program-a/followups/new?appointmentId=${appointmentId}"`);
    expect(markup).toContain("สถานะนัดหมายไม่ได้ยืนยันว่ามีบันทึกการติดตามผล");
  });

  it.each([new ForbiddenError(), new NotFoundError()])("preserves safe denied/not-found routing without rendering foreign data", async (error) => {
    mocks.detail.mockRejectedValue(error);
    await expect(render()).rejects.toThrow(error instanceof ForbiddenError ? "REDIRECT:/app" : "NOT_FOUND");
    expect(mocks.program).not.toHaveBeenCalled();
    expect(mocks.rescheduleHistory).not.toHaveBeenCalled();
  });
  it("shows reschedule request history and approves through the linked existing edit", async () => {
    const requestId = "33333333-3333-4333-8333-333333333333";
    mocks.rescheduleHistory.mockResolvedValue({ requests: [{ id: requestId, status: "PENDING", source: "PATIENT_SELF", submittedAt: detail.createdAt,
      preferredDatetimes: [detail.scheduledAt], reason: "ติดธุระ", resolvedAt: null, rejectionReason: null }],
      canRequest: false, canReview: true, updatedAt: detail.updatedAt, scheduled: true });
    const markup = await render();
    expect(markup).toContain("รอพิจารณา");
    expect(markup).toContain("ติดธุระ");
    expect(markup).toContain(`/edit?requestId=${requestId}`);
    expect(markup).toContain("ปฏิเสธคำขอพร้อมเหตุผล");
    expect(markup).not.toContain("<details>");
  });

  it("lets the OSM manage their home visit without hospital-only status or review actions", async () => {
    mocks.detail.mockResolvedValue({ ...detail, locationType: "HOME_VISIT", canManage: true, canHospitalManage: false, canProxyPatientActions: true });
    mocks.rescheduleHistory.mockResolvedValue({ requests: [], canRequest: true, canReview: false, updatedAt: detail.updatedAt, scheduled: true });
    const markup = await render();
    expect(markup).toContain("ยกเลิกนัดหมาย");
    expect(markup).toContain("ขอเลื่อนนัด");
    expect(markup).toContain(`/appointments/${appointmentId}/edit`);
    expect(markup).not.toContain("ทำเครื่องหมายว่าเสร็จสิ้น");
    expect(markup).not.toContain("ทำเครื่องหมายว่าไม่มาตามนัด");
    expect(markup).not.toContain("อนุมัติโดยแก้ไขวันเวลานัดหมาย");
  });

});

it.each([true, false])("SR-C renders service/source and the server one-off visibility (%s)", async (isOneOffVisit) => {
  mocks.detail.mockResolvedValue({ ...detail, serviceCode: "EMPOWERMENT", source: "PATIENT_REQUEST", isOneOffVisit });
  const markup = await render();
  expect(mocks.program).toHaveBeenCalledOnce();
  expect(backLabels(markup)).toEqual(["กลับไปประวัตินัดหมาย"]);
  expect(markup).toContain("ไปรายละเอียดผู้ป่วย");
  expect(markup).toContain("เสริมพลังใจ");
  expect(markup).toContain("ขอรับบริการ");
  expect(markup.includes("เยี่ยมครั้งนี้เท่านั้น (ไม่ใช่ อสม. ผู้ดูแล)")).toBe(isOneOffVisit);
});
