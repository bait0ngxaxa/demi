import { it, expect } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveArtifactDirectory } from "../artifact-output-path.mjs";
import { registry } from "./registry.mjs";
import { manual } from "./manual.mjs";

it("publishes only a Thai guide through npm and rolls back a failed final rename", () => {
  const root = mkdtempSync(resolveArtifactDirectory(process.cwd(), ".artifacts/manual-cli-"));
  try {
    for (const name of ["package.json", "scripts/tutorials", "scripts/mobile-layout-routes.mjs",
      "scripts/artifact-output-path.mjs", "scripts/evidence-cleanup.mjs", "scripts/integration-environment.mjs"]) {
      cpSync(name, resolve(root, name), { recursive: true });
    }
    const scenario = registry().get("osm-services");
    const parent = resolve(root, ".artifacts/tutorials", scenario.id);
    mkdirSync(parent, { recursive: true });
    writeFileSync(resolve(parent, "other"), "keep");
    // No application, database environment file or harness in this repository fixture.
    writeFileSync(resolve(root, "fail.cjs"), `
      const fs = require("node:fs");
      const rename = fs.renameSync;
      fs.renameSync = (from, to) => {
        if (String(from).includes(".pending-")) throw Error("publication");
        return rename(from, to);
      };
      require("node:module").syncBuiltinESMExports();
    `);
    const run = (fail) => spawnSync(process.execPath, [process.env.npm_execpath, "run", "tutorial:generate",
      "--", "--scenario", scenario.id, "--manual"], {
      cwd: root, encoding: "utf8", windowsHide: true,
      env: { ...process.env, DATABASE_URL: "invalid", DEMI_PLAYWRIGHT_MODULE: "missing",
        NODE_OPTIONS: fail ? "--require=./fail.cjs" : "" },
    });
    const success = run(false);
    expect(success.status, success.stderr).toBe(0);
    const entries = readdirSync(parent);
    expect(entries).toHaveLength(2);
    const output = resolve(parent, entries.find(name => name !== "other"));
    expect(readdirSync(output)).toEqual(["user-guide.md"]);
    const guide = readFileSync(resolve(output, "user-guide.md"), "utf8");
    const revision = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    expect(guide).toBe(manual(scenario, revision));
    expect(guide).toContain("สำหรับ อสม.");
    expect(guide).toContain(scenario.title);
    expect(guide).not.toMatch(/assigned-round|selector|\/app|mp4|วิดีโอ/);
    const failed = run(true);
    expect(failed.status).toBe(1);
    expect(failed.stderr).toContain("ARTIFACT_PUBLICATION_FAILED");
    expect(readdirSync(parent)).toEqual(entries);
    expect(readFileSync(resolve(parent, "other"), "utf8")).toBe("keep");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
