import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { headers } from "next/headers";

import { getServerSupabaseClient } from "@/lib/auth/supabase-server";
import { hashAccountSessionId, type AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import { authorizeAccountSession } from "@/modules/auth/services/account-session-registry";
import { settledPasswordChangeWhere } from "@/modules/auth/services/credential-recovery-state";
import { parseSessionClaims, passwordAuthenticatedAtFromClaims } from "@/modules/auth/services/session-claims";
import { getLineLoginEnv } from "@/lib/env/server";
import { getPrisma } from "@/lib/db/prisma";
import { ForbiddenError, UnauthenticatedError } from "@/shared/errors/application-error";

export type CurrentLineSession = {
  userId: string;
  sessionHash: string;
  /** DEMI account-session digest (ADR-0040) for in-transaction revocation rechecks. Never leaves the server. */
  accountSessionHash?: AccountSessionHash;
  /** Time of the session's password sign-in from the verified JWT; null or absent when unknown. */
  passwordAuthenticatedAt?: Date | null;
};

export function hashLineSessionId(sessionId: string): string {
  const { DEMI_APP_SIGNING_SECRET } = getLineLoginEnv();
  return createHmac("sha256", DEMI_APP_SIGNING_SECRET)
    .update(`DEMI_LINE_SESSION_V1:${sessionId}`)
    .digest("hex");
}

/**
 * Opaque browser-handoff scope for one exact DEMI User and session. It only
 * lets the client discard another session's Recovery handoff; it grants nothing.
 */
export function lineRecoveryHandoffScope(session: CurrentLineSession): string {
  const { DEMI_APP_SIGNING_SECRET } = getLineLoginEnv();
  return createHmac("sha256", DEMI_APP_SIGNING_SECRET)
    .update(`DEMI_LINE_RECOVERY_HANDOFF_V1:${session.userId}:${session.sessionHash}`)
    .digest("hex");
}

export function timingSafeHashMatch(leftHex: string, rightHex: string): boolean {
  if (!/^[a-f0-9]{64}$/u.test(leftHex) || !/^[a-f0-9]{64}$/u.test(rightHex)) return false;
  return timingSafeEqual(Buffer.from(leftHex, "hex"), Buffer.from(rightHex, "hex"));
}

export async function getCurrentLineSession(): Promise<CurrentLineSession> {
  const client = await getServerSupabaseClient();
  // ADR-0040: one bearer for every piece of evidence. getSession is transport only (it may refresh as getClaims()
  // did); the claims and the provider user are then both verified for exactly this JWT.
  const captured = await client.auth.getSession();
  const jwt = captured.data.session?.access_token;
  if (captured.error || !jwt) throw new UnauthenticatedError();
  const claimsResult = await client.auth.getClaims(jwt);
  if (claimsResult.error || !claimsResult.data?.claims) throw new UnauthenticatedError();
  const claims = parseSessionClaims(claimsResult.data.claims);

  const authUser = await client.auth.getUser(jwt);
  if (authUser.error || !authUser.data.user || authUser.data.user.id !== claims.sub) {
    throw new UnauthenticatedError();
  }
  const demiUser = await getPrisma().user.findUnique({
    // An unsettled password change quarantines the account here too (ADR-0040, review F-09).
    where: { authSubject: authUser.data.user.id, AND: settledPasswordChangeWhere(new Date()) },
    select: { id: true },
  });
  if (!demiUser) throw new ForbiddenError();
  // The same verified session must not be revoked in the DEMI registry (ADR-0040); a lookup failure throws.
  const accountSessionHash = hashAccountSessionId(claims.session_id);
  const decision = await authorizeAccountSession(
    { userId: demiUser.id }, accountSessionHash, "REQUEST", (await headers()).get("user-agent"),
  );
  if (decision !== "ALLOWED") throw new UnauthenticatedError();
  return {
    userId: demiUser.id,
    sessionHash: hashLineSessionId(claims.session_id),
    accountSessionHash,
    passwordAuthenticatedAt: passwordAuthenticatedAtFromClaims(claimsResult.data.claims),
  };
}

export function lineSessionHashMatches(expectedHash: string, currentHash: string): boolean {
  return timingSafeHashMatch(expectedHash, currentHash);
}
