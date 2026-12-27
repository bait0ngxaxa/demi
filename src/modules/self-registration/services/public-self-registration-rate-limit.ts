import "server-only";

import { createHmac } from "node:crypto";
import type { PrismaClient } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { getServerEnv } from "@/lib/env/server";
import { InfrastructureError } from "@/shared/errors/application-error";
import { reportGlobalRateLimitExhausted } from "@/shared/errors/global-rate-limit-report";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

const CLEANUP_BATCH_SIZE = 100;
const PURPOSE = "DEMI_PUBLIC_SELF_REGISTRATION_RATE_LIMIT_V1";

export const PUBLIC_SELF_REGISTRATION_RATE_LIMITS = {
  /** Every self-registration lookup, per client IP: shared hospital Wi-Fi and mobile networks, assisted activation. */
  IP: { limit: 60, windowMs: 15 * 60 * 1000 },
  /** Self-registration lookups answered NOT_FOUND, per client IP: keeps National ID enumeration bounded. */
  IP_MISS: { limit: 10, windowMs: 15 * 60 * 1000 },
  IDENTITY: { limit: 5, windowMs: 24 * 60 * 60 * 1000 },
  INVITATION: { limit: 5, windowMs: 15 * 60 * 1000 },
  GLOBAL: { limit: 1000, windowMs: 60 * 60 * 1000 },
  CG_PATIENT: { limit: 10, windowMs: 24 * 60 * 60 * 1000 },
  CG_IDENTITY: { limit: 10, windowMs: 24 * 60 * 60 * 1000 },
  /** Caregiver account claim, per client IP: its own budget, separate from self-registration lookups. */
  CG_CLAIM_IP: { limit: 60, windowMs: 15 * 60 * 1000 },
  /** Public Hospital onboarding search, per client IP: typing a name sends a few debounced requests. */
  HOSPITAL_SEARCH: { limit: 60, windowMs: 5 * 60 * 1000 },
  /** Public Hospital onboarding submission, per client IP; every attempt counts, including invalid input. */
  ONBOARD_IP: { limit: 10, windowMs: 60 * 60 * 1000 },
  /** Public Hospital onboarding submissions overall: each valid one provisions an auth identity. */
  ONBOARD_GLOBAL: { limit: 200, windowMs: 24 * 60 * 60 * 1000 },
} as const;

export type PublicSelfRegistrationRateLimitCategory = keyof typeof PUBLIC_SELF_REGISTRATION_RATE_LIMITS;
export type PublicSelfRegistrationRateLimiter = {
  consume(category: PublicSelfRegistrationRateLimitCategory, principal: string, now: Date): Promise<boolean>;
};
/** Adds a read that never counts, for budgets consumed only by some outcomes (IP_MISS). */
export type PublicSelfRegistrationLookupRateLimiter = PublicSelfRegistrationRateLimiter & {
  isExhausted(category: PublicSelfRegistrationRateLimitCategory, principal: string, now: Date): Promise<boolean>;
};

type RateLimitDatabase = Pick<PrismaClient, "$executeRaw" | "$queryRaw">;

function hashRateLimitKey(category: PublicSelfRegistrationRateLimitCategory, principal: string, secret: string): string {
  return createHmac("sha256", secret).update(`${PURPOSE}:${category}:${principal}`, "utf8").digest("hex");
}

function rateLimitWindow(category: PublicSelfRegistrationRateLimitCategory, now: Date): { startsAt: Date; expiresAt: Date } {
  const timestamp = now.getTime();
  const windowMs = PUBLIC_SELF_REGISTRATION_RATE_LIMITS[category].windowMs;
  if (!Number.isFinite(timestamp)) throw new InfrastructureError("Self-registration rate limit clock is invalid");
  const start = Math.floor(timestamp / windowMs) * windowMs;
  return { startsAt: new Date(start), expiresAt: new Date(start + 2 * windowMs) };
}

