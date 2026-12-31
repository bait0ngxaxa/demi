"use server";

import { UserTakeoverProviderState } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import {
  correctWorkforcePersonName,
  PatientNameCorrectionRequiresAdminError,
} from "@/modules/patient-hospital-profile/services/patient-name-correction-service";
import type { HospitalPatientEditState } from "@/modules/patient-hospital-profile/transport/hospital-patient-edit-actions";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthenticatedError,
  ValidationError,
} from "@/shared/errors/application-error";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";

import { deleteUnusedUserRecord, UserRecordNotDeletableError } from "../services/user-record-deletion-service";
import {
  lockSuspectedTakeover,
  UserTakeoverNotEligibleError,
  UserTakeoverRequiresAdminError,
} from "../services/user-takeover-service";
import type { UserRecordDeletionActionState, UserTakeoverActionState } from "./action-state";

function revalidateUserViews(): void {
  revalidatePath("/app/users", "layout");
  revalidatePath("/app/workforce", "layout");
  revalidatePath("/app/patients", "layout");
}

/**
 * UM-D2a. Success never returns: the record's own page is gone, so it redirects to the same Hospital's directory on the
 * same tab. Every returned state is a refusal or an unknown result.
 */
export async function deleteUserRecordAction(
  _state: UserRecordDeletionActionState,
  form: FormData,
): Promise<UserRecordDeletionActionState> {
  let deleted: Awaited<ReturnType<typeof deleteUnusedUserRecord>>;
  try {
    const actor = await getProtectedApplicationActor();
    deleted = await deleteUnusedUserRecord(actor, Object.fromEntries(form.entries()));
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) return { outcome: "FORBIDDEN", blockers: [], message: SESSION_EXPIRED_MESSAGE };
    if (error instanceof UserRecordNotDeletableError) {
      return { outcome: "NOT_DELETABLE", blockers: [...error.blockers], message: "ลบข้อมูลผู้ใช้นี้ไม่ได้ โปรดดูเหตุผลด้านบน" };
    }
    if (error instanceof ConflictError) {
      return { outcome: "CONFLICT", blockers: [], message: "ข้อมูลเปลี่ยนแปลงแล้ว กรุณาโหลดหน้าใหม่ก่อนลบ" };
    }
    if (error instanceof NotFoundError) {
      return { outcome: "NOT_FOUND", blockers: [], message: "ไม่พบข้อมูลผู้ใช้นี้แล้ว อาจถูกลบไปก่อนหน้า" };
    }
    if (error instanceof ValidationError) {
      return { outcome: "INVALID_CONFIRMATION", blockers: [], message: "กรุณาพิมพ์ ลบข้อมูลผู้ใช้ที่ยังไม่เปิดใช้งาน เพื่อยืนยัน" };
    }
    return {
      outcome: error instanceof ForbiddenError ? "FORBIDDEN" : "UNAVAILABLE",
      blockers: [],
      message: "ลบข้อมูลผู้ใช้ไม่ได้ กรุณาตรวจสอบสิทธิ์หรือลองใหม่อีกครั้ง",
    };
  }

  revalidateUserViews();
  redirect(`/app/users?hospitalId=${encodeURIComponent(deleted.hospitalId)}&tab=${deleted.kind}`);
}

