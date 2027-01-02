import { beforeEach, describe, expect, it, vi } from "vitest";
import { ConflictError, ForbiddenError, InfrastructureError, ValidationError } from "@/shared/errors/application-error";
import { FIELD_ERRORS_MESSAGE, MALFORMED_FORM_MESSAGE } from "@/shared/forms/field-errors";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(), confirm: vi.fn(), reject: vi.fn(), create: vi.fn(), revalidate: vi.fn(),
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: mocks.actor }));
vi.mock("../services/patient-service-request-service", () => ({
  DUPLICATE_OPEN_SERVICE_REQUEST_MESSAGE: "มีคำขอบริการนี้ที่ยังรอโรงพยาบาลดำเนินการอยู่แล้ว",
  confirmPatientServiceRequest: mocks.confirm,
  rejectPatientServiceRequest: mocks.reject,
  createPatientServiceRequest: mocks.create,
}));
import { APPOINTMENT_OSM_NOT_ELIGIBLE_ERROR, APPOINTMENT_TIME_NOT_FUTURE_ERROR } from "@/modules/appointments/domain/appointment-definitions";
import {
  confirmPatientServiceRequestAction,
  createPatientServiceRequestAction,
  rejectPatientServiceRequestAction,
} from "./server-actions";

const requestId = "11111111-1111-4111-8111-111111111111";
const osmUserId = "22222222-2222-4222-8222-222222222222";
const nonce = "33333333-3333-4333-8333-333333333333";
const relationshipId = "44444444-4444-4444-8444-444444444444";

function confirmForm(overrides: Record<string, string> = {}): FormData {
  const data = new FormData();
  const fields = {
    requestId, osmUserId, submissionNonce: nonce, scheduledAt: "2026-11-02T09:00:00+07:00",
    durationMinutes: "30", locationDetail: "", note: "", ...overrides,
  };
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function rejectForm(reason: string): FormData {
  const data = new FormData();
  data.set("requestId", requestId);
  data.set("reason", reason);
  return data;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ userId: "trusted-reviewer" });
  mocks.confirm.mockResolvedValue({ requestId, appointmentId: "55555555-5555-4555-8555-555555555555", patientHospitalRelationshipId: relationshipId });
});

describe("Hospital confirm action (ADR-0023 SR-D1)", () => {
  it("passes the booking fields with the server-issued nonce and invalidates request and appointment readback", async () => {
    const result = await confirmPatientServiceRequestAction({ status: "IDLE" }, confirmForm());
    expect(result).toMatchObject({ status: "SUCCESS", message: expect.stringContaining("ยืนยันนัดแล้ว"), appointment: { relationshipId, appointmentId: "55555555-5555-4555-8555-555555555555" } });
    expect(mocks.confirm).toHaveBeenCalledWith({ userId: "trusted-reviewer" }, {
      requestId, osmUserId, submissionNonce: nonce, scheduledAt: "2026-11-02T09:00:00+07:00",
      durationMinutes: 30, locationDetail: null, note: null,
    });
    expect(mocks.revalidate.mock.calls).toEqual([
      ["/app/patients/service-requests"], ["/app", "layout"], ["/app/personal/services"], ["/app/appointments"],
      [`/app/patients/${relationshipId}/appointments`],
    ]);
  });

  it.each<Record<string, string>>([{ osmUserId: "" }, { scheduledAt: "" }, { submissionNonce: "" }, { durationMinutes: "abc" }])(
    "rejects incomplete input %j before calling the service",
    async (overrides) => {
      expect(await confirmPatientServiceRequestAction({ status: "IDLE" }, confirmForm(overrides))).toMatchObject({ status: "ERROR" });
      expect(mocks.confirm).not.toHaveBeenCalled();
    },
  );

  it("tells the reviewer that the appointment time must be in the future", async () => {
    mocks.confirm.mockRejectedValue(new ValidationError(APPOINTMENT_TIME_NOT_FUTURE_ERROR));
    expect(await confirmPatientServiceRequestAction({ status: "IDLE" }, confirmForm()))
      .toEqual({ status: "ERROR", message: FIELD_ERRORS_MESSAGE, fieldErrors: { scheduledAt: "วันเวลานัดต้องเป็นเวลาในอนาคต" } });
  });

  it("names an อสม. who may no longer take the visit", async () => {
    mocks.confirm.mockRejectedValue(new ValidationError(APPOINTMENT_OSM_NOT_ELIGIBLE_ERROR));
    expect(await confirmPatientServiceRequestAction({ status: "IDLE" }, confirmForm())).toEqual({
      status: "ERROR", message: FIELD_ERRORS_MESSAGE,
      fieldErrors: { osmUserId: "อสม. ที่เลือกไม่ได้ปฏิบัติงานกับโรงพยาบาลนี้แล้ว กรุณาเลือก อสม. ใหม่" },
    });
  });

  it("names every wrong field, and blames the system for a hidden one without logging its value", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await confirmPatientServiceRequestAction({ status: "IDLE" }, confirmForm({ osmUserId: "", scheduledAt: "", durationMinutes: "abc" }))).toEqual({
      status: "ERROR", message: FIELD_ERRORS_MESSAGE,
      fieldErrors: {
        osmUserId: "กรุณาเลือก อสม. ผู้ไปเยี่ยม",
        scheduledAt: "กรุณาเลือกวันและเวลานัดหมาย",
        durationMinutes: "ระยะเวลาต้องเป็นจำนวนเต็ม 5–480 นาที",
      },
    });
    expect(consoleError).not.toHaveBeenCalled();

    expect(await confirmPatientServiceRequestAction({ status: "IDLE" }, confirmForm({ submissionNonce: "ความลับ" })))
      .toMatchObject({ status: "ERROR", message: MALFORMED_FORM_MESSAGE });
    expect(consoleError).toHaveBeenCalledOnce();
    expect(JSON.stringify(consoleError.mock.calls)).not.toContain("ความลับ");
    consoleError.mockRestore();
  });

  it("refreshes persisted status on a concurrent/repeated mutation conflict", async () => {
    mocks.confirm.mockRejectedValue(new ConflictError("internal conflict details"));
    const state = await confirmPatientServiceRequestAction({ status: "IDLE" }, confirmForm());
    expect(state).toMatchObject({ status: "ERROR", conflict: true, message: "คำขอซ้ำหรือสถานะเปลี่ยนไปแล้ว กรุณาตรวจสอบรายการอีกครั้ง" });
    expect(mocks.revalidate).toHaveBeenCalledWith("/app/patients/service-requests");
    expect(JSON.stringify(state)).not.toContain("internal");
  });

  it.each([new ForbiddenError(), new InfrastructureError("secret backend details")])("keeps non-conflict errors sanitized", async (error) => {
    mocks.confirm.mockRejectedValue(error);
    const state = await confirmPatientServiceRequestAction({ status: "IDLE" }, confirmForm());
    expect(state.status).toBe("ERROR");
    expect(state).not.toHaveProperty("conflict");
    expect(JSON.stringify(state)).not.toContain("secret");
    expect(mocks.revalidate).not.toHaveBeenCalled();
  });
});

