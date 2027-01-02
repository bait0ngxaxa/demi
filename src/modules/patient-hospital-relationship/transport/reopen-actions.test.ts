import { beforeEach, describe, expect, it, vi } from "vitest";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import {
  ConflictError,
  ForbiddenError,
  InfrastructureError,
  NotFoundError,
  ValidationError,
} from "@/shared/errors/application-error";
import { MALFORMED_FORM_MESSAGE } from "@/shared/forms/field-errors";

import {
  PatientHospitalRelationshipReopenHospitalInactiveError,
  previewPatientHospitalRelationshipReopen,
  reopenPatientHospitalRelationship,
} from "../services/patient-hospital-relationship-reopen-service";
import { previewPatientCareReopenAction, reopenPatientCareAction } from "./reopen-actions";

const mockedRevalidatePath = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ revalidatePath: mockedRevalidatePath }));
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: vi.fn() }));
vi.mock("../services/patient-hospital-relationship-reopen-service", async (importOriginal) => {
  const original = await importOriginal<typeof import("../services/patient-hospital-relationship-reopen-service")>();
  return {
    PatientHospitalRelationshipReopenHospitalInactiveError: original.PatientHospitalRelationshipReopenHospitalInactiveError,
    previewPatientHospitalRelationshipReopen: vi.fn(),
    reopenPatientHospitalRelationship: vi.fn(),
  };
});

const hospitalId = "11111111-1111-4111-8111-111111111111";
const endedAt = new Date("2026-10-16T03:00:00.000Z");

function form(): FormData {
  const data = new FormData();
  data.set("nationalId", "1101700203450");
  data.set("reopenReason", "สิ้นสุดผิดราย");
  data.set("expectedEndedAt", endedAt.toISOString());
  return data;
}

beforeEach(() => {
  vi.mocked(getProtectedApplicationActor).mockReset().mockResolvedValue({ userId: "admin-1" } as never);
  vi.mocked(previewPatientHospitalRelationshipReopen).mockReset().mockResolvedValue({ maskedName: "ส*** ใ***", endedAt });
  vi.mocked(reopenPatientHospitalRelationship).mockReset().mockResolvedValue({
    relationshipId: "relationship-1", hospitalId, reopenedAt: endedAt, maskedName: "ส*** ใ***", patientAccount: "ACTIVATION_LINK_REQUIRED",
  });
  mockedRevalidatePath.mockReset();
});

describe("patient care reopen actions", () => {
  it("returns only the masked name and end time for the confirmation step", async () => {
    expect(await previewPatientCareReopenAction(hospitalId, { status: "IDLE" }, form()))
      .toEqual({ status: "FOUND", maskedName: "ส*** ใ***", endedAt: endedAt.toISOString() });
    expect(previewPatientHospitalRelationshipReopen).toHaveBeenCalledWith({ userId: "admin-1" }, { hospitalId, nationalId: "1101700203450" });
  });

  it("passes the confirmed end to the service and revalidates the Patient and admin pages", async () => {
    const result = await reopenPatientCareAction(hospitalId, { status: "IDLE" }, form());

    expect(reopenPatientHospitalRelationship).toHaveBeenCalledWith({ userId: "admin-1" }, {
      hospitalId, nationalId: "1101700203450", reopenReason: "สิ้นสุดผิดราย", expectedEndedAt: endedAt.toISOString(),
    });
    expect(result).toMatchObject({ status: "REOPENED", patientAccount: "ACTIVATION_LINK_REQUIRED" });
    expect(mockedRevalidatePath).toHaveBeenCalledWith("/app/patients", "layout");
    expect(mockedRevalidatePath).toHaveBeenCalledWith(`/app/admin/hospitals/${hospitalId}`);
  });

  it.each([
    ["ACTIVE", "เปิดการดูแลผู้ป่วย ส*** ใ*** กับโรงพยาบาลนี้อีกครั้งแล้ว"],
    ["ACCOUNT_SUSPENDED", "เปิดการดูแลผู้ป่วย ส*** ใ*** กับโรงพยาบาลนี้อีกครั้งแล้ว แต่บัญชีของผู้ป่วยถูกระงับอยู่ ต้องคืนสถานะบัญชีผ่านขั้นตอนจัดการบัญชีที่มีอยู่ก่อน ผู้ป่วยจึงจะเข้าใช้งานได้"],
    ["SELF_REGISTRATION_OPEN", "เปิดการดูแลผู้ป่วย ส*** ใ*** กับโรงพยาบาลนี้อีกครั้งแล้ว ผู้ป่วยยังไม่มีบัญชีที่ใช้งานได้ แต่ยังลงทะเบียนเองด้วยเลขบัตรประชาชนได้"],
    ["ACTIVATION_LINK_REQUIRED", "เปิดการดูแลผู้ป่วย ส*** ใ*** กับโรงพยาบาลนี้อีกครั้งแล้ว ผู้ป่วยยังไม่มีบัญชีที่ใช้งานได้และลงทะเบียนเองไม่ได้ โรงพยาบาลต้องออกลิงก์เปิดใช้งานให้"],
  ] as const)("tells the admin how a Patient with account state %s gets access", async (patientAccount, message) => {
    vi.mocked(reopenPatientHospitalRelationship).mockResolvedValueOnce({
      relationshipId: "relationship-1", hospitalId, reopenedAt: endedAt, maskedName: "ส*** ใ***", patientAccount,
    });

    expect(await reopenPatientCareAction(hospitalId, { status: "IDLE" }, form()))
      .toEqual({ status: "REOPENED", patientAccount, message });
  });

  it.each([
    [{ nationalId: "1101700203450", reopenReason: " " }, "กรุณาระบุเหตุผลที่เปิดการดูแลกลับมา"],
    [{ nationalId: "9101700203450" }, "เลขบัตรประชาชนต้องขึ้นต้นด้วยเลข 1–8"],
    [{ nationalId: "", reopenReason: "ก".repeat(501) }, "กรุณากรอกเลขบัตรประชาชน เหตุผลต้องไม่เกิน 500 ตัวอักษร"],
    [{ expectedEndedAt: "x" }, MALFORMED_FORM_MESSAGE],
  ])("names only what is wrong in %o", async (change, message) => {
    vi.mocked(reopenPatientHospitalRelationship).mockRejectedValueOnce(new ValidationError());
    const data = form();
    for (const [name, value] of Object.entries(change)) data.set(name, value);

    expect(await reopenPatientCareAction(hospitalId, { status: "IDLE" }, data)).toEqual({ status: "ERROR", code: "INVALID_INPUT", message });
  });

  it.each([
    [new ValidationError(), "INVALID_INPUT"],
    [new NotFoundError(), "NOT_FOUND"],
    [new PatientHospitalRelationshipReopenHospitalInactiveError(), "HOSPITAL_INACTIVE"],
    [new ConflictError(), "CONFLICT"],
    [new ForbiddenError(), "FORBIDDEN"],
    [new InfrastructureError(), "UNAVAILABLE"],
  ])("classifies %o as %s without revalidating", async (error, code) => {
    vi.mocked(reopenPatientHospitalRelationship).mockRejectedValueOnce(error);

    expect(await reopenPatientCareAction(hospitalId, { status: "IDLE" }, form())).toMatchObject({ status: "ERROR", code });
    expect(mockedRevalidatePath).not.toHaveBeenCalled();
  });
});
