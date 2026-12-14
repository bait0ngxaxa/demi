import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import { manual, scenarioHash } from "./manual.mjs";
import { finishFile } from "./publication.mjs";
import { register, registry } from "./registry.mjs";

it("only retries temporary Windows file contention and propagates other failures", async () => {
  let calls = 0;
  const busy = Object.assign(Error("busy"), { code: "EBUSY" });
  await finishFile(() => { if (++calls === 1) throw busy; }, "win32");
  expect(calls).toBe(2);
  await expect(finishFile(() => { throw busy; }, "linux")).rejects.toBe(busy);
  const missing = Object.assign(Error("missing"), { code: "ENOENT" });
  await expect(finishFile(() => { throw missing; }, "win32")).rejects.toBe(missing);
});

const scenarios = registry();
const osm = scenarios.get("osm-services");

it("rejects duplicate IDs and incompatible roles, paths, fixtures or devices", () => {
  expect(() => register([osm, osm])).toThrow();
  for (const change of [
    { role: "PUBLIC" }, { fixture: "personal-medication" }, { fixture: {} },
    { devices: ["tablet"] }, { initial: scenarios.get("patient-medications").initial },
  ]) expect(() => register([{ ...osm, ...change }])).toThrow();
});

it.each([...scenarios.values()])("renders only instructional fields for $id", scenario => {
  const guide = manual(scenario, "abc123");
  expect(guide).toContain("# " + scenario.title);
  expect(guide).toContain(scenarioHash(scenario).slice(0, 12));
  expect(guide).not.toMatch(/\/app|fixture|testId|selector|target|password|storageState/);
  expect(guide.split("\n").filter(line => /^\d+\./.test(line))).toEqual(
    scenario.steps.map((step, i) => `${i + 1}. **${step.heading}** — ${step.description}`),
  );
});

function cli(...args) {
  return spawnSync(process.execPath, ["scripts/tutorials/runner.mjs", ...args], {
    encoding: "utf8", windowsHide: true,
    env: { ...process.env, PATH: "", DATABASE_URL: "invalid", DEMI_PLAYWRIGHT_MODULE: "missing" },
  });
}

it("discovers and validates without database, media or browser dependencies", () => {
  const list = cli("--list");
  expect(list.status).toBe(0);
  expect(list.stdout.trim().split(/\r?\n/)).toEqual([...scenarios.values()].map(
    s => [s.id, s.title, s.role, s.devices.join(", ")].join(" "),
  ));
  expect(cli("--validate").status).toBe(0);
  expect(cli("--validate", "--list").status).toBe(1);
});

it("reports only known scenario IDs on invalid arguments", () => {
  for (const id of ["patient-medications", "private-unknown"]) {
    const result = cli("--scenario", id, "--device", "tablet");
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stderr).scenario).toBe(scenarios.get(id)?.id);
    expect(result.stderr).not.toContain("private-unknown");
  }
});
