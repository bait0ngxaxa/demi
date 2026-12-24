import { join } from "node:path";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { createReleaseLayout, runNode } from "../tests/support/release-layout.mjs";
import { parseRotationOptions, REFUSAL_ADVICE, runRotation } from "./identity-hash-rotate-command.mjs";

const report = { mode: "DRY_RUN", status: "READY", fromLayers: 1, toLayers: 2, rows: { persons: 3 } };

function harness(result) {
  const service = typeof result === "function" ? vi.fn(result) : vi.fn(async () => result);
  return { service, output: { load: vi.fn(async () => service), log: vi.fn(), logError: vi.fn() } };
}

describe("identity hash rotation options", () => {
  it("changes nothing unless --apply is given", () => {
    // An absent mode is a dry run in the service schema.
    expect(parseRotationOptions([])).toEqual({});
    expect(parseRotationOptions(["--dry-run"])).toEqual({ mode: "DRY_RUN" });
    expect(parseRotationOptions(["--apply", "--batch-size", "100"])).toEqual({ mode: "APPLY", batchSize: 100 });
  });

  it.each([
    [["--dry-run", "--apply"]], [["--apply", "--apply"]], [["--force"]], [["apply"]], [["--batch-size"]], [["--batch-size", "0"]],
    [["--batch-size", "1.5"]], [["--batch-size", "1", "--batch-size", "2"]],
  ])("refuses %j without loading the service", async (args) => {
    const { output } = harness(report);
    expect(await runRotation(args, output)).toBe(1);
    expect(output.load).not.toHaveBeenCalled();
  });
});

describe("identity hash rotation result", () => {
  it("prints the service report", async () => {
    const { service, output } = harness(report);
    expect(await runRotation(["--apply"], output)).toBe(0);
    expect(service.mock.calls).toEqual([[{ mode: "APPLY" }]]);
    expect(output.log.mock.calls).toEqual([["identity_hash_rotation", JSON.stringify(report)]]);
  });

  it.each(Object.keys(REFUSAL_ADVICE))("exits 2 with advice when the service refuses: %s", async (reason) => {
    const { output } = harness(async () => { throw Object.assign(new Error("refused"), { code: "CONFLICT", reason }); });
    expect(await runRotation(["--apply"], output)).toBe(2);
    expect(output.logError.mock.calls[0][0]).toContain(`REFUSED ${reason}. Nothing was changed.`);
  });

  it("never prints the cause of a failure and does not claim a rollback it cannot prove", async () => {
    const { output } = harness(async () => { throw new Error("postgresql://user:secret@host/db"); });
    expect(await runRotation(["--apply"], output)).toBe(1);
    expect(output.log).not.toHaveBeenCalled();
    const [message] = output.logError.mock.calls[0];
    expect(message).not.toContain("secret");
    expect(message).toContain("ALREADY_APPLIED means committed");
  });

  it("reports a value outside the service limits as an invalid option", async () => {
    const { output } = harness(async () => { throw Object.assign(new Error("range"), { code: "VALIDATION" }); });
    expect(await runRotation(["--batch-size", "999999"], output)).toBe(1);
    expect(output.logError.mock.calls[0][0]).toContain("INVALID_OPTIONS");
  });
});

// Runs that reach a database are in tests/integration/identity-hash-rotation.integration.test.ts.
describe("identity hash rotation executable in the release layout", () => {
  const layout = createReleaseLayout();
  beforeAll(() => { layout.switchTo(layout.addRelease("release-001")); });
  afterAll(() => layout.remove());

  it("runs through the current symlink", async () => {
    expect(await runNode([join(layout.current, "scripts", "identity-hash-rotate.mjs"), "--bogus"]))
      .toEqual({ code: 1, stdout: "", stderr: expect.stringContaining("identity_hash_rotation INVALID_OPTIONS") });
  });
});
