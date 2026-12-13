import type { PrismaClient } from "@prisma/client";
import { expect, it, vi } from "vitest";
import { CaregiverAccountClaimRateLimitedError, createCaregiverAccountFromInvitation } from "./caregiver-account-claim-service";

it("shares the caregiver claim budget across a /64", async () => {
  const rateLimiter = { consume: vi.fn().mockResolvedValue(false) };
  const now = new Date();
  for (const ipAddress of ["2001:db8::1", "2001:db8::2"]) {
    await expect(createCaregiverAccountFromInvitation({}, { ipAddress }, {
      database: {} as PrismaClient, rateLimiter, now: () => now,
    })).rejects.toBeInstanceOf(CaregiverAccountClaimRateLimitedError);
  }
  expect(rateLimiter.consume.mock.calls).toEqual(Array(2).fill(["CG_CLAIM_IP", "2001:db8:0:0::/64", now]));
});
