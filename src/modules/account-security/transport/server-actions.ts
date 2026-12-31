"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

import { createApplicationCredentialUrlBuilder } from "@/lib/env/server";
import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { signOutCurrentSession } from "@/modules/auth/services/authentication-service";
import { AuthProviderRateLimitedError } from "@/modules/auth/services/supabase-auth-rate-limit";
import { isPasswordPolicyIssueCode, PasswordPolicyRejectedError } from "@/modules/auth/domain/password-policy";
import { PASSWORD_PROVIDER_POLICY_MESSAGE, passwordIssueMessage, passwordPolicyMessage } from "@/modules/auth/domain/password-policy-copy";
import { CurrentPasswordRejectedError, PasswordChangeProviderRejectedError } from "../adapters/supabase-account-security-provider";
import {
  PasswordChangeAttemptThrottledError,
  PasswordChangeOutcomeUncertainError,
  PasswordChangeRecoveryPendingError,
} from "../services/password-change-service";
import { trustedClientIpAddress } from "@/shared/http/trusted-client-ip";
import { ApplicationError, ConflictError, InfrastructureError, isKnownRefusal, NotFoundError } from "@/shared/errors/application-error";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";
import type { ServerSearchPageResult } from "@/shared/search/server-search-result";

import { ProviderIdentityRejectedError } from "../adapters/supabase-account-security-provider";
import {
  changeAuthenticatedUserPassword,
} from "../services/password-change-service";
import {
  FirstActivationNotSettledError,
  FirstActivationUnresolvedError,
  reconcileFirstActivation,
} from "../services/first-activation-reconciliation-service";
import {
  completePatientAccountRecovery,
  getPatientAccountRecoveryAvailability,
  issuePatientAccountRecovery,
} from "../services/account-recovery-service";
import {
  completeMediatedPasswordReset,
  getMediatedPasswordResetAvailability,
  issueMediatedPasswordReset,
  PasswordResetReconciliationRequiredError,
  reconcileMediatedPasswordReset,
  revokeIssuedMediatedPasswordReset,
  searchMediatedPasswordResetHospitals,
  searchMediatedPasswordResetTargets,
  type MediatedPasswordResetCandidate,
  type MediatedPasswordResetHospitalOption,
} from "../services/mediated-password-reset-service";
import {
  authenticatedPasswordChangeSchema,
  mediatedPasswordResetCompletionSchema,
  type MediatedPasswordResetIssueInput,
} from "../schemas/account-security-schemas";
import type {
  AccountRecoveryAvailabilityActionState,
  AccountRecoveryCompletionActionState,
  AccountRecoveryIssueActionState,
  PasswordChangeActionState,
} from "./action-state";

const genericAccountError = "ไม่สามารถดำเนินการได้ กรุณาตรวจสอบข้อมูลและลองอีกครั้ง";
const passwordMismatchMessage = "รหัสผ่านไม่ตรงกัน กรุณากรอกให้ตรงกัน";
const resetIdentityRefusedMessage = "ยืนยันตัวตนไม่สำเร็จ ลิงก์อาจหมดอายุหรือใช้ครบจำนวนครั้งแล้ว กรุณาติดต่อโรงพยาบาล";
const resetUnconfirmed: AccountRecoveryCompletionActionState = { status: "UNCONFIRMED" };

type SchemaIssue = { code?: string; path: readonly PropertyKey[]; message: string };

/** The same policy issue on the confirmation is already reported on the new password. */
function isPasswordMismatch(issue: SchemaIssue): boolean {
  return issue.path[0] === "passwordConfirmation" && issue.code === "custom" && !isPasswordPolicyIssueCode(issue.message);
}

/** What the person typed has the wrong shape; this says nothing about the link, the account or the identity. */
function resetFieldErrors(issues: readonly SchemaIssue[]): NonNullable<AccountRecoveryCompletionActionState["fieldErrors"]> {
  const errors: NonNullable<AccountRecoveryCompletionActionState["fieldErrors"]> = {};
  for (const issue of issues) {
    switch (issue.path[0]) {
      case "nationalId":
        errors.nationalId ??= "กรุณากรอกเลขบัตรประชาชน 13 หลักให้ถูกต้อง";
        break;
      case "platformAdminIdentifier":
        errors.platformAdminIdentifier ??= "กรุณากรอกรหัสเข้าสู่ระบบให้ถูกต้อง";
        break;
      case "newPassword":
        errors.newPassword ??= passwordIssueMessage(issue);
        break;
      case "passwordConfirmation":
        if (isPasswordMismatch(issue)) errors.passwordConfirmation ??= passwordMismatchMessage;
        break;
    }
  }
  return errors;
}

