// Workspace LIFF entry presentation captures. The rules are in docs/design/visual-identity.md, "Workspace LIFF entry".
// Renders the production WorkspaceLiffEntryScreen for each of its eight states in real Next.js and Chromium.
// A fixture page exists only in a disposable source copy; production source gets no state switch, delay or flag.
// The slow-loading hint is captured by waiting for its real five-second timer.
// Requires Playwright installed outside the repository (DEMI_PLAYWRIGHT_MODULE); no database or LINE SDK is used.
//
//   node scripts/workspace-liff-entry-visual.mjs [--output <dir>] [--baseline <git-ref>] [--compare <before-dir>]
//
// --baseline renders app/workspace-liff-entry.tsx from <git-ref> in the copy, for before captures.
// --compare composes before | after sheets from an earlier run into <output>/compare.
// Both directories must be inside .artifacts/ and must not overlap. A rerun removes only the files listed in the
// output's manifest from the previous run; unlisted content stops the run.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";

import { assertSeparateDirectories, prepareOutputDirectory, resolveArtifactDirectory, writeOutputManifest } from "./artifact-output-path.mjs";
import { runCleanupSteps, settleRun } from "./evidence-cleanup.mjs";
import { assertDisposableIntegrationEnvironment, readCommittedIntegrationEnvironment } from "./integration-environment.mjs";

const root = resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const argument = (name) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? null : process.argv[index + 1] ?? null;
};
const output = resolveArtifactDirectory(root, argument("--output") ?? ".artifacts/workspace-liff-entry-visual");
const baseline = argument("--baseline");
const compareWith = process.argv.includes("--compare") ? resolveArtifactDirectory(root, argument("--compare"), "--compare") : null;
if (compareWith) assertSeparateDirectories(output, compareWith);
/** Files this run wrote, relative to `output`; recorded as the manifest even when the run fails. */
const written = [];

export const ENTRY_STATES = [
  "CONTINUING", "INITIALIZING", "REDIRECTING",
  "INIT_FAILED", "UNAVAILABLE", "NAVIGATION_INVALID", "LOOP_STOPPED", "CONTINUATION_FAILED",
];
const BUSY_STATES = new Set(["CONTINUING", "INITIALIZING", "REDIRECTING"]);
const VIEWPORTS = [320, 360, 390, 430, 1440].map((width) => ({ width, height: width < 1024 ? 740 : 900 }));
const SLOW_HINT_CAPTURES = [
  { state: "CONTINUING", width: 390 }, { state: "INITIALIZING", width: 390 }, { state: "REDIRECTING", width: 390 },
  { state: "INITIALIZING", width: 320 },
];
const fixtureRoute = "/workspace-liff-entry-visual-fixture";

