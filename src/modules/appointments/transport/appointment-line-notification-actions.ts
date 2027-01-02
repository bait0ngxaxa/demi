"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { setOwnAppointmentLineNotificationPreference } from "@/modules/appointments/services/appointment-line-notification-preference-service";
import { ApplicationError } from "@/shared/errors/application-error";
import { refreshAfterCommit } from "@/shared/errors/refresh-after-commit";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";
import { isUnconfirmedOutcome, UNCONFIRMED_SAVE_MESSAGE } from "@/shared/errors/unconfirmed-outcome";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";

const SCOPE = "appointments.setAppointmentLineNotificationPreferenceAction";

export type AppointmentLineNotificationPreferenceActionState =
  | { status: "IDLE" }
  | { status: "SUCCESS"; enabled: boolean; canEnable: boolean }
  /** UNAVAILABLE: the preference may have been saved. */
  | { status: "ERROR"; message: string; code?: "UNAVAILABLE" };

const targetSchema = z.enum(["true", "false"]);

export async function setAppointmentLineNotificationPreferenceAction(
  _previousState: AppointmentLineNotificationPreferenceActionState,
  formData: FormData,
): Promise<AppointmentLineNotificationPreferenceActionState> {
  const values = formData.getAll("enabled");
  const parsed = values.length === 1 && typeof values[0] === "string"
    ? targetSchema.safeParse(values[0])
    : null;
  if (!parsed?.success) {
    return { status: "ERROR", message: "คำขอไม่ถูกต้อง กรุณาโหลดหน้าแล้วลองใหม่" };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await setOwnAppointmentLineNotificationPreference(actor, parsed.data === "true");
    // The control shows this answer, so a failed refresh leaves nothing stale to act on.
    refreshAfterCommit(SCOPE, () => revalidatePath("/line/account"));
    return { status: "SUCCESS", ...result };
  } catch (error: unknown) {
    if (isUnconfirmedOutcome(error)) {
      reportUnexpectedError(SCOPE, error);
      return { status: "ERROR", code: "UNAVAILABLE", message: UNCONFIRMED_SAVE_MESSAGE };
    }
    if (error instanceof ApplicationError && error.code === "UNAUTHENTICATED") {
      return { status: "ERROR", message: SESSION_EXPIRED_MESSAGE };
    }
    if (error instanceof ApplicationError && error.code === "FORBIDDEN") {
      return { status: "ERROR", message: "บันทึกการแจ้งเตือนนัดหมายไม่สำเร็จ กรุณาตรวจสอบการเชื่อม LINE" };
    }
    return {
      status: "ERROR",
      message: "บันทึกการตั้งค่าไม่สำเร็จ กรุณาลองใหม่อีกครั้ง",
    };
  }
}
