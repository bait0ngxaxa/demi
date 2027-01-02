import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConflictError, FieldValidationError, ForbiddenError, InfrastructureError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";

const mocked = vi.hoisted(() => ({
  actor: vi.fn(),
  create: vi.fn(),
  remove: vi.fn(),
  revalidate: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocked.revalidate }));
vi.mock("@/modules/auth/services/application-access-service", () => ({
  getProtectedApplicationActor: mocked.actor,
}));
vi.mock("../services/patient-self-measurement-service", () => ({
  createOwnPatientSelfMeasurement: mocked.create,
  deleteOwnPatientSelfMeasurement: mocked.remove,
}));

import { SelfMeasurementSubmissionUsedError } from "../domain/submission-used-error";

import {
  createOwnPatientSelfMeasurementAction,
  deleteOwnPatientSelfMeasurementAction,
  refreshOwnPatientSelfMeasurementsAction,
  type PatientSelfMeasurementActionState,
} from "./server-actions";

const measurementForm = new FormData();
measurementForm.set("submissionNonce", "11111111-1111-4111-8111-111111111111");
measurementForm.set("measuredAt", "2026-10-17T09:30");
measurementForm.set("weight", "70");
measurementForm.set("bloodSugarUnit", "mg/dL");
measurementForm.set("note", "");

describe("Patient self-measurement Server Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocked.actor.mockResolvedValue({ userId: "patient" });
  });

  it("revalidates the patient history after a confirmed create", async () => {
    mocked.create.mockResolvedValue({
      outcome: "CREATED",
      item: {
        measurementId: "22222222-2222-4222-8222-222222222222",
        measuredAt: new Date("2026-10-16T05:00:00.000Z"),
        createdAt: new Date("2026-10-16T05:00:00.000Z"),
        weight: 70,
        bloodSugar: null,
        systolicBloodPressure: null,
        diastolicBloodPressure: null,
        note: null,
      },
    });

    const result: PatientSelfMeasurementActionState = await createOwnPatientSelfMeasurementAction(
      { status: "IDLE" },
      measurementForm,
    );

    expect(result).toEqual({ status: "SUCCESS", message: "บันทึกแล้ว" });
    expect(mocked.revalidate).toHaveBeenCalledWith("/app/personal/measurements");
  });

  it("marks only known input validation failures as recoverable", async () => {
    mocked.create.mockRejectedValueOnce(new ValidationError());

    const result: PatientSelfMeasurementActionState = await createOwnPatientSelfMeasurementAction(
      { status: "IDLE" },
      measurementForm,
    );

    expect(result).toEqual({
      status: "ERROR",
      message: "กรุณาตรวจสอบค่าที่บันทึกแล้วลองใหม่",
      recovery: "RECOVERABLE",
    });
  });

  it("a conflict while creating does not talk about deleting", async () => {
    mocked.create.mockRejectedValueOnce(new ConflictError());
    mocked.remove.mockRejectedValueOnce(new ConflictError());
    expect(await createOwnPatientSelfMeasurementAction({ status: "IDLE" }, measurementForm)).toMatchObject({
      status: "ERROR",
      message: "ยังไม่ได้บันทึก เพราะมีการบันทึกอื่นพร้อมกัน กรุณาลองใหม่อีกครั้ง",
    });
    expect(await deleteOwnPatientSelfMeasurementAction({ status: "IDLE" }, measurementForm)).toMatchObject({
      message: "รายการนี้ลบไม่ได้แล้ว (ลบได้ภายใน 24 ชั่วโมงหลังบันทึก)",
    });
  });

  it.each([
    ["create", createOwnPatientSelfMeasurementAction, mocked.create],
    ["delete", deleteOwnPatientSelfMeasurementAction, mocked.remove],
  ] as const)("distinguishes expired sessions from forbidden access for %s", async (_name, action, service) => {
    service.mockRejectedValueOnce(new UnauthenticatedError());
    const expired: PatientSelfMeasurementActionState = await action(
      { status: "IDLE" },
      measurementForm,
    );
    expect(expired).toEqual({
      status: "ERROR",
      message: "หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบอีกครั้ง",
      recovery: "CRITICAL",
      loginHref: "/login",
    });

    service.mockRejectedValueOnce(new ForbiddenError());
    const forbidden: PatientSelfMeasurementActionState = await action(
      { status: "IDLE" },
      measurementForm,
    );
    expect(forbidden).toEqual({
      status: "ERROR",
      message: "บัญชีนี้ไม่มีสิทธิ์บันทึกข้อมูลนี้",
      recovery: "CRITICAL",
    });
  });
});

