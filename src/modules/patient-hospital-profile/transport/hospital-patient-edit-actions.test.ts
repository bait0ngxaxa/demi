import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/shared/errors/application-error";
import { FIELD_ERRORS_MESSAGE, MALFORMED_FORM_MESSAGE } from "@/shared/forms/field-errors";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  health: vi.fn(),
  profile: vi.fn(),
  correct: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: mocks.actor }));
vi.mock("../services/patient-health-history-service", () => ({ updatePatientHealthHistory: mocks.health }));
vi.mock("../services/patient-hospital-profile-service", () => ({ updateStaffPatientHospitalProfile: mocks.profile }));
vi.mock("../services/patient-name-correction-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/patient-name-correction-service")>()),
  correctPatientName: mocks.correct,
}));

import { currentBuddhistYear } from "../schemas/patient-health-history-schemas";
import { PatientNameCorrectionRequiresAdminError } from "../services/patient-name-correction-service";
import {
  correctPatientNameAction,
  savePatientHealthHistoryAction,
  saveStaffPatientHospitalProfileAction,
} from "./hospital-patient-edit-actions";

const idle = { status: "IDLE", message: "" } as const;

function form(): FormData {
  const formData = new FormData();
  formData.set("expectedVersion", "1");
  return formData;
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.actor.mockResolvedValue({ userId: "user-1" });
});

describe.each([
  ["profile", saveStaffPatientHospitalProfileAction, mocks.profile],
  ["health history", savePatientHealthHistoryAction, mocks.health],
  ["name correction", correctPatientNameAction, mocks.correct],
] as const)("%s edit action result codes", (_label, action, service) => {
  it("returns SUCCESS without an error code", async () => {
    service.mockResolvedValue(undefined);

    const result = await action("relationship-1", idle, form());

    expect(result.status).toBe("SUCCESS");
    expect(result).not.toHaveProperty("code");
  });

  it.each([
    [new ConflictError("changed"), "CONFLICT"],
    [new ValidationError("bad"), "INVALID_INPUT"],
    [new ForbiddenError(), "FORBIDDEN"],
    [new NotFoundError(), "FORBIDDEN"],
    [new Error("database connection lost"), "UNAVAILABLE"],
  ])("maps %s to %s", async (error, code) => {
    service.mockRejectedValue(error);

    const result = await action("relationship-1", idle, form());

    expect(result).toMatchObject({ status: "ERROR", code });
  });

  it("reports an unexpected failure after the write as UNAVAILABLE, not as a definitive failure", async () => {
    service.mockResolvedValue(undefined);
    mocks.revalidatePath.mockImplementation(() => {
      throw new Error("revalidate failed");
    });

    const result = await action("relationship-1", idle, form());

    expect(result).toMatchObject({ status: "ERROR", code: "UNAVAILABLE" });
  });
});

describe("a refused edit names the wrong field", () => {
  const answers = { diabetes: "YES", hypertension: "NO", familyHypertension: "NO", familyDiabetes: "NO", familyHeartDisease: "NO", familyStroke: "NO" };
  const edit = (values: Record<string, string>): FormData => {
    const data = form();
    for (const [name, value] of Object.entries(values)) data.set(name, value);
    return data;
  };

  it("a postal code with 4 digits, without a word about a year", async () => {
    mocks.profile.mockRejectedValue(new ValidationError("bad"));
    const result = await saveStaffPatientHospitalProfileAction("relationship-1", idle, edit({ postalCode: "5020", soi: "ก".repeat(201) }));
    expect(result).toEqual({
      status: "ERROR", code: "INVALID_INPUT", message: FIELD_ERRORS_MESSAGE,
      fieldErrors: { postalCode: "รหัสไปรษณีย์ต้องเป็นตัวเลข 5 หลัก", soi: "ซอยต้องไม่เกิน 200 ตัวอักษร" },
    });
    expect(JSON.stringify(result)).not.toContain("พ.ศ.");
  });

  it("a diagnosis year outside the limits", async () => {
    mocks.health.mockRejectedValue(new ValidationError("bad"));
    const result = await savePatientHealthHistoryAction("relationship-1", idle, edit({ ...answers, diagnosisYear: "2399" }));
    expect(result.fieldErrors).toEqual({ diagnosisYear: `ปี พ.ศ. ที่ได้รับการวินิจฉัยต้องอยู่ระหว่าง 2400–${currentBuddhistYear()}` });
  });

  it("blames the system for an unexpected field and logs no value", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.profile.mockRejectedValue(new ValidationError("bad"));
    const result = await saveStaffPatientHospitalProfileAction("relationship-1", idle, edit({ nationalId: "ความลับ" }));
    expect(result).toEqual({ status: "ERROR", code: "INVALID_INPUT", message: MALFORMED_FORM_MESSAGE });
    expect(logged).toHaveBeenCalledOnce();
    expect(JSON.stringify(logged.mock.calls)).not.toContain("ความลับ");
    logged.mockRestore();
  });
});

describe("name correction restriction", () => {
  it("keeps the multi-Hospital restriction as FORBIDDEN with its administrator guidance", async () => {
    mocks.correct.mockRejectedValue(new PatientNameCorrectionRequiresAdminError());

    const result = await correctPatientNameAction("relationship-1", idle, form());

    expect(result).toEqual({
      status: "ERROR",
      code: "FORBIDDEN",
      message: "แก้ไขชื่อผู้ป่วยจากหน้านี้ไม่ได้ กรุณาติดต่อผู้ดูแลระบบ DEMI",
    });
  });
});
