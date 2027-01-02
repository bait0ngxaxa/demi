"use server";

import { revalidatePath } from "next/cache";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { ConflictError, ForbiddenError, NotFoundError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";
import type { FieldErrors } from "@/shared/forms/field-errors";
import { toInvalidFormRefusal } from "@/shared/forms/invalid-form-refusal";

import { HEALTH_HISTORY_VISIBLE_FIELDS, patientHealthHistorySchema } from "../schemas/patient-health-history-schemas";
import { STAFF_PATIENT_PROFILE_FIELDS, staffPatientHospitalProfileUpdateSchema } from "../schemas/patient-hospital-profile-schemas";
import { updatePatientHealthHistory } from "../services/patient-health-history-service";
import { updateStaffPatientHospitalProfile } from "../services/patient-hospital-profile-service";
import { correctPatientName, PatientNameCorrectionRequiresAdminError } from "../services/patient-name-correction-service";

import { buildPatientHealthHistoryInput, buildStaffPatientProfileInput } from "./hospital-patient-edit-input";

/**
 * `code` classifies an ERROR so the UI never has to compare message text.
 * UNAVAILABLE covers every unexpected failure, including one raised after the write committed.
 */
export type HospitalPatientEditErrorCode = "INVALID_INPUT" | "CONFLICT" | "FORBIDDEN" | "UNAVAILABLE";
export type HospitalPatientEditState = { status: "IDLE" | "SUCCESS" | "ERROR"; message: string; code?: HospitalPatientEditErrorCode; fieldErrors?: FieldErrors<string> };

/** The reason at each wrong field, read from the schema the service refused the input with. */
function toInvalidEditState(health: boolean, input: unknown): HospitalPatientEditState {
  const error = health
    ? patientHealthHistorySchema.safeParse(input).error
    : staffPatientHospitalProfileUpdateSchema.safeParse(input).error;

  return {
    status: "ERROR",
    ...(error
      ? toInvalidFormRefusal(health ? "patient-hospital-profile.health" : "patient-hospital-profile.profile", error,
        health ? HEALTH_HISTORY_VISIBLE_FIELDS : Object.keys(STAFF_PATIENT_PROFILE_FIELDS))
      : { code: "INVALID_INPUT", message: "ข้อมูลไม่ถูกต้อง กรุณาตรวจสอบแล้วลองอีกครั้ง" }),
  };
}

async function save(relationshipId: string, formData: FormData, health: boolean): Promise<HospitalPatientEditState> {
  const input = health ? buildPatientHealthHistoryInput(formData) : buildStaffPatientProfileInput(formData);

  try {
    const actor = await getProtectedApplicationActor();
    if (health) {
      await updatePatientHealthHistory(actor, relationshipId, input);
    } else {
      await updateStaffPatientHospitalProfile(actor, relationshipId, input);
    }
    revalidatePath(`/app/patients/${relationshipId}`, "layout");
    revalidatePath("/app/personal", "layout");
    revalidatePath("/app/hospitals/reporting");
    return { status: "SUCCESS", message: "บันทึกข้อมูลสำหรับโรงพยาบาลนี้แล้ว" };
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) return { status: "ERROR", code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE };
    return error instanceof ConflictError
      ? { status: "ERROR", code: "CONFLICT", message: "ข้อมูลเปลี่ยนแปลงแล้ว กรุณาโหลดหน้าใหม่ก่อนบันทึก" }
      : error instanceof ValidationError ? toInvalidEditState(health, input)
        : { status: "ERROR", code: error instanceof ForbiddenError || error instanceof NotFoundError ? "FORBIDDEN" : "UNAVAILABLE",
          message: "บันทึกไม่ได้ กรุณาตรวจสอบสิทธิ์หรือลองใหม่อีกครั้ง" };
  }
}

export async function savePatientHealthHistoryAction(relationshipId: string, _state: HospitalPatientEditState, formData: FormData): Promise<HospitalPatientEditState> {
  return save(relationshipId, formData, true);
}

/** Customer decision E3 (ก-19): OWNER (single-hospital Person) or ADMIN corrects the Person name. */
export async function correctPatientNameAction(relationshipId: string, _state: HospitalPatientEditState, formData: FormData): Promise<HospitalPatientEditState> {
  try {
    const actor = await getProtectedApplicationActor();
    await correctPatientName(actor, relationshipId, {
      expectedVersion: formData.get("expectedVersion"),
      givenName: formData.get("givenName"),
      familyName: formData.get("familyName"),
    });
    revalidatePath(`/app/patients/${relationshipId}`, "layout");
    revalidatePath("/app/personal", "layout");
    revalidatePath("/app/admin/hospitals", "layout");
    return { status: "SUCCESS", message: "แก้ไขชื่อ-สกุลแล้ว" };
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) return { status: "ERROR", code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE };
    return error instanceof PatientNameCorrectionRequiresAdminError
      ? { status: "ERROR", code: "FORBIDDEN", message: "แก้ไขชื่อผู้ป่วยจากหน้านี้ไม่ได้ กรุณาติดต่อผู้ดูแลระบบ DEMI" }
      : error instanceof ConflictError ? { status: "ERROR", code: "CONFLICT", message: "ชื่อ-สกุลเปลี่ยนแปลงแล้วหรือไม่ได้แก้ไข กรุณาโหลดหน้าใหม่ก่อนบันทึก" }
        : error instanceof ValidationError ? { status: "ERROR", code: "INVALID_INPUT", message: "กรุณากรอกชื่อและนามสกุล (ไม่เกิน 120 ตัวอักษร)" }
          : error instanceof ForbiddenError || error instanceof NotFoundError ? { status: "ERROR", code: "FORBIDDEN", message: "บัญชีนี้ไม่มีสิทธิ์แก้ไขชื่อ-สกุลผู้ป่วยรายนี้" }
            : { status: "ERROR", code: "UNAVAILABLE", message: "บันทึกไม่ได้ กรุณาลองใหม่อีกครั้ง" };
  }
}

export async function saveStaffPatientHospitalProfileAction(relationshipId: string, _state: HospitalPatientEditState, formData: FormData): Promise<HospitalPatientEditState> {
  return save(relationshipId, formData, false);
}
