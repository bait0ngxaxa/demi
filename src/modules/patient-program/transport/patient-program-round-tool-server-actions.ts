"use server";

import { revalidatePath } from "next/cache";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { roundConflictMessage } from "@/modules/patient-program-rounds/domain/round-conflict-error";
import { ApplicationError } from "@/shared/errors/application-error";
import { toInvalidFormRefusal } from "@/shared/forms/invalid-form-refusal";
import { PATIENT_SELF_SESSION_EXPIRED_MESSAGE } from "@/modules/patient-self/transport/patient-self-session";

import {
  DREAM_CARD_VISIBLE_FIELDS,
  MICRO_HABIT_VISIBLE_FIELDS,
  MY_CHANGE_VISIBLE_FIELDS,
  PLAN_REVIEW_VISIBLE_FIELDS,
  patientProgramRoundToolConfidenceRequestSchema,
  patientProgramRoundToolArtifactAssociationRequestSchema,
  patientProgramRoundToolDreamCardRequestSchema,
  patientProgramRoundToolFloatingChartRequestSchema,
  patientProgramRoundToolHealthChoiceRequestSchema,
  patientProgramRoundToolMicroHabitRequestSchema,
  patientProgramRoundToolMyChangeRequestSchema,
  patientProgramRoundToolPlanReviewRequestSchema,
  patientProgramRoundToolRoutineRequestSchema,
} from "../schemas/patient-program-round-tool-schemas";
import {
  recordPatientProgramRoundToolConfidence,
  recordPatientProgramRoundToolDreamCard,
  recordPatientProgramRoundToolFloatingChart,
  recordPatientProgramRoundToolHealthChoice,
  recordPatientProgramRoundToolMicroHabit,
  recordPatientProgramRoundToolMyChange,
  recordPatientProgramRoundToolPlanReview,
  recordPatientProgramRoundToolRoutine,
  associatePatientProgramRoundToolArtifact,
  type PatientProgramRoundToolArtifactAssociationResult,
  type PatientProgramRoundToolMutationResult,
} from "../services/patient-program-round-tool-service";

import type {
  PatientProgramRoundToolActionState,
  PatientProgramRoundToolEvidenceActionState,
} from "./patient-program-round-tool-action-state";
import {
  buildArtifactAssociationInput,
  buildConfidenceInput,
  buildDreamCardInput,
  buildFloatingChartInput,
  buildHealthChoiceInput,
  buildMicroHabitInput,
  buildMyChangeInput,
  buildPlanReviewInput,
  buildRoutineInput,
} from "./round-tool-form-input";

function mapRoundToolError(error: unknown): {
  code: "INVALID_INPUT" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "UNAVAILABLE";
  message: string;
} {
  if (error instanceof ApplicationError) {
    if (error.code === "VALIDATION") {
      return {
        code: "INVALID_INPUT",
        message: "กรุณาตรวจสอบข้อมูลเครื่องมือรายครั้งก่อนบันทึกอีกครั้ง",
      };
    }

    if (error.code === "UNAUTHENTICATED") {
      return { code: "FORBIDDEN", message: PATIENT_SELF_SESSION_EXPIRED_MESSAGE };
    }

    if (error.code === "FORBIDDEN") {
      return {
        code: "FORBIDDEN",
        message: "บัญชีนี้ไม่มีสิทธิ์บันทึกกิจกรรมของโปรแกรมผู้ป่วยรายนี้",
      };
    }

    if (error.code === "NOT_FOUND") {
      return {
        code: "NOT_FOUND",
        message: "ไม่พบโปรแกรมในขอบเขตที่บัญชีนี้เข้าถึงได้",
      };
    }

    if (error.code === "CONFLICT") {
      return {
        code: "CONFLICT",
        message:
          roundConflictMessage(error) ??
          "กิจกรรมถูกบันทึกแล้ว หรือโปรแกรมถูกเปลี่ยนสถานะ กรุณาโหลดข้อมูลล่าสุด",
      };
    }
  }

  return {
    code: "UNAVAILABLE",
    message: "ระบบไม่พร้อมบันทึกเครื่องมือรายครั้งในขณะนี้ กรุณาลองใหม่อีกครั้ง",
  };
}