describe("a refused self-measurement names the field", () => {
  const form = (fields: Record<string, string>): FormData => {
    const data = new FormData();
    for (const [name, value] of measurementForm.entries()) data.set(name, value);
    for (const [name, value] of Object.entries(fields)) data.set(name, value);
    return data;
  };
  const create = (fields: Record<string, string>) => createOwnPatientSelfMeasurementAction({ status: "IDLE" }, form(fields));

  beforeEach(() => {
    vi.clearAllMocks();
    mocked.actor.mockResolvedValue({ userId: "patient" });
  });

  it("80/120 is an error at the systolic field", async () => {
    expect(await create({ systolicBloodPressure: "80", diastolicBloodPressure: "120" })).toMatchObject({
      status: "ERROR",
      recovery: "RECOVERABLE",
      fieldErrors: { systolicBloodPressure: "ความดันตัวบนต้องมากกว่าความดันตัวล่าง" },
    });
    expect(mocked.create).not.toHaveBeenCalled();
  });

  it("no value at all has its own message", async () => {
    expect(await create({ weight: "" })).toMatchObject({ message: "กรอกค่าอย่างน้อย 1 รายการ", fieldErrors: undefined });
  });

  it("a time the service refuses is an error at the time field", async () => {
    mocked.create.mockRejectedValueOnce(new FieldValidationError("measuredAt", "วันและเวลาที่วัดต้องไม่เป็นเวลาในอนาคต"));
    expect(await create({})).toMatchObject({
      recovery: "RECOVERABLE",
      fieldErrors: { measuredAt: "วันและเวลาที่วัดต้องไม่เป็นเวลาในอนาคต" },
    });
  });

  // This action reads each field itself and has always ignored unknown ones, so a bad nonce stands for a malformed request.
  it("a malformed request is the system's fault, and the record holds no value", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await create({ submissionNonce: "ค่าลับ", weight: "71.25" })).toMatchObject({
      message: expect.stringContaining("เกิดจากระบบ"),
      recovery: "RECOVERABLE",
    });
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/ค่าลับ|71\.25/u);
    log.mockRestore();
  });
});

describe("the outcome of a self-measurement write", () => {
  const actions = [
    ["create", createOwnPatientSelfMeasurementAction, mocked.create, "บันทึกแล้ว"],
    ["delete", deleteOwnPatientSelfMeasurementAction, mocked.remove, "ลบรายการแล้ว"],
  ] as const;

  beforeEach(() => {
    vi.resetAllMocks();
    mocked.actor.mockResolvedValue({ userId: "patient" });
    mocked.create.mockResolvedValue({ outcome: "CREATED" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  it.each(actions)("a failed refresh after a confirmed %s stays a success, and the write runs once", async (_name, action, service, message) => {
    mocked.revalidate.mockImplementation(() => { throw new Error("cache failure"); });
    expect(await action({ status: "IDLE" }, measurementForm)).toEqual({ status: "SUCCESS", message, refreshFailed: true });
    expect(service).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("cache failure");
  });

  it("does not confirm edited values when the submission already saved others", async () => {
    mocked.create.mockRejectedValue(new SelfMeasurementSubmissionUsedError());
    expect(await createOwnPatientSelfMeasurementAction({ status: "IDLE" }, measurementForm)).toMatchObject({
      status: "ERROR", code: "SUBMISSION_USED", recovery: "CRITICAL", message: expect.stringContaining("ค่าที่กรอกตอนนี้ยังไม่ได้บันทึก"),
    });
    expect(mocked.revalidate).not.toHaveBeenCalled();
  });

  it("says that a replayed entry was already saved", async () => {
    mocked.create.mockResolvedValue({ outcome: "REPLAY" });
    expect(await createOwnPatientSelfMeasurementAction({ status: "IDLE" }, measurementForm)).toEqual({ status: "SUCCESS", message: "บันทึกรายการนี้ไว้แล้ว" });
  });

  it.each(actions.flatMap(([name, action, service]) => [
    [name, "an infrastructure error", action, service, new InfrastructureError()],
    [name, "an unknown error", action, service, new Error("private detail")],
  ] as const))("%s with %s is open, and never called a failure", async (_operation, _name, action, service, error) => {
    service.mockRejectedValue(error);
    const result = await action({ status: "IDLE" }, measurementForm);
    expect(result).toMatchObject({ status: "ERROR", code: "UNAVAILABLE", message: expect.stringContaining("ยังยืนยันผล") });
    expect(JSON.stringify(result)).not.toMatch(/ลองใหม่|private detail/u);
    expect(mocked.revalidate).not.toHaveBeenCalled();
  });

  it.each(actions)("a known refusal of %s is not open", async (_name, action, service) => {
    for (const error of [new ConflictError(), new ForbiddenError(), new UnauthenticatedError(), new ValidationError()]) {
      service.mockRejectedValueOnce(error);
      expect(await action({ status: "IDLE" }, measurementForm)).not.toMatchObject({ code: "UNAVAILABLE" });
    }
  });
});

describe("refreshOwnPatientSelfMeasurementsAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocked.actor.mockResolvedValue({ userId: "patient" });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  it("sends the page again and writes nothing", async () => {
    expect(await refreshOwnPatientSelfMeasurementsAction()).toEqual({ status: "SUCCESS" });
    expect(mocked.revalidate).toHaveBeenCalledWith("/app/personal/measurements");
    expect(mocked.create).not.toHaveBeenCalled();
    expect(mocked.remove).not.toHaveBeenCalled();
  });

  it.each([
    ["an ended session", new UnauthenticatedError(), { loginHref: expect.any(String), message: expect.stringContaining("หมดเวลาเข้าสู่ระบบ") }],
    ["a missing permission", new ForbiddenError(), { message: "บัญชีนี้ไม่มีสิทธิ์บันทึกข้อมูลนี้" }],
    ["an unexpected failure", new Error("sensitive detail"), { message: "ยังโหลดข้อมูลล่าสุดไม่ได้ กรุณาลองอีกครั้ง" }],
  ])("answers %s without refreshing the page", async (_name, error, answer) => {
    mocked.actor.mockRejectedValue(error);
    expect(await refreshOwnPatientSelfMeasurementsAction()).toEqual({ status: "ERROR", ...answer });
    expect(mocked.revalidate).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("sensitive detail");
  });
});
