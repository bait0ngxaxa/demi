import { afterEach, describe, expect, it, vi } from "vitest";

import { InfrastructureError } from "@/shared/errors/application-error";

import {
  createPublicSelfRegistrationRateLimiter,
  PUBLIC_SELF_REGISTRATION_RATE_LIMITS,
  publicSelfRegistrationRateLimitInternals,
} from "./public-self-registration-rate-limit";

const NOW = new Date("2026-10-22T03:02:34.567Z");

function database(hitCount = 1) {
  return {
    $executeRaw: vi.fn().mockResolvedValue(0),
    $queryRaw: vi.fn().mockResolvedValue([{ hitCount }]),
  };
}

describe("persisted public self-registration rate limits", () => {
  it.each(["IP", "IP_MISS", "IDENTITY", "INVITATION", "GLOBAL", "CG_PATIENT", "CG_IDENTITY", "CG_CLAIM_IP"] as const)("stores only an HMAC key for %s buckets", async (category) => {
    const db = database();
    const limiter = createPublicSelfRegistrationRateLimiter(db as never, "a-test-only-secret-with-at-least-32-chars");
    const principal = category === "IP" || category === "IP_MISS" || category === "CG_CLAIM_IP" ? "203.0.113.9" : category === "GLOBAL" ? "GLOBAL" : `${category.toLowerCase()}-principal-hash`;

    await expect(limiter.consume(category, principal, NOW)).resolves.toBe(true);
    const call = db.$queryRaw.mock.calls[0];
    const values = call?.slice(1) ?? [];
    const expectedWindow = publicSelfRegistrationRateLimitInternals.rateLimitWindow(category, NOW);
    expect(values[0]).toBe(category);
    expect(values[1]).toMatch(/^[a-f0-9]{64}$/u);
    expect(values[1]).not.toContain(principal);
    expect(values[2]).toEqual(expectedWindow.startsAt);
    expect(values[3]).toEqual(expectedWindow.expiresAt);
    expect(values[4]).toBe(PUBLIC_SELF_REGISTRATION_RATE_LIMITS[category].limit + 1);
    expect(call?.[0].join("")).toContain("ON CONFLICT");
    expect(call?.[0].join("")).toContain("LEAST");
  });

  it.each(["IP", "IP_MISS", "IDENTITY", "INVITATION", "GLOBAL", "CG_PATIENT", "CG_IDENTITY", "CG_CLAIM_IP"] as const)("denies %s requests after the fixed-window quota", async (category) => {
    const limit = PUBLIC_SELF_REGISTRATION_RATE_LIMITS[category].limit;
    const db = database(limit + 1);
    const limiter = createPublicSelfRegistrationRateLimiter(db as never, "a-test-only-secret-with-at-least-32-chars");

    await expect(limiter.consume(category, "principal", NOW)).resolves.toBe(false);
    expect(db.$queryRaw.mock.calls[0]?.slice(1)).toContain(limit + 1);
    expect(publicSelfRegistrationRateLimitInternals.rateLimitWindow(category, new Date(NOW.getTime() + PUBLIC_SELF_REGISTRATION_RATE_LIMITS[category].windowMs)).startsAt)
      .not.toEqual(publicSelfRegistrationRateLimitInternals.rateLimitWindow(category, NOW).startsAt);
  });

  it("fails closed if cleanup or bucket persistence is unavailable", async () => {
    const db = database();
    db.$executeRaw.mockRejectedValue(new Error("database unavailable"));
    const limiter = createPublicSelfRegistrationRateLimiter(db as never, "a-test-only-secret-with-at-least-32-chars");

    await expect(limiter.consume("IP", "203.0.113.9", NOW)).rejects.toBeInstanceOf(InfrastructureError);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it("reads the current IP_MISS window without counting, cleaning up or exposing the principal", async () => {
    const db = database();
    db.$queryRaw.mockResolvedValue([{ hitCount: PUBLIC_SELF_REGISTRATION_RATE_LIMITS.IP_MISS.limit - 1 }]);
    const limiter = createPublicSelfRegistrationRateLimiter(db as never, "a-test-only-secret-with-at-least-32-chars");

    await expect(limiter.isExhausted("IP_MISS", "203.0.113.9", NOW)).resolves.toBe(false);
    expect(db.$executeRaw).not.toHaveBeenCalled();
    const call = db.$queryRaw.mock.calls[0];
    const sql = call?.[0].join("") ?? "";
    expect(sql).toMatch(/^SELECT "hitCount"/u);
    expect(sql).not.toMatch(/INSERT|UPDATE|DELETE/u);
    const values = call?.slice(1) ?? [];
    expect(values).toEqual([
      "IP_MISS",
      publicSelfRegistrationRateLimitInternals.hashRateLimitKey("IP_MISS", "203.0.113.9", "a-test-only-secret-with-at-least-32-chars"),
      publicSelfRegistrationRateLimitInternals.rateLimitWindow("IP_MISS", NOW).startsAt,
    ]);
    expect(JSON.stringify(values)).not.toContain("203.0.113.9");
  });

  it("is exhausted once the window holds the limit, and not for an empty window", async () => {
    const limit = PUBLIC_SELF_REGISTRATION_RATE_LIMITS.IP_MISS.limit;
    const db = database();
    const limiter = createPublicSelfRegistrationRateLimiter(db as never, "a-test-only-secret-with-at-least-32-chars");

    db.$queryRaw.mockResolvedValueOnce([{ hitCount: limit }]);
    await expect(limiter.isExhausted("IP_MISS", "203.0.113.9", NOW)).resolves.toBe(true);
    db.$queryRaw.mockResolvedValueOnce([{ hitCount: limit + 1 }]);
    await expect(limiter.isExhausted("IP_MISS", "203.0.113.9", NOW)).resolves.toBe(true);
    db.$queryRaw.mockResolvedValueOnce([]);
    await expect(limiter.isExhausted("IP_MISS", "203.0.113.9", NOW)).resolves.toBe(false);
  });

  it("fails closed when the exhaustion read is unavailable or malformed", async () => {
    const db = database();
    const limiter = createPublicSelfRegistrationRateLimiter(db as never, "a-test-only-secret-with-at-least-32-chars");

    db.$queryRaw.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(limiter.isExhausted("IP_MISS", "203.0.113.9", NOW)).rejects.toBeInstanceOf(InfrastructureError);
    db.$queryRaw.mockResolvedValueOnce([{ hitCount: "10" }]);
    await expect(limiter.isExhausted("IP_MISS", "203.0.113.9", NOW)).rejects.toBeInstanceOf(InfrastructureError);
    await expect(limiter.isExhausted("IP_MISS", "", NOW)).rejects.toBeInstanceOf(InfrastructureError);
  });

  it("allows sixty lookups per IP, ten misses per IP and sixty caregiver claims per IP in 15 minutes", () => {
    expect(PUBLIC_SELF_REGISTRATION_RATE_LIMITS.IP).toEqual({ limit: 60, windowMs: 15 * 60 * 1000 });
    expect(PUBLIC_SELF_REGISTRATION_RATE_LIMITS.IP_MISS).toEqual({ limit: 10, windowMs: 15 * 60 * 1000 });
    expect(PUBLIC_SELF_REGISTRATION_RATE_LIMITS.CG_CLAIM_IP).toEqual({ limit: 60, windowMs: 15 * 60 * 1000 });
    for (const category of Object.keys(PUBLIC_SELF_REGISTRATION_RATE_LIMITS)) expect(category.length).toBeLessThanOrEqual(16);
  });

  it("limits caregiver invitation creation to ten attempts per day by patient and recipient hash", () => {
    expect(PUBLIC_SELF_REGISTRATION_RATE_LIMITS.CG_PATIENT).toEqual({ limit: 10, windowMs: 24 * 60 * 60 * 1000 });
    expect(PUBLIC_SELF_REGISTRATION_RATE_LIMITS.CG_IDENTITY).toEqual({ limit: 10, windowMs: 24 * 60 * 60 * 1000 });
  });
});

describe("system-wide limit log", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs the first refusal of each window once, with the category only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const start = Date.parse("2027-03-01T00:00:00.000Z");
    const consume = (hitCount: number, at: number) => createPublicSelfRegistrationRateLimiter(database(hitCount) as never, "a-test-only-secret-with-at-least-32-chars").consume("GLOBAL", "GLOBAL", new Date(at));

    await expect(consume(1000, start)).resolves.toBe(true);
    expect(warn).not.toHaveBeenCalled();
    await expect(consume(1001, start + 1_000)).resolves.toBe(false);
    expect(warn.mock.calls).toEqual([["demi.global_rate_limit_exhausted", { category: "GLOBAL" }]]);
    await expect(consume(1001, start + 2_000)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    await expect(consume(1001, start + 60 * 60 * 1000)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("logs the other system-wide category separately and never a per-principal one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const at = new Date("2027-04-01T00:00:00.000Z");
    for (const category of ["IP", "IP_MISS", "IDENTITY", "HOSPITAL_SEARCH", "ONBOARD_IP"] as const) {
      const limiter = createPublicSelfRegistrationRateLimiter(database(PUBLIC_SELF_REGISTRATION_RATE_LIMITS[category].limit + 1) as never, "a-test-only-secret-with-at-least-32-chars");
      await expect(limiter.consume(category, "203.0.113.9", at)).resolves.toBe(false);
    }
    expect(warn).not.toHaveBeenCalled();
    await expect(createPublicSelfRegistrationRateLimiter(database(201) as never, "a-test-only-secret-with-at-least-32-chars").consume("ONBOARD_GLOBAL", "GLOBAL", at)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledWith("demi.global_rate_limit_exhausted", { category: "ONBOARD_GLOBAL" });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