function toSuccessState(result: PatientProgramRoundToolMutationResult): PatientProgramRoundToolActionState {
  return {
    status: "SUCCESS",
    result: {
      activity: result.activity,
      operation: result.operation,
      patientProgramId: result.patientProgramId,
      patientHospitalRelationshipId: result.patientHospitalRelationshipId,
      recordedAt: result.recordedAt.toISOString(),
    },
  };
}

function mapRoundToolEvidenceError(error: unknown): {
  code: "INVALID_INPUT" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "UNAVAILABLE";
  message: string;
} {
  if (error instanceof ApplicationError) {
    if (error.code === "VALIDATION") {
      return {
        code: "INVALID_INPUT",
        message: "กรุณาตรวจสอบข้อมูลหลักฐานก่อนบันทึกอีกครั้ง",
      };
    }

    if (error.code === "UNAUTHENTICATED") {
      return { code: "FORBIDDEN", message: PATIENT_SELF_SESSION_EXPIRED_MESSAGE };
    }

    if (error.code === "FORBIDDEN") {
      return {
        code: "FORBIDDEN",
        message: "บัญชีนี้ไม่มีสิทธิ์แนบหลักฐานกับโปรแกรมผู้ป่วยรายนี้",
      };
    }

    if (error.code === "NOT_FOUND") {
      return {
        code: "NOT_FOUND",
        message: "ไม่พบกิจกรรมหรือหลักฐานในขอบเขตที่บัญชีนี้เข้าถึงได้",
      };
    }

    if (error.code === "CONFLICT") {
      return {
        code: "CONFLICT",
        message:
          roundConflictMessage(error) ??
          "หลักฐานถูกแนบแล้ว หรือโปรแกรมถูกเปลี่ยนสถานะ กรุณาโหลดข้อมูลล่าสุด",
      };
    }
  }

  return {
    code: "UNAVAILABLE",
    message: "ระบบไม่พร้อมแนบหลักฐานในขณะนี้ กรุณาลองใหม่อีกครั้ง",
  };
}

function toEvidenceSuccessState(
  result: PatientProgramRoundToolArtifactAssociationResult,
): PatientProgramRoundToolEvidenceActionState {
  return {
    status: "SUCCESS",
    result: {
      activity: result.activity,
      operation: result.operation,
      patientProgramId: result.patientProgramId,
      patientHospitalRelationshipId: result.patientHospitalRelationshipId,
      artifactId: result.artifactId,
      associatedAt: result.associatedAt.toISOString(),
    },
  };
}

function revalidatePatientProgramRoundToolPaths(
  relationshipId: string,
  programId: string,
): void {
  revalidatePath(`/app/patients/${relationshipId}`);
  revalidatePath(`/app/patients/${relationshipId}/programs`);
  revalidatePath(`/app/patients/${relationshipId}/programs/${programId}`);
  revalidatePath(`/app/patients/${relationshipId}/programs/${programId}/rounds`, "layout");
  revalidatePath(`/app/personal/care/${relationshipId}/programs/${programId}`, "layout");
  revalidatePath("/app/personal/care");
  revalidatePath("/app/personal");
}

export async function recordPatientProgramRoundToolRoutineAction(
  _previousState: PatientProgramRoundToolActionState,
  formData: FormData,
): Promise<PatientProgramRoundToolActionState> {
  const parsed = patientProgramRoundToolRoutineRequestSchema.safeParse(buildRoutineInput(formData));

  if (!parsed.success) {
    return { status: "ERROR", ...mapRoundToolError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramRoundToolRoutine(actor, parsed.data);
    revalidatePatientProgramRoundToolPaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapRoundToolError(error) };
  }
}

export async function recordPatientProgramRoundToolFloatingChartAction(
  _previousState: PatientProgramRoundToolActionState,
  formData: FormData,
): Promise<PatientProgramRoundToolActionState> {
  const parsed = patientProgramRoundToolFloatingChartRequestSchema.safeParse(
    buildFloatingChartInput(formData),
  );

  if (!parsed.success) {
    return { status: "ERROR", ...mapRoundToolError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramRoundToolFloatingChart(actor, parsed.data);
    revalidatePatientProgramRoundToolPaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapRoundToolError(error) };
  }
}

