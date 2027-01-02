import { beforeEach, describe, expect, it, vi } from "vitest";

import { ConflictError, FieldValidationError, ForbiddenError } from "@/shared/errors/application-error";

const mockedActor = vi.hoisted(() => vi.fn());
const mockedVitals = vi.hoisted(() => vi.fn());
const mockedReview = vi.hoisted(() => vi.fn());
const mockedSkip = vi.hoisted(() => vi.fn());
const mockedComplete = vi.hoisted(() => vi.fn());
const mockedRevalidatePath = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ revalidatePath: mockedRevalidatePath }));
vi.mock("@/modules/auth/services/application-access-service", () => ({
  getProtectedApplicationActor: mockedActor,
}));
vi.mock("../services/round-service", () => ({
  recordPatientProgramRoundVitals: mockedVitals,
  recordPatientProgramRoundReview: mockedReview,
  recordPatientProgramRoundProfile: vi.fn(),
  skipPatientProgramRoundStep: mockedSkip,
  unskipPatientProgramRoundStep: vi.fn(),
  completePatientProgramRound: mockedComplete,
}));

import { initialPatientProgramRoundActionState } from "./action-state";
import { RoundConflictError } from "../domain/round-conflict-error";
import {
  completePatientProgramRoundAction,
  recordPatientProgramRoundReviewAction,
  recordPatientProgramRoundVitalsAction,
  skipPatientProgramRoundStepAction,
} from "./server-actions";

const programId = "33333333-3333-4333-8333-333333333333";
const relationshipId = "22222222-2222-4222-8222-222222222222";
const nonce = "77777777-7777-4777-8777-777777777777";
const planItemId = "88888888-8888-4888-8888-888888888888";
const actor = { userId: "44444444-4444-4444-8444-444444444444" };

function vitalsForm(extra: Record<string, string> = {}): FormData {
  const formData = new FormData();
  const fields: Record<string, string> = {
    patientHospitalRelationshipId: relationshipId,
    patientProgramId: programId,
    roundNumber: "1",
    submissionNonce: nonce,
    serviceDate: "2026-10-14",
    weight: "70.5",
    heightCm: "160",
    waistCircumference: "",
    ...extra,
  };

  for (const [key, value] of Object.entries(fields)) formData.append(key, value);
  return formData;
}

function reviewForm(extra: Record<string, string> = {}): FormData {
  const formData = new FormData();
  const fields: Record<string, string> = {
    patientHospitalRelationshipId: relationshipId,
    patientProgramId: programId,
    roundNumber: "3",
    toolCode: "PAM",
    submissionNonce: nonce,
    ...extra,
  };

  for (const [key, value] of Object.entries(fields)) formData.append(key, value);
  return formData;
}

