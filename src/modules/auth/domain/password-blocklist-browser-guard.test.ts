import { join, relative } from "node:path";

import ts from "typescript";
import { describe, expect, it } from "vitest";

import { listRepoSourceFiles, readRepoSource, REPO_SCAN_TEST_TIMEOUT_MS } from "../../../../tests/support/repo-source-index";

// The common-password list stays on the server. Every module that a "use client" file loads, directly or through other
// modules, is sent to the browser, so this guard rejects any import path from those files to the list.
const PASSWORD_LIST = "src/modules/auth/domain/data/common-passwords.ts";

function parse(path: string, source: string): ts.SourceFile {
  return ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
}

function hasDirective(file: ts.SourceFile, directive: string): boolean {
  for (const statement of file.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isStringLiteral(statement.expression)) return false;
    if (statement.expression.text === directive) return true;
  }
  return false;
}

/** True when the compiler removes the whole statement, so the module is never loaded. */
function isTypeOnly(statement: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isExportDeclaration(statement)) return statement.isTypeOnly;
  const clause = statement.importClause;
  if (!clause) return false;
  if (clause.isTypeOnly) return true;
  const named = clause.namedBindings;
  return !clause.name && named !== undefined && ts.isNamedImports(named) && named.elements.length > 0 &&
    named.elements.every((element) => element.isTypeOnly);
}

/** Specifiers of the modules that a file loads at run time: static imports, re-exports and `import()`. */
function loadedSpecifiers(file: ts.SourceFile): string[] {
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier) && !isTypeOnly(node)) {
      specifiers.push(node.moduleSpecifier.text);
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [specifier] = node.arguments;
      if (specifier && ts.isStringLiteralLike(specifier)) specifiers.push(specifier.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return specifiers;
}

function resolveImport(specifier: string, importer: string, known: ReadonlyMap<string, string>): string | null {
  if (!specifier.startsWith("@/") && !specifier.startsWith(".")) return null;
  const base = (specifier.startsWith("@/") ? join("src", specifier.slice(2)) : join(importer, "..", specifier)).replaceAll("\\", "/");
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((path) => known.has(path)) ?? null;
}

/** The shortest import chain from each "use client" file that reaches the list. A "use server" file ends a chain. */
function browserImportChains(sources: ReadonlyMap<string, string>): string[] {
  const importers = new Map<string, string[]>();
  const clientFiles: string[] = [];
  for (const [path, source] of sources) {
    const file = parse(path, source);
    if (hasDirective(file, "use server")) continue;
    if (hasDirective(file, "use client")) clientFiles.push(path);
    for (const specifier of loadedSpecifiers(file)) {
      const target = resolveImport(specifier, path, sources);
      if (target !== null) importers.set(target, [...(importers.get(target) ?? []), path]);
    }
  }

  // One walk backwards from the list: `next` points each file one step closer to it.
  const next = new Map<string, string | null>([[PASSWORD_LIST, null]]);
  for (const current of next.keys()) {
    for (const importer of importers.get(current) ?? []) {
      if (!next.has(importer)) next.set(importer, current);
    }
  }
  return clientFiles.filter((path) => next.has(path)).map((path) => {
    const chain: string[] = [];
    for (let step: string | null = path; step !== null; step = next.get(step) ?? null) chain.push(step);
    return chain.join(" -> ");
  });
}

describe("common-password list in the browser", () => {
  it("finds direct, re-exported and dynamic imports, and ignores types, server actions and server files", () => {
    const list = "@/modules/auth/domain/data/common-passwords";
    expect(browserImportChains(new Map([
      [PASSWORD_LIST, "export const COMMON_PASSWORDS = [];"],
      ["src/a/schema.ts", `import { COMMON_PASSWORDS } from "${list}";`],
      ["src/a/index.ts", 'export * from "./schema";'],
      ["src/a/actions.ts", '"use server";\nimport { x } from "./schema";'],
      ["app/direct.tsx", '"use client";\nimport { x } from "@/a";'],
      ["app/dynamic.tsx", '"use client";\nconst load = () => import("@/a/schema");'],
      ["app/types.tsx", '"use client";\nimport type { X } from "@/a/schema";\nimport { type Y } from "@/a/schema";'],
      ["app/action.tsx", '"use client";\nimport { act } from "@/a/actions";'],
      ["app/page.tsx", 'import { x } from "@/a/schema";'],
    ]))).toEqual([
      `app/direct.tsx -> src/a/index.ts -> src/a/schema.ts -> ${PASSWORD_LIST}`,
      `app/dynamic.tsx -> src/a/schema.ts -> ${PASSWORD_LIST}`,
    ]);
  });

  it("is not reachable from any client file", () => {
    const sources = new Map(["app", "src"].flatMap((directory) => listRepoSourceFiles(directory))
      .filter(({ name }) => !/\.(?:test|spec|d)\.tsx?$/u.test(name))
      .map((entry) => {
        const path = join(entry.parentPath, entry.name);
        return [relative(process.cwd(), path).replaceAll("\\", "/"), readRepoSource(path)] as const;
      }));
    expect(sources.has(PASSWORD_LIST)).toBe(true);
    expect(browserImportChains(sources)).toEqual([]);
  }, REPO_SCAN_TEST_TIMEOUT_MS);
});
