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