describe("Program round Server Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedActor.mockResolvedValue(actor);
    mockedVitals.mockResolvedValue({
      operation: "RECORDED",
      roundVitalsId: "66666666-6666-4666-8666-666666666666",
      patientProgramId: programId,
      patientHospitalRelationshipId: relationshipId,
      roundNumber: 1,
    });
    mockedReview.mockResolvedValue({
      operation: "RECORDED",
      roundActivityId: "66666666-6666-4666-8666-666666666666",
      patientProgramId: programId,
      patientHospitalRelationshipId: relationshipId,
      roundNumber: 3,
      toolCode: "PAM",
      source: "EXTRA",
    });
    const written = { operation: "RECORDED", patientProgramId: programId, patientHospitalRelationshipId: relationshipId, roundNumber: 1 };
    mockedSkip.mockResolvedValue(written);
    mockedComplete.mockResolvedValue(written);
  });

  it("passes only the narrow vitals payload with the actor resolved on the server", async () => {
    const state = await recordPatientProgramRoundVitalsAction(initialPatientProgramRoundActionState, vitalsForm());

    expect(state).toMatchObject({ status: "SUCCESS", result: { operation: "RECORDED", roundNumber: 1 } });
    expect(mockedVitals).toHaveBeenCalledWith(actor, {
      patientProgramId: programId,
      roundNumber: 1,
      submissionNonce: nonce,
      serviceDate: "2026-10-14",
      weight: 70.5,
      heightCm: 160,
      waistCircumference: null,
      systolicBloodPressure: null,
      diastolicBloodPressure: null,
      bloodSugar: null,
      preferredName: null,
      occupation: null,
      profileVersion: null,
    });
    expect(mockedRevalidatePath).toHaveBeenCalledWith(`/app/patients/${relationshipId}/programs/${programId}`);
    expect(mockedRevalidatePath).toHaveBeenCalledWith("/app/personal/care");
    expect(mockedRevalidatePath).toHaveBeenCalledWith("/app/personal");
    expect(mockedRevalidatePath).toHaveBeenCalledWith(
      `/app/patients/${relationshipId}/programs/${programId}/rounds`,
      "layout",
    );
  });

  it("rejects unexpected, duplicate and client-asserted authority fields before calling the service", async () => {
    const forbiddenExtras: Record<string, string>[] = [{ recordedByUserId: actor.userId }, { hospitalId: "x" }];

    for (const extra of forbiddenExtras) {
      await expect(
        recordPatientProgramRoundVitalsAction(initialPatientProgramRoundActionState, vitalsForm(extra)),
      ).resolves.toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    }

    const duplicate = vitalsForm();
    duplicate.append("weight", "99");
    await expect(
      recordPatientProgramRoundVitalsAction(initialPatientProgramRoundActionState, duplicate),
    ).resolves.toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    await expect(
      recordPatientProgramRoundVitalsAction(initialPatientProgramRoundActionState, vitalsForm({ roundNumber: "13" })),
    ).resolves.toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    expect(mockedVitals).not.toHaveBeenCalled();
  });

  it("does not accept a client-chosen source or mode for a review", async () => {
    await expect(
      recordPatientProgramRoundReviewAction(initialPatientProgramRoundActionState, reviewForm({ source: "EXTRA" })),
    ).resolves.toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    await expect(
      recordPatientProgramRoundReviewAction(initialPatientProgramRoundActionState, reviewForm({ toolCode: "KNOW_SELF" })),
    ).resolves.toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    expect(mockedReview).not.toHaveBeenCalled();

    await expect(
      recordPatientProgramRoundReviewAction(initialPatientProgramRoundActionState, reviewForm()),
    ).resolves.toMatchObject({ status: "SUCCESS", result: { roundNumber: 3 } });
    expect(mockedReview).toHaveBeenCalledWith(actor, {
      patientProgramId: programId,
      roundNumber: 3,
      toolCode: "PAM",
      submissionNonce: nonce,
    });
  });

  it("requires a reason for a skip and a note for OTHER before calling the service", async () => {
    const skipForm = (extra: Record<string, string>) => {
      const formData = new FormData();
      for (const [key, value] of Object.entries({ patientProgramId: programId, roundNumber: "1", planItemId, ...extra })) {
        formData.append(key, value);
      }
      return formData;
    };

    await expect(skipPatientProgramRoundStepAction(initialPatientProgramRoundActionState, skipForm({}))).resolves.toMatchObject({
      status: "ERROR",
      code: "INVALID_INPUT",
    });
    await expect(
      skipPatientProgramRoundStepAction(initialPatientProgramRoundActionState, skipForm({ reasonCode: "OTHER", note: " " })),
    ).resolves.toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    expect(mockedSkip).not.toHaveBeenCalled();

    await expect(
      skipPatientProgramRoundStepAction(initialPatientProgramRoundActionState, skipForm({ reasonCode: "PATIENT_DECLINED" })),
    ).resolves.toMatchObject({ status: "SUCCESS" });
    expect(mockedSkip).toHaveBeenCalledWith(actor, {
      patientProgramId: programId,
      roundNumber: 1,
      planItemId,
      reasonCode: "PATIENT_DECLINED",
      note: null,
    });
  });

  it("shows the Thai sequencing message of a refused completion", async () => {
    mockedComplete.mockRejectedValueOnce(new RoundConflictError("ต้องจบบริการครั้งที่ 1 ก่อน จึงจะบันทึกครั้งที่ 2 ได้"));
    const formData = new FormData();
    formData.append("patientProgramId", programId);
    formData.append("roundNumber", "2");
    formData.append("submissionNonce", nonce);

    await expect(completePatientProgramRoundAction(initialPatientProgramRoundActionState, formData)).resolves.toEqual({
      status: "ERROR",
      code: "CONFLICT",
      message: "ต้องจบบริการครั้งที่ 1 ก่อน จึงจะบันทึกครั้งที่ 2 ได้",
    });
  });

  it("maps authorization and conflict failures to safe messages", async () => {
    mockedVitals.mockRejectedValueOnce(new ForbiddenError());
    await expect(
      recordPatientProgramRoundVitalsAction(initialPatientProgramRoundActionState, vitalsForm()),
    ).resolves.toMatchObject({ status: "ERROR", code: "FORBIDDEN" });

    mockedReview.mockRejectedValueOnce(new ConflictError("internal detail"));
    const conflict = await recordPatientProgramRoundReviewAction(initialPatientProgramRoundActionState, reviewForm());
    expect(conflict).toMatchObject({ status: "ERROR", code: "CONFLICT" });
    expect(JSON.stringify(conflict)).not.toContain("internal detail");

    mockedVitals.mockRejectedValueOnce(new Error("database exploded"));
    const unavailable = await recordPatientProgramRoundVitalsAction(
      initialPatientProgramRoundActionState,
      vitalsForm(),
    );
    expect(unavailable).toMatchObject({ status: "ERROR", code: "UNAVAILABLE" });
    expect(JSON.stringify(unavailable)).not.toContain("exploded");
  });
});

