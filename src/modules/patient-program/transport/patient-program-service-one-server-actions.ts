"use server";

import { revalidatePath } from "next/cache";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { roundConflictMessage } from "@/modules/patient-program-rounds/domain/round-conflict-error";
import { ApplicationError } from "@/shared/errors/application-error";
import { PATIENT_SELF_SESSION_EXPIRED_MESSAGE } from "@/modules/patient-self/transport/patient-self-session";

import {
  patientProgramServiceOneConfidenceRequestSchema,
  patientProgramServiceOneArtifactAssociationRequestSchema,
  patientProgramServiceOneDreamCardRequestSchema,
  patientProgramServiceOneFloatingChartRequestSchema,
  patientProgramServiceOneHealthChoiceRequestSchema,
  patientProgramServiceOneMicroHabitRequestSchema,
  patientProgramServiceOneMyChangeRequestSchema,
  patientProgramServiceOnePlanReviewRequestSchema,
  patientProgramServiceOneRoutineRequestSchema,
} from "../schemas/patient-program-service-one-schemas";
import {
  recordPatientProgramServiceOneConfidence,
  recordPatientProgramServiceOneDreamCard,
  recordPatientProgramServiceOneFloatingChart,
  recordPatientProgramServiceOneHealthChoice,
  recordPatientProgramServiceOneMicroHabit,
  recordPatientProgramServiceOneMyChange,
  recordPatientProgramServiceOnePlanReview,
  recordPatientProgramServiceOneRoutine,
  associatePatientProgramServiceOneArtifact,
  type PatientProgramServiceOneArtifactAssociationResult,
  type PatientProgramServiceOneMutationResult,
} from "../services/patient-program-service-one-service";

import type {
  PatientProgramServiceOneActionState,
  PatientProgramServiceOneEvidenceActionState,
} from "./patient-program-service-one-action-state";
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
} from "./service-one-form-input";