function inside(parent, child) {
  const path = relative(parent, child);
  return path && !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`);
}
function listen(server) {
  return new Promise((done, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => done(server.address().port));
  });
}

/** Runs in the page. Presentation facts used by the summary and its assertions. */
function inspectEntry() {
  const main = document.querySelector("main");
  const section = main?.querySelector("section");
  const status = main?.querySelector('[role="status"]');
  const heading = main?.querySelector("h1");
  const images = [...(main?.querySelectorAll("img") ?? [])];
  const rect = (element) => {
    if (!element) return null;
    const box = element.getBoundingClientRect();
    return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
  };
  return {
    title: heading?.textContent ?? null,
    text: (status?.textContent ?? "").replace(/\s+/gu, " ").trim(),
    busy: section?.getAttribute("aria-busy") ?? null,
    live: status?.getAttribute("aria-live") ?? null,
    labelledBy: section?.getAttribute("aria-labelledby") ?? null,
    spinner: Boolean(main?.querySelector(".motion-safe\\:animate-spin")),
    controls: main?.querySelectorAll("a,button,input,select,textarea,[tabindex],[role=button],[role=link]").length ?? -1,
    images: images.map((image) => ({
      src: new URL(image.src).pathname, alt: image.getAttribute("alt"), hidden: image.getAttribute("aria-hidden"),
      loaded: image.complete && image.naturalWidth > 0, box: rect(image),
    })),
    headingBox: rect(heading),
    sectionBox: rect(section),
    sectionBorder: section ? getComputedStyle(section).borderTopColor : null,
    overflow: document.documentElement.scrollWidth - window.innerWidth,
  };
}

async function composeComparisons(beforeDir, afterDir) {
  const sharp = require("sharp");
  const target = resolve(afterDir, "compare");
  mkdirSync(target, { recursive: true });
  const names = JSON.parse(readFileSync(resolve(afterDir, "summary.json"), "utf8")).map(({ file }) => file);
  for (const name of names) {
    const before = resolve(beforeDir, name);
    const after = resolve(afterDir, name);
    if (!existsSync(before)) continue;
    const [left, right] = await Promise.all([sharp(before).metadata(), sharp(after).metadata()]);
    const gap = 24;
    const width = left.width + gap + right.width;
    const height = Math.max(left.height, right.height);
    await sharp({ create: { width, height, channels: 3, background: "#ffffff" } })
      .composite([{ input: before, left: 0, top: 0 }, { input: after, left: left.width + gap, top: 0 }])
      .png().toFile(resolve(target, name));
    written.push(`compare/${name}`);
  }
}

/** One sheet per width: the eight states in order, cropped to the occupied top of each capture. */
async function composeStateSheets(directory, results) {
  const sharp = require("sharp");
  for (const { width } of VIEWPORTS) {
    const cells = ENTRY_STATES.map((state) => results.find((row) => row.state === state && row.width === width && !row.slow));
    const cropHeight = Math.min(Math.max(...cells.map(({ sectionBox }) => sectionBox.y + sectionBox.height)) + 32, width < 1024 ? 740 : 900);
    const columns = width < 1024 ? 4 : 2;
    const gap = 16;
    const sheetWidth = columns * width + (columns - 1) * gap;
    const rows = Math.ceil(cells.length / columns);
    const composites = await Promise.all(cells.map(async ({ file }, index) => ({
      input: await sharp(resolve(directory, file)).extract({ left: 0, top: 0, width, height: cropHeight }).png().toBuffer(),
      left: (index % columns) * (width + gap),
      top: Math.floor(index / columns) * (cropHeight + gap),
    })));
    await sharp({ create: { width: sheetWidth, height: rows * cropHeight + (rows - 1) * gap, channels: 3, background: "#ffffff" } })
      .composite(composites).png().toFile(resolve(directory, `states-${width}.png`));
    written.push(`states-${width}.png`);
  }
}

let temporary;
let server;
let browser;
let prepared = false;
/** The run outcome, kept apart from cleanup so a cleanup failure cannot mask it. */
let run = { failed: false };
const provider = createServer((request, response) => {
  // No session exists: every Supabase Auth call answers as signed out.
  response.writeHead(401, { "content-type": "application/json", "cache-control": "no-store", "x-supabase-api-version": "2024-01-01" });
  response.end(JSON.stringify({ code: "session_not_found", message: "Synthetic signed-out provider" }));
});
try {
  // Before any server or browser work, so an unusable output directory fails fast.
  prepareOutputDirectory(output);
  prepared = true;
  const environment = { ...readCommittedIntegrationEnvironment(), NODE_ENV: "test" };
  assertDisposableIntegrationEnvironment(environment);
  const { chromium } = process.env.DEMI_PLAYWRIGHT_MODULE
    ? await import(pathToFileURL(resolve(process.env.DEMI_PLAYWRIGHT_MODULE)).href)
    : require("playwright");
  const authUrl = `http://127.0.0.1:${await listen(provider)}`;

  temporary = mkdtempSync(resolve(tmpdir(), "demi-liff-entry-visual-"));
  assert(inside(resolve(tmpdir()), resolve(temporary)));
  const files = spawnSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8", windowsHide: true });
  assert.equal(files.status, 0);
  for (const name of new Set(files.stdout.split("\0").filter(Boolean))) {
    if (name === ".env" || name.startsWith(".env.") || name.startsWith(".git/") || name.startsWith("node_modules/") || name.startsWith(".next/") || name.startsWith(".artifacts/")) continue;
    const target = resolve(temporary, name);
    assert(inside(temporary, target));
    if (!existsSync(resolve(root, name))) continue;
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(resolve(root, name), target);
  }
  symlinkSync(resolve(root, "node_modules"), resolve(temporary, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  if (baseline) {
    const original = spawnSync("git", ["show", `${baseline}:app/workspace-liff-entry.tsx`], { cwd: root, encoding: "utf8", windowsHide: true });
    assert.equal(original.status, 0, original.stderr);
    writeFileSync(resolve(temporary, "app/workspace-liff-entry.tsx"), original.stdout, "utf8");
  }
  // The only additions to the copy: a fixture page that renders the production screen, and screenshot config.
  mkdirSync(resolve(temporary, `app${fixtureRoute}`), { recursive: true });
  writeFileSync(resolve(temporary, `app${fixtureRoute}/page.tsx`), `import { WorkspaceLiffEntryScreen, type WorkspaceLiffEntryState } from "../workspace-liff-entry";

const states = ${JSON.stringify(ENTRY_STATES)} as const;

export default async function Fixture({ searchParams }: { searchParams: Promise<{ state?: string }> }): Promise<React.JSX.Element> {
  const { state } = await searchParams;
  const selected = states.find((candidate) => candidate === state);
  if (!selected) throw new Error("Unknown fixture state");
  return <WorkspaceLiffEntryScreen state={selected as WorkspaceLiffEntryState} />;
}
`, "utf8");
  const commonRoot = (() => {
    let candidate = resolve(root);
    while (!inside(candidate, temporary)) candidate = dirname(candidate);
    return candidate.replaceAll("\\", "/");
  })();
  const configPath = resolve(temporary, "next.config.ts");
  const config = readFileSync(configPath, "utf8");
  assert(config.includes("const nextConfig: NextConfig = {"), "next.config.ts no longer declares nextConfig as expected");
  writeFileSync(configPath, config.replace("const nextConfig: NextConfig = {",
    `const nextConfig: NextConfig = { devIndicators: false, turbopack: { root: ${JSON.stringify(commonRoot)} }, outputFileTracingRoot: ${JSON.stringify(commonRoot)},`), "utf8");

  const portProbe = createServer();
  const port = await listen(portProbe);
  await new Promise((done) => portProbe.close(done));
  const base = `http://127.0.0.1:${port}`;
  const system = Object.fromEntries(Object.entries(process.env).filter(([name]) => ["PATH", "Path", "PATHEXT", "SystemRoot", "WINDIR", "TEMP", "TMP", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "ComSpec"].includes(name)));
  const serverEnvironment = { ...system, ...environment, NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1",
    NEXT_PUBLIC_SUPABASE_URL: authUrl, NEXT_PUBLIC_SUPABASE_ANON_KEY: "sb_publishable_liff_entry_visual",
    IDENTITY_HASH_SECRET: randomBytes(32).toString("base64url"), DEMI_APP_SIGNING_SECRET: randomBytes(32).toString("base64url"), SUPABASE_SERVICE_ROLE_KEY: "sb_secret_liff_entry_visual",
    DEMI_NATIONAL_ID_KEYS: `1:${randomBytes(32).toString("base64")}`, DEMI_NATIONAL_ID_KEY_CURRENT: "1",
    SUPABASE_PATIENT_EVIDENCE_BUCKET: "patient-evidence", DEMI_HOSPITAL_REPORTING_CURSOR_SECRET: randomBytes(32).toString("base64url"),
    DEMI_LINE_PUBLIC_ORIGIN: "https://demi.example.org" };
  server = spawn(process.execPath, [resolve(root, "node_modules/next/dist/bin/next"), "dev", "--hostname", "127.0.0.1", "--port", String(port)], {
    cwd: temporary, windowsHide: true, stdio: ["ignore", "pipe", "pipe"], env: serverEnvironment,
  });
  let log = "";
  server.stdout.on("data", (chunk) => { log = (log + chunk).slice(-12000); });
  server.stderr.on("data", (chunk) => { log = (log + chunk).slice(-12000); });
  const deadline = Date.now() + 90000;
  while (!log.includes("Ready in")) {
    if (server.exitCode !== null || Date.now() > deadline) throw new Error(`Isolated Next startup failed: ${log.slice(-2000)}`);
    await new Promise((done) => setTimeout(done, 200));
  }
  browser = await chromium.launch({ headless: true, ...(process.env.DEMI_CHROMIUM_EXECUTABLE ? { executablePath: process.env.DEMI_CHROMIUM_EXECUTABLE } : {}) });

  const results = [];
  const capture = async ({ state, width, height, slow }) => {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    const requests = [];
    page.on("request", (request) => requests.push(request.url()));
    const response = await page.goto(`${base}${fixtureRoute}?state=${state}`);
    assert.equal(response?.status(), 200, `${state}: ${log.slice(-1500)}`);
    await page.locator("main h1").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => [...document.querySelectorAll("main img")].every((image) => image.complete));
    if (slow) await page.locator("main p", { hasText: "ใช้เวลานานกว่าปกติ" }).waitFor({ timeout: 8000 });
    const facts = await page.evaluate(inspectEntry);
    const file = `${state.toLowerCase().replaceAll("_", "-")}${slow ? "-slow-hint" : ""}-${width}.png`;
    await page.screenshot({ path: resolve(output, file), fullPage: true });
    written.push(file);
    const external = requests.filter((url) => new URL(url).origin !== base);
    await context.close();
    assert.equal(facts.controls, 0, `${state}: unexpected interactive element`);
    assert(facts.overflow <= 0, `${state} at ${width}px overflows by ${facts.overflow}px`);
    assert.equal(facts.busy, BUSY_STATES.has(state) ? "true" : null, `${state}: busy semantics`);
    assert.equal(facts.spinner, BUSY_STATES.has(state), `${state}: loading indicator`);
    assert.equal(facts.live, "polite");
    assert.equal(facts.labelledBy, "workspace-liff-status");
    assert(facts.images.every(({ alt, hidden, loaded }) => alt === "" && hidden === "true" && loaded), `${state}: artwork must load and stay decorative`);
    assert.deepEqual(external, [], `${state}: external requests`);
    results.push({ state, width, slow: Boolean(slow), file, ...facts });
  };
  for (const state of ENTRY_STATES) {
    for (const viewport of VIEWPORTS) await capture({ state, ...viewport });
  }
  for (const { state, width } of SLOW_HINT_CAPTURES) await capture({ state, width, height: 740, slow: true });
  writeFileSync(resolve(output, "summary.json"), `${JSON.stringify(results, null, 2)}\n`, "utf8");
  written.push("summary.json");
  await composeStateSheets(output, results);
  if (compareWith) await composeComparisons(compareWith, output);
  console.log(JSON.stringify({ ok: true, output: relative(root, output), captures: results.length, baseline: baseline ?? null }));
} catch (error) {
  run = { failed: true, error };
}
// Each step is attempted even if an earlier one fails; the run's own failure stays the reported error.
settleRun(run, await runCleanupSteps([
  ["write output manifest", () => { if (prepared) writeOutputManifest(output, written); }],
  ["close browser", () => browser?.close()],
  ["stop Next server", () => {
    if (!server || server.exitCode !== null) return;
    if (process.platform !== "win32") return void server.kill("SIGTERM");
    const result = spawnSync("taskkill", ["/pid", String(server.pid), "/t", "/f"], { windowsHide: true, encoding: "utf8" });
    if (result.status !== 0 && server.exitCode === null) throw new Error(`taskkill exited ${result.status}: ${result.stderr.trim()}`);
  }],
  ["close synthetic provider", () => new Promise((done, reject) => {
    if (!provider.listening) return done();
    provider.close((error) => (error ? reject(error) : done()));
  })],
  ["remove disposable copy", () => { if (temporary) rmSync(temporary, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); }],
]));