describe("a refused vitals save names the field", () => {
  it("80/120 is an error at the systolic field", async () => {
    const state = await submitVitals({ systolicBloodPressure: "80", diastolicBloodPressure: "120" });
    expect(state).toMatchObject({
      status: "ERROR",
      code: "INVALID_INPUT",
      message: "ยังไม่ได้บันทึก กรุณาแก้ช่องที่แจ้งไว้",
      fieldErrors: { systolicBloodPressure: "ความดันตัวบนต้องมากกว่าความดันตัวล่าง" },
    });
  });

  it("an unexpected form field is the system's fault, and the record holds neither its name nor a value", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const state = await submitVitals({ unknownField: "ค่าลับ", weight: "71.25" });
    expect(state).toMatchObject({ status: "ERROR", message: expect.stringContaining("เกิดจากระบบ") });
    expect(state).not.toHaveProperty("fieldErrors");
    expect(log).toHaveBeenCalledOnce();
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/unknownField|ค่าลับ|71\.25/u);
    log.mockRestore();
  });

  it("no values at all has its own message", async () => {
    expect(await submitVitals({ weight: "", heightCm: "" })).toEqual({
      status: "ERROR", code: "INVALID_INPUT", message: "กรอกค่าอย่างน้อย 1 รายการ",
    });
  });

  it("passes the service's refusal of one field through", async () => {
    mockedVitals.mockRejectedValueOnce(new FieldValidationError("serviceDate", "วันที่ต้องไม่เป็นวันในอนาคต"));
    expect(await submitVitals({})).toMatchObject({ fieldErrors: { serviceDate: "วันที่ต้องไม่เป็นวันในอนาคต" } });
  });
});

function submitVitals(fields: Record<string, string>) {
  return recordPatientProgramRoundVitalsAction(initialPatientProgramRoundActionState, vitalsForm(fields));
}
