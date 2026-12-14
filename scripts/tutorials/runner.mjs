import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { resolveArtifactDirectory } from "../artifact-output-path.mjs";
import {
  assertDisposableIntegrationEnvironment,
  readCommittedIntegrationEnvironment,
} from "../integration-environment.mjs";
import { runBrowserHarness } from "../mobile-layout-audit.mjs";
import { parseArgs, schema } from "./scenario-schema.mjs";
import osm from "./scenarios/osm-services.mjs";
import { inspect, preflight, render } from "./render.mjs";
import { record } from "./recorder.mjs";

const root = resolve(import.meta.dirname, "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true }).trim();
let stage = "scenario or arguments";
async function main() {
  const scenario = schema.parse(osm);
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--list")
    return console.log(scenario.id, scenario.title, scenario.devices.join(", "));
  const devices = parseArgs(args, scenario);
  stage = "disposable environment";
  assertDisposableIntegrationEnvironment({
    ...readCommittedIntegrationEnvironment(),
    NODE_ENV: "test",
    ...process.env,
  });
  stage = "FFmpeg / FFprobe / libx264";
  const tools = preflight();
  stage = "Playwright / Chromium";
  const require = createRequire(process.env.DEMI_PLAYWRIGHT_MODULE || import.meta.url);
  const pw = require("playwright");
  tools.playwright = require("playwright/package.json").version;
  const probe = await pw.chromium.launch({ executablePath: process.env.DEMI_CHROMIUM_EXECUTABLE });
  const scratch = mkdtempSync(resolve(tmpdir(), "demi-video-probe-"));
  try {
    tools.chromium = probe.version();
    const size = { width: 390, height: 844 };
    const context = await probe.newContext({ viewport: size, recordVideo: { dir: scratch, size } });
    const page = await context.newPage();
    await page.setContent("<p>DEMI</p>");
    await page.screenshot();
    const video = page.video();
    await context.close();
    inspect(await video.path(), "mobile", false);
  } finally {
    try {
      await probe.close();
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }
  stage = "artifact preflight";
  const revision = git("rev-parse", "HEAD");
  const dirty = Boolean(git("status", "--porcelain"));
  const parent = resolveArtifactDirectory(root, ".artifacts/tutorials/" + scenario.id);
  mkdirSync(parent, { recursive: true });
  const temp = mkdtempSync(resolve(parent, ".pending-"));
  const output = resolve(parent, randomUUID());
  try {
    stage = "disposable database, fixture, server or authentication";
    await runBrowserHarness({
      role: scenario.role,
      async record(session) {
        for (const device of devices) {
          stage = device + " recording";
          const dir = resolve(temp, device);
          mkdirSync(dir);
          const { video, trim } = await record(session, scenario, device, dir);
          stage = device + " encoding and verification";
          const raw = await video.path();
          const report = render(raw, resolve(dir, "tutorial.mp4"), device, trim);
          rmSync(raw);
          const write = (name, data) =>
            writeFileSync(resolve(dir, name), JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
          write("verification.json", { ...report, decoded: true, visualReview: "manual review required" });
          write("manifest.json", {
            scenario: scenario.id,
            title: scenario.title,
            role: scenario.role,
            device,
            generated: new Date().toISOString(),
            revision,
            dirty,
            tools,
            video: report.video,
            scenarioHash: createHash("sha256").update(JSON.stringify(scenario)).digest("hex"),
            completed: scenario.steps.map((s) => s.heading),
            verification: "automated checks passed",
          });
        }
        stage = "cleanup";
      },
    });
    stage = "publish";
    renameSync(temp, output);
    console.log(output);
  } catch (error) {
    try {
      rmSync(temp, { recursive: true, force: true });
    } catch {
      console.error("Pending directory cleanup failed");
    }
    throw error;
  }
}
await main().catch((error) => {
  console.error("Tutorial failed during", stage, error.code ?? error.name);
  process.exitCode = 1;
});
