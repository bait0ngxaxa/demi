import { setTimeout as delay } from "node:timers/promises";
import { fixtures, verifyFixture } from "./fixtures.mjs";
import { manual } from "./manual.mjs";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveArtifactDirectory } from "../artifact-output-path.mjs";

// On Windows a just-finalized recording can still be held open. Retry only
// teardown and the atomic rename, never generation or exclusive writes.
/** @returns {Promise<void>} */
export async function finishFile(operation, platform = process.platform) {
  for (let attempt = 0; ; attempt++) {
    try {
      operation();
      return;
    } catch (error) {
      if (platform !== "win32" || !["EBUSY", "EPERM", "EACCES"].includes(error.code) || attempt >= 4)
        throw error;
      await delay(100 * 2 ** attempt + Math.random() * 50);
    }
  }
}

/** @returns {Promise<string>} */
export async function publish(root, scenario, devices, trace, harness, warm, generate, revision) {
  return publishDirectory(root, scenario, trace, revision, async (temp) => {
    trace.device = devices[0];
    await harness({
      role: scenario.role,
      intake: fixtures[scenario.fixture]?.intake,
      stage: fixtures[scenario.fixture]?.stage,
      closing: fixtures[scenario.fixture]?.closing,
      verifyFixture: (db, fixture) => verifyFixture(db, fixture, scenario),
      trace,
      async record(session, freshSession) {
        await warm(session, scenario, devices[0], undefined, trace);
        for (const device of devices) {
          Object.assign(trace, { device, step: undefined, action: undefined, stage: "fixture" });
          const fresh = await freshSession();
          trace.stage = "publication";
          const dir = resolve(temp, device);
          mkdirSync(dir);
          await generate(fresh, device, dir);
        }
      },
    });
  });
}

/** @returns {Promise<string>} */
export async function publishDirectory(root, scenario, trace, revision, recordVideos) {
  trace.stage = "publication";
  const parent = resolveArtifactDirectory(root, ".artifacts/tutorials/" + scenario.id);
  mkdirSync(parent, { recursive: true });
  const output = resolve(parent, randomUUID());
  const temp = mkdtempSync(resolve(parent, ".pending-"));
  try {
    if (recordVideos) await recordVideos(temp);
    trace.stage = "publication";
    if (revision) writeFileSync(resolve(temp, "user-guide.md"), manual(scenario, revision), { flag: "wx" });
    await finishFile(() => renameSync(temp, output));
    return output;
  } catch (error) {
    try {
      await finishFile(() => rmSync(temp, { recursive: true, force: true }));
    } catch {
      trace.cleanup = true;
    }
    throw error;
  }
}
