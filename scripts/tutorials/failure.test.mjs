import { it, expect, vi, beforeEach } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { tmpdir } from "node:os";
import { preflight, render, inspect } from "./render.mjs";
import { publish } from "./publication.mjs";
import { diagnostic } from "./diagnostic.mjs";
import { schema } from "./scenario-schema.mjs";
import osm from "./scenarios/osm-services.mjs";

vi.mock("node:child_process", () => ({ execFileSync: vi.fn() }));
const raw = {
  streams: [{ codec_type: "video", width: 390, height: 844, avg_frame_rate: "25/1" }],
  format: { format_name: "webm", duration: "4" },
};
beforeEach(() => { execFileSync.mockReset(); });
it.each(["ffmpeg", "ffprobe", "libx264"])("rejects missing %s", (missing) => {
  execFileSync.mockImplementation((tool) => {
    if (tool === missing) throw Error("missing");
    return missing === "libx264" ? "libx265" : "libx264 version 1";
  });
  expect(preflight).toThrow();
});
it.each([
  {},
  { ...raw, streams: [] },
  { ...raw, streams: [...raw.streams, { codec_type: "audio" }] },
  { ...raw, format: { format_name: "webm", duration: "0" } },
  { ...raw, streams: [{ ...raw.streams[0], width: 780 }] },
])("rejects invalid recording", (data) => {
  execFileSync.mockReturnValue(JSON.stringify(data));
  expect(() => inspect("raw", "mobile", false)).toThrow();
});
it.each(["encoding", "verification"])("propagates %s failure", (stage) => {
  const trace = {};
  execFileSync.mockReturnValueOnce(JSON.stringify(raw));
  if (stage === "verification") execFileSync.mockReturnValueOnce("");
  execFileSync.mockImplementation(() => {
    throw Error("subprocess");
  });
  expect(() => render("raw", "output", "mobile", 0, trace)).toThrow("subprocess");
  expect(trace.stage).toBe(stage);
});
it("uses only safe diagnostic fields and retains the primary failure", () => {
  const trace = {
    scenario: osm.id,
    device: "mobile",
    stage: "presentation",
    action: "wait",
    step: 2,
    cleanup: true,
  };
  const result = diagnostic({ ...trace, issue: "secret", message: "secret", target: "secret" });
  expect(JSON.stringify(result)).not.toContain("secret");
  expect(result).toMatchObject({ step: 2, category: "OVERLAY_INTERRUPTED", cleanup: "CLEANUP_FAILED" });
  expect(schema.safeParse({ ...osm, role: "PUBLIC" }).success).toBe(false);
});
it("isolates warmup and repeated devices and publishes only after complete cleanup", async () => {
  const root = mkdtempSync(resolve(tmpdir(), "tutorial-test-"));
  const parent = resolve(root, ".artifacts/tutorials", osm.id);
  const trace = {};
  try {
    mkdirSync(resolve(parent, "unrelated"), { recursive: true });
    const harness = async (task) => task.record({}, async () => ({ done: false }));
    const warm = async (session) => {
      session.done = true;
    };
    const generate = async (session, device, dir) => {
      expect(session.done).toBe(false);
      session.done = true;
      writeFileSync(resolve(dir, "proof"), device);
    };
    for (const devices of [osm.devices, [...osm.devices].reverse()]) {
      const output = await publish(root, osm, devices, trace, harness, warm, generate);
      expect(readdirSync(output).sort()).toEqual(["desktop", "mobile"]);
    }
    const previous = readdirSync(parent);
    expect(previous.length).toBe(3);
    for (const stage of ["warm", "fixture", "submission", "persistence"]) {
      const fail = () => { throw Error(stage); };
      const session = { verifyOutcome: fail };
      const start = task => task.record({}, async () => stage === "fixture" ? fail() : session);
      await expect(publish(root, osm, osm.devices, trace, start, stage === "warm" ? fail : warm,
        async (fresh, device, dir) => {
          writeFileSync(resolve(dir, "partial"), device);
          if (stage === "submission") fail();
          await fresh.verifyOutcome();
        })).rejects.toThrow(stage);
      expect(readdirSync(parent)).toEqual(previous);
    }
    for (const failed of osm.devices) {
      await expect(
        publish(root, osm, osm.devices, trace, harness, warm, async (...args) => {
          if (args[1] === failed) throw Error("record");
          await generate(...args);
        }),
      ).rejects.toThrow("record");
      expect(trace.device).toBe(failed);
      expect(readdirSync(parent)).toEqual(previous);
    }
    await expect(
      publish(
        root,
        osm,
        osm.devices,
        trace,
        async (task) => {
          await harness(task);
          throw Error("cleanup");
        },
        warm,
        generate,
      ),
    ).rejects.toThrow("cleanup");
    expect(readdirSync(parent)).toEqual(previous);
    await expect(
      publish(root, osm, osm.devices, trace, harness, warm, async (...args) => {
        await generate(...args);
        if (args[1] === "mobile") rmSync(resolve(args[2], ".."), { recursive: true });
      }),
    ).rejects.toThrow();
    expect(trace.stage).toBe("publication");
    expect(readdirSync(parent)).toEqual(previous);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
