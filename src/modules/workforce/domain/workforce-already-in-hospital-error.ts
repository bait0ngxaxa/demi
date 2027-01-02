import { ConflictError } from "@/shared/errors/application-error";

const MESSAGES = {
  OWNER: "บุคคลนี้เป็นแอดมินของโรงพยาบาลนี้อยู่แล้ว กรุณาดูในหน้ารายละเอียดของบุคคลนี้",
  INVITED: "บุคคลนี้อยู่ในโรงพยาบาลนี้แล้ว และกำลังรอตอบรับคำเชิญ กรุณาดูในหน้ารายละเอียดของบุคคลนี้",
  SUSPENDED: "บุคคลนี้อยู่ในโรงพยาบาลนี้แล้ว แต่ถูกพักสิทธิ์ชั่วคราว กรุณาจัดการในหน้ารายละเอียดของบุคคลนี้",
  PROFESSION: "บุคคลนี้อยู่ในโรงพยาบาลนี้แล้ว แต่วิชาชีพไม่ตรงกับรายการเดิม กรุณาแก้ไขในหน้ารายละเอียดของบุคคลนี้",
  CONTACT_PHONE: "บุคคลนี้อยู่ในโรงพยาบาลนี้แล้ว แต่เบอร์ติดต่อไม่ตรงกับรายการเดิม กรุณาแก้ไขในหน้ารายละเอียดของบุคคลนี้",
} as const;

/**
 * The person already has a current relationship of the same kind in the target Hospital, and it cannot be reused.
 * Throw it only after the actor is proven to be an OWNER of that Hospital: its message may be shown to them as it is.
 */
export class WorkforceAlreadyInHospitalError extends ConflictError {
  constructor(cause: keyof typeof MESSAGES) {
    super(MESSAGES[cause]);
    this.name = "WorkforceAlreadyInHospitalError";
  }
}
