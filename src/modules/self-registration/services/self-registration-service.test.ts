import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import type {
  PublicSelfRegistrationLookupRateLimiter,
  PublicSelfRegistrationRateLimitCategory,
} from "./public-self-registration-rate-limit";
import { lookupPublicSelfRegistration, SelfRegistrationRateLimitedError } from "./self-registration-service";

const NOW = new Date("2026-12-06T03:00:00.000Z");
const IP_ADDRESS = "203.0.113.7";
const NATIONAL_ID = "1000000000009";

type LimiterCall = ["isExhausted" | "consume", PublicSelfRegistrationRateLimitCategory];

function recordingLimiter(ipMissExhausted: boolean): { limiter: PublicSelfRegistrationLookupRateLimiter; calls: LimiterCall[] } {
  const calls: LimiterCall[] = [];
  return {
    calls,
    limiter: {
      isExhausted: vi.fn(async (category: PublicSelfRegistrationRateLimitCategory): Promise<boolean> => {
        calls.push(["isExhausted", category]);
        return category === "IP_MISS" && ipMissExhausted;
      }),
      consume: vi.fn(async (category: PublicSelfRegistrationRateLimitCategory): Promise<boolean> => {
        calls.push(["consume", category]);
        return true;
      }),
    },
  };
}

/** The lookup transaction finds nobody, so the answer is NOT_FOUND. */
function emptyDatabase(): { database: PrismaClient; transaction: ReturnType<typeof vi.fn> } {
  const transaction = vi.fn(async (operation: (client: unknown) => Promise<unknown>) =>
    operation({ person: { findUnique: vi.fn().mockResolvedValue(null) } }));
  return { database: { $transaction: transaction } as unknown as PrismaClient, transaction };
}

describe("public self-registration lookup rate-limit order", () => {
  it("shares both lookup and miss budgets across a /64", async () => {
    const { limiter } = recordingLimiter(false);
    const { database } = emptyDatabase();
    for (const ipAddress of ["2001:db8::1", "2001:db8::2"]) {
      await lookupPublicSelfRegistration({ nationalId: NATIONAL_ID }, { ipAddress }, { database, rateLimiter: limiter, now: () => NOW });
    }
    const key = "2001:db8:0:0::/64";
    expect(vi.mocked(limiter.isExhausted).mock.calls).toEqual(Array(2).fill(["IP_MISS", key, NOW]));
    for (const category of ["IP", "IP_MISS"]) {
      expect(vi.mocked(limiter.consume).mock.calls.filter(([name]) => name === category))
        .toEqual(Array(2).fill([category, key, NOW]));
    }
  });

  it("refuses an IP_MISS-exhausted IP first, without consuming any budget or opening the lookup", async () => {
    const { limiter, calls } = recordingLimiter(true);
    const { database, transaction } = emptyDatabase();

    await expect(lookupPublicSelfRegistration({ nationalId: NATIONAL_ID }, { ipAddress: IP_ADDRESS }, { database, rateLimiter: limiter, now: () => NOW }))
      .rejects.toBeInstanceOf(SelfRegistrationRateLimitedError);
    expect(calls).toEqual([["isExhausted", "IP_MISS"]]);
    expect(limiter.isExhausted).toHaveBeenCalledWith("IP_MISS", IP_ADDRESS, NOW);
    expect(limiter.consume).not.toHaveBeenCalled();
    expect(transaction).not.toHaveBeenCalled();
  });

  it("checks IP_MISS first, then consumes IP, GLOBAL and IDENTITY, and counts a NOT_FOUND answer as a miss", async () => {
    const { limiter, calls } = recordingLimiter(false);
    const { database } = emptyDatabase();

    await expect(lookupPublicSelfRegistration({ nationalId: NATIONAL_ID }, { ipAddress: IP_ADDRESS }, { database, rateLimiter: limiter, now: () => NOW }))
      .resolves.toMatchObject({ outcome: "NOT_FOUND" });
    expect(calls).toEqual([
      ["isExhausted", "IP_MISS"],
      ["consume", "IP"],
      ["consume", "GLOBAL"],
      ["consume", "IDENTITY"],
      ["consume", "IP_MISS"],
    ]);
  });
});
