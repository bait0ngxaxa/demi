"use server";

import { revalidatePath } from "next/cache";
import type { z } from "zod";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { toNeedsConfirmationState } from "@/shared/errors/application-error";
import type { InvalidInputRefusal } from "@/shared/forms/field-errors";
import { toInvalidFormRefusal } from "@/shared/forms/invalid-form-refusal";
import {
  addRoundPlanItem, removeRoundPlanItem, markCustomItemDone, unmarkCustomItemDone, addProgramRound,
  addRoundPlanItemSchema, changeRoundPlanItemSchema, customItemDoneSchema, addProgramRoundSchema,
} from "../services/round-plan-write-service";

import { recordRoundAchieveScore } from "../services/round-achieve-score-service";
import {
  ROUND_VITALS_VISIBLE_FIELDS,
  roundAchieveScoreRequestSchema,
  roundCompletionRequestSchema,
  roundProfileRequestSchema,
  roundReviewRequestSchema,
  roundStepSkipRequestSchema,
  roundStepUnskipRequestSchema,
  roundVitalsRequestSchema,
  type RoundVitalsVisibleField,
} from "../schemas/round-schemas";
import {
  completePatientProgramRound,
  recordPatientProgramRoundProfile,
  recordPatientProgramRoundReview,
  recordPatientProgramRoundVitals,
  skipPatientProgramRoundStep,
  unskipPatientProgramRoundStep,
  type PatientProgramRoundWriteResult,
} from "../services/round-service";

import type { PatientProgramRoundActionState } from "./action-state";
import {
  buildAchieveScoreInput,
  buildCompletionInput,
  buildProfileInput,
  buildReviewInput,
  buildStepSkipInput,
  buildStepUnskipInput,
  buildVitalsInput,
  mapPatientProgramRoundError,
} from "./server-action-helpers";

function revalidateRoundPaths(relationshipId: string, programId: string): void {
  revalidatePath(`/app/patients/${relationshipId}/programs/${programId}`);
  revalidatePath(`/app/patients/${relationshipId}/programs/${programId}/rounds`, "layout");
  revalidatePath(`/app/personal/care/${relationshipId}/programs/${programId}`, "layout");
  revalidatePath("/app/personal/care");
  revalidatePath("/app/personal");
}

async function runRoundAction(
  input: unknown,
  schema: z.ZodType,
  /** One fixed sentence, or the answer that names each wrong field. */
  invalid: string | ((error: z.ZodError) => InvalidInputRefusal<RoundVitalsVisibleField>),
  write: (actor: ActorContext, input: unknown) => Promise<PatientProgramRoundWriteResult>,
): Promise<PatientProgramRoundActionState> {
  const parsed = schema.safeParse(input);

  if (!parsed.success) {
    return {
      status: "ERROR",
      ...(typeof invalid === "string" ? { code: "INVALID_INPUT", message: invalid } : invalid(parsed.error)),
    };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await write(actor, input);
    revalidateRoundPaths(result.patientHospitalRelationshipId, result.patientProgramId);

    return {
      status: "SUCCESS",
      result: {
        operation: result.operation,
        patientProgramId: result.patientProgramId,
        patientHospitalRelationshipId: result.patientHospitalRelationshipId,
        roundNumber: result.roundNumber,
        ...(result.done !== undefined ? { done: result.done, skipped: result.skipped, notDone: result.notDone } : {}),
      },
    };
  } catch (error: unknown) {
    return toNeedsConfirmationState(error) ?? { status: "ERROR", ...mapPatientProgramRoundError(error) };
  }
}

export async function recordPatientProgramRoundVitalsAction(
  _previousState: PatientProgramRoundActionState,
  formData: FormData,
): Promise<PatientProgramRoundActionState> {
  return runRoundAction(
    buildVitalsInput(formData),
    roundVitalsRequestSchema,
    (error) => toInvalidFormRefusal("patient-program-rounds.record-vitals", error, ROUND_VITALS_VISIBLE_FIELDS),
    recordPatientProgramRoundVitals,
  );
}

export async function recordPatientProgramRoundProfileAction(
  _previousState: PatientProgramRoundActionState,
  formData: FormData,
): Promise<PatientProgramRoundActionState> {
  return runRoundAction(
    buildProfileInput(formData),
    roundProfileRequestSchema,
    "กรุณากรอกชื่อที่อยากให้เรียก (ไม่เกิน 100 ตัวอักษร)",
    recordPatientProgramRoundProfile,
  );
}

export async function recordPatientProgramRoundReviewAction(
  _previousState: PatientProgramRoundActionState,
  formData: FormData,
): Promise<PatientProgramRoundActionState> {
  return runRoundAction(
    buildReviewInput(formData),
    roundReviewRequestSchema,
    "ไม่สามารถบันทึกการทบทวนได้ กรุณาลองใหม่อีกครั้ง",
    recordPatientProgramRoundReview,
  );
}

