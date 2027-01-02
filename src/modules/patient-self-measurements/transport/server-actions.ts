"use server";

import { revalidatePath } from "next/cache";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { ApplicationError } from "@/shared/errors/application-error";
import { refreshAfterCommit } from "@/shared/errors/refresh-after-commit";
import { isUnconfirmedOutcome, UNCONFIRMED_SAVE_MESSAGE } from "@/shared/errors/unconfirmed-outcome";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";
import { toFieldRefusal, type FieldErrors } from "@/shared/forms/field-errors";
import { toInvalidFormRefusal } from "@/shared/forms/invalid-form-refusal";
import {
  getPatientSelfLoginHref,
  PATIENT_SELF_SESSION_EXPIRED_MESSAGE,
} from "@/modules/patient-self/transport/patient-self-session";

import { SelfMeasurementSubmissionUsedError } from "../domain/submission-used-error";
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
  /** `refreshFailed`: saved, but the page may still show the old list and nonce. */
  | { status: "SUCCESS"; message: string; refreshFailed?: true }
  | {
      status: "ERROR";
      message: string;
      recovery: "RECOVERABLE" | "CRITICAL";
      /** UNAVAILABLE: the write may have been saved. SUBMISSION_USED: the nonce saved other values; a new one is needed. */
      code?: "CONFLICT" | "SUBMISSION_USED" | "UNAVAILABLE";
      loginHref?: string;
      fieldErrors?: FieldErrors<PatientSelfMeasurementVisibleField>;
    };

const SCOPE = "patient-self-measurements";
const PAGE_PATH = "/app/personal/measurements";
const REFRESH_FAILED_MESSAGE = "ยังโหลดข้อมูลล่าสุดไม่ได้ กรุณาลองอีกครั้ง";
const UNCONFIRMED_MESSAGES = {
  create: UNCONFIRMED_SAVE_MESSAGE,
  delete: "ระบบยังยืนยันผลการลบไม่ได้ กรุณาโหลดข้อมูลล่าสุดก่อนทำรายการต่อ",
} as const;

function errorMessage(error: unknown, operation: "create" | "delete"): string {
  if (error instanceof ApplicationError) {
    if (error.code === "VALIDATION") return "กรุณาตรวจสอบค่าที่บันทึกแล้วลองใหม่";
    if (error.code === "FORBIDDEN") return "บัญชีนี้ไม่มีสิทธิ์บันทึกข้อมูลนี้";
    if (error.code === "UNAUTHENTICATED") return PATIENT_SELF_SESSION_EXPIRED_MESSAGE;
    if (error.code === "NOT_FOUND") return "ไม่พบรายการนี้";
    if (error.code === "CONFLICT" && operation === "create") return "ยังไม่ได้บันทึก เพราะมีการบันทึกอื่นพร้อมกัน กรุณาลองใหม่อีกครั้ง";
    if (error.code === "CONFLICT") return "รายการนี้ลบไม่ได้แล้ว (ลบได้ภายใน 24 ชั่วโมงหลังบันทึก)";
  }
  return UNCONFIRMED_MESSAGES[operation];
}

function confirmedState(operation: "create" | "delete", message: string): PatientSelfMeasurementActionState {
  const refreshed = refreshAfterCommit(`${SCOPE}.${operation}`, () => revalidatePath(PAGE_PATH));
  return { status: "SUCCESS", message, ...(refreshed ? {} : { refreshFailed: true }) };
}

async function errorState(error: unknown, operation: "create" | "delete"): Promise<PatientSelfMeasurementActionState> {
  const fieldRefusal = toFieldRefusal(error, PATIENT_SELF_MEASUREMENT_VISIBLE_FIELDS);
  if (fieldRefusal) {
    return { status: "ERROR", message: fieldRefusal.message, fieldErrors: fieldRefusal.fieldErrors, recovery: "RECOVERABLE" };
  }

  if (error instanceof SelfMeasurementSubmissionUsedError) {
    return {
      status: "ERROR",
      code: "SUBMISSION_USED",
      message: "ค่าที่กรอกตอนนี้ยังไม่ได้บันทึก เพราะรายการก่อนหน้าบันทึกไปแล้วด้วยค่าเดิม กรุณาโหลดข้อมูลล่าสุดก่อนบันทึกเป็นรายการใหม่",
      recovery: "CRITICAL",
    };
  }

  const message = errorMessage(error, operation);
  if (isUnconfirmedOutcome(error)) {
    reportUnexpectedError(`${SCOPE}.${operation}`, error);
    return { status: "ERROR", code: "UNAVAILABLE", message, recovery: "CRITICAL" };
  }
  if (error instanceof ApplicationError && error.code === "CONFLICT") {
    return { status: "ERROR", code: "CONFLICT", message, recovery: "CRITICAL" };
  }
  const recovery = error instanceof ApplicationError && error.code === "VALIDATION" ? "RECOVERABLE" : "CRITICAL";

  return error instanceof ApplicationError && error.code === "UNAUTHENTICATED"
    ? { status: "ERROR", message, recovery: "CRITICAL", loginHref: getPatientSelfLoginHref(PAGE_PATH) }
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
    return confirmedState("create", result.outcome === "REPLAY" ? "บันทึกรายการนี้ไว้แล้ว" : "บันทึกแล้ว");
  } catch (error: unknown) {
    return errorState(error, "create");
  }
}

export async function deleteOwnPatientSelfMeasurementAction(
  _previous: PatientSelfMeasurementActionState,
  formData: FormData,
): Promise<PatientSelfMeasurementActionState> {
  try {
    const actor = await getProtectedApplicationActor();
    await deleteOwnPatientSelfMeasurement(actor, readSelfMeasurementId(formData));
    return confirmedState("delete", "ลบรายการแล้ว");
  } catch (error: unknown) {
    return errorState(error, "delete");
  }
}

export type PatientSelfMeasurementRefreshResult =
  | { status: "SUCCESS" }
  | { status: "ERROR"; message: string; loginHref?: string };

/**
 * Sends the page again, with the latest list and a new nonce. Unlike `router.refresh()`, which leaves the page when its
 * request fails, a failure comes back to the form, so the values that are not saved yet stay there.
 */
export async function refreshOwnPatientSelfMeasurementsAction(): Promise<PatientSelfMeasurementRefreshResult> {
  try {
    await getProtectedApplicationActor();
    revalidatePath(PAGE_PATH);
    return { status: "SUCCESS" };
  } catch (error: unknown) {
    if (error instanceof ApplicationError && error.code === "UNAUTHENTICATED") {
      return { status: "ERROR", message: PATIENT_SELF_SESSION_EXPIRED_MESSAGE, loginHref: getPatientSelfLoginHref(PAGE_PATH) };
    }
    if (error instanceof ApplicationError && error.code === "FORBIDDEN") return { status: "ERROR", message: errorMessage(error, "create") };
    reportUnexpectedError(`${SCOPE}.refresh`, error);
    return { status: "ERROR", message: REFRESH_FAILED_MESSAGE };
  }
}
