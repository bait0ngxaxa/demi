"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";

import { createApplicationCredentialUrlBuilder } from "@/lib/env/server";
import { isPasswordPolicyIssueCode, PasswordPolicyRejectedError } from "@/modules/auth/domain/password-policy";
import { passwordIssueMessage, passwordPolicyMessage } from "@/modules/auth/domain/password-policy-copy";
import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { ApplicationError, isKnownRefusal } from "@/shared/errors/application-error";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";
import type { InvalidInputRefusal } from "@/shared/forms/field-errors";
import { toInvalidFormRefusal } from "@/shared/forms/invalid-form-refusal";
import {
  getRequestLegalChannel,
  legalAcceptanceRequiredError,
  mapLegalVersionError,
  readConsentsFromForm,
  readLegalAcceptanceFromForm,
} from "@/modules/legal/transport/legal-request";

import {
  patientActivationCompletionSchema,
  patientActivationLookupSchema,
  patientActivationRequestSchema,
  type PatientActivationLookupInput,
} from "../schemas/patient-activation-schemas";
import {
  completePatientActivation,
  getPatientActivationDetails,
  issuePatientActivation,
} from "../services/patient-activation-service";
import { findPatientActivationCandidates } from "../services/patient-activation-query-service";
import type {
  PatientActivationCandidateState,
  PatientActivationCompletionActionState,
  PatientActivationDetailsActionState,
  PatientActivationIssueActionState,
  PatientActivationIssueResultState,
  PatientActivationLookupActionState,
} from "./action-state";

function getString(formData: FormData, field: string): string {
  const value = formData.get(field);
  return typeof value === "string" ? value : "";
}

function mapIssueError(error: unknown): {
  code:
    | "INVALID_INPUT"
    | "FORBIDDEN"
    | "CONFLICT"
    | "RECONCILIATION_REQUIRED"
    | "UNAVAILABLE";
  message: string;
} {
  if (error instanceof ApplicationError) {
    if (error.code === "VALIDATION") {
      return { code: "INVALID_INPUT", message: "ไม่สามารถออกลิงก์เปิดใช้งานได้" };
    }

    if (error.code === "UNAUTHENTICATED") {
      return { code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE };
    }

    if (error.code === "FORBIDDEN") {
      return {
        code: "FORBIDDEN",
        message: "บัญชีนี้ไม่มีสิทธิ์ออกลิงก์เปิดใช้งานผู้ป่วยในโรงพยาบาลนี้",
      };
    }

    if (error.code === "CONFLICT" || error.code === "NOT_FOUND") {
      return {
        code: "CONFLICT",
        message: "ไม่สามารถออกลิงก์เปิดใช้งานให้ผู้ป่วยรายนี้ได้ กรุณาตรวจสอบสถานะแล้วลองใหม่",
      };
    }

    if (
      "requiresReconciliation" in error &&
      error.requiresReconciliation === true
    ) {
      return {
        code: "RECONCILIATION_REQUIRED",
        message: "บัญชีนี้ต้องได้รับการตรวจสอบก่อนออกลิงก์ใหม่",
      };
    }
  }

  return {
    code: "UNAVAILABLE",
    message: "ระบบไม่พร้อมออกลิงก์เปิดใช้งานในขณะนี้ กรุณาลองใหม่อีกครั้ง",
  };
}

function getLookupAmbiguityMessage(
  lookupType: PatientActivationLookupInput["lookupType"],
): string {
  if (lookupType === "NAME") {
    return "พบผู้ป่วยหลายรายการ กรุณาระบุชื่อให้ละเอียดขึ้น";
  }

  if (lookupType === "HOSPITAL_NUMBER") {
    return "พบข้อมูลผู้ป่วยหลายรายการสำหรับ HN นี้ กรุณาตรวจสอบข้อมูลหรือติดต่อแอดมินโรงพยาบาล";
  }

  return "พบข้อมูลผู้ป่วยหลายรายการที่ต้องตรวจสอบ กรุณาติดต่อแอดมินโรงพยาบาล";
}

