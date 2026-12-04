import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";

import { runCleanupSteps, settleRun } from "./evidence-cleanup.mjs";

describe("runCleanupSteps", () => {
  it("attempts every step in order even when earlier synchronous and asynchronous steps fail", async () => {
    const calls = [];
    const failures = await runCleanupSteps([
      ["write output manifest", () => { calls.push("manifest"); throw new Error("disk full"); }],
      ["close browser", async () => { calls.push("browser"); throw new Error("browser gone"); }],
      ["stop Next server", () => { calls.push("server"); }],
      ["close synthetic provider", async () => { calls.push("provider"); }],
      ["remove disposable copy", () => { calls.push("temporary"); }],
    ]);
    expect(calls).toEqual(["manifest", "browser", "server", "provider", "temporary"]);
    expect(failures.map(({ name, error }) => [name, error.message])).toEqual([
      ["write output manifest", "disk full"], ["close browser", "browser gone"],
    ]);
  });

  it("returns no failures when every step succeeds", async () => {
    expect(await runCleanupSteps([["a", () => undefined], ["b", async () => undefined]])).toEqual([]);
  });
});

describe("settleRun", () => {
  it("rethrows the original run failure and only reports cleanup failures", () => {
    const original = new Error("capture failed");
    const report = vi.fn();
    expect(() => settleRun({ failed: true, error: original }, [{ name: "write output manifest", error: new Error("disk full") }], report))
      .toThrow(original);
    expect(report).toHaveBeenCalledWith('Cleanup step "write output manifest" failed: disk full');
  });

  it("preserves a non-Error original failure value", () => {
    expect(() => settleRun({ failed: true, error: "plain" }, [], vi.fn())).toThrow("plain");
  });

  it("fails a successful run whose cleanup failed, naming every failed step", () => {
    const first = new Error("browser gone");
    const second = new Error("busy");
    let thrown;
    try {
      settleRun({ failed: false }, [{ name: "close browser", error: first }, { name: "remove disposable copy", error: second }], vi.fn());
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(AggregateError);
    expect(thrown.message).toBe("Cleanup failed: close browser, remove disposable copy");
    expect(thrown.errors).toEqual([first, second]);
  });

  it("returns normally when the run and cleanup succeeded", () => {
    const report = vi.fn();
    expect(() => settleRun({ failed: false }, [], report)).not.toThrow();
    expect(report).not.toHaveBeenCalled();
  });
});

describe("entry visual script cleanup wiring", () => {
  const source = readFileSync(new URL("./workspace-liff-entry-visual.mjs", import.meta.url), "utf8");

  it("routes all five cleanup steps through runCleanupSteps and settleRun, not a finally block", () => {
    for (const step of ["write output manifest", "close browser", "stop Next server", "close synthetic provider", "remove disposable copy"]) {
      expect(source).toContain(`["${step}"`);
    }
    expect(source).toContain("settleRun(run, await runCleanupSteps([");
    expect(source).not.toMatch(/\}\s*finally\s*\{/u);
  });
});