export async function changeAuthenticatedPasswordAction(
  _previousState: PasswordChangeActionState,
  formData: FormData,
): Promise<PasswordChangeActionState> {
  try {
    const actor = await getProtectedApplicationActor();
    const parsed = authenticatedPasswordChangeSchema.safeParse(Object.fromEntries(formData.entries()));
    if (!parsed.success && parsed.error.issues.some(isPasswordMismatch)) {
      return { status: "ERROR", message: "เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาตรวจสอบข้อมูล", fieldErrors: { passwordConfirmation: passwordMismatchMessage } };
    }
    const result = await changeAuthenticatedUserPassword(actor, Object.fromEntries(formData.entries()), {
      clientIpAddress: trustedClientIpAddress(await headers()),
    });
    revalidatePath("/app/personal/password");

    return {
      status: "SUCCESS",
      message: result.otherSessionsRevoked
        ? "เปลี่ยนรหัสผ่านของบัญชี DEMI แล้ว"
        : "เปลี่ยนรหัสผ่านแล้ว แต่ระบบออกจากระบบในอุปกรณ์อื่นไม่สำเร็จ กรุณาออกจากระบบในอุปกรณ์เหล่านั้นด้วยตนเอง",
    };
  } catch (error: unknown) {
    if (error instanceof PasswordPolicyRejectedError) {
      return { status: "ERROR", message: "เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาตรวจสอบข้อมูล", fieldErrors: { newPassword: passwordPolicyMessage(error.reason) } };
    }
    if (error instanceof CurrentPasswordRejectedError) {
      return { status: "ERROR", message: "เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาตรวจสอบข้อมูล", fieldErrors: { currentPassword: "รหัสผ่านปัจจุบันไม่ถูกต้อง" } };
    }
    if (error instanceof PasswordChangeAttemptThrottledError) {
      return { status: "ERROR", message: "เปลี่ยนรหัสผ่านไม่สำเร็จ กรุณาตรวจสอบข้อมูล", fieldErrors: { currentPassword: "พยายามตรวจสอบรหัสผ่านปัจจุบันหลายครั้ง กรุณารอ 15 นาทีแล้วลองใหม่" } };
    }
    if (error instanceof PasswordChangeProviderRejectedError) {
      return { status: "ERROR", message: "ยังไม่ได้เปลี่ยนรหัสผ่าน ระบบไม่รับรหัสผ่านใหม่นี้ กรุณาตั้งรหัสผ่านใหม่ที่ต่างจากรหัสเดิมและคาดเดายาก แล้วลองอีกครั้ง" };
    }
    if (error instanceof AuthProviderRateLimitedError) {
      return { status: "ERROR", message: "ระบบมีผู้ใช้งานจำนวนมากในขณะนี้ กรุณาลองใหม่ในอีกสักครู่" };
    }
    if (error instanceof PasswordChangeRecoveryPendingError) {
      return { status: "ERROR", message: "ยังเปลี่ยนรหัสผ่านไม่ได้ บัญชีกำลังเปลี่ยนหรือกู้คืนอยู่ กรุณาอย่าทำรายการซ้ำ หากยังเปลี่ยนไม่ได้ ให้ติดต่อผู้ดูแลระบบ DEMI" };
    }
    if (error instanceof PasswordChangeOutcomeUncertainError) {
      return { status: "OUTCOME_UNCERTAIN", message: "ยังยืนยันผลการเปลี่ยนรหัสผ่านไม่ได้ กรุณาอย่าทำรายการซ้ำ และติดต่อผู้ดูแลระบบ DEMI เพื่อตรวจสอบสถานะบัญชี" };
    }
    return { status: "ERROR", message: genericAccountError };
  }
}

