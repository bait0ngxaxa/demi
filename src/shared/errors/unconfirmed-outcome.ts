import { ApplicationError } from "./application-error";

/** The write may have been saved, so this never says that it failed. */
export const UNCONFIRMED_SAVE_MESSAGE = "ระบบยังยืนยันผลการบันทึกไม่ได้ กรุณาโหลดข้อมูลล่าสุดก่อนทำรายการต่อ";

/**
 * Whether a caught error leaves the outcome of a write open. Validation, permission, session, conflict and not-found
 * errors are decisions taken without saving; an infrastructure or unknown error can also follow a commit.
 */
export function isUnconfirmedOutcome(error: unknown): boolean {
  return !(error instanceof ApplicationError) || error.code === "INFRASTRUCTURE";
}