describe("Hospital reject action (ADR-0023 SR-D1)", () => {
  it("requires a reason and passes it trimmed", async () => {
    expect(await rejectPatientServiceRequestAction({ status: "IDLE" }, rejectForm("   "))).toMatchObject({ status: "ERROR" });
    expect(mocks.reject).not.toHaveBeenCalled();
    const result = await rejectPatientServiceRequestAction({ status: "IDLE" }, rejectForm("  ไม่มี อสม. ว่าง  "));
    expect(result).toMatchObject({ status: "SUCCESS", message: expect.stringContaining("ผู้ป่วยจะเห็นเหตุผลนี้") });
    expect(mocks.reject).toHaveBeenCalledWith({ userId: "trusted-reviewer" }, { requestId, reason: "ไม่มี อสม. ว่าง" });
  });
});

describe("Patient request action (ADR-0023 SR-D6)", () => {
  function createForm(overrides: Record<string, string> = {}): FormData {
    const data = new FormData();
    const fields = {
      relationshipId, serviceCode: "FOLLOW_UP", preferredOsmRelationshipId: "",
      preferredDate: "2026-11-02", preferredSlot: "MORNING", note: "", ...overrides,
    };
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
  }

  it("sends the chosen native service code to the service (ADR-0029)", async () => {
    mocks.create.mockResolvedValueOnce({ requestId, status: "PENDING" });
    expect(await createPatientServiceRequestAction({ status: "IDLE" }, createForm())).toEqual({ status: "SUCCESS" });
    expect(mocks.create).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ relationshipId, serviceCode: "FOLLOW_UP" }));
  });

  it("rejects a missing or unknown service code before calling the service", async () => {
    for (const serviceCode of ["", "HOME_CARE"]) {
      expect(await createPatientServiceRequestAction({ status: "IDLE" }, createForm({ serviceCode }))).toMatchObject({ status: "ERROR" });
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("requires the preferred date and slot", async () => {
    for (const overrides of [{ preferredDate: "" }, { preferredSlot: "" }] as Record<string, string>[]) {
      expect(await createPatientServiceRequestAction({ status: "IDLE" }, createForm(overrides))).toMatchObject({ status: "ERROR" });
    }
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("shows the duplicate-request and date-window messages", async () => {
    mocks.create.mockRejectedValueOnce(new ConflictError("มีคำขอบริการนี้ที่ยังรอโรงพยาบาลดำเนินการอยู่แล้ว"));
    expect(await createPatientServiceRequestAction({ status: "IDLE" }, createForm()))
      .toEqual({ status: "ERROR", message: "มีคำขอบริการนี้ที่ยังรอโรงพยาบาลดำเนินการอยู่แล้ว" });
    mocks.create.mockRejectedValueOnce(new ValidationError("The preferred date must be from tomorrow to 60 days ahead"));
    expect(await createPatientServiceRequestAction({ status: "IDLE" }, createForm()))
      .toEqual({ status: "ERROR", message: "วันที่สะดวกต้องอยู่ระหว่างพรุ่งนี้ถึง 60 วันข้างหน้า" });
  });
});