export async function issuePatientAccountRecoveryAction(
  relationshipId: string,
  _previousState: AccountRecoveryIssueActionState,
  formData: FormData,
): Promise<AccountRecoveryIssueActionState> {
  try {
    const actor = await getProtectedApplicationActor();
    const result = await issuePatientAccountRecovery(actor, relationshipId, {
      nationalId: formData.get("nationalId"),
      nationalIdConfirmation: formData.get("nationalIdConfirmation"),
      identityVerified: formData.get("identityVerified") === "true",
    });

    revalidatePath(`/app/patients/${relationshipId}`);

    return {
      status: "ISSUED",
      message: "ออกลิงก์กู้คืนแล้ว ใช้ได้ 15 นาทีและใช้ได้ครั้งเดียว",
      handoffUrl: result.handoffUrl,
      expiresAt: result.expiresAt.toISOString(),
    };
  } catch {
    return { status: "ERROR", message: genericAccountError };
  }
}

export async function checkPatientAccountRecoveryAction(
  token: string,
): Promise<AccountRecoveryAvailabilityActionState> {
  try {
    await getPatientAccountRecoveryAvailability(token);
    return { status: "READY" };
  } catch {
    return { status: "INVALID" };
  }
}

export async function completePatientAccountRecoveryAction(
  _previousState: AccountRecoveryCompletionActionState,
  formData: FormData,
): Promise<AccountRecoveryCompletionActionState> {
  try {
    await completePatientAccountRecovery({
      token: formData.get("token"),
      newPassword: formData.get("newPassword"),
      passwordConfirmation: formData.get("passwordConfirmation"),
    });

    return {
      status: "COMPLETED",
      message: "รหัสผ่านเปลี่ยนแล้ว คุณเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้",
    };
  } catch {
    return { status: "ERROR", message: genericAccountError };
  }
}

export type MediatedPasswordResetIssueActionResult =
  | { status: "ISSUED"; mode: "IN_PERSON" | "ONLINE"; handoffUrl: string; expiresAt: string }
  | { status: "ERROR"; message: string };

export async function issueMediatedPasswordResetAction(
  input: MediatedPasswordResetIssueInput,
): Promise<MediatedPasswordResetIssueActionResult> {
  try {
    const actor = await getProtectedApplicationActor();
    const recoveryUrls = createApplicationCredentialUrlBuilder("/recover");
    const result = await issueMediatedPasswordReset(actor, input);

    // IN_PERSON hands this device to the account owner, so it must not stay signed in as the issuer.
    if (result.mode === "IN_PERSON") {
      try {
        await signOutCurrentSession();
      } catch {
        try {
          await revokeIssuedMediatedPasswordReset(actor, { resetId: result.resetId });
        } catch {
          return { status: "ERROR", message: "ยังออกจากระบบนี้ไม่ได้ จึงยกเลิกลิงก์รีเซ็ตไม่สำเร็จ ลิงก์หมดอายุใน 15 นาที" };
        }
        return { status: "ERROR", message: "ระบบไม่สามารถส่งต่ออุปกรณ์ให้เจ้าของบัญชีได้ กรุณาลองใหม่อีกครั้ง" };
      }
    }

    revalidatePath("/app/users");
    return { status: "ISSUED", mode: result.mode, handoffUrl: recoveryUrls.build(result.token), expiresAt: result.expiresAt.toISOString() };
  } catch {
    return { status: "ERROR", message: genericAccountError };
  }
}

export type MediatedPasswordResetSearchActionResult =
  | { status: "MATCH"; candidates: MediatedPasswordResetCandidate[] }
  | { status: "NO_MATCH" }
  | { status: "ERROR"; message: string };

export async function searchMediatedPasswordResetTargetsAction(
  nationalId: string,
  hospitalId?: string,
): Promise<MediatedPasswordResetSearchActionResult> {
  try {
    const actor = await getProtectedApplicationActor();
    const candidates = await searchMediatedPasswordResetTargets(actor, { nationalId }, undefined, {
      ...(hospitalId ? { hospitalId } : {}),
      clientIpAddress: trustedClientIpAddress(await headers()),
    });
    return candidates.length > 0 ? { status: "MATCH", candidates } : { status: "NO_MATCH" };
  } catch {
    return { status: "ERROR", message: genericAccountError };
  }
}

