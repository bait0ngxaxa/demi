import { afterEach, describe, expect, it, vi } from "vitest";

import { LineWorkflowFailure } from "../domain/line-workflow-errors";
import { createLineWorkflowRateLimiter, getLineWorkflowRateLimitRetryAfter, LINE_WORKFLOW_RATE_LIMITS, lineWorkflowRateLimitInternals } from "./line-workflow-rate-limit";

const NOW = new Date("2026-10-18T03:02:34.567Z");
const USER_ID = "11111111-1111-4111-8111-111111111111";

function database(hitCount = 1) {
  return {
    $executeRaw: vi.fn().mockResolvedValue(0),
    $queryRaw: vi.fn().mockResolvedValue([{ hitCount }]),
  };
}

describe("PostgreSQL shared LINE rate limiter", () => {
  it("keeps only the Account status and reachability quotas and calculates the fixed-window retry boundary", () => {
    expect(LINE_WORKFLOW_RATE_LIMITS).toEqual({
      ACCOUNT_STATUS_USER: 6, ACCOUNT_STATUS_GLOBAL: 600, REACHABILITY_REFRESH_USER: 3, REACHABILITY_REFRESH_GLOBAL: 600,
    });
    expect(getLineWorkflowRateLimitRetryAfter(new Date("2026-10-26T03:00:00Z"))).toBe(300);
    expect(getLineWorkflowRateLimitRetryAfter(new Date("2026-10-26T03:04:59.999Z"))).toBe(1);
  });
  it("uses fixed five-minute windows and a bounded expiration", async () => {
    const db = database();
    const limiter = createLineWorkflowRateLimiter(db as never);

    await expect(limiter.consume("ACCOUNT_STATUS_USER", USER_ID, NOW)).resolves.toBe(true);
    const call = db.$queryRaw.mock.calls[0];
    const values = call.slice(1);
    const expectedWindow = lineWorkflowRateLimitInternals.rateLimitWindow(NOW);
    expect(values[0]).toBe("ACCOUNT_STATUS_USER");
    expect(values[1]).toMatch(/^[a-f0-9]{64}$/u);
    expect(values[1]).not.toContain(USER_ID);
    expect(values[2]).toEqual(expectedWindow.startsAt);
    expect(values[3]).toEqual(expectedWindow.expiresAt);
    expect(expectedWindow.expiresAt.getTime() - expectedWindow.startsAt.getTime()).toBe(600_000);
    expect(call[0].join("")).toContain("ON CONFLICT");
    expect(call[0].join("")).toContain("LEAST");
    expect(db.$executeRaw).toHaveBeenCalledOnce();
  });

  it("denies at the quota while saturating the counter", async () => {
    const db = database(601);
    const limiter = createLineWorkflowRateLimiter(db as never);
    await expect(limiter.consume("ACCOUNT_STATUS_GLOBAL", "GLOBAL", NOW)).resolves.toBe(false);
    expect(db.$queryRaw.mock.calls[0].slice(1)).toContain(601);
  });

  it("fails closed when PostgreSQL cleanup or counter writes fail", async () => {
    const db = database();
    db.$executeRaw.mockRejectedValue(new Error("database unavailable"));
    const limiter = createLineWorkflowRateLimiter(db as never);
    const error = await limiter.consume("REACHABILITY_REFRESH_USER", USER_ID, NOW).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LineWorkflowFailure);
    expect((error as LineWorkflowFailure).code).toBe("INFRASTRUCTURE_UNAVAILABLE");
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
  it("fails closed for status checks when the atomic counter write fails", async () => {
    const db = database(); db.$queryRaw.mockRejectedValue(new Error("private counter failure"));
    await expect(createLineWorkflowRateLimiter(db as never).consume("ACCOUNT_STATUS_USER", USER_ID, NOW))
      .rejects.toMatchObject({ code: "INFRASTRUCTURE_UNAVAILABLE" });
  });
});

describe("system-wide limit log", () => {
  afterEach(() => vi.restoreAllMocks());

  it("logs the first refusal of each window once, with the category only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const start = Date.parse("2027-03-01T00:00:00.000Z");
    const consume = (hitCount: number, at: number) => createLineWorkflowRateLimiter(database(hitCount) as never).consume("ACCOUNT_STATUS_GLOBAL", "GLOBAL", new Date(at));

    await expect(consume(600, start)).resolves.toBe(true);
    expect(warn).not.toHaveBeenCalled();
    await expect(consume(601, start + 1_000)).resolves.toBe(false);
    expect(warn.mock.calls).toEqual([["demi.global_rate_limit_exhausted", { category: "ACCOUNT_STATUS_GLOBAL" }]]);
    await expect(consume(601, start + 2_000)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
    await expect(consume(601, start + 5 * 60 * 1000)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it("logs the other system-wide category separately and never a per-principal one", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const at = new Date("2027-04-01T00:00:00.000Z");
    for (const category of ["ACCOUNT_STATUS_USER", "REACHABILITY_REFRESH_USER"] as const) {
      await expect(createLineWorkflowRateLimiter(database(LINE_WORKFLOW_RATE_LIMITS[category] + 1) as never).consume(category, USER_ID, at)).resolves.toBe(false);
    }
    expect(warn).not.toHaveBeenCalled();
    await expect(createLineWorkflowRateLimiter(database(601) as never).consume("REACHABILITY_REFRESH_GLOBAL", "GLOBAL", at)).resolves.toBe(false);
    expect(warn).toHaveBeenCalledWith("demi.global_rate_limit_exhausted", { category: "REACHABILITY_REFRESH_GLOBAL" });
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
