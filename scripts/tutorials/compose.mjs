import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolveArtifactDirectory } from "../artifact-output-path.mjs";
import { registry } from "./registry.mjs";
import { profiles } from "./scenario-schema.mjs";
import { preflight } from "./render.mjs";
import { finishFile } from "./publication.mjs";
import { compositions, timeline, guide } from "./composition.mjs";
import { resolveClip, verifyProfile, readArtifact, digest } from "./composition-input.mjs";
import { assemble, decode, probe } from "./composition-media.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const git = (...args) => execFileSync("git", args, { cwd: root, windowsHide: true, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
let stage = "use --list or --role MEMBER|OSM --validate | --device desktop|mobile|all";

/** @returns {Promise<string>} */
export async function publishSet(repository, base, plan, build) {
  const staging = join(base, "staging");
  mkdirSync(staging);
  await build(staging);
  assert.deepEqual(readdirSync(staging).sort(), ["desktop.mp4", "mobile.mp4", "user-guide.md"]);
  const parent = resolveArtifactDirectory(repository, ".artifacts/deliveries/" + randomUUID());
  mkdirSync(parent, { recursive: true });
  const target = join(parent, plan.id);
  await finishFile(() => renameSync(staging, target));
  return target;
}

async function main(args) {
  if (args.length === 1 && args[0] === "--list") {
    for (const p of compositions.values()) console.log(p.role, p.title, p.devices.join(", "));
    return;
  }
  const plan = compositions.get(args[1]);
  assert(args[0] === "--role" && plan);
  const validate = args.length === 3 && args[2] === "--validate";
  assert(validate || (args.length === 4 && args[2] === "--device" && [...plan.devices, "all"].includes(args[3])));
  const all = validate || args[3] === "all";
  const devices = all ? plan.devices : [args[3]];
  const scenarios = registry();
  stage = "check .artifacts/tutorials/" + plan.id + ".inputs.json and reassess recording changes";
  const parent = resolveArtifactDirectory(root, ".artifacts/tutorials");
  const pins = JSON.parse(readArtifact(join(parent, plan.id + ".inputs.json")));
  assert(pins.composition === plan.id && /^[a-f0-9]{40}$/u.test(pins.reviewedAt));
  const revision = git("rev-parse", "HEAD");
  git("merge-base", "--is-ancestor", pins.reviewedAt, revision);
  git("diff", "--exit-code", "--quiet", pins.reviewedAt, "--", "app", "src", "prisma", "tests/mobile-layout/mobile-layout-fixture.ts", "scripts/mobile-layout*",
    ...["runner", "scenario-schema", "recorder", "fixtures", "registry", "overlay", "render", "manual", "publication"]
      .map(name => "scripts/tutorials/" + name + ".mjs"), "scripts/tutorials/scenarios", "scripts/tutorials/fixtures");
  const inputs = {}, times = {}, reports = {};
  const revisions = new Set();
  for (const device of devices) {
    inputs[device] = plan.chapters.flatMap(c => c.scenarios).map(id => {
      stage = "check source, hashes and verification for " + id + "/" + device;
      const clip = resolveClip(root, scenarios.get(id), device, pins.clips[id][device]);
      if (!revisions.has(clip.revision)) {
        // T2A was squash-merged. Prove the complete tree matches the integrated revision.
        const integrated = clip.revision === "cfa8807b53201b31caaea9156584a857c7db0249"
          ? "cbe340bae950b820ff3ad6fd16131eda81295d88" : clip.revision;
        if (integrated !== clip.revision) {
          assert.equal(git("rev-parse", clip.revision + "^{tree}"), git("rev-parse", integrated + "^{tree}"));
        }
        git("merge-base", "--is-ancestor", integrated, pins.reviewedAt);
        revisions.add(clip.revision);
      }
      return clip;
    });
  }
  stage = "check FFmpeg, libx264 and FFprobe";
  const tools = preflight();
  for (const device of devices) {
    inputs[device] = inputs[device].map(clip => {
      stage = "check stream and decoding for " + clip.scenario + "/" + device;
      console.log(stage);
      const checked = verifyProfile(clip, probe(clip.path, device));
      decode(clip.path);
      return checked;
    });
    assert.equal(new Set(inputs[device].map(clip => clip.sha256)).size, inputs[device].length);
    for (const clip of inputs[device]) assert.deepEqual(clip.profile, inputs[device][0].profile);
    times[device] = timeline(plan, device, inputs[device], scenarios);
  }
  if (validate) return console.log("Validated", plan.id);
  const run = randomUUID();
  const base = resolveArtifactDirectory(root, ".artifacts/tutorials/compositions/" + plan.id + "/" + run);
  mkdirSync(base, { recursive: true });
  console.log(base);
  const save = (name, value) => writeFileSync(join(base, name + ".json"), JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
  save("input-manifest", { composition: plan.id, reviewedAt: pins.reviewedAt, inputs });
  save("timeline", times);
  save("composition-manifest", { plan, run, revision, tools, method: "stream copy", version: 1 });
  stage = "check local Playwright and Chromium";
  const require = createRequire(process.env.DEMI_PLAYWRIGHT_MODULE || import.meta.url);
  const browser = await require(process.env.DEMI_PLAYWRIGHT_MODULE || "playwright").chromium.launch({
    executablePath: process.env.DEMI_CHROMIUM_EXECUTABLE,
  });
  async function build(output) {
    for (const device of devices) {
      stage = "check cards, stream compatibility, chapter times and packets for " + device;
      console.log("Assembling", device);
      const dir = join(base, device);
      mkdirSync(dir);
      const page = await browser.newPage({ viewport: profiles[device] });
      const file = join(output, device + ".mp4");
      reports[device] = await assemble(page, dir, file, times[device], inputs[device]);
      await page.close();
      reports[device].sha256 = digest(file);
      for (const clip of inputs[device]) assert.equal(digest(clip.path), clip.sha256);
    }
    stage = "check manual and atomic publication";
    if (all) {
      const manual = guide(plan, times, revision, scenarios);
      assert(!/\/app\/|testId|hospital-staff-|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|\uFFFD/u.test(manual));
      writeFileSync(join(output, "user-guide.md"), manual, { flag: "wx" });
    }
    save("verification", reports);
    writeFileSync(join(base, "REVIEW.md"), "# " + plan.title +
      "\n\nตรวจภาพการ์ดและ sequence ตาม timeline.json ตรวจรอยต่อและการข้ามบทในวิดีโอจริง รอผู้ตรวจและเจ้าของยืนยัน\n");
  }
  try {
    if (all) console.log(await publishSet(root, base, plan, build));
    else await build(base);
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main(process.argv.slice(2)).catch(() => {
    console.error("Composition failed:", stage);
    process.exitCode = 1;
  });
}