function mapServiceOneError(error: unknown): {
  code: "INVALID_INPUT" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "UNAVAILABLE";
  message: string;
} {
  if (error instanceof ApplicationError) {
    if (error.code === "VALIDATION") {
      return {
        code: "INVALID_INPUT",
        message: "กรุณาตรวจสอบข้อมูลกิจกรรม Service 1 ก่อนบันทึกอีกครั้ง",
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
    message: "ระบบไม่พร้อมบันทึกกิจกรรม Service 1 ในขณะนี้ กรุณาลองใหม่อีกครั้ง",
  };
}

function toSuccessState(result: PatientProgramServiceOneMutationResult): PatientProgramServiceOneActionState {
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

function mapServiceOneEvidenceError(error: unknown): {
  code: "INVALID_INPUT" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "UNAVAILABLE";
  message: string;
} {
  if (error instanceof ApplicationError) {
    if (error.code === "VALIDATION") {
      return {
        code: "INVALID_INPUT",
        message: "กรุณาตรวจสอบข้อมูลหลักฐาน Service 1 ก่อนบันทึกอีกครั้ง",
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
    message: "ระบบไม่พร้อมแนบหลักฐาน Service 1 ในขณะนี้ กรุณาลองใหม่อีกครั้ง",
  };
}

function toEvidenceSuccessState(
  result: PatientProgramServiceOneArtifactAssociationResult,
): PatientProgramServiceOneEvidenceActionState {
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

function revalidatePatientProgramServiceOnePaths(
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

export async function recordPatientProgramServiceOneRoutineAction(
  _previousState: PatientProgramServiceOneActionState,
  formData: FormData,
): Promise<PatientProgramServiceOneActionState> {
  const parsed = patientProgramServiceOneRoutineRequestSchema.safeParse(buildRoutineInput(formData));

  if (!parsed.success) {
    return { status: "ERROR", ...mapServiceOneError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramServiceOneRoutine(actor, parsed.data);
    revalidatePatientProgramServiceOnePaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapServiceOneError(error) };
  }
}

export async function recordPatientProgramServiceOneFloatingChartAction(
  _previousState: PatientProgramServiceOneActionState,
  formData: FormData,
): Promise<PatientProgramServiceOneActionState> {
  const parsed = patientProgramServiceOneFloatingChartRequestSchema.safeParse(
    buildFloatingChartInput(formData),
  );

  if (!parsed.success) {
    return { status: "ERROR", ...mapServiceOneError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramServiceOneFloatingChart(actor, parsed.data);
    revalidatePatientProgramServiceOnePaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapServiceOneError(error) };
  }
}

export async function recordPatientProgramServiceOneDreamCardAction(
  _previousState: PatientProgramServiceOneActionState,
  formData: FormData,
): Promise<PatientProgramServiceOneActionState> {
  const parsed = patientProgramServiceOneDreamCardRequestSchema.safeParse(
    buildDreamCardInput(formData),
  );

  if (!parsed.success) {
    return { status: "ERROR", ...mapServiceOneError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramServiceOneDreamCard(actor, parsed.data);
    revalidatePatientProgramServiceOnePaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapServiceOneError(error) };
  }
}

export async function recordPatientProgramServiceOneConfidenceAction(
  _previousState: PatientProgramServiceOneActionState,
  formData: FormData,
): Promise<PatientProgramServiceOneActionState> {
  const parsed = patientProgramServiceOneConfidenceRequestSchema.safeParse(
    buildConfidenceInput(formData),
  );

  if (!parsed.success) {
    return { status: "ERROR", ...mapServiceOneError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramServiceOneConfidence(actor, parsed.data);
    revalidatePatientProgramServiceOnePaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapServiceOneError(error) };
  }
}

export async function recordPatientProgramServiceOneHealthChoiceAction(
  _previousState: PatientProgramServiceOneActionState,
  formData: FormData,
): Promise<PatientProgramServiceOneActionState> {
  const parsed = patientProgramServiceOneHealthChoiceRequestSchema.safeParse(buildHealthChoiceInput(formData));

  if (!parsed.success) {
    return { status: "ERROR", ...mapServiceOneError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramServiceOneHealthChoice(actor, parsed.data);
    revalidatePatientProgramServiceOnePaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapServiceOneError(error) };
  }
}

export async function recordPatientProgramServiceOneMicroHabitAction(
  _previousState: PatientProgramServiceOneActionState,
  formData: FormData,
): Promise<PatientProgramServiceOneActionState> {
  const parsed = patientProgramServiceOneMicroHabitRequestSchema.safeParse(buildMicroHabitInput(formData));

  if (!parsed.success) {
    return { status: "ERROR", ...mapServiceOneError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramServiceOneMicroHabit(actor, parsed.data);
    revalidatePatientProgramServiceOnePaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapServiceOneError(error) };
  }
}

export async function recordPatientProgramServiceOneMyChangeAction(
  _previousState: PatientProgramServiceOneActionState,
  formData: FormData,
): Promise<PatientProgramServiceOneActionState> {
  const parsed = patientProgramServiceOneMyChangeRequestSchema.safeParse(buildMyChangeInput(formData));

  if (!parsed.success) {
    return { status: "ERROR", ...mapServiceOneError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramServiceOneMyChange(actor, parsed.data);
    revalidatePatientProgramServiceOnePaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapServiceOneError(error) };
  }
}

export async function recordPatientProgramServiceOnePlanReviewAction(
  _previousState: PatientProgramServiceOneActionState,
  formData: FormData,
): Promise<PatientProgramServiceOneActionState> {
  const parsed = patientProgramServiceOnePlanReviewRequestSchema.safeParse(buildPlanReviewInput(formData));

  if (!parsed.success) {
    return { status: "ERROR", ...mapServiceOneError(new ApplicationError("VALIDATION", "invalid")) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await recordPatientProgramServiceOnePlanReview(actor, parsed.data);
    revalidatePatientProgramServiceOnePaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    return toSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapServiceOneError(error) };
  }
}

export async function associatePatientProgramServiceOneArtifactAction(
  formData: FormData,
): Promise<PatientProgramServiceOneEvidenceActionState> {
  const parsed = patientProgramServiceOneArtifactAssociationRequestSchema.safeParse(
    buildArtifactAssociationInput(formData),
  );

  if (!parsed.success) {
    return {
      status: "ERROR",
      ...mapServiceOneEvidenceError(new ApplicationError("VALIDATION", "invalid")),
    };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await associatePatientProgramServiceOneArtifact(actor, parsed.data);
    revalidatePatientProgramServiceOnePaths(
      result.patientHospitalRelationshipId,
      result.patientProgramId,
    );
    revalidatePath(
      `/app/patients/${result.patientHospitalRelationshipId}/evidence`,
    );
    return toEvidenceSuccessState(result);
  } catch (error: unknown) {
    return { status: "ERROR", ...mapServiceOneEvidenceError(error) };
  }
}
