// Output directories for local evidence scripts. A directory is accepted only strictly inside the repository's
// .artifacts/ root, with no symlink or junction at any existing component beneath it, and is cleaned only through the
// manifest of files that the script itself wrote. Nothing here deletes recursively.
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

import { runCleanupSteps, settleRun } from "./evidence-cleanup.mjs";

export const OUTPUT_MANIFEST = ".evidence-manifest.json";

/** Windows file systems compare names case-insensitively; one physical directory can be spelled in several cases. */
const comparable = (path) => (process.platform === "win32" ? path.toLowerCase() : path);
function strictlyInside(parent, child) {
  const path = relative(comparable(parent), comparable(child));
  return path !== "" && !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`);
}
function sameOrNested(left, right) {
  return comparable(left) === comparable(right) || strictlyInside(left, right) || strictlyInside(right, left);
}

/**
 * Walks every component from `artifacts` down to `target` with lstat. Each existing component must be a real
 * directory: a symlink or junction anywhere (intermediate or final, dangling or not) is rejected. Walking stops at the
 * first missing component, so nonexistent destinations beneath a linked directory are rejected at that link.
 */
function assertNoLinkedComponents(artifacts, target, label, value) {
  let current = artifacts;
  for (const part of relative(artifacts, target).split(sep)) {
    current = resolve(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return;
    if (stat.isSymbolicLink()) throw new Error(`${label} must not pass through a symlink or junction: ${value} (${relative(artifacts, current)})`);
    if (!stat.isDirectory()) throw new Error(`${label} must name a directory, not a file: ${value}`);
  }
}

/**
 * Resolves a CLI directory argument against the repository and returns the physical absolute path of a directory
 * strictly inside `<root>/.artifacts`. Rejects the repository root, the artifact root itself, traversal outside it,
 * an `.artifacts/` that is a link, and any symlink or junction at any existing component beneath `.artifacts/`.
 * Because no alias can remain on the path, the returned path identifies the physical directory and can be compared.
 */
export function resolveArtifactDirectory(root, value, label = "--output") {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} must name a directory under .artifacts/`);
  const repository = resolve(root);
  const artifacts = resolve(repository, ".artifacts");
  const target = resolve(repository, value);
  if (!strictlyInside(artifacts, target)) throw new Error(`${label} must be a directory inside .artifacts/: ${value}`);
  mkdirSync(artifacts, { recursive: true });
  if (lstatSync(artifacts).isSymbolicLink()) throw new Error(".artifacts/ must not be a symlink or junction");
  assertNoLinkedComponents(artifacts, target, label, value);
  // Physical spelling: the real artifact root plus components that are verified real directories or not yet created.
  return resolve(realpathSync.native(artifacts), relative(artifacts, target));
}

/**
 * Output and comparison directories must not be the same physical directory or nested in each other. Both must come
 * from resolveArtifactDirectory, which removes link aliases; the remaining spelling difference (case) is normalized.
 */
export function assertSeparateDirectories(output, other, label = "--compare") {
  if (sameOrNested(resolve(output), resolve(other))) throw new Error(`${label} must not overlap the output directory`);
}

/**
 * Prepares an output directory for a fresh run. A missing or empty directory is used as is. A non-empty directory is
 * accepted only with this script's manifest; exactly the listed files are removed (each checked to stay inside), then
 * now-empty subdirectories. Unlisted content makes the run stop instead of being deleted.
 */
export function prepareOutputDirectory(output) {
  mkdirSync(output, { recursive: true });
  const entries = readdirSync(output);
  if (entries.length === 0) return;
  const manifestPath = resolve(output, OUTPUT_MANIFEST);
  if (!existsSync(manifestPath)) throw new Error(`Refusing to reuse ${output}: it has content but no ${OUTPUT_MANIFEST}`);
  if (!lstatSync(manifestPath).isFile()) throw new Error(`Manifest is not a regular file: ${manifestPath}`);
  const listed = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!Array.isArray(listed) || !listed.every((name) => typeof name === "string")) throw new Error(`Malformed ${OUTPUT_MANIFEST} in ${output}`);
  const directories = new Set();
  const realOutput = realpathSync.native(output);
  for (const name of listed) {
    const file = resolve(output, name);
    if (!strictlyInside(output, file)) throw new Error(`Manifest entry escapes ${output}: ${name}`);
    if (comparable(file) === comparable(manifestPath)) throw new Error(`Manifest cannot list itself: ${name}`);
    if (!existsSync(file)) continue;
    if (!lstatSync(file).isFile()) throw new Error(`Manifest entry is not a regular file: ${name}`);
    // A linked subdirectory could place a lexically inside entry elsewhere on disk.
    if (!strictlyInside(realOutput, realpathSync.native(file))) throw new Error(`Manifest entry resolves outside ${output}: ${name}`);
    assertNoLinkedComponents(output, dirname(file), "Manifest entry", name);
    rmSync(file);
    for (let parent = dirname(file); strictlyInside(output, parent); parent = dirname(parent)) directories.add(parent);
  }
  for (const directory of [...directories].sort((a, b) => b.length - a.length)) {
    if (existsSync(directory) && readdirSync(directory).length === 0) rmdirSync(directory);
  }
  const remaining = readdirSync(output).filter((name) => name !== OUTPUT_MANIFEST);
  if (remaining.length > 0) throw new Error(`Refusing to reuse ${output}: unlisted content remains (${remaining.slice(0, 5).join(", ")})`);
  rmSync(manifestPath);
}

/** Reserve a new output exclusively. Even a partial write belongs to this run and can be recovered by its manifest. */
export async function writeEvidenceFile(output, name, render, written, write = writeFileSync) {
  const target = resolve(output, name);
  if (!strictlyInside(output, target)) throw new Error(`Output file escapes ${output}: ${name}`);
  const bytes = await render();
  assertNoLinkedComponents(output, dirname(target), "Evidence output", name);
  mkdirSync(dirname(target), { recursive: true });
  const fd = openSync(target, "wx");
  written.push(name);
  let run = { failed: false };
  try {
    write(fd, bytes);
  } catch (error) {
    run = { failed: true, error };
  }
  settleRun(run, await runCleanupSteps([["close evidence file", () => closeSync(fd)]]));
}

/** Managed screenshots render to memory before reserving any path. Legacy output writes directly to disk. */
export async function captureAuditScreenshot(output, name, screenshot, { written, fullPage = false }) {
  if (written) {
    await writeEvidenceFile(output, name, () => screenshot({ fullPage }), written);
    return;
  }
  const target = resolve(output, name);
  mkdirSync(dirname(target), { recursive: true });
  await screenshot({ path: target, fullPage });
}

/** Records the files a run wrote, relative to the output directory. */
export function writeOutputManifest(output, files) {
  const names = [...new Set(files.map((file) => relative(output, resolve(output, file)).replaceAll("\\", "/")))];
  for (const name of names) {
    if (!strictlyInside(output, resolve(output, name))) throw new Error(`Output file escapes ${output}: ${name}`);
  }
  writeFileSync(resolve(output, OUTPUT_MANIFEST), `${JSON.stringify(names.sort(), null, 2)}\n`, "utf8");
}
