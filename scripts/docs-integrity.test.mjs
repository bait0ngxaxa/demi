import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/** Guards the "Documentation lifecycle" rules of AGENTS.md. */
const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const KIB = 1024;
const ADR_INDEX = "docs/adr/README.md";
const IMAGE_DIRECTORIES = [
  "docs/brand/",
  "docs/user-manual/",
  "docs/verification/rich-menu-visual-identity/",
  "docs/verification/visual-identity-consolidation/",
];

/** Tracked paths that are still in the working tree, always with "/". */
function trackedFiles(...pathspecs) {
  const output = execFileSync("git", ["ls-files", "-z", "--", ...pathspecs], { cwd: repositoryRoot, encoding: "utf8", maxBuffer: 64 * KIB * KIB });
  return output.split("\0").filter((path) => path !== "" && existsSync(resolve(repositoryRoot, path)));
}

function readText(path) {
  return readFileSync(resolve(repositoryRoot, path), "utf8").replace(/\r\n/gu, "\n");
}

/** The text with fenced blocks and inline code blanked; line numbers stay the same. */
function withoutCode(markdown) {
  let fence = null;
  const lines = markdown.split("\n").map((line) => {
    const marker = /^\s*(?:>\s*)*(?:[-*+]\s+|\d+[.)]\s+)?(`{3,}|~{3,})(.*)$/u.exec(line);
    if (fence === null) {
      if (!marker) return line;
      fence = marker[1];
      return "";
    }
    if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && marker[2].trim() === "") fence = null;
    return "";
  });
  return lines.join("\n").replace(/(?<!`)(`+)(?!`)([^\n]*?[^`\n])\1(?!`)/gu, "");
}

/** Every link, image and reference-definition target with its line number. */
function linkTargets(markdown) {
  const text = withoutCode(markdown);
  const patterns = [
    /\]\(\s*(?:<([^<>\n]*)>|((?:[^\s()\\]|\\.|\([^\s()]*\))+))(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/gu,
    /^ {0,3}\[[^\]\n]+\]:\s*(?:<([^<>\n]*)>|(\S+))/gmu,
  ];
  return patterns.flatMap((pattern) => [...text.matchAll(pattern)].map((match) => ({
    line: text.slice(0, match.index).split("\n").length,
    target: match[1] ?? match[2] ?? "",
  })));
}

/** Relative links of `source` whose file or directory does not exist. `exists` takes a repository path. */
function brokenLinks(source, markdown, exists) {
  return linkTargets(markdown).flatMap(({ line, target }) => {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/iu.test(target)) return [];
    let path = target.replace(/[?#].*$/u, "");
    if (path === "") return [];
    try {
      path = decodeURIComponent(path);
    } catch {
      return [`${source}:${line} -> ${target}`];
    }
    const absolute = path.startsWith("/") ? path.slice(1) : `${dirname(source).replaceAll("\\", "/")}/${path}`;
    const segments = [];
    for (const segment of absolute.split("/")) {
      if (segment === "" || segment === ".") continue;
      if (segment !== "..") segments.push(segment);
      else if (segments.pop() === undefined) return [`${source}:${line} -> ${target}`];
    }
    return exists(segments.join("/")) ? [] : [`${source}:${line} -> ${target}`];
  });
}

/** Differences between the ADR files and the rows of the ADR index. */
function adrIndexProblems(files, index) {
  const rows = [...withoutCode(index).matchAll(/^\|\s*\[(\d{4})\]\((?:\.\/)?(\d{4}-[^)#]+\.md)\)\s*\|/gmu)].map(([, number, file]) => ({ number, file }));
  const listed = rows.map(({ file }) => file);
  return [
    ...files.filter((file) => !listed.includes(file)).map((file) => `${file} has no row`),
    ...listed.filter((file) => !files.includes(file)).map((file) => `row ${file} has no file`),
    ...listed.filter((file, position) => listed.indexOf(file) !== position).map((file) => `${file} has more than one row`),
    ...rows.filter(({ number, file }) => !file.startsWith(`${number}-`)).map(({ number, file }) => `row ${number} links to ${file}`),
    ...files.filter((file, position) => files.findIndex((other) => other.slice(0, 4) === file.slice(0, 4)) !== position).map((file) => `${file} reuses an ADR number`),
  ];
}

describe("documentation integrity", () => {
  it("has no relative link to a missing file", () => {
    // The tracked set, not the disk: it is case-sensitive on Windows too and ignores local files.
    const files = trackedFiles();
    const known = new Set(files);
    for (const file of files) {
      for (let parent = dirname(file); parent !== "."; parent = dirname(parent)) known.add(parent);
    }
    known.add("");
    const broken = files.filter((file) => file.toLowerCase().endsWith(".md"))
      .flatMap((file) => brokenLinks(file, readText(file), (path) => known.has(path)));

    expect(broken, "Fix or remove these Markdown links. A deleted document is mentioned as plain text, not linked.").toEqual([]);
  });

  it("lists every ADR exactly once in the index", () => {
    const files = trackedFiles("docs/adr").map((path) => path.slice("docs/adr/".length)).filter((name) => /^\d{4}-[^/]+\.md$/u.test(name));

    expect(files.length).toBeGreaterThan(0);
    expect(adrIndexProblems(files, readText(ADR_INDEX)), `Give each docs/adr/NNNN-*.md file one row in ${ADR_INDEX}, and remove rows without a file.`).toEqual([]);
  });

  it("keeps the retired record folders out of the tree", () => {
    const retired = trackedFiles("docs/phases", "docs/screenshots");

    expect(retired, "Do not add phase records or screenshots. Put evidence in the pull request, and update CONTEXT, DESIGN or the runbook in place.").toEqual([]);
  });

  it("keeps the entry documents short and free of addenda", () => {
    const tooLong = [["docs/CONTEXT.md", 45], ["docs/HANDOFF.md", 12]].flatMap(([path, limit]) => {
      const size = Buffer.byteLength(readText(path), "utf8");
      return size > limit * KIB ? [`${path} is ${(size / KIB).toFixed(1)} KB, limit ${limit} KB`] : [];
    });
    const addenda = withoutCode(readText("docs/CONTEXT.md")).split("\n").filter((line) => /^#{1,6}\s.*addendum/iu.test(line));

    expect(tooLong, "Shorten the document: describe the present, link to the owner of a rule, and delete closed items.").toEqual([]);
    expect(addenda, "Change the section in place instead of adding an addendum to docs/CONTEXT.md.").toEqual([]);
  });

  it("keeps images only where a document or a test needs them", () => {
    const misplaced = trackedFiles("docs").filter((path) =>
      /\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/iu.test(path) && !IMAGE_DIRECTORIES.some((directory) => path.startsWith(directory)));

    expect(misplaced, "Put screenshots in the pull request or a CI artifact, not in docs/.").toEqual([]);
  });
});

describe("documentation integrity rules", () => {
  const exists = (path) => ["docs/a.md", "docs/My Report.xlsx", "docs/img/b(1).png", "README.md", "docs/img"].includes(path);

  it("reports a relative link to a missing file with its line", () => {
    expect(brokenLinks("docs/x.md", "# T\n\n[gone](./gone.md#part)", exists)).toEqual(["docs/x.md:3 -> ./gone.md#part"]);
    expect(brokenLinks("docs/x.md", "![gone](<img/no such.png>)\n\n[ref]: ../gone.md", exists)).toHaveLength(2);
    expect(brokenLinks("docs/x.md", "[outside](../../a.md)", exists)).toHaveLength(1);
    expect(brokenLinks("docs/x.md", "```sh\ncode\n```\n[gone](gone.md)", exists)).toEqual(["docs/x.md:4 -> gone.md"]);
    // Case matters on Linux.
    expect(brokenLinks("docs/x.md", "[case](A.md)", exists)).toHaveLength(1);
  });

  it("accepts existing files, encoded names, anchors, external links and code", () => {
    const text = [
      "[a](a.md) [anchor](#part) [root](../README.md?plain=1#x) [folder](img/)",
      "[space](My%20Report.xlsx) [angle](<My Report.xlsx>) ![image](img/b(1).png \"title\")",
      "[web](https://example.org/x.md) [mail](mailto:a@example.org) `[code](gone.md)`",
      "```md",
      "[fenced](gone.md)",
      "```",
      "- ~~~",
      "  [fenced](gone.md)",
      "  ~~~",
    ].join("\n");

    expect(brokenLinks("docs/x.md", text, exists)).toEqual([]);
  });

  it("reports an ADR without a row, a row without a file, a duplicate and a wrong number", () => {
    const row = (number, file) => `| [${number}](./${file}) | Accepted | Decision | — |`;

    expect(adrIndexProblems(["0001-a.md", "0002-b.md"], [row("0001", "0001-a.md"), row("0002", "0002-b.md")].join("\n"))).toEqual([]);
    expect(adrIndexProblems(["0001-a.md", "0002-b.md"], row("0001", "0001-a.md"))).toEqual(["0002-b.md has no row"]);
    expect(adrIndexProblems(["0001-a.md"], [row("0001", "0001-a.md"), row("0002", "0002-b.md")].join("\n"))).toEqual(["row 0002-b.md has no file"]);
    expect(adrIndexProblems(["0001-a.md"], [row("0001", "0001-a.md"), row("0001", "0001-a.md")].join("\n"))).toEqual(["0001-a.md has more than one row"]);
    expect(adrIndexProblems(["0001-a.md"], row("0002", "0001-a.md"))).toEqual(["row 0002 links to 0001-a.md"]);
  });
});
