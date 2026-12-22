"use server";

import { revalidatePath } from "next/cache";

import { getProtectedApplicationActor } from "../services/application-access-service";
import {
  AccountSessionChangedError,
  listMyAccountSessions,
  revokeAllOtherMyAccountSessions,
  revokeMyAccountSession,
  type AccountSessionPage,
  type RevokeAccountSessionResult,
  type RevokeOtherAccountSessionsResult,
} from "../services/account-session-management-service";
import type {
  AccountSessionActionResult,
  ListAccountSessionsInput,
  RevokeAccountSessionInput,
  RevokeOtherAccountSessionsInput,
} from "./account-session-action-state";
import { ForbiddenError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";

const DEVICES_PATH = "/app/settings/devices";

function failure(error: unknown): AccountSessionActionResult<never> {
  if (error instanceof UnauthenticatedError) return { status: "ERROR", code: "UNAUTHENTICATED" };
  if (error instanceof ForbiddenError) return { status: "ERROR", code: "FORBIDDEN" };
  if (error instanceof AccountSessionChangedError) {
    revalidatePath(DEVICES_PATH);
    return { status: "ERROR", code: "SESSION_CHANGED" };
  }
  if (error instanceof ValidationError) return { status: "ERROR", code: "INVALID_INPUT" };
  return { status: "ERROR", code: "UNAVAILABLE" };
}

/**
 * Every action resolves the actor freshly; the account and current session come only from verified evidence.
 * A settled revocation revalidates the device page, so its response carries the authoritative first page. So does a
 * request from another current session than the one on screen: the page and the shell around it belong to the earlier one.
 */
export async function listMyAccountSessionsAction(
  input: ListAccountSessionsInput = {},
): Promise<AccountSessionActionResult<AccountSessionPage>> {
  try {
    const actor = await getProtectedApplicationActor();
    const data = await listMyAccountSessions(actor, input);
    const current = data.sessions.find(({ isCurrent }) => isCurrent);
    if (current && input.expectedCurrentSessionId && current.id !== input.expectedCurrentSessionId) revalidatePath(DEVICES_PATH);
    return { status: "SUCCESS", data };
  } catch (error: unknown) {
    return failure(error);
  }
}

export async function revokeMyAccountSessionAction(
  input: RevokeAccountSessionInput,
): Promise<AccountSessionActionResult<RevokeAccountSessionResult>> {
  try {
    const actor = await getProtectedApplicationActor();
    const data = await revokeMyAccountSession(actor, input);
    revalidatePath(DEVICES_PATH);
    return { status: "SUCCESS", data };
  } catch (error: unknown) {
    return failure(error);
  }
}

export async function revokeAllOtherMyAccountSessionsAction(
  input: RevokeOtherAccountSessionsInput,
): Promise<AccountSessionActionResult<RevokeOtherAccountSessionsResult>> {
  try {
    const actor = await getProtectedApplicationActor();
    const data = await revokeAllOtherMyAccountSessions(actor, input);
    revalidatePath(DEVICES_PATH);
    return { status: "SUCCESS", data };
  } catch (error: unknown) {
    return failure(error);
  }
}
