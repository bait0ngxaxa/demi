"use server";

import { revalidatePath } from "next/cache";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { toNeedsConfirmationState } from "@/shared/errors/application-error";
import { toInvalidFormRefusal } from "@/shared/forms/invalid-form-refusal";

import {
  FOLLOWUP_VISIBLE_FIELDS,
  followupCreateRequestSchema,
  followupProgramCreateRequestSchema,
} from "../schemas/followup-schemas";
import { createFollowup, createFollowupForProgram } from "../services/followup-service";

import type { FollowupActionState } from "./action-state";
import {
  buildProgramSubmissionInput,
  buildSubmissionInput,
  mapFollowupError,
} from "./server-action-helpers";

function revalidateFollowupPaths(
  relationshipId: string,
  followupId: string,
  patientProgramId?: string | null,
): void {
  revalidatePath(`/app/patients/${relationshipId}`);
  revalidatePath(`/app/patients/${relationshipId}/followups`);
  revalidatePath(`/app/patients/${relationshipId}/followups/${followupId}`);

  if (patientProgramId) {
    const programPath = `/app/patients/${relationshipId}/programs/${patientProgramId}`;
    revalidatePath(programPath);
    revalidatePath(`${programPath}/followups`);
    revalidatePath(`${programPath}/followups/${followupId}`);
  }
}

export async function createFollowupAction(
  _previousState: FollowupActionState,
  formData: FormData,
): Promise<FollowupActionState> {
  const rawInput = buildSubmissionInput(formData);
  const parsed = followupCreateRequestSchema.safeParse(rawInput);

  if (!parsed.success) {
    return { status: "ERROR", ...toInvalidFormRefusal("followups.create", parsed.error, FOLLOWUP_VISIBLE_FIELDS) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await createFollowup(actor, parsed.data);
    revalidateFollowupPaths(result.patientHospitalRelationshipId, result.followupId);

    return {
      status: "SUCCESS",
      result: {
        followupId: result.followupId,
        patientHospitalRelationshipId: result.patientHospitalRelationshipId,
        roundNumber: result.roundNumber,
      },
    };
  } catch (error: unknown) {
    return toNeedsConfirmationState(error) ?? { status: "ERROR", ...mapFollowupError(error) };
  }
}

export async function createFollowupForProgramAction(
  _previousState: FollowupActionState,
  formData: FormData,
): Promise<FollowupActionState> {
  const rawInput = buildProgramSubmissionInput(formData);
  const parsed = followupProgramCreateRequestSchema.safeParse(rawInput);

  if (!parsed.success) {
    return { status: "ERROR", ...toInvalidFormRefusal("followups.create-for-program", parsed.error, FOLLOWUP_VISIBLE_FIELDS) };
  }

  try {
    const actor = await getProtectedApplicationActor();
    const result = await createFollowupForProgram(actor, parsed.data);
    revalidateFollowupPaths(
      result.patientHospitalRelationshipId,
      result.followupId,
      result.patientProgramId,
    );

    return {
      status: "SUCCESS",
      result: {
        followupId: result.followupId,
        patientHospitalRelationshipId: result.patientHospitalRelationshipId,
        roundNumber: result.roundNumber,
      },
    };
  } catch (error: unknown) {
    return toNeedsConfirmationState(error) ?? { status: "ERROR", ...mapFollowupError(error) };
  }
}
