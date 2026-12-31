"use server";

import { revalidatePath } from "next/cache";
import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { ConflictError, ForbiddenError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";
import { releaseWorkforceRelationship } from "../services/workforce-service";
import type { WorkforceReleaseActionState } from "./action-state";

export async function releaseWorkforceAction(_state: WorkforceReleaseActionState, form: FormData): Promise<WorkforceReleaseActionState> {
  try {
    const actor = await getProtectedApplicationActor();
    const { unassignedAppointmentCount } = await releaseWorkforceRelationship(actor, Object.fromEntries(form.entries()));
    revalidatePath("/app/workforce", "layout");
    revalidatePath("/app/patients", "layout");
    revalidatePath("/app/appointments", "layout");
    return {
      success: true,
      outcome: "RELEASED",
      message: unassignedAppointmentCount > 0
        ? `สิทธิ์การทำงานกับโรงพยาบาลนี้สิ้นสุดแล้ว ประวัติยังคงอยู่ นัดหมายที่จะถึง ${unassignedAppointmentCount} นัดยังไม่มีผู้รับผิดชอบ กรุณามอบหมายผู้รับผิดชอบใหม่`
        : "สิทธิ์การทำงานกับโรงพยาบาลนี้สิ้นสุดแล้ว ประวัติยังคงอยู่",
      unassignedAppointmentCount,
    };
  } catch (error: unknown) {
    if (error instanceof ConflictError) {
      return { success: false, outcome: "CONFLICT", message: "ไม่สามารถดำเนินการได้ ข้อมูลอาจเปลี่ยนแปลง กรุณาโหลดข้อมูลล่าสุดแล้วลองใหม่" };
    }
    if (error instanceof ValidationError) {
      return { success: false, outcome: "INVALID_CONFIRMATION", message: "กรุณาพิมพ์ นำออกจากโรงพยาบาลนี้อย่างถาวร เพื่อยืนยัน" };
    }
    if (error instanceof UnauthenticatedError) {
      return {
        success: false,
        outcome: "FORBIDDEN",
        message: SESSION_EXPIRED_MESSAGE,
      };
    }
    if (error instanceof ForbiddenError) {
      return {
        success: false,
        outcome: "FORBIDDEN",
        message: "บัญชีนี้ไม่มีสิทธิ์นำบุคคลนี้ออกจากโรงพยาบาล",
      };
    }
    return {
      success: false,
      // An unavailable result may follow a committed release, so keep its outcome explicitly unconfirmed.
      outcome: "UNAVAILABLE",
      message: "ยังยืนยันผลการนำบุคคลนี้ออกจากโรงพยาบาลไม่ได้ กรุณาตรวจสอบสถานะก่อนลองใหม่",
    };
  }
}
