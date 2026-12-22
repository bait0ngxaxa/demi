import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { cleanupUnitArguments, createReleaseLayout, inLayout, runNode } from "../tests/support/release-layout.mjs";
import { cleanupExitCode, parseCleanupOptions, runCleanup } from "./account-session-cleanup-command.mjs";

const report = { mode: "DRY_RUN", errors: 0, moreWork: false };

function harness(result) {
  const service = typeof result === "function" ? vi.fn(result) : vi.fn(async () => result);
  const output = { load: vi.fn(async () => service), log: vi.fn(), logError: vi.fn() };
  return { service, output };
}

describe("account session cleanup options", () => {
  it("changes nothing unless --apply is given", () => {
    // An absent mode is a dry run in the service schema.
    expect(parseCleanupOptions([])).toEqual({});
    expect(parseCleanupOptions(["--dry-run"])).toEqual({ mode: "DRY_RUN" });
    expect(parseCleanupOptions(["--apply", "--batch-size", "100", "--max-batches", "3"])).toEqual({ mode: "APPLY", batchSize: 100, maxBatches: 3 });
  });

  it.each([
    [["--dry-run", "--apply"]], [["--apply", "--apply"]], [["--force"]], [["--batch-size"]], [["--batch-size", "0"]],
    [["--batch-size", "-5"]], [["--batch-size", "1.5"]], [["--batch-size", "10", "--batch-size", "20"]], [["apply"]], [["toString", "5"]],
  ])("refuses %j without loading the service", async (args) => {
    const { output } = harness(report);
    expect(await runCleanup(args, output)).toBe(1);
    expect(output.load).not.toHaveBeenCalled();
  });
});

describe("account session cleanup result", () => {
  it("separates finished, failed and unfinished runs by exit code", () => {
    expect(cleanupExitCode(report)).toBe(0);
    expect(cleanupExitCode({ ...report, moreWork: true })).toBe(2);
    expect(cleanupExitCode({ ...report, errors: 1, moreWork: true })).toBe(1);
  });

  it("prints the service report", async () => {
    const { service, output } = harness(report);
    expect(await runCleanup(["--apply"], output)).toBe(0);
    expect(service.mock.calls).toEqual([[{ mode: "APPLY" }]]);
    expect(output.log.mock.calls).toEqual([["account_session_maintenance", JSON.stringify(report)]]);
  });

  it("never prints the cause of a failure", async () => {
    const { output } = harness(async () => { throw new Error("postgresql://user:secret@host/db"); });
    expect(await runCleanup([], output)).toBe(1);
    expect(output.log).not.toHaveBeenCalled();
    expect(JSON.stringify(output.logError.mock.calls)).not.toContain("secret");
  });

  it("reports a value outside the service limits as an invalid option", async () => {
    const { output } = harness(async () => { throw Object.assign(new Error("range"), { code: "VALIDATION" }); });
    expect(await runCleanup(["--batch-size", "5000"], output)).toBe(1);
    expect(output.logError.mock.calls[0][0]).toContain("INVALID_OPTIONS");
  });
});

// Real processes and a real `current` symlink. Runs that reach a database are in
// tests/integration/account-session-retention.integration.test.ts.
describe("account session cleanup executable in the release layout", () => {
  const layout = createReleaseLayout();
  let release;
  beforeAll(() => {
    release = layout.addRelease("release-001");
    layout.switchTo(release);
    layout.writeEnvironment({});
  });
  afterAll(() => layout.remove());

  const refused = { code: 1, stdout: "", stderr: expect.stringContaining("account_session_maintenance INVALID_OPTIONS") };
  const script = (directory) => join(directory, "scripts", "account-session-cleanup.mjs");

  it("runs by its real path, through the symlink, by a relative path and by the unit's own command", async () => {
    const runs = await Promise.all([
      runNode([script(release), "--bogus"]),
      runNode([script(layout.current), "--bogus"]),
      runNode(["scripts/account-session-cleanup.mjs", "--bogus"], { cwd: layout.current }),
      runNode([...inLayout(cleanupUnitArguments(), layout), "--bogus"], { cwd: layout.current }),
    ]);
    for (const run of runs) expect(run).toEqual(refused);
  });

  it("runs the release that the symlink names after a switch", async () => {
    const next = layout.addRelease("release-002");
    const command = join(next, "scripts", "account-session-cleanup-command.mjs");
    writeFileSync(command, readFileSync(command, "utf8").replace("Usage:", "Usage of release-002:"), "utf8");
    layout.switchTo(next);
    try {
      expect(await runNode([script(layout.current), "--bogus"])).toEqual({ ...refused, stderr: expect.stringContaining("Usage of release-002:") });
    } finally {
      layout.switchTo(release);
    }
  });

  it("does nothing when its functions are imported", async () => {
    const url = pathToFileURL(join(layout.current, "scripts", "account-session-cleanup-command.mjs")).href;
    const run = await runNode(["--input-type=module", "-e", `const m = await import(${JSON.stringify(url)}); console.log(Object.keys(m).sort().join());`, "--", "--bogus"]);
    expect(run).toEqual({ code: 0, stdout: "cleanupExitCode,parseCleanupOptions,runCleanup\n", stderr: "" });
  });
});
