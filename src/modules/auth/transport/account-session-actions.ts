"use server";

import { getProtectedApplicationActor } from "../services/application-access-service";
import {
  listMyAccountSessions,
  revokeAllOtherMyAccountSessions,
  revokeMyAccountSession,
  type AccountSessionPage,
  type RevokeAccountSessionResult,
  type RevokeOtherAccountSessionsResult,
} from "../services/account-session-management-service";
import type { AccountSessionActionResult } from "./account-session-action-state";
import { ForbiddenError, UnauthenticatedError, ValidationError } from "@/shared/errors/application-error";

function failure(error: unknown): AccountSessionActionResult<never> {
  if (error instanceof UnauthenticatedError) return { status: "ERROR", code: "UNAUTHENTICATED" };
  if (error instanceof ForbiddenError) return { status: "ERROR", code: "FORBIDDEN" };
  if (error instanceof ValidationError) return { status: "ERROR", code: "INVALID_INPUT" };
  return { status: "ERROR", code: "UNAVAILABLE" };
}

/** Every action resolves the actor freshly; the account and current session come only from verified evidence. */
export async function listMyAccountSessionsAction(
  cursor?: string,
): Promise<AccountSessionActionResult<AccountSessionPage>> {
  try {
    const actor = await getProtectedApplicationActor();
    return { status: "SUCCESS", data: await listMyAccountSessions(actor, { cursor }) };
  } catch (error: unknown) {
    return failure(error);
  }
}

export async function revokeMyAccountSessionAction(
  accountSessionId: string,
): Promise<AccountSessionActionResult<RevokeAccountSessionResult>> {
  try {
    const actor = await getProtectedApplicationActor();
    return { status: "SUCCESS", data: await revokeMyAccountSession(actor, { accountSessionId }) };
  } catch (error: unknown) {
    return failure(error);
  }
}

export async function revokeAllOtherMyAccountSessionsAction(): Promise<
  AccountSessionActionResult<RevokeOtherAccountSessionsResult>
> {
  try {
    const actor = await getProtectedApplicationActor();
    return { status: "SUCCESS", data: await revokeAllOtherMyAccountSessions(actor) };
  } catch (error: unknown) {
    return failure(error);
  }
}
