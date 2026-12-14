import { describe, expect, it } from "vitest";
import { parseArgs, readingTime, schema } from "./scenario-schema.mjs";
import { place } from "./overlay.mjs";
import osm from "./scenarios/osm-services.mjs";
import { record } from "./recorder.mjs";

describe("tutorial contract", () => {
  it("rejects unknown actions and destinations outside the fixture route inventory", () => {
    expect(schema.parse(osm).completion).toEqual(osm.completion);
    for (const change of [{ action: "post" }, { expected: { ...osm.initial, path: "https://example.com" } }]) {
      expect(schema.safeParse({ ...osm, steps: [{ ...osm.steps[0], ...change }] }).success).toBe(false);
    }
  });
  it("restricts commands to declared scenarios and profiles", () => {
    const args = ["--scenario", osm.id, "--device", "all"];
    expect(parseArgs(args, osm)).toEqual(osm.devices);
    for (const bad of [
      [],
      args.slice(1),
      [...args, "--production"],
      args.with(1, "other"),
      args.with(3, "tablet"),
    ]) {
      expect(() => parseArgs(bad, osm)).toThrow();
    }
  });
  it("allows deliberate pacing and gives longer text more time", () => {
    const step = osm.steps[0];
    expect(readingTime({ ...step, seconds: 8 })).toBe(8000);
    expect(readingTime(step)).toBeGreaterThan(readingTime({ ...step, description: "เลือก" }));
  });
  it("keeps captions inside both viewports and clear of the target", () => {
    for (const [width, height] of [
      [390, 844],
      [1920, 1080],
    ]) {
      for (const top of [0, height / 2, height - 48]) {
        const rect = { top, bottom: top + 48, left: 0, right: 100 };
        const p = place(rect, width, height, 350, 165);
        expect(p.left >= 0 && p.left + 350 <= width && p.top >= 0 && p.top + 165 <= height).toBe(true);
        expect(p.top + 165 < top || p.top > rect.bottom).toBe(true);
      }
    }
    expect(place({ top: 0, bottom: 844, left: 0, right: 390 }, 390, 844, 350, 150)).toBeNull();
  });
  it("closes the context and keeps the first failure", async () => {
    let closed = false;
    const browser = {
      newContext: async () => ({
        route: async () => {
          throw Error("setup");
        },
        close: async () => {
          closed = true;
          throw Error("cleanup");
        },
      }),
    };
    await expect(record({ browser }, osm, "mobile", "unused")).rejects.toThrow("setup");
    expect(closed).toBe(true);
  });
});