export async function skipPatientProgramRoundStepAction(
  _previousState: PatientProgramRoundActionState,
  formData: FormData,
): Promise<PatientProgramRoundActionState> {
  return runRoundAction(
    buildStepSkipInput(formData),
    roundStepSkipRequestSchema,
    "กรุณาเลือกเหตุผลที่ข้าม และระบุรายละเอียดเมื่อเลือก “อื่น ๆ” (ไม่เกิน 500 ตัวอักษร)",
    skipPatientProgramRoundStep,
  );
}

export async function unskipPatientProgramRoundStepAction(
  _previousState: PatientProgramRoundActionState,
  formData: FormData,
): Promise<PatientProgramRoundActionState> {
  return runRoundAction(
    buildStepUnskipInput(formData),
    roundStepUnskipRequestSchema,
    "ไม่สามารถยกเลิกการข้ามได้ กรุณาลองใหม่อีกครั้ง",
    unskipPatientProgramRoundStep,
  );
}

export async function completePatientProgramRoundAction(
  _previousState: PatientProgramRoundActionState,
  formData: FormData,
): Promise<PatientProgramRoundActionState> {
  return runRoundAction(
    buildCompletionInput(formData),
    roundCompletionRequestSchema,
    "ไม่สามารถจบบริการครั้งนี้ได้ กรุณาลองใหม่อีกครั้ง",
    completePatientProgramRound,
  );
}

export async function addRoundPlanItemAction(_previous: PatientProgramRoundActionState, formData: FormData): Promise<PatientProgramRoundActionState> {
  return runRoundAction({ patientProgramId: formData.get("patientProgramId"), roundNumber: Number(formData.get("roundNumber")), submissionNonce: formData.get("submissionNonce"), stepCode: formData.get("stepCode"), ...(formData.get("stepCode") === "CUSTOM" ? { customTitle: formData.get("customTitle") } : {}) }, addRoundPlanItemSchema, "กรุณาเลือกรายการ หรือระบุชื่อไม่เกิน 120 ตัวอักษร", addRoundPlanItem);
}

export async function removeRoundPlanItemAction(_previous: PatientProgramRoundActionState, formData: FormData): Promise<PatientProgramRoundActionState> {
  return runRoundAction({ patientProgramId: formData.get("patientProgramId"), roundNumber: Number(formData.get("roundNumber")), submissionNonce: formData.get("submissionNonce"), planItemId: formData.get("planItemId") }, changeRoundPlanItemSchema, "ไม่สามารถตัดรายการนี้ออกได้", removeRoundPlanItem);
}

export async function markCustomItemDoneAction(_previous: PatientProgramRoundActionState, formData: FormData): Promise<PatientProgramRoundActionState> {
  return runRoundAction({ patientProgramId: formData.get("patientProgramId"), roundNumber: Number(formData.get("roundNumber")), submissionNonce: formData.get("submissionNonce"), planItemId: formData.get("planItemId"), note: formData.get("note") ?? "" }, customItemDoneSchema, "หมายเหตุต้องไม่เกิน 500 ตัวอักษร", markCustomItemDone);
}

export async function unmarkCustomItemDoneAction(_previous: PatientProgramRoundActionState, formData: FormData): Promise<PatientProgramRoundActionState> {
  return runRoundAction({ patientProgramId: formData.get("patientProgramId"), roundNumber: Number(formData.get("roundNumber")), submissionNonce: formData.get("submissionNonce"), planItemId: formData.get("planItemId") }, changeRoundPlanItemSchema, "ไม่สามารถยกเลิกการทำรายการนี้ได้", unmarkCustomItemDone);
}

export async function addProgramRoundAction(_previous: PatientProgramRoundActionState, formData: FormData): Promise<PatientProgramRoundActionState> {
  return runRoundAction({ patientProgramId: formData.get("patientProgramId"), submissionNonce: formData.get("submissionNonce") }, addProgramRoundSchema, "ไม่สามารถเพิ่มครั้งบริการได้", addProgramRound);
}

export async function recordRoundAchieveScoreAction(
  _previousState: PatientProgramRoundActionState,
  formData: FormData,
): Promise<PatientProgramRoundActionState> {
  return runRoundAction(
    buildAchieveScoreInput(formData),
    roundAchieveScoreRequestSchema,
    "กรุณากรอก Achieve score เป็นร้อยละ 0–100 ทศนิยมไม่เกิน 1 ตำแหน่ง หรือเว้นว่างเพื่อล้างค่า",
    recordRoundAchieveScore,
  );
}
