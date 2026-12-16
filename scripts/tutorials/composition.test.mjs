import { afterEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { hospital, osm, validateComposition, guide, timeline } from "./composition.mjs";
import { registry } from "./registry.mjs";
import { scenarioHash } from "./manual.mjs";
import { digest, resolveClip, verifyProfile } from "./composition-input.mjs";
import { assemble, decode, probe } from "./composition-media.mjs";
import { publishSet } from "./compose.mjs";

vi.mock("node:child_process", async importOriginal => ({ ...await importOriginal(), execFileSync: vi.fn() }));
const ids = hospital.chapters.flatMap(c => c.scenarios);
const scenarios = registry();
const clips = device => ids.map(scenario => ({ scenario, device, frames: device === "desktop" ? 751 : 802 }));
const scratch = [];
function workspace() {
  const dir = mkdtempSync(join(tmpdir(), "composition-"));
  scratch.push(dir);
  mkdirSync(join(dir, ".artifacts"));
  return dir;
}
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
  vi.resetAllMocks();
});

it("orders the entire registry for MEMBER regardless of registration order", () => {
  expect(validateComposition(hospital, new Map([...scenarios].reverse()))).toEqual(hospital);
  expect(ids).toHaveLength(36);
  expect(hospital.chapters.map(c => c.scenarios.length)).toEqual([1, 4, 2, 9, 6, 4, 5, 5]);
  expect(ids[0]).toBe("hospital-staff-patient-search");
  expect(ids.at(-1)).toBe("hospital-staff-hospital-report");
});

it("rejects empty, incomplete, unknown, foreign and duplicate references and device errors", () => {
  for (const change of [
    p => p.chapters[0].scenarios.pop(), p => p.chapters[1].scenarios.pop(),
    p => p.chapters[0].scenarios.push(ids[1]), p => p.chapters[0].scenarios.push("unknown"),
    p => p.chapters[0].id = p.chapters[1].id, p => p.role = "OWNER",
    p => p.devices.push("tablet"), p => p.devices.push("mobile"),
  ]) {
    const plan = structuredClone(hospital);
    change(plan);
    expect(() => validateComposition(plan)).toThrow();
  }
});

