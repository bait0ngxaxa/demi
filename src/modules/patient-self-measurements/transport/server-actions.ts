"use server";

import { revalidatePath } from "next/cache";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { ApplicationError } from "@/shared/errors/application-error";
import { toFieldRefusal, type FieldErrors } from "@/shared/forms/field-errors";
import { toInvalidFormRefusal } from "@/shared/forms/invalid-form-refusal";
import {
  getPatientSelfLoginHref,
  PATIENT_SELF_SESSION_EXPIRED_MESSAGE,
} from "@/modules/patient-self/transport/patient-self-session";

import {
  PATIENT_SELF_MEASUREMENT_VISIBLE_FIELDS,
  patientSelfMeasurementCreateSchema,
  type PatientSelfMeasurementVisibleField,
} from "../schemas/patient-self-measurement-schemas";
import {
  createOwnPatientSelfMeasurement,
  deleteOwnPatientSelfMeasurement,
} from "../services/patient-self-measurement-service";

import { buildSelfMeasurementCreateInput, readSelfMeasurementId } from "./self-measurement-form-input";

export type PatientSelfMeasurementActionState =
  | { status: "IDLE" }
  | { status: "SUCCESS"; message: string }
  | {
      status: "ERROR";
      message: string;
      recovery: "RECOVERABLE" | "CRITICAL";
      loginHref?: string;
      fieldErrors?: FieldErrors<PatientSelfMeasurementVisibleField>;
    };

function errorMessage(error: unknown, operation: "create" | "delete", fallback: string): string {
  if (error instanceof ApplicationError) {
    if (error.code === "VALIDATION") return "กรุณาตรวจสอบค่าที่บันทึกแล้วลองใหม่";
    if (error.code === "FORBIDDEN") return "บัญชีนี้ไม่มีสิทธิ์บันทึกข้อมูลนี้";
    if (error.code === "UNAUTHENTICATED") return PATIENT_SELF_SESSION_EXPIRED_MESSAGE;
    if (error.code === "NOT_FOUND") return "ไม่พบรายการนี้";
    if (error.code === "CONFLICT" && operation === "create") return "ยังไม่ได้บันทึก เพราะมีการบันทึกอื่นพร้อมกัน กรุณาลองใหม่อีกครั้ง";
    if (error.code === "CONFLICT") return "รายการนี้ลบไม่ได้แล้ว (ลบได้ภายใน 24 ชั่วโมงหลังบันทึก)";
  }
  return fallback;
}

async function errorState(error: unknown, operation: "create" | "delete", fallback: string): Promise<PatientSelfMeasurementActionState> {
  const fieldRefusal = toFieldRefusal(error, PATIENT_SELF_MEASUREMENT_VISIBLE_FIELDS);
  if (fieldRefusal) {
    return { status: "ERROR", message: fieldRefusal.message, fieldErrors: fieldRefusal.fieldErrors, recovery: "RECOVERABLE" };
  }

  const message = errorMessage(error, operation, fallback);
  const recovery = error instanceof ApplicationError && error.code === "VALIDATION" ? "RECOVERABLE" : "CRITICAL";

  return error instanceof ApplicationError && error.code === "UNAUTHENTICATED"
    ? { status: "ERROR", message, recovery: "CRITICAL", loginHref: getPatientSelfLoginHref("/app/personal/measurements") }
    : { status: "ERROR", message, recovery };
}

export async function createOwnPatientSelfMeasurementAction(
  _previous: PatientSelfMeasurementActionState,
  formData: FormData,
): Promise<PatientSelfMeasurementActionState> {
  try {
    const actor = await getProtectedApplicationActor();
    const input = buildSelfMeasurementCreateInput(formData);
    const parsed = patientSelfMeasurementCreateSchema.safeParse(input);
    if (!parsed.success) {
      const { message, fieldErrors } = toInvalidFormRefusal(
        "patient-self-measurements.create",
        parsed.error,
        PATIENT_SELF_MEASUREMENT_VISIBLE_FIELDS,
      );
      return { status: "ERROR", message, fieldErrors, recovery: "RECOVERABLE" };
    }

    const result = await createOwnPatientSelfMeasurement(actor, input);
    revalidatePath("/app/personal/measurements");
    return { status: "SUCCESS", message: result.outcome === "REPLAY" ? "บันทึกรายการนี้ไว้แล้ว" : "บันทึกแล้ว" };
  } catch (error: unknown) {
    return errorState(error, "create", "บันทึกไม่ได้ กรุณาลองใหม่อีกครั้ง");
  }
}

export async function deleteOwnPatientSelfMeasurementAction(
  _previous: PatientSelfMeasurementActionState,
  formData: FormData,
): Promise<PatientSelfMeasurementActionState> {
  try {
    const actor = await getProtectedApplicationActor();
    await deleteOwnPatientSelfMeasurement(actor, readSelfMeasurementId(formData));
    revalidatePath("/app/personal/measurements");
    return { status: "SUCCESS", message: "ลบรายการแล้ว" };
  } catch (error: unknown) {
    return errorState(error, "delete", "ลบไม่ได้ กรุณาลองใหม่อีกครั้ง");
  }
}