/** UM-D5 suspected account misuse. A repeat only retries provider-session revocation. */
export async function lockSuspectedTakeoverAction(
  _state: UserTakeoverActionState,
  form: FormData,
): Promise<UserTakeoverActionState> {
  try {
    const actor = await getProtectedApplicationActor();
    const result = await lockSuspectedTakeover(actor, Object.fromEntries(form.entries()));
    revalidateUserViews();
    const confirmed = result.providerState === UserTakeoverProviderState.CONFIRMED;
    return {
      success: true,
      outcome: "LOCKED",
      providerState: result.providerState,
      message: confirmed
        ? "ระงับบัญชีใน DEMI แล้ว และบริการภายนอกยืนยันการป้องกันการเข้าสู่ระบบใหม่แล้ว"
        : "ระงับบัญชีใน DEMI แล้ว แต่ยังยืนยันการป้องกันการเข้าสู่ระบบใหม่กับบริการภายนอกไม่ได้",
    };
  } catch (error: unknown) {
    const refused = (outcome: UserTakeoverActionState["outcome"], message: string): UserTakeoverActionState =>
      ({ success: false, outcome, providerState: null, message });
    if (error instanceof UnauthenticatedError) return refused("FORBIDDEN", SESSION_EXPIRED_MESSAGE);
    if (error instanceof UserTakeoverRequiresAdminError) {
      return refused("REQUIRES_ADMIN", "กรณีนี้ต้องให้ผู้ดูแลระบบ DEMI ตรวจสอบก่อน");
    }
    if (error instanceof UserTakeoverNotEligibleError) {
      return refused("NOT_ELIGIBLE", "ไม่สามารถล็อกบัญชีนี้ได้ตามเงื่อนไขที่กำหนด");
    }
    if (error instanceof ConflictError || error instanceof NotFoundError) {
      return refused("CONFLICT", "ข้อมูลเปลี่ยนแปลงแล้ว กรุณาโหลดหน้าใหม่ก่อนดำเนินการ");
    }
    if (error instanceof ValidationError) {
      return refused("INVALID_CONFIRMATION", "กรุณาพิมพ์ สงสัยว่ามีผู้อื่นใช้บัญชีนี้ เพื่อยืนยัน");
    }
    return refused(error instanceof ForbiddenError ? "FORBIDDEN" : "UNAVAILABLE", "แจ้งสงสัยว่ามีผู้อื่นใช้บัญชีนี้ไม่ได้ กรุณาตรวจสอบสิทธิ์หรือลองใหม่อีกครั้ง");
  }
}

/** UM-D4: staff/OSM name edit with the E3 rule; same state contract as the Patient name form. */
export async function correctWorkforcePersonNameAction(
  kind: "staff" | "osm",
  relationshipId: string,
  _state: HospitalPatientEditState,
  formData: FormData,
): Promise<HospitalPatientEditState> {
  try {
    const actor = await getProtectedApplicationActor();
    await correctWorkforcePersonName(actor, { kind, relationshipId }, {
      expectedVersion: formData.get("expectedVersion"),
      givenName: formData.get("givenName"),
      familyName: formData.get("familyName"),
    });
    revalidateUserViews();
    return { status: "SUCCESS", message: "แก้ไขชื่อ-สกุลแล้ว" };
  } catch (error: unknown) {
    if (error instanceof UnauthenticatedError) return { status: "ERROR", code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE };
    return error instanceof PatientNameCorrectionRequiresAdminError
      ? { status: "ERROR", code: "FORBIDDEN", message: "แก้ไขชื่อจากหน้านี้ไม่ได้ กรุณาติดต่อผู้ดูแลระบบ DEMI" }
      : error instanceof ConflictError ? { status: "ERROR", code: "CONFLICT", message: "ชื่อ-สกุลเปลี่ยนแปลงแล้วหรือไม่ได้แก้ไข กรุณาโหลดหน้าใหม่ก่อนบันทึก" }
        : error instanceof ValidationError ? { status: "ERROR", code: "INVALID_INPUT", message: "กรุณากรอกชื่อและนามสกุล (ไม่เกิน 120 ตัวอักษร)" }
          : error instanceof ForbiddenError || error instanceof NotFoundError ? { status: "ERROR", code: "FORBIDDEN", message: "บัญชีนี้ไม่มีสิทธิ์แก้ไขชื่อ-สกุลของรายการนี้" }
            : { status: "ERROR", code: "UNAVAILABLE", message: "บันทึกไม่ได้ กรุณาลองใหม่อีกครั้ง" };
  }
}
