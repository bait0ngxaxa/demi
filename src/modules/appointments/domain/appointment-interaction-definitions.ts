import type {
  AppointmentCancellationRequestStatus,
  AppointmentInteractionSource,
} from "@prisma/client";

export const APPOINTMENT_CANCELLATION_REQUEST_STATUS_LABELS: Record<
  AppointmentCancellationRequestStatus,
  string
> = {
  PENDING: "รอโรงพยาบาลพิจารณา",
  APPROVED: "โรงพยาบาลอนุมัติและยกเลิกนัดแล้ว",
  REJECTED: "โรงพยาบาลไม่อนุมัติคำขอ",
  SUPERSEDED: "คำขอนี้สิ้นผลหลังนัดมีการเปลี่ยนแปลง",
};

export const APPOINTMENT_INTERACTION_SOURCE_LABELS: Record<
  AppointmentInteractionSource,
  string
> = {
  PATIENT_SELF: "ผู้ป่วย",
  OSM_PROXY: "อสม. บันทึกแทนผู้ป่วย",
};

export const APPOINTMENT_RESCHEDULE_GUIDANCE =
  "หากต้องการเลื่อนนัด ส่งคำขอพร้อมวันเวลาที่สะดวก 1–3 ตัวเลือกและเหตุผล แล้วรอเจ้าหน้าที่โรงพยาบาลพิจารณา";

export const APPOINTMENT_ACKNOWLEDGEMENT_GUIDANCE =
  "การรับทราบบันทึกว่าได้รับข้อมูลนัดแล้ว ไม่ใช่การยืนยันว่าจะมาตามนัดหรือเข้ารับบริการแล้ว";

export const APPOINTMENT_CANCELLATION_REQUEST_GUIDANCE =
  "การส่งคำขอไม่ได้ยกเลิกนัดทันที โรงพยาบาลจะเป็นผู้พิจารณาและดำเนินการยกเลิก";
