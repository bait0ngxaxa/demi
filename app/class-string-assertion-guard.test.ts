import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// Mobile redesign M1 (2026-11-30): unit tests assert behaviour and structure, not raw Tailwind layout strings, so a
// visual redesign only breaks tests whose behaviour changed. An explicit DESIGN.md layout rule that cannot be
// expressed otherwise lives in a `describe("layout contract — <section / ID>")` block, which a redesign PR updates on
// purpose. Accessibility utilities (touch targets, focus rings, sr-only, motion-reduce) stay assertable anywhere.
const LAYOUT_CONTRACT_PREFIX = "layout contract";
const ASSERTION_MATCHERS = new Set(["toContain", "toMatch", "toHaveClass", "toBe", "toEqual", "toStrictEqual"]);
/** Asymmetric matchers whose string arguments are asserted text too, e.g. `expect.arrayContaining(["lg:flex"])`. */
const ASYMMETRIC_MATCHERS = new Set(["arrayContaining", "stringContaining", "stringMatching"]);
/** Breakpoint variants (including `max-sm:`), grid columns, and surface/spacing/shape utilities. */
const LAYOUT_UTILITY = /(?<!\w)(?:sm|md|lg|xl):|grid-cols-|(?<![\w-])(?:bg|px|py|mx|my|gap|rounded)-/u;
/** Accessibility contract utilities, with optional variant prefixes such as `lg:` or `focus-visible:`. */
const ACCESSIBILITY_UTILITY =
  /^(?:[\w-]+:)*(?:min-h-(?:11|12|\[\d+px\])|min-w-(?:11|12)|size-(?:11|12|15|\[60px\])|h-(?:11|12)|w-(?:11|12)|sr-only|not-sr-only)$|^focus-visible:\S+$|^(?:[\w-]+:)*motion-reduce:\S+$/u;

function testFiles(directory: string): string[] {
  return readdirSync(directory, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.test\.tsx?$/u.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

function isAsymmetricMatcher(node: ts.Expression): node is ts.CallExpression {
  return ts.isCallExpression(node)
    && ts.isPropertyAccessExpression(node.expression)
    && ts.isIdentifier(node.expression.expression)
    && node.expression.expression.text === "expect"
    && ASYMMETRIC_MATCHERS.has(node.expression.name.text);
}

/**
 * Every string a matcher argument asserts: string, template and regex literals, the elements of array literals and
 * the arguments of `expect.arrayContaining/stringContaining/stringMatching`. Object literals are not searched.
 */
function assertedTexts(node: ts.Expression): string[] {
  if (ts.isStringLiteralLike(node)) return [node.text];
  if (ts.isRegularExpressionLiteral(node)) return [node.text];
  if (ts.isTemplateExpression(node)) return [[node.head.text, ...node.templateSpans.map((span) => span.literal.text)].join(" ")];
  if (ts.isArrayLiteralExpression(node)) return node.elements.flatMap((element) => assertedTexts(element));
  if (isAsymmetricMatcher(node)) return node.arguments.flatMap((argument) => assertedTexts(argument));
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) return assertedTexts(node.expression);
  return [];
}

/** True when the asserted text still contains a layout utility after accessibility utilities are removed. */
function assertsLayoutUtility(text: string): boolean {
  const remaining = text
    .split(/\s+/u)
    .filter((token) => !ACCESSIBILITY_UTILITY.test(token))
    .join(" ");
  return LAYOUT_UTILITY.test(remaining);
}

function isLayoutContractBlock(node: ts.Node): boolean {
  if (!ts.isCallExpression(node)) return false;
  const callee = node.expression;
  const name = ts.isIdentifier(callee)
    ? callee.text
    : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
      ? callee.expression.text
      : null;
  const [title] = node.arguments;
  return name === "describe" && title !== undefined && ts.isStringLiteralLike(title) && title.text.startsWith(LAYOUT_CONTRACT_PREFIX);
}

/** Matcher calls (`toContain`, `toMatch`, `toHaveClass`, `toBe`, `toEqual`, `toStrictEqual`) asserting a layout
 * utility outside a layout-contract describe block. */
function layoutClassAssertions(source: string, filename: string): string[] {
  const file = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  function visit(node: ts.Node, insideContract: boolean): void {
    if (isLayoutContractBlock(node)) {
      ts.forEachChild(node, (child) => visit(child, true));
      return;
    }
    if (
      !insideContract &&
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ASSERTION_MATCHERS.has(node.expression.name.text)
    ) {
      if (node.arguments.flatMap((argument) => assertedTexts(argument)).some(assertsLayoutUtility)) {
        found.push(`${filename}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1}`);
      }
    }
    ts.forEachChild(node, (child) => visit(child, insideContract));
  }
  visit(file, false);
  return found;
}

describe("class-string assertion guard", () => {
  it("flags layout utilities outside a layout-contract block and keeps accessibility utilities", () => {
    const fixture = [
      'expect(html).toContain("lg:grid-cols-2");',
      'expect(html).not.toContain("bg-surface");',
      "expect(html).toMatch(/class=\"[^\"]*rounded-xl/);",
      'expect(html).toContain("min-h-11");',
      'expect(html).toContain("focus-visible:ring-2 sr-only motion-reduce:transition-none");',
      'expect(html).toContain("ยืนยัน");',
      'expect(dialog.className).toContain("max-sm:h-[100dvh]");',
      'describe("layout contract — UI-4.1", () => { it("x", () => { expect(html).toContain("lg:w-72"); }); });',
      'describe("rendering", () => { it("y", () => { expect(html).toContain("px-4"); }); });',
      'expect(element).toHaveClass("hidden", "lg:flex");',
      'expect(element.className).toBe("rounded-control bg-surface");',
      'expect(classes).toEqual(["grid-cols-4", "text-sm"]);',
      'expect(classes).toStrictEqual(["py-3"]);',
      'expect(classes).toEqual(expect.arrayContaining(["lg:gap-3"]));',
      'expect(element.className).toEqual(expect.stringContaining("mx-auto"));',
      'expect(element).toHaveClass("min-h-11", "focus-visible:ring-4");',
      'expect(classes).toEqual(expect.arrayContaining(["size-15", "motion-reduce:group-active:translate-y-0"]));',
      'expect(link.getAttribute("href")).toBe("/app/patients");',
      'expect(rows).toEqual([{ className: "px-4" }]);',
    ].join("\n");
    expect(layoutClassAssertions(fixture, "fixture.test.tsx")).toEqual([
      "fixture.test.tsx:1",
      "fixture.test.tsx:2",
      "fixture.test.tsx:3",
      "fixture.test.tsx:7",
      "fixture.test.tsx:9",
      "fixture.test.tsx:10",
      "fixture.test.tsx:11",
      "fixture.test.tsx:12",
      "fixture.test.tsx:13",
      "fixture.test.tsx:14",
      "fixture.test.tsx:15",
    ]);
  });

  it("keeps layout class assertions inside layout-contract blocks", () => {
    const found = ["app", "src"].flatMap((directory) => testFiles(directory)).flatMap((path) => {
      const filename = relative(process.cwd(), path).replaceAll("\\", "/");
      const source = readFileSync(path, "utf8");
      // Parsing every test file is slow; only files that mention a layout utility at all can violate the rule.
      if (!LAYOUT_UTILITY.test(source)) return [];
      return layoutClassAssertions(source, filename);
    });
    expect(found).toEqual([]);
  });
});
