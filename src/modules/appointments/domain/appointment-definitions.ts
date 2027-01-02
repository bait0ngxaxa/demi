import type { Profession } from "@prisma/client";

export const APPOINTMENT_TYPE_VALUES = ["FOLLOW_UP", "ASSESSMENT", "EDUCATION"] as const;
export type AppointmentTypeValue = (typeof APPOINTMENT_TYPE_VALUES)[number];

/** Legacy wire value retained for requests and create fingerprints made before the rename. */
export const LEGACY_EDUCATION_APPOINTMENT_TYPE = "CONSULTATION" as const;

export const APPOINTMENT_STATUS_VALUES = [
  "SCHEDULED",
  "COMPLETED",
  "CANCELLED",
  "NO_SHOW",
] as const;
export type AppointmentStatusValue = (typeof APPOINTMENT_STATUS_VALUES)[number];

export const APPOINTMENT_LOCATION_VALUES = [
  "CLINIC",
  "ONLINE",
  "HOME_VISIT",
  "OTHER",
] as const;
export type AppointmentLocationValue = (typeof APPOINTMENT_LOCATION_VALUES)[number];

export const APPOINTMENT_TYPE_LABELS: Record<AppointmentTypeValue, string> = {
  FOLLOW_UP: "ติดตาม",
  ASSESSMENT: "ประเมิน",
  EDUCATION: "ให้ความรู้",
};

export const APPOINTMENT_STATUS_LABELS: Record<AppointmentStatusValue, string> = {
  SCHEDULED: "นัดหมายแล้ว",
  COMPLETED: "เสร็จสิ้น",
  CANCELLED: "ยกเลิกแล้ว",
  NO_SHOW: "ไม่มาตามนัด",
};

export const APPOINTMENT_LOCATION_LABELS: Record<AppointmentLocationValue, string> = {
  CLINIC: "ที่คลินิก/โรงพยาบาล",
  ONLINE: "ออนไลน์",
  HOME_VISIT: "เยี่ยมบ้าน",
  OTHER: "อื่น ๆ",
};

export const APPOINTMENT_DEFAULT_DURATION_MINUTES = 30;
export const APPOINTMENT_HISTORY_LIMIT = 50;

/** The ValidationError message of a time that is not later than now; transports compare with it, never with a copy. */
export const APPOINTMENT_TIME_NOT_FUTURE_ERROR = "The appointment time must be in the future";
/** What the user sees for `APPOINTMENT_TIME_NOT_FUTURE_ERROR`. */
export const APPOINTMENT_TIME_NOT_FUTURE_MESSAGE = "วันเวลานัดต้องเป็นเวลาในอนาคต";

/** The ValidationError messages of an assignee who may no longer take the appointment; transports compare with them. */
export const APPOINTMENT_STAFF_NOT_ELIGIBLE_ERROR = "The selected responsible person is not eligible for this Hospital";
export const APPOINTMENT_OSM_NOT_ELIGIBLE_ERROR = "The selected OSM is not eligible for this Hospital";
/** What the user sees for the two errors above. */
export const APPOINTMENT_STAFF_NOT_ELIGIBLE_MESSAGE =
  "เจ้าหน้าที่ที่เลือกไม่ได้ปฏิบัติงานกับโรงพยาบาลนี้แล้ว กรุณาเลือกผู้รับผิดชอบใหม่";
export const APPOINTMENT_OSM_NOT_ELIGIBLE_MESSAGE =
  "อสม. ที่เลือกไม่ได้ปฏิบัติงานกับโรงพยาบาลนี้แล้ว กรุณาเลือก อสม. ใหม่";

export const APPOINTMENT_TIME_MISSING_MESSAGE = "กรุณาเลือกวันและเวลานัดหมาย";
export const APPOINTMENT_DURATION_MESSAGE = "ระยะเวลาต้องเป็นจำนวนเต็ม 5–480 นาที";

export type AppointmentResponsiblePresentation = {
  heading: string;
  displayName: string;
};

export function appointmentResponsiblePresentation(
  displayName: string | null,
  profession: Profession | null,
): AppointmentResponsiblePresentation {
  if (!displayName) {
    return { heading: "ผู้รับผิดชอบ", displayName: "ยังไม่ระบุ" };
  }

  if (profession === "DOCTOR") {
    return { heading: "แพทย์ผู้ดูแล", displayName };
  }

  if (profession === "NURSE") {
    return { heading: "พยาบาลผู้ดูแล", displayName };
  }

  // ADR-0027 (AP-1): any staff member may be responsible, whatever the profession.
  return { heading: "เจ้าหน้าที่ผู้ดูแล", displayName };
}