/** The form has one input, so its reason is the message itself. */
function toInvalidLookupRefusal(error: z.ZodError): InvalidInputRefusal<"value"> {
  const refusal = toInvalidFormRefusal("patient-activation.lookup", error, ["value"]);

  return { code: "INVALID_INPUT", message: refusal.fieldErrors?.value ?? refusal.message };
}

function mapLookupError(
  error: unknown,
  lookupType: PatientActivationLookupInput["lookupType"],
): {
  code: "INVALID_INPUT" | "FORBIDDEN" | "TOO_MANY_RESULTS" | "UNAVAILABLE";
  message: string;
} {
  if (error instanceof ApplicationError) {
    if (error.code === "VALIDATION") {
      return {
        code: "INVALID_INPUT",
        message: "กรุณาตรวจสอบข้อมูลค้นหาให้ถูกต้อง",
      };
    }

    if (error.code === "UNAUTHENTICATED") {
      return { code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE };
    }

    if (error.code === "FORBIDDEN") {
      return {
        code: "FORBIDDEN",
        message: "บัญชีนี้ไม่มีสิทธิ์ค้นหาผู้ป่วยเพื่อเปิดใช้งานบัญชี",
      };
    }

    if (error.code === "CONFLICT") {
      return {
        code: "TOO_MANY_RESULTS",
        message: getLookupAmbiguityMessage(lookupType),
      };
    }
  }

  return {
    code: "UNAVAILABLE",
    message: "ระบบไม่พร้อมค้นหาผู้ป่วยในขณะนี้ กรุณาลองใหม่อีกครั้ง",
  };
}

function mapCompletionError(error: unknown): {
  code: "INVALID_INPUT" | "CONFLICT" | "UNAVAILABLE";
  message: string;
} {
  if (error instanceof ApplicationError) {
    if (error.code === "VALIDATION") {
      return { code: "INVALID_INPUT", message: "กรุณาตรวจสอบรหัสผ่านให้ถูกต้อง" };
    }

    if (error.code === "CONFLICT" || error.code === "NOT_FOUND") {
      return {
        code: "CONFLICT",
        message: "ลิงก์เปิดใช้งานไม่ถูกต้องหรือหมดอายุ",
      };
    }
  }

  return {
    code: "UNAVAILABLE",
    message: "ระบบยังไม่สามารถเปิดใช้งานบัญชีได้ กรุณาลองใหม่หรือติดต่อโรงพยาบาล",
  };
}

function toIssueResultState(
  result: Awaited<ReturnType<typeof issuePatientActivation>>,
  activationUrl: string | null,
): PatientActivationIssueResultState {
  return {
    outcome: result.outcome,
    userId: result.userId,
    patientProfileId: result.patientProfileId,
    hospitalId: result.hospitalId,
    activationToken: result.activationToken,
    activationUrl,
    activationExpiresAt: result.activationExpiresAt?.toISOString() ?? null,
  };
}

function toCandidateState(
  candidate: Awaited<ReturnType<typeof findPatientActivationCandidates>>[number],
): PatientActivationCandidateState {
  return {
    ...candidate,
    activationExpiresAt: candidate.activationExpiresAt?.toISOString() ?? null,
  };
}

