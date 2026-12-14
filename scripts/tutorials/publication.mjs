import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { resolveArtifactDirectory } from "../artifact-output-path.mjs";

/** @returns {Promise<string>} */
export async function publish(root, scenario, devices, trace, harness, warm, generate) {
  trace.stage = "publication";
  const parent = resolveArtifactDirectory(root, ".artifacts/tutorials/" + scenario.id);
  mkdirSync(parent, { recursive: true });
  const output = resolve(parent, randomUUID());
  const temp = mkdtempSync(resolve(parent, ".pending-"));
  try {
    trace.device = devices[0];
    await harness({
      role: scenario.role,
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
    trace.stage = "publication";
    renameSync(temp, output);
    return output;
  } catch (error) {
    try {
      rmSync(temp, { recursive: true, force: true });
    } catch {
      trace.cleanup = true;
    }
    throw error;
  }
}
