import type { PatientServiceCode, PatientServiceRequestSlot, PatientServiceRequestStatus } from "@prisma/client";

import { serviceDateToUtcDate, toServiceDateOnly } from "@/shared/time/service-date";

/**
 * ADR-0029: the home-visit services a patient may request, in display order. They are native to DEMI and
 * requestable at every ACTIVE Hospital; no Hospital setting switches them on or off.
 */
export const PATIENT_SERVICE_CODES: readonly PatientServiceCode[] = ["SCREENING", "FOLLOW_UP", "EMPOWERMENT"];

/** ADR-0023: the home-visit services a patient may request. */
export const PATIENT_SERVICE_LABELS: Record<PatientServiceCode, string> = {
  SCREENING: "คัดกรอง",
  FOLLOW_UP: "ติดตาม",
  EMPOWERMENT: "เสริมพลังใจ",
};

/** ADR-0023 SR-D6: the patient's preferred slot; staff set the exact time on confirmation. */
export const PATIENT_SERVICE_REQUEST_SLOT_LABELS: Record<PatientServiceRequestSlot, string> = {
  MORNING: "เช้า",
  AFTERNOON: "บ่าย",
  ANY: "ตามสะดวก",
};

export const PATIENT_SERVICE_REQUEST_CONFIRM_OSM_MESSAGE = "กรุณาเลือก อสม. ผู้ไปเยี่ยม";
export const PATIENT_SERVICE_REQUEST_NOTE_MAX_LENGTH = 500;
export const PATIENT_SERVICE_REQUEST_REJECTION_REASON_MAX_LENGTH = 500;
export const PREFERRED_DATE_MAX_DAYS_AHEAD = 60;

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

function addCalendarDays(dateOnly: string, days: number): string {
  return new Date(serviceDateToUtcDate(dateOnly).getTime() + days * DAY_MILLISECONDS)
    .toISOString()
    .slice(0, 10);
}

/**
 * ADR-0023 SR-D6: a preferred date (YYYY-MM-DD) runs from tomorrow to today + 60 days on the Asia/Bangkok calendar.
 * The caller validates the YYYY-MM-DD shape; ISO dates compare correctly as strings.
 */
export function isValidPreferredDate(preferredDate: string, now: Date): boolean {
  const { min, max } = preferredDateBounds(now);

  return preferredDate >= min && preferredDate <= max;
}

/** ADR-0023 SR-D6: the first and last selectable preferred dates (YYYY-MM-DD) at `now`, for date pickers. */
export function preferredDateBounds(now: Date): { min: string; max: string } {
  const today = toServiceDateOnly(now);

  return {
    min: addCalendarDays(today, 1),
    max: addCalendarDays(today, PREFERRED_DATE_MAX_DAYS_AHEAD),
  };
}

/**
 * An open request whose preferred date (YYYY-MM-DD) is before today in Bangkok. It stays open: the hospital can still
 * confirm another day or reject it, and the patient can withdraw it.
 */
export function isPreferredDatePassed(
  request: { preferredDate: string | null; status: PatientServiceRequestStatus },
  now: Date,
): boolean {
  return (
    (request.status === "PENDING" || request.status === "APPROVED") &&
    request.preferredDate !== null &&
    request.preferredDate < toServiceDateOnly(now)
  );
}

const SLOT_START_TIME: Record<PatientServiceRequestSlot, string> = { MORNING: "09:00", AFTERNOON: "13:00", ANY: "09:00" };

/**
 * "ยืนยันนัด" prefill: the start of the preferred slot as a Bangkok `datetime-local` value, or null when it is not later
 * than now, because an appointment is never booked in the past.
 */
export function suggestedVisitTime(
  request: { preferredDate: string | null; preferredSlot: PatientServiceRequestSlot | null },
  now: Date,
): string | null {
  if (!request.preferredDate || !request.preferredSlot) {
    return null;
  }

  const local = `${request.preferredDate}T${SLOT_START_TIME[request.preferredSlot]}`;

  return new Date(`${local}:00+07:00`).getTime() > now.getTime() ? local : null;
}
