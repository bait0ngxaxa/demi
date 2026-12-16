import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { resolveArtifactDirectory } from "../artifact-output-path.mjs";
import { fixtures } from "./fixtures.mjs";
import { scenarioHash } from "./manual.mjs";
import { profiles } from "./scenario-schema.mjs";

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/u;

/** @returns {Buffer} */
export function readArtifact(path) {
  assert(lstatSync(path).isFile());
  return readFileSync(path);
}

/** @returns {string} */
export function digest(path) {
  return createHash("sha256").update(readArtifact(path)).digest("hex");
}

/** @returns {object} */
export function resolveClip(root, scenario, device, pin) {
  assert(uuid.test(pin.run) && scenario.devices.includes(device));
  assert(/^[a-f0-9]{40}$/u.test(pin.revision) && pin.disposition?.trim());
  const dir = resolveArtifactDirectory(root, [".artifacts/tutorials", scenario.id, pin.run, device].join("/"));
  const path = join(dir, "tutorial.mp4");
  const manifest = join(dir, "manifest.json"), report = join(dir, "verification.json");
  const m = JSON.parse(readArtifact(manifest));
  const v = JSON.parse(readArtifact(report));
  assert.equal(m.scenario, scenario.id);
  assert.equal(m.role, scenario.role);
  assert.equal(m.device, device);
  assert.equal(m.title, scenario.title);
  assert.equal(m.revision, pin.revision);
  assert.equal(m.verification, "automated checks passed");
  assert.equal(v.decoded, true);
  assert.deepEqual(v.video, m.video);
  assert.deepEqual(m.completed, scenario.steps.filter(s => device === "mobile" || !s.mobileOnly).map(s => s.heading));
  const legacy = scenario.id === "hospital-staff-patient-search" && pin.run === "945b63f7-b9e6-46f8-8542-f32d9e8ae09c" &&
    m.revision === "cfa8807b53201b31caaea9156584a857c7db0249";
  const definition = { ...scenario };
  if (legacy) delete definition.warmup;
  else assert.equal(m.fixture, scenario.fixture);
  // The approved T2B.1 recordings predate explicit capture keys. Reconstruct
  // only those definitions, keeping every displayed step and hash check.
  const captureRevision = {
    "hospital-staff-round-vitals-save": "0bc0deddff8ae361509eacf59cb90b8f465afa96",
    "hospital-staff-patient-baseline-create": "71e21ada1a7ee732819296296c9294ab3ebc214b",
    "hospital-staff-final-assessment": "8b7ad4a949ecfb8c19abade7b2f86ec2d83a47c7",
    "hospital-staff-appointment-create": "7af0de0a0034a7cbfc8e6f7c6b512c2120cd97b5",
    "hospital-staff-appointment-manage": "79d20037becb4affbb586fdd6b75a2eb2d595514",
    "hospital-staff-service-request-process": "79d20037becb4affbb586fdd6b75a2eb2d595514",
    "hospital-staff-round-micro-habit": "c48e19bdef023ec72c2987867ec60595adb07bcf",
    "hospital-staff-program-followup": "f74a81bba202b94cffec145cbf4c8d0114c637f9",
    "hospital-staff-round-routine": "5ea11b4d1d596792a096ad7eaedb93f14baf98ec",
  };
  if (m.role === "MEMBER" && captureRevision[m.scenario] === m.revision) {
    definition.steps = definition.steps.map(step => {
      const historical = { ...step };
      delete historical.capture;
      return historical;
    });
  }
  assert.equal(m.scenarioHash, scenarioHash(definition));
  if (fixtures[scenario.fixture].verify) {
    assert.deepEqual(v.business, { workflow: "mutation", preconditions: "passed", uiSubmission: "passed",
      persistedState: "passed", expectedOutcome: "passed", completion: "passed" });
  }
  const sha256 = digest(path);
  assert.equal(sha256, pin.sha256);
  assert.equal(digest(manifest), pin.manifest);
  assert.equal(digest(report), pin.report);
  assert(pin.review?.trim());
  return { ...pin, scenario: scenario.id, role: m.role, device, path, dirty: m.dirty, scenarioHash: m.scenarioHash,
    media: m.verification, business: v.business ?? "read only", video: m.video };
}

/** @returns {object} */
export function verifyProfile(clip, media) {
  assert.deepEqual(clip.video, { ...profiles[clip.device], codec: "h264", pixelFormat: "yuv420p",
    fps: "25/1", duration: media.frames / 25 });
  return { ...clip, frames: media.frames, profile: media.profile };
}