export type MediatedPasswordResetAvailabilityActionResult =
  | { status: "READY"; expiresAt: string; mode: "IN_PERSON" | "ONLINE"; confirmationKind: "THAI_NATIONAL_ID" | "PLATFORM_ADMIN_IDENTIFIER" }
  | { status: "INVALID" }
  /** The link could not be checked; it may still be valid. */
  | { status: "UNAVAILABLE" };

export async function checkMediatedPasswordResetAction(token: string): Promise<MediatedPasswordResetAvailabilityActionResult> {
  try {
    const availability = await getMediatedPasswordResetAvailability(token);
    return {
      status: "READY",
      expiresAt: availability.expiresAt.toISOString(),
      mode: availability.mode,
      confirmationKind: availability.confirmationKind,
    };
  } catch (error: unknown) {
    if (isKnownRefusal(error)) return { status: "INVALID" };
    reportUnexpectedError("account-security.checkMediatedPasswordResetAction", error);
    return { status: "UNAVAILABLE" };
  }
}

export async function completeMediatedPasswordResetAction(
  _previousState: AccountRecoveryCompletionActionState,
  formData: FormData,
): Promise<AccountRecoveryCompletionActionState> {
  const parsed = mediatedPasswordResetCompletionSchema.safeParse({
    token: formData.get("token"),
    ...(typeof formData.get("nationalId") === "string" ? { nationalId: formData.get("nationalId") } : {}),
    ...(typeof formData.get("platformAdminIdentifier") === "string"
      ? { platformAdminIdentifier: formData.get("platformAdminIdentifier") }
      : {}),
    newPassword: formData.get("newPassword"),
    passwordConfirmation: formData.get("passwordConfirmation"),
  });
  if (!parsed.success) {
    // Refused before the service: the link is not consumed and no identity attempt is counted.
    const fieldErrors = resetFieldErrors(parsed.error.issues);
    return Object.keys(fieldErrors).length > 0
      ? { status: "ERROR", message: "ยังไม่ได้เปลี่ยนรหัสผ่าน กรุณาแก้ไขข้อมูลแล้วลองอีกครั้งด้วยลิงก์เดิม", fieldErrors }
      : { status: "ERROR", message: resetIdentityRefusedMessage };
  }

  try {
    await completeMediatedPasswordReset(parsed.data, { clientIpAddress: trustedClientIpAddress(await headers()) });
    return { status: "COMPLETED", message: "รหัสผ่านบัญชี DEMI เปลี่ยนแล้ว เข้าสู่ระบบด้วยรหัสผ่านใหม่ได้" };
  } catch (error: unknown) {
    if (error instanceof PasswordPolicyRejectedError) {
      return {
        status: "ERROR",
        message: "ยังไม่ได้เปลี่ยนรหัสผ่าน กรุณาตั้งรหัสผ่านใหม่แล้วลองอีกครั้งด้วยลิงก์เดิม",
        fieldErrors: { newPassword: passwordPolicyMessage(error.reason) },
      };
    }
    if (error instanceof ProviderIdentityRejectedError) {
      return error.reason === "PASSWORD_POLICY"
        ? {
            status: "ERROR",
            message: "ยังไม่ได้เปลี่ยนรหัสผ่าน กรุณาตั้งรหัสผ่านใหม่แล้วลองอีกครั้งด้วยลิงก์เดิม",
            fieldErrors: { newPassword: PASSWORD_PROVIDER_POLICY_MESSAGE },
          }
        : { status: "ERROR", message: "ยังไม่ได้เปลี่ยนรหัสผ่าน กรุณาลองอีกครั้งด้วยลิงก์เดิม" };
    }
    if (error instanceof PasswordResetReconciliationRequiredError) return resetUnconfirmed;
    if (isKnownRefusal(error)) return { status: "ERROR", message: resetIdentityRefusedMessage };
    // Every other InfrastructureError of the service comes from before the claim, or after the claim was rolled back
    // ("The password could not be checked"): the password is unchanged and the link was not used.
    if (error instanceof InfrastructureError) {
      return { status: "ERROR", message: "ยังไม่ได้เปลี่ยนรหัสผ่าน ระบบขัดข้องชั่วคราว กรุณาลองอีกครั้งด้วยลิงก์เดิม" };
    }
    reportUnexpectedError("account-security.completeMediatedPasswordResetAction", error);
    return resetUnconfirmed;
  }
}

