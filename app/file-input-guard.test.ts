import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { listRepoSourceFiles, readRepoSource } from "../tests/support/repo-source-index";

// DESIGN.md FILE-INPUT (2026-12-20): every file picker is FileInput, so the box and the soft-green selector
// button look the same everywhere. A raw `type="file"` would show the browser's default button.
const FILE_INPUT_FILE = "src/components/ui/file-input.tsx";

function sourceFiles(directory: string): string[] {
  return listRepoSourceFiles(directory)
    .filter((entry) => entry.name.endsWith(".tsx") && !/\.(?:test|spec)\./u.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

/** JSX `type="file"` (or `type={"file"}`) attributes; strings elsewhere, e.g. selectors, are not JSX. */
function rawFilePickers(source: string, filename: string): string[] {
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  function visit(node: ts.Node): void {
    if (ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.name.text === "type" && node.initializer) {
      const value = ts.isStringLiteral(node.initializer)
        ? node.initializer.text
        : ts.isJsxExpression(node.initializer) && node.initializer.expression && ts.isStringLiteralLike(node.initializer.expression)
          ? node.initializer.expression.text
          : null;
      if (value === "file") found.push(`${filename}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`);
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
  return found;
}

describe("FILE-INPUT guard", () => {
  it("detects JSX file types but not selectors or other input types", () => {
    const fixture = [
      'export const a = <input type="file" />;',
      'export const b = <Input type={"file"} name="photo" />;',
      'export const c = <input type="text" />;',
      'export const d = document.querySelector(\'input[type="file"]\');',
    ].join("\n");
    expect(rawFilePickers(fixture, "fixture.tsx")).toEqual(["fixture.tsx:1", "fixture.tsx:2"]);
  });

  it("renders file pickers only through FileInput", () => {
    const found = ["app", "src"].flatMap((directory) => sourceFiles(directory)).flatMap((path) => {
      const filename = relative(process.cwd(), path).replaceAll("\\", "/");
      if (filename === FILE_INPUT_FILE) return [];
      const source = readRepoSource(path);
      if (!source.includes("file")) return [];
      return rawFilePickers(source, filename);
    });
    expect(found).toEqual([]);
  });
});
