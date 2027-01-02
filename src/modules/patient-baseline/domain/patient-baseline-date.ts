import { FieldValidationError } from "@/shared/errors/application-error";
import { isServiceDateAfter } from "@/shared/time/service-date";

export const PATIENT_BASELINE_FUTURE_DATE_MESSAGE = "วันที่ข้อมูลตั้งต้นต้องไม่เป็นวันในอนาคต";

/** The Baseline date is a calendar date in Asia/Bangkok: today is accepted, tomorrow is not. */
export function assertPatientBaselineDateNotInFuture(recordedOn: string, now: Date): void {
  if (isServiceDateAfter(recordedOn, now)) {
    throw new FieldValidationError("recordedOn", PATIENT_BASELINE_FUTURE_DATE_MESSAGE);
  }
}
