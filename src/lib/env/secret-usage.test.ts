import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

import { describe, expect, it } from "vitest";

/**
 * IDENTITY_HASH_SECRET keys persistent identity hashes only. Every short-lived
 * cursor, bucket or binding must use DEMI_APP_SIGNING_SECRET, so a new reader
 * of the identity secret must be added here deliberately.
 */
const ALLOWED_READERS = new Set([
  "src/lib/env/server.ts",
  "src/lib/env/deployment-environment.ts",
  // ADR-0039 requires a persistent digest across app signing key rotations.
  "src/modules/auth/services/account-session-identity.ts",
  "src/modules/identity/services/identity-service.ts",
  "src/modules/line/services/line-identity-fingerprint.ts",
]);
const SOURCE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/u;
const TEST_FILE = /\.test\.[a-z]+$/u;
const root = process.cwd();

function sourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return SOURCE_FILE.test(entry.name) && !TEST_FILE.test(entry.name) ? [path] : [];
  });
}

describe("IDENTITY_HASH_SECRET readers", () => {
  it("are limited to persistent identity, LINE and account session hashes and the env modules", () => {
    const readers = ["src", "app"]
      .flatMap((directory) => sourceFiles(join(root, directory)))
      .filter((path) => readFileSync(path, "utf8").includes("IDENTITY_HASH_SECRET"))
      .map((path) => relative(root, path).split(sep).join("/"));

    expect(readers.filter((path) => !ALLOWED_READERS.has(path))).toEqual([]);
    expect(readers).toEqual(expect.arrayContaining([...ALLOWED_READERS]));
  });
});
