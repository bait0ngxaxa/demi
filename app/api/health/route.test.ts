import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ getApplicationReadiness: vi.fn() }));

vi.mock("@/lib/health/application-readiness", () => ({ getApplicationReadiness: mocks.getApplicationReadiness }));

import { GET as live } from "./live/route";
let GET: typeof import("./route").GET;

const allTrue = { database: true, migrations: true, configuration: true, identityHashKeys: true, jitOff: true };

describe("GET /api/health", () => {
  beforeEach(async () => {
    vi.useFakeTimers();
    vi.resetModules();
    mocks.getApplicationReadiness.mockReset();
    ({ GET } = await import("./route"));
  });
  afterEach(() => { vi.useRealTimers(); });

  it.each([true, false])("shares concurrent probes and expires ready=%s from completion", async (ready) => {
    const ttl = ready ? 10_000 : 2_000;
    mocks.getApplicationReadiness.mockResolvedValue({ ready, checks: { ...allTrue, database: ready } });
    const requests = Array.from({ length: 50 }, () => GET());
    vi.advanceTimersByTime(500);
    await Promise.all(requests);
    expect(mocks.getApplicationReadiness).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(ttl - 1);
    await GET();
    expect(mocks.getApplicationReadiness).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1);
    await GET();
    expect(mocks.getApplicationReadiness).toHaveBeenCalledTimes(2);
  });

  it("retries immediately after rejection", async () => {
    mocks.getApplicationReadiness.mockRejectedValueOnce(new Error("failed")).mockResolvedValue({ ready: true, checks: allTrue });
    await expect(GET()).rejects.toThrow("failed");
    expect((await GET()).status).toBe(200);
  });

  it("returns 200 with boolean checks only when ready", async () => {
    mocks.getApplicationReadiness.mockResolvedValue({ ready: true, checks: allTrue });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok", checks: allTrue });
  });

  it("stays 200 when only the advisory jitOff check is false, and reports it", async () => {
    const checks = { ...allTrue, jitOff: false };
    mocks.getApplicationReadiness.mockResolvedValue({ ready: true, checks });
    const response = await GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: "ok", checks });
  });

  it.each(["database", "migrations", "configuration", "identityHashKeys"] as const)("returns 503 when %s is not ready", async (failing) => {
    const checks = { ...allTrue, [failing]: false };
    mocks.getApplicationReadiness.mockResolvedValue({ ready: false, checks });
    const response = await GET();
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toEqual({ status: "unavailable", checks });
    expect(Object.values(body.checks).every((value) => typeof value === "boolean")).toBe(true);
  });
});

describe("GET /api/health/live", () => {
  it("answers without consulting readiness", async () => {
    vi.clearAllMocks();
    const response = live();
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(await response.json()).toEqual({ status: "ok" });
    expect(mocks.getApplicationReadiness).not.toHaveBeenCalled();
  });
});
