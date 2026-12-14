import { runCleanupSteps } from "../evidence-cleanup.mjs";
import { execFileSync } from "node:child_process";
import { fixtures } from "./fixtures.mjs";
import { scenarioHash } from "./manual.mjs";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import {
  assertDisposableIntegrationEnvironment,
  readCommittedIntegrationEnvironment,
} from "../integration-environment.mjs";
import { parseArgs } from "./scenario-schema.mjs";
import { registry } from "./registry.mjs";
import { inspect, preflight, render } from "./render.mjs";
import { record } from "./recorder.mjs";

import { diagnostic } from "./diagnostic.mjs";
import { finishFile, publish, publishDirectory } from "./publication.mjs";
const root = resolve(import.meta.dirname, "../..");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", windowsHide: true }).trim();
const trace = { stage: "arguments" };
async function main() {
  const scenarios = registry();
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === "--validate") return console.log("Validated", scenarios.size);
  if (args.length === 1 && args[0] === "--list") {
    for (const s of scenarios.values()) console.log(s.id, s.title, s.role, s.devices.join(", "));
    return;
  }
  const scenario = scenarios.get(args[1]);
  if (!scenario || args[0] !== "--scenario") throw Error("Unknown scenario");
  trace.scenario = scenario.id;
  if (args.length === 3 && args[2] === "--manual") {
    trace.stage = "publication";
    return console.log(await publishDirectory(root, scenario, trace, git("rev-parse", "HEAD")));
  }
  const devices = parseArgs(args, scenario);
  trace.device = devices[0];
  trace.stage = "environment";
  assertDisposableIntegrationEnvironment({
    ...readCommittedIntegrationEnvironment(),
    NODE_ENV: "test",
    ...process.env,
  });
  trace.stage = "media";
  const tools = preflight();
  trace.stage = "chromium";
  const require = createRequire(process.env.DEMI_PLAYWRIGHT_MODULE || import.meta.url);
  const pw = require(process.env.DEMI_PLAYWRIGHT_MODULE || "playwright");
  tools.playwright = require("playwright/package.json").version;
  const probe = await pw.chromium.launch({ executablePath: process.env.DEMI_CHROMIUM_EXECUTABLE });
  let scratch, failure;
  try {
    scratch = mkdtempSync(resolve(tmpdir(), "demi-video-probe-"));
    tools.chromium = probe.version();
    const size = { width: 390, height: 844 };
    const context = await probe.newContext({ viewport: size, recordVideo: { dir: scratch, size } });
    const page = await context.newPage();
    await page.setContent("<p>DEMI</p>");
    // A screenshot can finish before Chromium sends its first recording frame.
    // Exercise actual repaints in the disposable media probe only.
    await page.evaluate(async () => {
      for (let frame = 0; frame < 12; frame++) {
        document.body.style.paddingLeft = frame * 4 + "px";
        await new Promise(requestAnimationFrame);
      }
    });
    const video = page.video();
    await context.close();
    inspect(await video.path(), "mobile", false);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    const failed = await runCleanupSteps([
      ["probe", () => probe.close()],
      [
        "scratch",
        () => {
          if (scratch) return finishFile(() => rmSync(scratch, { recursive: true, force: true }));
        },
      ],
    ]);
    if (failed.length) {
      trace.cleanup = true;
      if (!failure) {
        trace.stage = "cleanup";
        throw failed[0].error;
      }
    }
  }
  trace.stage = "publication";
  const revision = git("rev-parse", "HEAD");
  const dirty = Boolean(git("status", "--porcelain"));
  const { runBrowserHarness } = await import("../mobile-layout-audit.mjs");
  const output = await publish(
    root,
    scenario,
    devices,
    trace,
    runBrowserHarness,
    record,
    async (session, device, dir) => {
      const { video, trim, observed } = await record(session, scenario, device, dir, trace);
      let business;
      if (fixtures[scenario.fixture].verify) {
        trace.stage = "persistence";
        await session.verifyOutcome(observed);
        business = { workflow: "mutation", preconditions: "passed", uiSubmission: "passed",
          persistedState: "passed", expectedOutcome: "passed", completion: "passed" };
      }
      trace.stage = "finalization";
      const raw = await video.path();
      const report = render(raw, resolve(dir, "tutorial.mp4"), device, trim, trace);
      trace.stage = "publication";
      await finishFile(() => rmSync(raw));
      const write = (name, data) =>
        writeFileSync(resolve(dir, name), JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
      write("verification.json", { ...report, business, decoded: true, visualReview: "manual review required" });
      write("manifest.json", {
        scenario: scenario.id,
        title: scenario.title,
        role: scenario.role,
        fixture: scenario.fixture,
        device,
        generated: new Date().toISOString(),
        revision,
        dirty,
        tools,
        video: report.video,
        scenarioHash: scenarioHash(scenario),
        completed: scenario.steps.filter(step => device === "mobile" || !step.mobileOnly).map((s) => s.heading),
        verification: "automated checks passed",
      });
    },
    revision,
  );
  console.log(output);
}
await main().catch(() => {
  console.error(JSON.stringify(diagnostic(trace)));
  process.exitCode = 1;
});