export async function recordPatientProgramRoundToolDreamCardAction(
  _previousState: PatientProgramRoundToolActionState,
  formData: FormData,
): Promise<PatientProgramRoundToolActionState> {
  const parsed = patientProgramRoundToolDreamCardRequestSchema.safeParse(
    buildDreamCardInput(formData),
  );

  if (!parsed.success) {
    return { status: "ERROR", ...toInvalidFormRefusal("patient-program.round-tool.dream-card", parsed.error, DREAM_CARD_VISIBLE_FIELDS) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramRoundToolDreamCard(actor, parsed.data);
    revalidatePatientProgramRoundToolPaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapRoundToolError(error) };
  }
}

export async function recordPatientProgramRoundToolConfidenceAction(
  _previousState: PatientProgramRoundToolActionState,
  formData: FormData,
): Promise<PatientProgramRoundToolActionState> {
  const parsed = patientProgramRoundToolConfidenceRequestSchema.safeParse(
    buildConfidenceInput(formData),
  );

  if (!parsed.success) {
    return { status: "ERROR", ...mapRoundToolError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramRoundToolConfidence(actor, parsed.data);
    revalidatePatientProgramRoundToolPaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapRoundToolError(error) };
  }
}

export async function recordPatientProgramRoundToolHealthChoiceAction(
  _previousState: PatientProgramRoundToolActionState,
  formData: FormData,
): Promise<PatientProgramRoundToolActionState> {
  const parsed = patientProgramRoundToolHealthChoiceRequestSchema.safeParse(buildHealthChoiceInput(formData));

  if (!parsed.success) {
    return { status: "ERROR", ...mapRoundToolError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramRoundToolHealthChoice(actor, parsed.data);
    revalidatePatientProgramRoundToolPaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapRoundToolError(error) };
  }
}

export async function recordPatientProgramRoundToolMicroHabitAction(
  _previousState: PatientProgramRoundToolActionState,
  formData: FormData,
): Promise<PatientProgramRoundToolActionState> {
  const parsed = patientProgramRoundToolMicroHabitRequestSchema.safeParse(buildMicroHabitInput(formData));

  if (!parsed.success) {
    return { status: "ERROR", ...toInvalidFormRefusal("patient-program.round-tool.micro-habit", parsed.error, MICRO_HABIT_VISIBLE_FIELDS) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramRoundToolMicroHabit(actor, parsed.data);
    revalidatePatientProgramRoundToolPaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapRoundToolError(error) };
  }
}

export async function recordPatientProgramRoundToolMyChangeAction(
  _previousState: PatientProgramRoundToolActionState,
  formData: FormData,
): Promise<PatientProgramRoundToolActionState> {
  const parsed = patientProgramRoundToolMyChangeRequestSchema.safeParse(buildMyChangeInput(formData));

  if (!parsed.success) {
    return { status: "ERROR", ...toInvalidFormRefusal("patient-program.round-tool.my-change", parsed.error, MY_CHANGE_VISIBLE_FIELDS) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramRoundToolMyChange(actor, parsed.data);
    revalidatePatientProgramRoundToolPaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapRoundToolError(error) };
  }
}

export async function recordPatientProgramRoundToolPlanReviewAction(
  _previousState: PatientProgramRoundToolActionState,
  formData: FormData,
): Promise<PatientProgramRoundToolActionState> {
  const parsed = patientProgramRoundToolPlanReviewRequestSchema.safeParse(buildPlanReviewInput(formData));

  if (!parsed.success) {
    return { status: "ERROR", ...toInvalidFormRefusal("patient-program.round-tool.plan-review", parsed.error, PLAN_REVIEW_VISIBLE_FIELDS) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramRoundToolPlanReview(actor, parsed.data);
    revalidatePatientProgramRoundToolPaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapRoundToolError(error) };
  }
}

export async function associatePatientProgramRoundToolArtifactAction(
  formData: FormData,
): Promise<PatientProgramRoundToolEvidenceActionState> {
  const parsed = patientProgramRoundToolArtifactAssociationRequestSchema.safeParse(
    buildArtifactAssociationInput(formData),
  );

  if (!parsed.success) {
    return {
      status: "ERROR",
      ...mapRoundToolEvidenceError(new ApplicationError("VALIDATION", "invalid")),
    };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await associatePatientProgramRoundToolArtifact(actor, parsed.data);
    revalidatePatientProgramRoundToolPaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    revalidatePath(
      `/app/patients/${result.patientHospitalRelationshipId}/evidence`,
    );
    return toEvidenceSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapRoundToolEvidenceError(error) };
  }
}
