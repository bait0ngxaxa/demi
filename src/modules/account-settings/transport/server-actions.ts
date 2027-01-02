"use server";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { setOwnAppointmentLineNotificationPreference } from "@/modules/appointments/services/appointment-line-notification-preference-service";
import { setOwnMedicationLineReminderPreference } from "@/modules/medications/services/medication-line-reminder-preference-service";
import { ApplicationError, ConflictError, ForbiddenError, ValidationError } from "@/shared/errors/application-error";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";
import { isUnconfirmedOutcome, UNCONFIRMED_SAVE_MESSAGE } from "@/shared/errors/unconfirmed-outcome";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";
import { MALFORMED_FORM_MESSAGE, type FieldErrors } from "@/shared/forms/field-errors";
import { toInvalidFormRefusal } from "@/shared/forms/invalid-form-refusal";
import { CONTACT_EMAIL_VISIBLE_FIELDS, updateContactEmailSchema, type ContactEmailVisibleField } from "../schemas/contact-setting-schema";
import { getOwnContactSetting, updateOwnContactEmail } from "../services/contact-setting-service";

export type ContactEmailActionState = { status: "IDLE" } | { status: "SUCCESS"; email: string | null; version: number } | { status: "ERROR"; message: string; code: "VALIDATION" | "CONFLICT" | "FORBIDDEN" | "UNAVAILABLE"; fieldErrors?: FieldErrors<ContactEmailVisibleField> };

export type ContactEmailReadResult = { status: "SUCCESS"; email: string | null; version: number } | { status: "ERROR"; message: string };

const CONTACT_EMAIL_FORBIDDEN_MESSAGE = "บัญชีนี้ไม่มีสิทธิ์แก้ไขการตั้งค่า";

/** The saved email and its version, so a refused save can be compared and sent again without losing what was entered. */
export async function readOwnContactEmailAction(): Promise<ContactEmailReadResult> {
  try {
    const { email, version } = await getOwnContactSetting(await getProtectedApplicationActor());
    return { status: "SUCCESS", email, version };
  } catch (error: unknown) {
    if (error instanceof ApplicationError && error.code === "UNAUTHENTICATED") return { status: "ERROR", message: SESSION_EXPIRED_MESSAGE };
    if (error instanceof ForbiddenError) return { status: "ERROR", message: CONTACT_EMAIL_FORBIDDEN_MESSAGE };
    reportUnexpectedError("account-settings.readOwnContactEmailAction", error);
    return { status: "ERROR", message: "ยังโหลดข้อมูลล่าสุดไม่ได้ กรุณาลองอีกครั้ง" };
  }
}

export async function saveOwnContactEmailAction(input: unknown): Promise<ContactEmailActionState> {
  try {
    const actor = await getProtectedApplicationActor();
    const parsed = updateContactEmailSchema.safeParse(input);
    if (!parsed.success) {
      // A wrong email is the user's to fix; a wrong version is not, so it is never reported as an email error.
      const { message, fieldErrors } = toInvalidFormRefusal("account-settings.contact-email", parsed.error, CONTACT_EMAIL_VISIBLE_FIELDS);
      return { status: "ERROR", code: "VALIDATION", message, ...(fieldErrors ? { fieldErrors } : {}) };
    }
    const updated = await updateOwnContactEmail(actor, input);
    return { status: "SUCCESS", ...updated };
  } catch (error: unknown) {
    if (error instanceof ValidationError) return { status: "ERROR", code: "VALIDATION", message: MALFORMED_FORM_MESSAGE };
    // Another version, or two writes at the same moment: this answer cannot tell which, so it names neither.
    if (error instanceof ConflictError) return { status: "ERROR", code: "CONFLICT", message: "ยังบันทึกไม่ได้ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบก่อนบันทึกอีกครั้ง" };
    if (error instanceof ApplicationError && error.code === "UNAUTHENTICATED") return { status: "ERROR", code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE };
    if (error instanceof ForbiddenError) return { status: "ERROR", code: "FORBIDDEN", message: CONTACT_EMAIL_FORBIDDEN_MESSAGE };
    reportUnexpectedError("account-settings.saveOwnContactEmailAction", error);
    return { status: "ERROR", code: "UNAVAILABLE", message: UNCONFIRMED_SAVE_MESSAGE };
  }
}

/** `UNAVAILABLE`: the preference may have been saved, so the page asks for a reload instead of another try. */
export type LineReminderSettingResult =
  | { status: "SUCCESS"; enabled: boolean }
  | { status: "ERROR"; message: string; code?: "UNAVAILABLE" };

function toPreferenceError(scope: string, error: unknown, refusedMessage: string): LineReminderSettingResult {
  if (error instanceof ApplicationError && error.code === "UNAUTHENTICATED") return { status: "ERROR", message: SESSION_EXPIRED_MESSAGE };
  if (error instanceof ForbiddenError) return { status: "ERROR", message: refusedMessage };
  if (isUnconfirmedOutcome(error)) {
    reportUnexpectedError(scope, error);
    return { status: "ERROR", code: "UNAVAILABLE", message: UNCONFIRMED_SAVE_MESSAGE };
  }
  return { status: "ERROR", message: "บันทึกการตั้งค่าไม่สำเร็จ กรุณาลองใหม่" };
}

export async function setAppointmentLineNotificationsAction(enabled: boolean): Promise<LineReminderSettingResult> {
  if (typeof enabled !== "boolean") return { status: "ERROR", message: "ข้อมูลการแจ้งเตือนไม่ถูกต้อง" };
  try {
    const actor = await getProtectedApplicationActor();
    const preference = await setOwnAppointmentLineNotificationPreference(actor, enabled);
    return { status: "SUCCESS", enabled: preference.enabled };
  } catch (error: unknown) {
    return toPreferenceError("account-settings.setAppointmentLineNotificationsAction", error, "บันทึกการแจ้งเตือนนัดหมายไม่สำเร็จ กรุณาตรวจสอบการเชื่อม LINE");
  }
}

export async function setMedicationLineRemindersAction(enabled: boolean): Promise<LineReminderSettingResult> {
  if (typeof enabled !== "boolean") return { status: "ERROR", message: "ข้อมูลการแจ้งเตือนไม่ถูกต้อง" };
  try {
    const actor = await getProtectedApplicationActor();
    const preference = await setOwnMedicationLineReminderPreference(actor, enabled);
    return { status: "SUCCESS", enabled: preference.enabled };
  } catch (error: unknown) {
    return toPreferenceError("account-settings.setMedicationLineRemindersAction", error, "บันทึกการแจ้งเตือนยาไม่สำเร็จ กรุณาตรวจสอบการเชื่อม LINE");
  }
}
