import { readdirSync, readFileSync, type Dirent } from "node:fs";
import { resolve } from "node:path";

export const REPO_SCAN_TEST_TIMEOUT_MS = 30_000;

// Source guards read the checkout as fixed input for the lifetime of the test worker.
const filesByRoot = new Map<string, readonly Dirent[]>();
const contentsByPath = new Map<string, string>();

export function listRepoSourceFiles(directory: string): readonly Dirent[] {
  const root = resolve(directory);
  const cached = filesByRoot.get(root);
  if (cached !== undefined) return cached;

  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/u.test(entry.name));
  filesByRoot.set(root, files);
  return files;
}

export function readRepoSource(path: string): string {
  const absolutePath = resolve(path);
  const cached = contentsByPath.get(absolutePath);
  if (cached !== undefined) return cached;

  const contents = readFileSync(absolutePath, "utf8");
  contentsByPath.set(absolutePath, contents);
  return contents;
}
