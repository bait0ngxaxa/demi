import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Guards the "Naming" rules of AGENTS.md §4. */
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const MIB = 1024 * 1024;
const DECISION_TABLE = "docs/CONTEXT.md";
const SOURCES = ["*.ts", "*.tsx", "*.mjs", "*.mts", "prisma/schema.prisma"];

/** `phase-b`, `phase_16d4`, `ux-d3`, `r2b`, `m4b`, `vi-8`, `h-05`, `pr-12`; not `v1`, `e2e`, `pm2` or `utf16`. */
const PATH_LABEL = /(?:^|[-_.])(?:phase[-_.]?(?:[a-z]\d{0,2}|\d{1,2}[a-z]?\d?)|[dmnr]\d{1,2}[a-z]?|vi[-_.]?\d|h[-_]\d{2}|pr[-_]?\d+)(?=$|[-_.])/iu;
const PHASE_LABEL = /\bPhase (?:LINE-QA\.C3|VI|[0-9]+[A-Z]?|[A-Z][0-9]?[a-z]?)(?:\.[0-9]+[A-Z]?)?\b/gu;
/** Exactly two digits: `H-001` and `H-1` are Hospital codes. */
const TICKET = /(?<![\w-])H-\d{2}(?![\w-])/gu;

/** "Service 1" and "Service 2" are retired names of the round tools and of the Goal Plan section, in any spelling. */
const RETIRED_SERVICE_NAME = /service[-_ ]?(?:one|two)|\bservice [12]\b/giu;
/** The only files that may hold a retired service name, each with its reason. */
const RETIRED_SERVICE_NAME_ALLOWED = new Map([
  ["tests/integration/floating-chart-scores-migration.integration.test.ts", "replays an old migration, which names the old table"],
  ["scripts/naming.test.mjs", "defines and tests this rule"],
]);

/** Tracked paths that are still in the working tree, always with "/". */
function trackedFiles(...pathspecs) {
  const output = execFileSync("git", ["ls-files", "-z", "--", ...pathspecs], { cwd: repositoryRoot, encoding: "utf8", maxBuffer: 64 * MIB });
  return output.split("\0").filter((path) => path !== "" && existsSync(resolve(repositoryRoot, path)));
}

function readText(path) {
  return readFileSync(resolve(repositoryRoot, path), "utf8").replace(/\r\n/gu, "\n");
}

const isTestFile = (path) => path.startsWith("tests/") || /\.test\.[a-z]+$/u.test(path);

/** The end of a one-line literal that opens at `start`, or -1: an apostrophe in JSX text opens nothing. */
function literalEnd(text, start, close) {
  let inClass = false;
  for (let index = start + 1; index < text.length && text[index] !== "\n"; index += 1) {
    const char = text[index];
    if (char === "\\") index += 1;
    else if (close === "/" && char === "[") inClass = true;
    else if (close === "/" && char === "]") inClass = false;
    else if (char === close && !inClass) return index + 1;
  }
  return -1;
}