export type MediatedPasswordResetReconcileActionResult =
  | { status: "SUCCESS"; outcome: "COMPLETED" | "ROLLED_BACK" }
  | { status: "ERROR"; message: string };

export async function reconcileMediatedPasswordResetAction(resetId: string): Promise<MediatedPasswordResetReconcileActionResult> {
  try {
    const actor = await getProtectedApplicationActor();
    const result = await reconcileMediatedPasswordReset(actor, { resetId });
    revalidatePath("/app/admin/recovery");
    return { status: "SUCCESS", outcome: result.outcome };
  } catch (error: unknown) {
    if (error instanceof InfrastructureError) {
      return { status: "ERROR", message: "ยังยืนยันสถานะกับผู้ให้บริการยืนยันตัวตนไม่ได้ บัญชียังถูกกักไว้ กรุณาลองอีกครั้งภายหลัง" };
    }
    if (error instanceof ConflictError) {
      return { status: "ERROR", message: "สถานะบัญชีกับผู้ให้บริการยืนยันตัวตนไม่ตรงกับผลที่แก้ไขได้อัตโนมัติ บัญชียังถูกกักไว้ ต้องตรวจสอบตามคู่มือ" };
    }
    return { status: "ERROR", message: genericAccountError };
  }
}

export type FirstActivationReconcileActionResult = { status: "SUCCESS" } | { status: "ERROR"; message: string };

function bangkokTime(value: Date): string {
  // Rounded up: a retry at the printed minute must not be refused again.
  const minute = new Date(Math.ceil(value.getTime() / 60_000) * 60_000);
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Bangkok" }).format(minute);
}

/** Platform ADMIN: releases one stuck first activation (ADR-0044). */
export async function reconcileFirstActivationAction(userId: string): Promise<FirstActivationReconcileActionResult> {
  try {
    const actor = await getProtectedApplicationActor();
    await reconcileFirstActivation(actor, { userId });
    revalidatePath("/app/admin/recovery");
    return { status: "SUCCESS" };
  } catch (error: unknown) {
    if (error instanceof FirstActivationNotSettledError) {
      return { status: "ERROR", message: `เพิ่งมีการตั้งรหัสผ่าน กรุณาลองอีกครั้งหลังเวลา ${bangkokTime(error.retryAt)} น.` };
    }
    if (error instanceof FirstActivationUnresolvedError) {
      return { status: "ERROR", message: "สถานะบัญชีกับผู้ให้บริการยืนยันตัวตนไม่ตรงกับผลที่แก้ไขได้อัตโนมัติ บัญชียังเปิดใช้งานไม่ได้ ต้องตรวจสอบตามคู่มือ" };
    }
    if (error instanceof InfrastructureError) {
      return { status: "ERROR", message: "ยังยืนยันสถานะกับผู้ให้บริการยืนยันตัวตนไม่ได้ บัญชียังเปิดใช้งานไม่ได้ กรุณาลองอีกครั้งภายหลัง" };
    }
    if (error instanceof ConflictError || error instanceof NotFoundError) {
      return { status: "ERROR", message: "สถานะบัญชีเปลี่ยนไปแล้ว กรุณาโหลดหน้าใหม่เพื่อดูรายการล่าสุด" };
    }
    return { status: "ERROR", message: genericAccountError };
  }
}

export type MediatedPasswordResetHospitalSearchActionResult = ServerSearchPageResult<MediatedPasswordResetHospitalOption>;

/** Platform ADMIN: at most ten ACTIVE Hospitals by name or code, to record a caregiver reset against. */
export async function searchMediatedPasswordResetHospitalsAction(value: string): Promise<MediatedPasswordResetHospitalSearchActionResult> {
  try {
    const actor = await getProtectedApplicationActor();
    const items = await searchMediatedPasswordResetHospitals(actor, { value });
    return { status: "OK", items, page: 1, totalPages: 1, hasPreviousPage: false, hasNextPage: false };
  } catch (error: unknown) {
    if (error instanceof ApplicationError && error.code === "VALIDATION") {
      return { status: "ERROR", message: "กรุณาพิมพ์ชื่อโรงพยาบาล (ไม่เกิน 100 ตัวอักษร)" };
    }
    return { status: "ERROR", message: "ไม่สามารถค้นหาโรงพยาบาลได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง" };
  }
}