export async function findPatientActivationCandidatesAction(
  _previousState: PatientActivationLookupActionState,
  formData: FormData,
): Promise<PatientActivationLookupActionState> {
  const parsed = patientActivationLookupSchema.safeParse({
    targetHospitalId: getString(formData, "targetHospitalId"),
    lookupType: getString(formData, "lookupType"),
    value: getString(formData, "value"),
  });

  if (!parsed.success) {
    return { status: "ERROR", ...toInvalidLookupRefusal(parsed.error) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const candidates = await findPatientActivationCandidates(actor, parsed.data);
    return {
      status: "SUCCESS",
      candidates: candidates.map(toCandidateState),
    };
  } catch (error: unknown) {
    return { status: "ERROR", ...mapLookupError(error, parsed.data.lookupType) };
  }
}

export async function issuePatientActivationAction(
  _previousState: PatientActivationIssueActionState,
  formData: FormData,
): Promise<PatientActivationIssueActionState> {
  const reissueValue = getString(formData, "reissue");
  const parsed = patientActivationRequestSchema.safeParse({
    userId: getString(formData, "userId"),
    targetHospitalId: getString(formData, "targetHospitalId"),
    reissue:
      reissueValue === "true" ? true : reissueValue === "false" ? false : undefined,
  });

  if (!parsed.success) {
    return {
      status: "ERROR",
      code: "INVALID_INPUT",
      message: "ไม่สามารถออกลิงก์เปิดใช้งานได้",
    };
  }

  try {
    const activationUrls = createApplicationCredentialUrlBuilder("/activate/patient");
    const actor = await getProtectedApplicationActor();
    const result = await issuePatientActivation(actor, parsed.data);
    revalidatePath("/app/patients/activation");
    return {
      status: "SUCCESS",
      result: toIssueResultState(
        result,
        result.activationToken ? activationUrls.build(result.activationToken) : null,
      ),
    };
  } catch (error: unknown) {
    return { status: "ERROR", ...mapIssueError(error) };
  }
}

export async function getPatientActivationDetailsAction(
  token: string,
): Promise<PatientActivationDetailsActionState> {
  try {
    const result = await getPatientActivationDetails(token);
    return {
      status: "AVAILABLE",
      displayName: result.displayName,
      hospitalName: result.hospitalName,
      activationExpiresAt: result.activationExpiresAt.toISOString(),
    };
  } catch (error: unknown) {
    if (!isKnownRefusal(error)) {
      reportUnexpectedError("patient-activation.getPatientActivationDetailsAction", error);
      return { status: "UNAVAILABLE" };
    }
    return {
      status: "INVALID",
      message: "ลิงก์เปิดใช้งานไม่ถูกต้องหรือหมดอายุ",
    };
  }
}

async function getCompletionInput(formData: FormData) {
  return {
    password: getString(formData, "password"),
    passwordConfirmation: getString(formData, "passwordConfirmation"),
    acceptLegal: readLegalAcceptanceFromForm(formData),
    consents: readConsentsFromForm(formData),
    channel: await getRequestLegalChannel(),
  };
}

export async function completePatientActivationAction(
  token: string,
  _previousState: PatientActivationCompletionActionState,
  formData: FormData,
): Promise<PatientActivationCompletionActionState> {
  const parsed = patientActivationCompletionSchema.safeParse(await getCompletionInput(formData));

  if (!parsed.success) {
    const fieldErrors: { password?: string; passwordConfirmation?: string; acceptLegal?: string } = {};

    for (const issue of parsed.error.issues) {
      const field = issue.path[0];

      if (field === "password" && !fieldErrors.password) {
        fieldErrors.password = passwordIssueMessage(issue);
      }

      // The same policy issue on the confirmation is already reported on the password.
      if (field === "passwordConfirmation" && !fieldErrors.passwordConfirmation && !isPasswordPolicyIssueCode(issue.message)) {
        fieldErrors.passwordConfirmation = "กรุณายืนยันรหัสผ่านให้ตรงกัน";
      }

      if ((field === "acceptLegal" || field === "consents") && !fieldErrors.acceptLegal) {
        fieldErrors.acceptLegal = legalAcceptanceRequiredError().message;
      }
    }

    return {
      status: "ERROR",
      code: "INVALID_INPUT",
      message: "กรุณาตรวจสอบข้อมูลที่กรอกให้ถูกต้อง",
      fieldErrors,
    };
  }

  try {
    await completePatientActivation(token, parsed.data);
  } catch (error: unknown) {
    const legalError = mapLegalVersionError(error);
    if (legalError?.code === "LEGAL_VERSION_CHANGED") {
      return { status: "ERROR", code: "LEGAL_VERSION_CHANGED", message: legalError.message };
    }
    if (error instanceof PasswordPolicyRejectedError) {
      return {
        status: "ERROR",
        code: "INVALID_INPUT",
        message: "กรุณาตรวจสอบข้อมูลที่กรอกให้ถูกต้อง",
        fieldErrors: { password: passwordPolicyMessage(error.reason) },
      };
    }
    return { status: "ERROR", ...mapCompletionError(error) };
  }

  return { status: "SUCCESS" };
}
