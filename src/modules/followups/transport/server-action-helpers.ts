import { roundConflictMessage } from "@/modules/patient-program-rounds/domain/round-conflict-error";
import { ApplicationError } from "@/shared/errors/application-error";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";
import { toFieldRefusal, type FieldErrors } from "@/shared/forms/field-errors";
import { CONFIRM_WARNINGS_FIELD, confirmWarningsInput } from "@/shared/save-warnings/save-warning";

import { FollowupProgressIncompleteError } from "../domain/followup-progress-coverage";
import { FOLLOWUP_VISIBLE_FIELDS, type FollowupVisibleField } from "../schemas/followup-schemas";

export const FOLLOWUP_FORM_FIELDS = new Set([
  "patientHospitalRelationshipId",
  "submissionNonce",
  "appointmentId",
  "sourceGoalPlanId",
  "serviceDate",
  "planAdjusted",
  "hasObstacle",
  "obstacleNote",
  "weight",
  "waistCircumference",
  "systolicBloodPressure",
  "diastolicBloodPressure",
  "bloodSugar",
  "confidenceScore",
  "reflectionNote",
  "confidencePlan",
  "generalNote",
  "activityProgress",
  CONFIRM_WARNINGS_FIELD,
]);

export const FOLLOWUP_PROGRAM_FORM_FIELDS = new Set([
  "patientProgramId",
  "submissionNonce",
  "appointmentId",
  "sourceGoalPlanId",
  "serviceDate",
  "planAdjusted",
  "hasObstacle",
  "obstacleNote",
  "weight",
  "waistCircumference",
  "systolicBloodPressure",
  "diastolicBloodPressure",
  "bloodSugar",
  "heightCm",
  "reflectionNote",
  "followedPlan",
  "expertAdvice",
  "generalNote",
  "activityProgress",
  CONFIRM_WARNINGS_FIELD,
]);

function getSingleString(formData: FormData, field: string): string | undefined {
  const values = formData.getAll(field);

  if (values.length !== 1 || typeof values[0] !== "string") {
    return undefined;
  }

  return values[0];
}

function getOptionalString(formData: FormData, field: string): string | null | undefined {
  const values = formData.getAll(field);

  if (values.length === 0) {
    return null;
  }

  if (values.length !== 1 || typeof values[0] !== "string") {
    return undefined;
  }

  return values[0].trim() || null;
}

function getRequiredBoolean(formData: FormData, field: string): boolean | undefined {
  const value = getSingleString(formData, field);

  if (value === "true") {
    return true;
  }

  if (value === "false") {
    return false;
  }

  return undefined;
}

function getOptionalNumber(formData: FormData, field: string): number | null | undefined {
  const value = getOptionalString(formData, field);

  if (value === undefined) {
    return undefined;
  }

  if (value === null) {
    return null;
  }

  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function hasUnexpectedOrDuplicateFieldsFor(
  formData: FormData,
  allowedFields: ReadonlySet<string>,
): boolean {
  const seen = new Set<string>();

  for (const key of formData.keys()) {
    if (key.startsWith("$ACTION_")) {
      continue;
    }

    if (!allowedFields.has(key) || seen.has(key)) {
      return true;
    }

    seen.add(key);
  }

  return false;
}

export function hasUnexpectedOrDuplicateFields(formData: FormData): boolean {
  return hasUnexpectedOrDuplicateFieldsFor(formData, FOLLOWUP_FORM_FIELDS);
}

function buildFollowupPayloadInput(formData: FormData): Record<string, unknown> {
  return {
    submissionNonce: getSingleString(formData, "submissionNonce"),
    appointmentId: getOptionalString(formData, "appointmentId"),
    sourceGoalPlanId: getOptionalString(formData, "sourceGoalPlanId"),
    serviceDate: getSingleString(formData, "serviceDate"),
    planAdjusted: getRequiredBoolean(formData, "planAdjusted"),
    hasObstacle: getRequiredBoolean(formData, "hasObstacle"),
    obstacleNote: getOptionalString(formData, "obstacleNote"),
    weight: getOptionalNumber(formData, "weight"),
    waistCircumference: getOptionalNumber(formData, "waistCircumference"),
    systolicBloodPressure: getOptionalNumber(formData, "systolicBloodPressure"),
    diastolicBloodPressure: getOptionalNumber(formData, "diastolicBloodPressure"),
    bloodSugar: getOptionalNumber(formData, "bloodSugar"),
    confidenceScore: getOptionalNumber(formData, "confidenceScore"),
    reflectionNote: getOptionalString(formData, "reflectionNote"),
    confidencePlan: getOptionalString(formData, "confidencePlan"),
    generalNote: getOptionalString(formData, "generalNote"),
    activityProgress: parseActivityProgress(formData),
    ...confirmWarningsInput(formData),
  } satisfies Record<string, unknown>;
}

export function parseActivityProgress(formData: FormData): unknown {
  const raw = getSingleString(formData, "activityProgress");

  if (raw === undefined) {
    return undefined;
  }

  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return undefined;
  }
}

