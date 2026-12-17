import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

import { listRepoSourceFiles, readRepoSource, REPO_SCAN_TEST_TIMEOUT_MS } from "../tests/support/repo-source-index";

// "OSM" is the code term; Thai copy says "อสม.". A literal holding both is the code term leaking onto the screen.
const THAI = /[\u0E00-\u0E7F]/u;
const DOMAIN_TERM = /\bOSM\b/u;

/** Any source file can hold Thai user copy: components, labels, server actions, route handlers, service errors. */
function isTestFile(path: string): boolean {
  return /\.(?:test|spec)\.tsx?$/u.test(path);
}

/** The 1-based lines where one piece of JSX text, string or template chunk mixes Thai with the whole word OSM. */
function leakedTermLines(path: string, source: string): number[] {
  const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, false, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const lines: number[] = [];

  function visit(node: ts.Node): void {
    if ((ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node))
      && THAI.test(node.text) && DOMAIN_TERM.test(node.text)) {
      // JSX text starts at the previous tag, so point at the word itself.
      const start = node.getStart(tree);
      const offset = Math.max(0, source.slice(start, node.end).search(DOMAIN_TERM));
      lines.push(tree.getLineAndCharacterOfPosition(start + offset).line + 1);
    }
    ts.forEachChild(node, visit);
  }

  visit(tree);
  return lines;
}

describe("Thai copy domain-term guard", () => {
  it.each([
    ["JSX text", "const a = <p>\n  OSM ณ เวลาสร้างนัด: {name}\n</p>;", [2]],
    ["a JSX attribute", "const a = <p\n  title=\"ชื่อ OSM\" />;", [2]],
    ["a string", "const a = 'รอ OSM ตอบรับ';", [1]],
    ["a plain template", "const a = `รอ OSM`;", [1]],
    ["each template chunk", "const a = `OSM ก ${b}\nOSM ข ${c}\nOSM ค`;", [1, 2, 3]],
  ])("flags %s", (_name, source, lines) => {
    expect(leakedTermLines("sample.tsx", source)).toEqual(lines);
  });

  it.each([
    ["comments", "// รอ OSM ตอบรับ\nconst a = <p>{/* ชื่อ OSM */}อสม.</p>;"],
    ["enum values beside Thai copy", "const a = kind === \"OSM\" ? \"อสม.\" : \"เจ้าหน้าที่\";"],
    ["identifiers and types", "type OSM = string; const a = `อสม. ${OSM}`;"],
    ["longer words", "const a = \"รหัส CURRENT_OSM\";"],
  ])("ignores %s", (_name, source) => {
    expect(leakedTermLines("sample.tsx", source)).toEqual([]);
  });

  it("finds no OSM in the Thai copy of any source file under app and src", () => {
    const hits: string[] = [];
    const scanned = new Set<string>();
    for (const directory of ["app", "src"]) {
      for (const entry of listRepoSourceFiles(directory)) {
        const absolutePath = join(entry.parentPath, entry.name);
        const path = relative(process.cwd(), absolutePath).replaceAll("\\", "/");
        if (isTestFile(path)) continue;
        scanned.add(path);
        hits.push(...leakedTermLines(path, readRepoSource(absolutePath)).map((line) => `${path}:${line}`));
      }
    }
    for (const path of [
      "app/app/appointments/work-appointment-view.tsx",
      "src/modules/patient-program-rounds/presentation/round-strip.tsx",
      "src/modules/appointments/domain/appointment-people.ts",
      "src/components/app-shell/application-workspace.ts",
      "src/modules/pending-actions/services/pending-action-service.ts",
      "src/modules/hospital-service-areas/transport/server-actions.ts",
    ]) expect(scanned).toContain(path);
    expect(hits, "Use \"อสม.\" in Thai copy").toEqual([]);
  }, REPO_SCAN_TEST_TIMEOUT_MS);
});
