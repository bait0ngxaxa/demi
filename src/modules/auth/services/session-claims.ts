import "server-only";
import { maxHeaderSize } from "node:http";
import { z } from "zod";
import { getServerEnv } from "@/lib/env/server";
import { UnauthenticatedError } from "@/shared/errors/application-error";

// The provider has already verified the JWT. The audience bound only keeps the schema explicit.
const claimsSchema = z.object({
  sub: z.string().uuid(), session_id: z.string().uuid(),
  iss: z.string(), aud: z.union([z.string(), z.array(z.string()).max(maxHeaderSize)]),
  exp: z.number().int().positive(),
});

export function parseSessionClaims(value: unknown): z.infer<typeof claimsSchema> {
  const claims = claimsSchema.safeParse(value);
  if (!claims.success) throw new UnauthenticatedError();
  const expectedIssuer = `${getServerEnv().NEXT_PUBLIC_SUPABASE_URL.replace(/\/$/u, "")}/auth/v1`;
  if (claims.data.iss !== expectedIssuer ||
      !(Array.isArray(claims.data.aud) ? claims.data.aud.includes("authenticated") : claims.data.aud === "authenticated") ||
      claims.data.exp * 1000 <= Date.now()) throw new UnauthenticatedError();
  return claims.data;
}

const AMR_CLOCK_SKEW_MS = 60 * 1000;
// Supabase Auth writes objects with Unix seconds; the RFC 8176 string form carries no time.
const amrClaimsSchema = z.object({
  amr: z.array(z.object({ method: z.string(), timestamp: z.number().int().positive() })),
});

/**
 * When the session last authenticated with a password, or null when the claims do not prove it. Pass only claims that
 * the provider has already verified. A token refresh does not change this time, unlike `iat`.
 */
export function passwordAuthenticatedAtFromClaims(value: unknown, now: Date = new Date()): Date | null {
  const claims = amrClaimsSchema.safeParse(value);
  if (!claims.success) return null;
  const latest = now.getTime() + AMR_CLOCK_SKEW_MS;
  if (claims.data.amr.some(({ timestamp }) => timestamp * 1000 > latest)) return null;
  const times = claims.data.amr.filter(({ method }) => method === "password").map(({ timestamp }) => timestamp * 1000);
  return times.length > 0 ? new Date(Math.max(...times)) : null;
}