/** A run of characters that opens or closes nothing. */
const PLAIN_CODE = /[^"'`/{}]+/uy;
const REGEX_MAY_FOLLOW = /(?:^|[=(,:;!&|?{[+]|=>|\b(?:return|case|typeof))\s*$/u;
const TITLE_MAY_FOLLOW = /(?:\b(?:describe|it|test)(?:\.\w+)*|[)`])\s*\(\s*$/u;

/**
 * Every comment, and every `describe`/`it` title, with its position: `[{ index, text }]`. Other strings are skipped,
 * because fixtures use text that looks like a label. A `--` line in a template is an SQL comment.
 */
function commentsAndTitles(text) {
  const found = [];
  const templates = [];
  let index = 0;
  // The code before `index`, with each literal written as empty: `before` and then the text from `since`.
  let before = "";
  let since = 0;

  const code = () => `${before}${text.slice(Math.max(since, index - 80), index)}`;
  const skipTo = (end, placeholder) => {
    before = placeholder ?? code().slice(-80);
    index = end;
    since = end;
  };
  const add = (start, end) => found.push({ index: start, text: text.slice(start, end) });
  /** Reads template text from `index` up to its closing backtick or the next `${`. */
  const readTemplate = () => {
    const start = index;
    while (index < text.length && text[index] !== "`" && !text.startsWith("${", index)) index += text[index] === "\\" ? 2 : 1;
    for (const comment of text.slice(start, index).matchAll(/(?<=^[ \t]*)--[ \t].*$/gmu)) add(start + comment.index, start + comment.index + comment[0].length);
    if (text[index] === "$") {
      templates.at(-1).depth = 0;
      skipTo(index + 2, "{");
      return;
    }
    skipTo(index + 1, "``");
    const template = templates.pop();
    if (template.title) add(template.start, index);
  };

  while (index < text.length) {
    PLAIN_CODE.lastIndex = index;
    if (PLAIN_CODE.test(text)) index = PLAIN_CODE.lastIndex;
    if (index >= text.length) break;
    const char = text[index];
    const start = index;
    if (text.startsWith("//", index) || text.startsWith("/*", index)) {
      const end = text[index + 1] === "/" ? text.indexOf("\n", index) : text.indexOf("*/", index + 2) + 2;
      skipTo(end < start + 2 ? text.length : end);
      add(start, index);
      continue;
    }
    if (char === "`") {
      templates.push({ start, title: TITLE_MAY_FOLLOW.test(code()), depth: 0 });
      index += 1;
      readTemplate();
      continue;
    }
    if (char === "}" && templates.length > 0 && templates.at(-1).depth === 0) {
      index += 1;
      readTemplate();
      continue;
    }
    if (char === "\"" || char === "'" || (char === "/" && REGEX_MAY_FOLLOW.test(code()))) {
      const end = literalEnd(text, index, char);
      if (end !== -1) {
        if (char !== "/" && TITLE_MAY_FOLLOW.test(code())) add(start, end);
        skipTo(end, "\"\"");
        continue;
      }
    }
    if (templates.length > 0 && char === "{") templates.at(-1).depth += 1;
    if (templates.length > 0 && char === "}") templates.at(-1).depth -= 1;
    index += 1;
  }
  return found.sort((left, right) => left.index - right.index);
}

/** The prefixes of the "Decision IDs in comments" table: "SR-D" for a cell with `SR-D*`, "R2-" for `R2-*`. */
function decisionPrefixes(markdown) {
  const section = /^#+ Decision IDs in comments\n([\s\S]*?)(?=^#|(?![\s\S]))/mu.exec(markdown)?.[1] ?? "";
  return [...section.matchAll(/^\|([^|]*)\|/gmu)].flatMap(([, cell]) => [...cell.matchAll(/`([\p{Lu}\p{Lo}][\p{Lu}\p{Lo}\d-]*)\*`/gu)].map((match) => match[1]));
}

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * The decision IDs that `text` cites, with short forms written out: "N1-D2/D4" is N1-D2 and N1-D4, and
 * "WB-DF-01..03" is its two ends, WB-DF-01 and WB-DF-03.
 */
function decisionIds(text, prefixes) {
  return prefixes.flatMap((prefix) => {
    const tail = prefix.endsWith("-") ? "(?:[A-Z]?\\d+[a-z]?|[A-Z])" : "\\d+[a-z]?";
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}-])(${escapeRegExp(prefix)}${tail})(?![\\p{L}\\p{N}])((?:(?:/|\\.\\.|–)[A-Z]?\\d+[a-z]?(?![\\p{L}\\p{N}-]))*)`, "gu");
    return [...text.matchAll(pattern)].flatMap(({ 1: id, 2: more, index }) => {
      const [, stem, letter] = /^(.*?-)([A-Z]?)(?:\d+[a-z]?|)$/u.exec(id);
      const others = more.split(/\/|\.\.|–/u).slice(1).map((part) => `${stem}${/^[A-Z]/u.test(part) ? "" : letter}${part}`);
      return [id, ...others].map((value) => ({ id: value, index }));
    });
  });
}

/** Whether a document holds the exact ID. "MOB-M5-1" in DESIGN.md defines M5-1; a longer number does not. */
function isDefined(id, documents) {
  const exact = escapeRegExp(id);
  // The literal comes first, so that the engine searches for it instead of testing every position.
  return new RegExp(`${exact}(?<![\\p{L}\\p{N}]${exact})(?![\\p{L}\\p{N}])`, "u").test(documents);
}

const lineAt = (text, index) => text.slice(0, index).split("\n").length;

function phaseLabels(path, text) {
  // Production files are checked whole; in tests a fixture value may hold such text.
  const parts = isTestFile(path) ? commentsAndTitles(text) : [{ index: 0, text }];
  return parts.flatMap((part) => [...part.text.matchAll(PHASE_LABEL)].map((match) => `${path}:${lineAt(text, part.index + match.index)} -> ${match[0]}`));
}

/** Checks the path and the whole text, strings included. */
function retiredServiceNames(path, text) {
  if (path.startsWith("prisma/migrations/") || RETIRED_SERVICE_NAME_ALLOWED.has(path)) return [];
  return [
    ...[...path.matchAll(RETIRED_SERVICE_NAME)].map((match) => `${path} -> ${match[0]}`),
    ...[...text.matchAll(RETIRED_SERVICE_NAME)].map((match) => `${path}:${lineAt(text, match.index)} -> ${match[0]}`),
  ];
}

function deadCitations(path, text, prefixes, defined) {
  return commentsAndTitles(text).flatMap((part) => [
    ...[...part.text.matchAll(TICKET)].map((match) => ({ id: match[0], index: match.index })),
    ...decisionIds(part.text, prefixes).filter(({ id }) => !defined(id)),
  ].map(({ id, index }) => `${path}:${lineAt(text, part.index + index)} -> ${id}`));
}

describe("naming", () => {
  const sources = trackedFiles(...SOURCES).filter((path) => !path.startsWith("prisma/migrations/")).map((path) => ({ path, text: readText(path) }));
  const prefixes = decisionPrefixes(readText(DECISION_TABLE));

  it("has no phase, ticket or pull request label in a path", () => {
    const labelled = trackedFiles().filter((path) => !path.startsWith("prisma/migrations/") && path.split("/").some((segment) => PATH_LABEL.test(segment)));

    expect(labelled, "Rename these files or folders after the business concept or the behavior (AGENTS.md §4, Naming).").toEqual([]);
  });

  it("has no phase label in code", () => {
    expect(sources.length).toBeGreaterThan(0);
    expect(sources.flatMap(({ path, text }) => phaseLabels(path, text)), "Remove the phase label and keep the rule: say what is tested or why the code exists (AGENTS.md §4, Naming).").toEqual([]);
  });

  it("has no retired name of the round tools or the Goal Plan section in a path or in code", () => {
    const code = new Map(sources.map(({ path, text }) => [path, text]));
    for (const path of trackedFiles("scripts/*.json")) code.set(path, readText(path));

    expect(
      trackedFiles().flatMap((path) => retiredServiceNames(path, code.get(path) ?? "")),
      "Say \"round tool\" (เครื่องมือรายครั้ง) or \"goal plan\" (แผนสุขภาพและเป้าหมาย): see docs/CONTEXT.md, Domain vocabulary.",
    ).toEqual([]);
    for (const [path, reason] of RETIRED_SERVICE_NAME_ALLOWED) {
      expect(readText(path).search(RETIRED_SERVICE_NAME), `Remove ${path} from the allowed files: it no longer ${reason}.`).not.toBe(-1);
    }
  });

  it("cites only decision IDs that a document defines, and no ticket", () => {
    const documents = trackedFiles("*.md").map(readText).join("\n");
    const known = new Map();
    const defined = (id) => {
      if (!known.has(id)) known.set(id, isDefined(id, documents));
      return known.get(id);
    };

    expect(prefixes.length, `Keep the table "Decision IDs in comments" in ${DECISION_TABLE}; this test reads its prefixes.`).toBeGreaterThan(0);
    expect(
      sources.flatMap(({ path, text }) => deadCitations(path, text, prefixes, defined)),
      `Write the rule in words or cite the ADR that owns it. An H-xx ticket is deleted when it closes; a decision ID needs a document (${DECISION_TABLE}, "Decision IDs in comments").`,
    ).toEqual([]);
  });
});

describe("naming rules", () => {
  const texts = (source) => commentsAndTitles(source).map(({ text }) => text);
  const ids = (text, prefixes) => decisionIds(text, prefixes).map(({ id }) => id);

  it("reports a path segment with a label and accepts versions and ordinary words", () => {
    for (const segment of ["ops-phase-b.test.ts", "phase_16d4", "phase-c-engagement.test.ts", "ux-d3-dialog.test.tsx", "program-r2b-migration.ts", "m4b.ts", "vi-8", "h-05-fix.ts", "pr-12"]) {
      expect(PATH_LABEL.test(segment), segment).toBe(true);
    }
    for (const segment of ["v1", "booklet-v1.ts", "report-e2e.test.ts", "pm2", "utf16-string.ts", "sha256.json", "capture-phase.ts", "phase-order.ts", "round-steps.ts", "[id]"]) {
      expect(PATH_LABEL.test(segment), segment).toBe(false);
    }
  });

  it("reports a phase label anywhere in production code, but only in comments and titles of a test", () => {
    const label = "Phase 9B.0";

    expect(phaseLabels("src/a.ts", `const a = 1;\nconst b = "${label}";`)).toEqual([`src/a.ts:2 -> ${label}`]);
    expect(phaseLabels("src/a.test.ts", `it("${label} works", () => {\n  save({ name: "${label}" });\n});`)).toEqual([`src/a.test.ts:1 -> ${label}`]);
    for (const allowed of ["// One capture-phase listener", "const phase = { phase: \"before\" };", "// Phase delays differ", "const id = \"phase-b\";"]) {
      expect(phaseLabels("src/a.ts", allowed), allowed).toEqual([]);
    }
    for (const name of ["VI.8", "F", "N1", "R2b", "17I.4A", "LINE-QA.C3"]) expect(phaseLabels("prisma/schema.prisma", `// Phase ${name}: x`), name).toHaveLength(1);
  });

  it("reports every spelling of a retired service name in a path or a text", () => {
    for (const name of ["ServiceOne", "serviceOne", "ServiceTwo", "SERVICE_ONE", "service_one", "service-one", "service-two", "Service 1", "Service 2"]) {
      expect(retiredServiceNames("src/a.ts", `const a = 1;\nsave("${name}");`), name).toEqual([`src/a.ts:2 -> ${name}`]);
    }
    expect(retiredServiceNames("src/service-one-form.ts", "")).toEqual(["src/service-one-form.ts -> service-one"]);
    for (const allowed of ["บริการครั้งที่ 1", "Service 10", "services 1", "RoundTool", "serviceDate", "microservice 1"]) {
      expect(retiredServiceNames("src/a.ts", allowed), allowed).toEqual([]);
    }
  });

  it("allows a retired service name only in a migration and in the listed files", () => {
    for (const path of ["prisma/migrations/1_service_one/migration.sql", ...RETIRED_SERVICE_NAME_ALLOWED.keys()]) {
      expect(retiredServiceNames(path, "ServiceOne"), path).toEqual([]);
    }
    expect(retiredServiceNames("tests/integration/other.integration.test.ts", "ServiceOne")).toHaveLength(1);
  });

  it("reads comments and test titles, and no other string", () => {
    expect(texts("const a = \"// no\"; // yes\n/* block\n two */")).toEqual(["// yes", "/* block\n two */"]);
    expect(texts("const re = /['\"`/*]\\/\\//u; // yes\nconst half = a / b; // too")).toEqual(["// yes", "// too"]);
    expect(texts("<p>Don't</p> {/* yes */}\n<a href=\"https://example.org\" /> // too")).toEqual(["/* yes */", "// too"]);
    expect(texts("const s = `a // no ${f({ b: `c` /* yes */ })} // no`; // too")).toEqual(["/* yes */", "// too"]);
    expect(texts("sql`\n  SELECT 1\n  -- yes\n  WHERE a -- b\n`")).toEqual(["-- yes"]);
    expect(texts("describe(\"one\", () => { it.each([1, 2] as const)(\"two %s\", f); it(`three ${n}`, g); expect(\"no\"); });")).toEqual(["\"one\"", "\"two %s\"", "`three ${n}`"]);
  });

  it("reads the prefixes from the first column of the table", () => {
    const table = "### Decision IDs in comments\n\n| ID | Meaning |\n| --- | --- |\n| `SR-D*`, `R2-*` | not `X-*` |\n| `ก-*` | a |\n\n## Next\n\n| `Y-*` | b |\n";

    expect(decisionPrefixes(table)).toEqual(["SR-D", "R2-", "ก-"]);
    expect(decisionPrefixes("# Nothing")).toEqual([]);
  });

  it("writes out short forms before it compares", () => {
    expect(ids("N1-D2/D4, N1-D5", ["N1-D"])).toEqual(["N1-D2", "N1-D4", "N1-D5"]);
    expect(ids("WB-DF-01..03 and WB-DF-04/05", ["WB-DF-"])).toEqual(["WB-DF-01", "WB-DF-03", "WB-DF-04", "WB-DF-05"]);
    expect(ids("FR-D4a, SR-D8/11, E4-D1..E4-D4", ["FR-D", "SR-D", "E4-D"])).toEqual(["FR-D4a", "SR-D8", "SR-D11", "E4-D1", "E4-D4"]);
    expect(ids("R2-H; ก-18; ADR-0022/SR-D3", ["R2-", "ก-", "SR-D"])).toEqual(["R2-H", "ก-18", "SR-D3"]);
    expect(ids("XSR-D1 SR-DX R2-HEAD", ["SR-D", "R2-"])).toEqual([]);
  });

  it("reports a ticket and an undefined decision ID, but no Hospital code and no other string", () => {
    const defined = (id) => isDefined(id, "| SR-D3 | a |\n| AF-10 | b |\n**MOB-M5-1** c");
    const dead = (source) => deadCitations("a.test.ts", source, ["SR-D", "AF-", "M5-"], defined);

    expect(dead("// H-05: a rule")).toEqual(["a.test.ts:1 -> H-05"]);
    expect(dead("\nit(\"keeps the value (H-46)\", f);")).toEqual(["a.test.ts:2 -> H-46"]);
    expect(dead("// SR-D3/D4 and AF-1")).toEqual(["a.test.ts:1 -> SR-D4", "a.test.ts:1 -> AF-1"]);
    expect(dead("// SR-D3, M5-1, H-001, H-1, H-XXXXXX, HEADER-H1\nsave(\"H-05\", \"SR-D9\");")).toEqual([]);
  });
});