function assertUsablePrincipal(principal: string, secret: string): void {
  if (!principal || principal.length > 256 || !secret) {
    throw new InfrastructureError("Self-registration rate limit is unavailable");
  }
}

/** PostgreSQL stores only HMAC keys; an outage fails closed for public lookups. */
export function createPublicSelfRegistrationRateLimiter(
  database?: RateLimitDatabase,
  secret: string = getServerEnv().DEMI_APP_SIGNING_SECRET,
): PublicSelfRegistrationLookupRateLimiter {
  return {
    async consume(category, principal, now) {
      assertUsablePrincipal(principal, secret);
      const store = database ?? getPrisma();
      const { startsAt, expiresAt } = rateLimitWindow(category, now);
      const keyHash = hashRateLimitKey(category, principal, secret);
      const limit = PUBLIC_SELF_REGISTRATION_RATE_LIMITS[category].limit;

      try {
        await store.$executeRaw`DELETE FROM "PublicSelfRegistrationRateLimitBucket"
          WHERE ctid IN (
            SELECT ctid FROM "PublicSelfRegistrationRateLimitBucket"
            WHERE "expiresAt" <= ${now}
            ORDER BY "expiresAt" ASC
            LIMIT ${CLEANUP_BATCH_SIZE}
            FOR UPDATE SKIP LOCKED
          )`;
        const rows = await store.$queryRaw<Array<{ hitCount: number }>>`INSERT INTO "PublicSelfRegistrationRateLimitBucket"
          ("category", "keyHash", "windowStart", "expiresAt", "hitCount")
          VALUES (${category}, ${keyHash}, ${startsAt}, ${expiresAt}, 1)
          ON CONFLICT ("category", "keyHash", "windowStart") DO UPDATE
          SET "hitCount" = LEAST("PublicSelfRegistrationRateLimitBucket"."hitCount" + 1, ${limit + 1})
          RETURNING "hitCount"`;
        const hitCount = rows[0]?.hitCount;
        if (typeof hitCount !== "number" || !Number.isSafeInteger(hitCount)) {
          throw new InfrastructureError("Self-registration rate limit is unavailable");
        }
        const allowed = hitCount <= limit;
        if (!allowed) reportGlobalRateLimitExhausted(category, startsAt);
        return allowed;
      } catch (error: unknown) {
        if (error instanceof InfrastructureError) throw error;
        throw toInfrastructureError("self-registration.consume", error, "Self-registration rate limit is unavailable");
      }
    },

    /** Same key and fixed window as consume; reads only, so it neither counts nor cleans up expired buckets. */
    async isExhausted(category, principal, now) {
      assertUsablePrincipal(principal, secret);
      const store = database ?? getPrisma();
      const { startsAt } = rateLimitWindow(category, now);
      const keyHash = hashRateLimitKey(category, principal, secret);
      const limit = PUBLIC_SELF_REGISTRATION_RATE_LIMITS[category].limit;

      try {
        const rows = await store.$queryRaw<Array<{ hitCount: number }>>`SELECT "hitCount"
          FROM "PublicSelfRegistrationRateLimitBucket"
          WHERE "category" = ${category} AND "keyHash" = ${keyHash} AND "windowStart" = ${startsAt}
          LIMIT 1`;
        const bucket = rows[0];
        if (!bucket) return false;
        if (typeof bucket.hitCount !== "number" || !Number.isSafeInteger(bucket.hitCount)) {
          throw new InfrastructureError("Self-registration rate limit is unavailable");
        }
        return bucket.hitCount >= limit;
      } catch (error: unknown) {
        if (error instanceof InfrastructureError) throw error;
        throw toInfrastructureError("self-registration.isExhausted", error, "Self-registration rate limit is unavailable");
      }
    },
  };
}

export const publicSelfRegistrationRateLimitInternals = {
  CLEANUP_BATCH_SIZE,
  hashRateLimitKey,
  rateLimitWindow,
};
