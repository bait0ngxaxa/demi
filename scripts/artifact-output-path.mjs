// Output directories for local evidence scripts. A directory is accepted only strictly inside the repository's
// .artifacts/ root, with no symlink or junction escape, and is cleaned only through the manifest of files that the
// script itself wrote. Nothing here deletes recursively.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";

export const OUTPUT_MANIFEST = ".evidence-manifest.json";

function strictlyInside(parent, child) {
  const path = relative(parent, child);
  return path !== "" && !isAbsolute(path) && path !== ".." && !path.startsWith(`..${sep}`);
}
function sameOrNested(left, right) {
  return left === right || strictlyInside(left, right) || strictlyInside(right, left);
}

/** Real path of the deepest existing ancestor of `path` (inclusive), so links anywhere on the way are followed. */
function realExistingAncestor(path) {
  let candidate = path;
  while (!existsSync(candidate)) {
    const parent = dirname(candidate);
    if (parent === candidate) throw new Error(`No existing ancestor for ${path}`);
    candidate = parent;
  }
  return { real: realpathSync.native(candidate), existing: candidate };
}

/**
 * Resolves a CLI directory argument against the repository and returns an absolute path strictly inside
 * `<root>/.artifacts`. Rejects the repository root, the artifact root itself, traversal outside it, and any symlink or
 * junction (on the path or as the directory itself) that resolves outside the real artifact root.
 */
export function resolveArtifactDirectory(root, value, label = "--output") {
  if (typeof value !== "string" || value.trim() === "") throw new Error(`${label} must name a directory under .artifacts/`);
  const repository = resolve(root);
  const artifacts = resolve(repository, ".artifacts");
  const target = resolve(repository, value);
  if (!strictlyInside(artifacts, target)) throw new Error(`${label} must be a directory inside .artifacts/: ${value}`);
  mkdirSync(artifacts, { recursive: true });
  if (lstatSync(artifacts).isSymbolicLink()) throw new Error(".artifacts/ must not be a symlink or junction");
  const realArtifacts = realpathSync.native(artifacts);
  const { real, existing } = realExistingAncestor(target);
  // The existing part of the path must stay under the real artifact root (or be the root while the rest is new).
  if (real !== realArtifacts && !strictlyInside(realArtifacts, real)) throw new Error(`${label} escapes .artifacts/ through a link: ${value}`);
  if (existing === target && lstatSync(target).isSymbolicLink()) throw new Error(`${label} must not be a symlink or junction: ${value}`);
  return target;
}

/** Output and comparison inputs must not be the same directory or nested in each other. */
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
  const listed = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (!Array.isArray(listed) || !listed.every((name) => typeof name === "string")) throw new Error(`Malformed ${OUTPUT_MANIFEST} in ${output}`);
  const directories = new Set();
  const realOutput = realpathSync.native(output);
  for (const name of listed) {
    const file = resolve(output, name);
    if (!strictlyInside(output, file)) throw new Error(`Manifest entry escapes ${output}: ${name}`);
    if (!existsSync(file)) continue;
    if (!lstatSync(file).isFile()) throw new Error(`Manifest entry is not a regular file: ${name}`);
    // A linked subdirectory could place a lexically inside entry elsewhere on disk.
    if (!strictlyInside(realOutput, realpathSync.native(file))) throw new Error(`Manifest entry resolves outside ${output}: ${name}`);
    rmSync(file);
    for (let parent = dirname(file); strictlyInside(output, parent); parent = dirname(parent)) directories.add(parent);
  }
  for (const directory of [...directories].sort((a, b) => b.length - a.length)) {
    if (existsSync(directory) && readdirSync(directory).length === 0) rmdirSync(directory);
  }
  rmSync(manifestPath);
  const remaining = readdirSync(output);
  if (remaining.length > 0) throw new Error(`Refusing to reuse ${output}: unlisted content remains (${remaining.slice(0, 5).join(", ")})`);
}

/** Records the files a run wrote, relative to the output directory. */
export function writeOutputManifest(output, files) {
  const names = [...new Set(files.map((file) => relative(output, resolve(output, file)).replaceAll("\\", "/")))];
  for (const name of names) {
    if (!strictlyInside(output, resolve(output, name))) throw new Error(`Output file escapes ${output}: ${name}`);
  }
  writeFileSync(resolve(output, OUTPUT_MANIFEST), `${JSON.stringify(names.sort(), null, 2)}\n`, "utf8");
}
