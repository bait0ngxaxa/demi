import { readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const sourceRoot = join(process.cwd(), "src");
const sources = readdirSync(sourceRoot, { recursive: true, encoding: "utf8" })
  .filter((path) => /\.tsx?$/u.test(path) && !/\.test\.tsx?$/u.test(path))
  .map((path) => ({
    path: relative(sourceRoot, join(sourceRoot, path)).split(sep).join("/"),
    text: readFileSync(join(sourceRoot, path), "utf8"),
  }));
const matching = (pattern: RegExp): string[] => sources.filter(({ text }) => pattern.test(text)).map(({ path }) => path).sort();

describe("Serializable transaction boundary (ADR-0043)", () => {
  it("opens Serializable transactions only through the shared runner", () => {
    expect(matching(/TransactionIsolationLevel\.Serializable|isolationLevel:\s*["']Serializable/u)).toEqual([
      "lib/db/serializable-transaction.ts",
    ]);
  });

  it("classifies retryable transaction errors only in the shared module", () => {
    expect(matching(/["'](?:P2034|40001|40P01)["']/u)).toEqual(["lib/db/transaction-error.ts"]);
  });
});