export function buildSubmissionInput(formData: FormData): unknown {
  if (hasUnexpectedOrDuplicateFields(formData)) {
    return null;
  }

  return {
    patientHospitalRelationshipId: getSingleString(formData, "patientHospitalRelationshipId"),
    ...buildFollowupPayloadInput(formData),
  } satisfies Record<string, unknown>;
}

export function buildProgramSubmissionInput(formData: FormData): unknown {
  if (hasUnexpectedOrDuplicateFieldsFor(formData, FOLLOWUP_PROGRAM_FORM_FIELDS)) {
    return null;
  }

  // One source of truth: a Program's confidence score is the per-round ไม้บรรทัดวัดใจ (SR-D8).
  const { confidenceScore, confidencePlan, ...payload } = buildFollowupPayloadInput(formData);
  void confidenceScore;
  void confidencePlan;

  return {
    patientProgramId: getSingleString(formData, "patientProgramId"),
    ...payload,
    // R2-D / R2-F: Program Follow-ups only.
    heightCm: getOptionalNumber(formData, "heightCm"),
    followedPlan: getRequiredBoolean(formData, "followedPlan"),
    expertAdvice: getOptionalString(formData, "expertAdvice"),
  } satisfies Record<string, unknown>;
}

export function mapFollowupError(error: unknown): {
  code: "INVALID_INPUT" | "FORBIDDEN" | "CONFLICT" | "UNAVAILABLE";
  message: string;
  fieldErrors?: FieldErrors<FollowupVisibleField>;
} {
  const fieldRefusal = toFieldRefusal(error, FOLLOWUP_VISIBLE_FIELDS);
  if (fieldRefusal) {
    return fieldRefusal;
  }

  if (error instanceof FollowupProgressIncompleteError) {
    return { code: "INVALID_INPUT", message: error.message };
  }

  if (error instanceof ApplicationError) {
    if (error.code === "VALIDATION") {
      return {
        code: "INVALID_INPUT",
        message: "กรุณาตรวจสอบวันที่ให้บริการ ข้อมูลวัดผล จำนวนวันที่ทำได้ การปรับแผน อุปสรรค และข้อความก่อนส่งอีกครั้ง",
      };
    }

    if (error.code === "UNAUTHENTICATED") {
      return { code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE };
    }

    if (error.code === "FORBIDDEN") {
      return {
        code: "FORBIDDEN",
        message: "บัญชีนี้ไม่มีสิทธิ์บันทึกการติดตามผลสำหรับผู้ป่วยรายนี้",
      };
    }

    if (error.code === "CONFLICT") {
      return {
        code: "CONFLICT",
        message:
          roundConflictMessage(error) ??
          "การบันทึกการติดตามผลนี้ขัดแย้งกับข้อมูลล่าสุด หรือคำขอนี้ถูกใช้แล้ว",
      };
    }

    if (error.code === "NOT_FOUND") {
      return {
        code: "FORBIDDEN",
        message: "ไม่พบผู้ป่วย นัดหมาย หรือแผนสุขภาพที่บัญชีนี้มีสิทธิ์เข้าถึง",
      };
    }
  }

  return {
    code: "UNAVAILABLE",
    message: "ระบบไม่พร้อมบันทึกการติดตามผลในขณะนี้ กรุณาลองใหม่อีกครั้ง",
  };
}

export const followupTransportInternals = {
  buildSubmissionInput,
  buildProgramSubmissionInput,
  hasUnexpectedOrDuplicateFields,
  mapFollowupError,
  parseActivityProgress,
};
