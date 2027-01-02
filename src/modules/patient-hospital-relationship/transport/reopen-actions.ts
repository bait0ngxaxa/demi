"use server";

import { revalidatePath } from "next/cache";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthenticatedError,
  ValidationError,
} from "@/shared/errors/application-error";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";
import { MALFORMED_FORM_MESSAGE, summarizeFormIssues } from "@/shared/forms/field-errors";

import {
  patientHospitalRelationshipReopenLookupSchema,
  patientHospitalRelationshipReopenSchema,
} from "../schemas/patient-hospital-relationship-reopen-schemas";
import {
  PatientHospitalRelationshipReopenHospitalInactiveError,
  previewPatientHospitalRelationshipReopen,
  reopenPatientHospitalRelationship,
  type PatientHospitalRelationshipReopenPatientAccount,
} from "../services/patient-hospital-relationship-reopen-service";

/**
 * ADR-0032 admin reopen. `code` classifies an ERROR so the UI never compares message text. UNAVAILABLE after a
 * reopen submit is not proof that nothing committed: the admin looks the Patient up again to see the current state.
 */
export type PatientCareReopenErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "HOSPITAL_INACTIVE"
  | "CONFLICT"
  | "FORBIDDEN"
  | "UNAVAILABLE";

export type PatientCareReopenPreviewState =
  | { status: "IDLE" }
  | { status: "FOUND"; maskedName: string; endedAt: string }
  | { status: "ERROR"; code: PatientCareReopenErrorCode; message: string };

export type PatientCareReopenState =
  | { status: "IDLE" }
  | { status: "REOPENED"; message: string; patientAccount: PatientHospitalRelationshipReopenPatientAccount }
  | { status: "ERROR"; code: PatientCareReopenErrorCode; message: string };

function reopenedMessage(maskedName: string, patientAccount: PatientHospitalRelationshipReopenPatientAccount): string {
  const reopened = `เปิดการดูแลผู้ป่วย ${maskedName} กับโรงพยาบาลนี้อีกครั้งแล้ว`;
  switch (patientAccount) {
    case "ACTIVE":
      return reopened;
    case "ACCOUNT_SUSPENDED":
      return `${reopened} แต่บัญชีของผู้ป่วยถูกระงับอยู่ ต้องคืนสถานะบัญชีผ่านขั้นตอนจัดการบัญชีที่มีอยู่ก่อน ผู้ป่วยจึงจะเข้าใช้งานได้`;
    case "SELF_REGISTRATION_OPEN":
      return `${reopened} ผู้ป่วยยังไม่มีบัญชีที่ใช้งานได้ แต่ยังลงทะเบียนเองด้วยเลขบัตรประชาชนได้`;
    case "ACTIVATION_LINK_REQUIRED":
      return `${reopened} ผู้ป่วยยังไม่มีบัญชีที่ใช้งานได้และลงทะเบียนเองไม่ได้ โรงพยาบาลต้องออกลิงก์เปิดใช้งานให้`;
  }
}

/** The reason of each wrong field of a request that the service refused, read from the schema the service uses. */
function invalidInputMessage(
  schema: typeof patientHospitalRelationshipReopenLookupSchema | typeof patientHospitalRelationshipReopenSchema,
  input: unknown,
): string {
  const { fieldErrors } = summarizeFormIssues(schema.safeParse(input).error?.issues ?? [], ["nationalId", "reopenReason"]);

  return Object.values(fieldErrors).join(" ") || MALFORMED_FORM_MESSAGE;
}

function toErrorState(error: unknown, unavailableMessage: string, invalidInput: () => string): { status: "ERROR"; code: PatientCareReopenErrorCode; message: string } {
  if (error instanceof ValidationError) {
    return { status: "ERROR", code: "INVALID_INPUT", message: invalidInput() };
  }
  if (error instanceof NotFoundError) {
    return { status: "ERROR", code: "NOT_FOUND", message: "ไม่พบการดูแลที่สิ้นสุดแล้วของเลขบัตรประชาชนนี้ในโรงพยาบาลนี้" };
  }
  if (error instanceof PatientHospitalRelationshipReopenHospitalInactiveError) {
    return { status: "ERROR", code: "HOSPITAL_INACTIVE", message: "โรงพยาบาลนี้ไม่ได้อยู่ในสถานะใช้งาน จึงเปิดการดูแลกลับไม่ได้" };
  }
  if (error instanceof ConflictError) {
    return { status: "ERROR", code: "CONFLICT", message: "ข้อมูลการดูแลเปลี่ยนแปลงแล้ว กรุณาค้นหาผู้ป่วยอีกครั้ง" };
  }
  if (error instanceof UnauthenticatedError) {
    return { status: "ERROR", code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE };
  }
  if (error instanceof ForbiddenError) {
    return { status: "ERROR", code: "FORBIDDEN", message: "เฉพาะผู้ดูแลระบบ DEMI ที่เปิดการดูแลกลับได้" };
  }
  return { status: "ERROR", code: "UNAVAILABLE", message: unavailableMessage };
}

/** Confirmation step: the masked name and end time, so the ADMIN confirms the right Patient before reopening. */
export async function previewPatientCareReopenAction(
  hospitalId: string,
  _state: PatientCareReopenPreviewState,
  formData: FormData,
): Promise<PatientCareReopenPreviewState> {
  const input = { hospitalId, nationalId: formData.get("nationalId") };

  try {
    const actor = await getProtectedApplicationActor();
    const preview = await previewPatientHospitalRelationshipReopen(actor, input);
    return { status: "FOUND", maskedName: preview.maskedName, endedAt: preview.endedAt.toISOString() };
  } catch (error: unknown) {
    return toErrorState(error, "ค้นหาไม่ได้ กรุณาลองใหม่อีกครั้ง", () => invalidInputMessage(patientHospitalRelationshipReopenLookupSchema, input));
  }
}

export async function reopenPatientCareAction(
  hospitalId: string,
  _state: PatientCareReopenState,
  formData: FormData,
): Promise<PatientCareReopenState> {
  const input = {
    hospitalId,
    nationalId: formData.get("nationalId"),
    reopenReason: formData.get("reopenReason"),
    expectedEndedAt: formData.get("expectedEndedAt"),
  };

  try {
    const actor = await getProtectedApplicationActor();
    const result = await reopenPatientHospitalRelationship(actor, input);
    revalidatePath("/app/patients", "layout");
    revalidatePath(`/app/admin/hospitals/${result.hospitalId}`);
    return {
      status: "REOPENED",
      patientAccount: result.patientAccount,
      message: reopenedMessage(result.maskedName, result.patientAccount),
    };
  } catch (error: unknown) {
    return toErrorState(
      error,
      "ยังยืนยันผลไม่ได้ กรุณาค้นหาผู้ป่วยอีกครั้งเพื่อตรวจสอบสถานะก่อนลองใหม่",
      () => invalidInputMessage(patientHospitalRelationshipReopenSchema, input),
    );
  }
}