it("uses exact independent frame counts for topics, chapter cards and the final frame", () => {
  const videos = {};
  for (const device of hospital.devices) {
    const source = clips(device);
    const t = timeline(hospital, device, source);
    videos[device] = t;
    expect(t.topics.map(s => s.scenario)).toEqual(ids);
    expect(t.topics[0].start).toBe(10000);
    expect(t.chapters[1].start).toBe(t.topics[0].start + (t.segments[2].frames + source[0].frames) * 40);
    let frames = 0;
    for (const segment of t.segments) {
      expect(segment.start).toBe(frames * 40);
      frames += segment.frames;
    }
    expect(t.duration).toBe(frames * 40);
    expect(t.chapters.at(-1).end).toBe(t.duration);
    for (const bad of [source.slice(1), [...source, source[0]], source.reverse()]) {
      expect(() => timeline(hospital, device, bad)).toThrow();
    }
  }
  expect(videos.desktop.duration).not.toBe(videos.mobile.duration);
  const text = guide(hospital, videos, "revision");
  expect(text.match(/^### /gmu)).toHaveLength(36);
  expect(text).toContain("เฉพาะโทรศัพท์มือถือ");
  expect(text).toContain("คอมพิวเตอร์ 00:00:10.00 · โทรศัพท์มือถือ 00:00:10.00");
  expect(text).not.toMatch(/\/app\/|testId|selector|hospital-staff-|\uFFFD/u);
  let previous = 0;
  for (const key of ids) {
    const at = text.indexOf("### " + scenarios.get(key).title + "\n");
    expect(at).toBeGreaterThan(previous);
    previous = at;
  }
});

it("binds a mutation to a single safe, verified run even if other directories exist", () => {
  const base = workspace(), s = scenarios.get("hospital-staff-appointment-create");
  const pin = { run: "00000000-0000-4000-8000-000000000000", revision: "a".repeat(40), disposition: "reviewed", review: "pending" };
  const dir = join(base, ".artifacts/tutorials", s.id, pin.run, "desktop");
  mkdirSync(dir, { recursive: true });
  const resolve = () => resolveClip(base, s, "desktop", pin);
  expect(resolve).toThrow();
  const video = { width: 1920, height: 1080, fps: "25/1", codec: "h264", pixelFormat: "yuv420p", duration: 2 };
  const m = { scenario: s.id, scenarioHash: scenarioHash(s), fixture: s.fixture, role: s.role, title: s.title,
    revision: pin.revision, device: "desktop", verification: "automated checks passed", video,
    completed: s.steps.filter(step => !step.mobileOnly).map(step => step.heading) };
  const v = { video, decoded: true, business: { workflow: "mutation", preconditions: "passed", uiSubmission: "passed",
    persistedState: "passed", expectedOutcome: "passed", completion: "passed" } };
  function save(file, value) {
    writeFileSync(join(dir, file), JSON.stringify(value));
    return digest(join(dir, file));
  }
  pin.sha256 = save("tutorial.mp4", "bytes");
  pin.report = save("verification.json", v);
  for (const change of [{ role: "OSM" }, { scenario: ids[0] }, { device: "mobile" }, { revision: "b".repeat(40) }, { scenarioHash: "bad" }]) {
    pin.manifest = save("manifest.json", { ...m, ...change });
    expect(resolve).toThrow();
  }
  pin.manifest = save("manifest.json", m);
  for (const change of [{ decoded: false }, { business: undefined }, { business: { ...v.business, persistedState: "failed" } }]) {
    pin.report = save("verification.json", { ...v, ...change });
    expect(resolve).toThrow();
  }
  pin.report = save("verification.json", v);
  mkdirSync(join(dir, "../../other-run"));
  expect(verifyProfile(resolve(), { frames: 50 }).frames).toBe(50);
  expect(() => verifyProfile(resolve(), { frames: 49 })).toThrow();
  const previous = { ...s, steps: s.steps.map(step => {
    const copy = { ...step };
    delete copy.capture;
    return copy;
  }) };
  const historical = { ...pin, revision: "7af0de0a0034a7cbfc8e6f7c6b512c2120cd97b5" };
  historical.manifest = save("manifest.json", { ...m, revision: historical.revision, scenarioHash: scenarioHash(previous) });
  expect(resolveClip(base, s, "desktop", historical).scenarioHash).toBe(scenarioHash(previous));
  expect(() => resolveClip(base, { ...s, purpose: "เปลี่ยนเนื้อหา" }, "desktop", historical)).toThrow();
  pin.manifest = save("manifest.json", m);
  for (const change of [{ run: "../escape" }, { sha256: "wrong" }, { disposition: "" }]) {
    expect(() => resolveClip(base, s, "desktop", { ...pin, ...change })).toThrow();
  }
});

it("checks the stream layout, timestamps, profile and chapter bounds", () => {
  const stream = { codec_type: "video", codec_name: "h264", codec_tag_string: "avc1", width: 390, height: 844,
    nb_frames: "50", has_b_frames: 2, pix_fmt: "yuv420p", sample_aspect_ratio: "1:1", field_order: "progressive",
    avg_frame_rate: "25/1", r_frame_rate: "25/1", time_base: "1/12800", start_pts: 0, duration_ts: 25600, extradata_hash: "hash" };
  const file = join(workspace(), "test.mp4");
  writeFileSync(file, "0moovmdat");
  const chapters = [{ title: "บทนำ", start: 0, end: 1000 }, { title: "บทแรก", start: 1000, end: 2000 }];
  const tracks = chapters.map(c => ({ tags: { title: c.title }, start_time: c.start / 1000, end_time: c.end / 1000 }));
  function check(streams, metadata = tracks) {
    execFileSync.mockReturnValueOnce(JSON.stringify({ streams, chapters: metadata, format: { format_name: "mp4", duration: 2 } }));
    return probe(file, "mobile", chapters);
  }
  expect(check([stream]).frames).toBe(50);
  for (const change of [{ time_base: "1/25" }, { pix_fmt: "rgb" }, { start_pts: 1 }, { width: 1920 }]) {
    expect(() => check([{ ...stream, ...change }])).toThrow();
  }
  expect(() => check([stream, { codec_type: "audio" }])).toThrow();
  expect(() => check([stream], [tracks[0], { ...tracks[1], start_time: 0.8 }])).toThrow();
  execFileSync.mockImplementationOnce(() => { throw Error("encoder failed"); });
  expect(() => decode(file)).toThrow("encoder failed");
  execFileSync.mockReturnValueOnce("lavfi.black_start=0");
  expect(() => decode(file)).toThrow();
});

it("never publishes partial results or overwrites an earlier release", async () => {
  const base = workspace();
  const publish = build => publishSet(base, mkdtempSync(join(base, "run")), hospital, build);
  const files = ["desktop.mp4", "mobile.mp4", "user-guide.md"];
  const previous = await publish(dir => files.forEach(name => writeFileSync(join(dir, name), "test")));
  const releases = join(base, ".artifacts/deliveries");
  const before = readdirSync(releases);
  await expect(publish(() => { throw Error("first device"); })).rejects.toThrow();
  await expect(publish(dir => writeFileSync(join(dir, files[0]), "partial"))).rejects.toThrow();
  await expect(publish(async dir => {
    writeFileSync(join(dir, files[0]), "desktop");
    await assemble(null, dir, "", { segments: [{ start: 0, scenario: ids[0] }] }, []);
  })).rejects.toThrow();
  expect(readdirSync(releases)).toEqual(before);
  expect(readdirSync(previous).sort()).toEqual(files);
});

it("covers every OSM topic once, in eight chapters, without MEMBER scenes", () => {
  const scenes = osm.chapters.flatMap(c => c.scenarios);
  expect(osm.chapters).toHaveLength(8);
  expect(scenes[0]).toBe("osm-workspace-navigation");
  expect(scenes.at(-1)).toBe("osm-program-report");
  expect(scenes.toSorted()).toEqual([...scenarios.values()].filter(s => s.role === "OSM").map(s => s.id).sort());
  for (const replacement of [[], [ids[0]], [scenes[0], scenes[0]]]) {
    const changed = structuredClone(osm);
    changed.chapters[0].scenarios.splice(0, 1, ...replacement);
    expect(() => validateComposition(changed)).toThrow();
  }
  expect(() => validateComposition({ ...osm, role: "MEMBER" })).toThrow();
});
