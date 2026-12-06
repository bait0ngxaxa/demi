import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import sharp from "sharp";

import { assertSeparateDirectories, captureAuditScreenshot, OUTPUT_MANIFEST, prepareOutputDirectory, resolveArtifactDirectory, writeEvidenceFile, writeOutputManifest } from "./artifact-output-path.mjs";
import { composeEvidenceComparisons } from "./compose-evidence-comparisons.mjs";
import { runCleanupSteps, settleRun } from "./evidence-cleanup.mjs";

let sandbox;
let root;
let outside;
const link = (target, path) => symlinkSync(target, path, process.platform === "win32" ? "junction" : "dir");

beforeEach(() => {
  sandbox = mkdtempSync(resolve(tmpdir(), "demi-artifact-path-"));
  root = resolve(sandbox, "repo");
  outside = resolve(sandbox, "outside");
  mkdirSync(resolve(root, "src"), { recursive: true });
  mkdirSync(outside);
  writeFileSync(resolve(root, "src/keep.ts"), "source");
  writeFileSync(resolve(outside, "keep.txt"), "outside");
});
afterEach(() => rmSync(sandbox, { recursive: true, force: true }));

describe("resolveArtifactDirectory", () => {
  it("accepts a new or existing directory strictly inside .artifacts/", () => {
    expect(resolveArtifactDirectory(root, ".artifacts/entry-visual")).toBe(resolve(root, ".artifacts/entry-visual"));
    expect(resolveArtifactDirectory(root, resolve(root, ".artifacts/a/b"))).toBe(resolve(root, ".artifacts/a/b"));
  });

  it.each([
    ["the repository root", "."],
    ["the artifact root", ".artifacts"],
    ["the artifact root with a trailing separator", ".artifacts/"],
    ["source code", "src"],
    ["a traversal out of .artifacts", ".artifacts/../src"],
    ["a parent directory", ".."],
    ["a sibling prefix", ".artifacts-other/x"],
    ["an empty value", ""],
  ])("rejects %s", (_label, value) => {
    expect(() => resolveArtifactDirectory(root, value)).toThrow();
  });

  it("rejects an absolute path outside the repository and a missing value", () => {
    expect(() => resolveArtifactDirectory(root, outside)).toThrow("inside .artifacts/");
    expect(() => resolveArtifactDirectory(root, null, "--compare")).toThrow("--compare must name a directory");
  });

  it("rejects a link inside .artifacts/ that escapes, as the directory or as a parent", () => {
    mkdirSync(resolve(root, ".artifacts"));
    link(outside, resolve(root, ".artifacts/escape"));
    expect(() => resolveArtifactDirectory(root, ".artifacts/escape")).toThrow("must not pass through a symlink or junction");
    expect(() => resolveArtifactDirectory(root, ".artifacts/escape/new")).toThrow("must not pass through a symlink or junction");
  });

  it("rejects a link even when it points inside .artifacts/", () => {
    mkdirSync(resolve(root, ".artifacts/real"), { recursive: true });
    link(resolve(root, ".artifacts/real"), resolve(root, ".artifacts/alias"));
    expect(() => resolveArtifactDirectory(root, ".artifacts/alias")).toThrow("must not pass through a symlink or junction");
  });

  it("rejects an intermediate link that stays inside .artifacts/, for existing and nonexistent destinations", () => {
    mkdirSync(resolve(root, ".artifacts/real/run"), { recursive: true });
    link(resolve(root, ".artifacts/real"), resolve(root, ".artifacts/alias"));
    expect(() => resolveArtifactDirectory(root, ".artifacts/alias/run")).toThrow("(alias)");
    expect(() => resolveArtifactDirectory(root, ".artifacts/alias/new/deeper")).toThrow("(alias)");
    expect(existsSync(resolve(root, ".artifacts/real/new"))).toBe(false);
  });

  it("rejects nested aliases below a real directory", () => {
    mkdirSync(resolve(root, ".artifacts/a/real"), { recursive: true });
    link(resolve(root, ".artifacts/a/real"), resolve(root, ".artifacts/a/alias"));
    expect(() => resolveArtifactDirectory(root, ".artifacts/a/alias/run")).toThrow(/a[\/]alias/u);
  });

  it("rejects a dangling link and a file on the path", () => {
    mkdirSync(resolve(root, ".artifacts"));
    link(resolve(sandbox, "missing"), resolve(root, ".artifacts/dangling"));
    expect(() => resolveArtifactDirectory(root, ".artifacts/dangling/run")).toThrow("must not pass through a symlink or junction");
    writeFileSync(resolve(root, ".artifacts/file"), "x");
    expect(() => resolveArtifactDirectory(root, ".artifacts/file/run")).toThrow("not a file");
  });

  it("rejects an .artifacts/ root that is itself a link", () => {
    link(outside, resolve(root, ".artifacts"));
    expect(() => resolveArtifactDirectory(root, ".artifacts/x")).toThrow(".artifacts/ must not be a symlink");
  });
});

describe("physical output and comparison isolation", () => {
  it("cannot reach the output directory through an alias spelled as --compare", () => {
    const output = resolveArtifactDirectory(root, ".artifacts/after");
    mkdirSync(output, { recursive: true });
    link(output, resolve(root, ".artifacts/after-alias"));
    expect(() => resolveArtifactDirectory(root, ".artifacts/after-alias", "--compare")).toThrow("--compare must not pass through");
    link(resolve(root, ".artifacts"), resolve(root, ".artifacts/loop"));
    expect(() => resolveArtifactDirectory(root, ".artifacts/loop/after/compare", "--compare")).toThrow("(loop)");
  });

  it("treats equivalent spellings of one directory as overlapping", () => {
    const output = resolveArtifactDirectory(root, ".artifacts/run");
    expect(() => assertSeparateDirectories(output, resolveArtifactDirectory(root, ".artifacts/./x/../run", "--compare"))).toThrow("must not overlap");
    if (process.platform === "win32") {
      expect(() => assertSeparateDirectories(output, resolveArtifactDirectory(root, ".artifacts/RUN/compare", "--compare"))).toThrow("must not overlap");
    }
  });

  it("returns the physical spelling under the real artifact root", () => {
    expect(resolveArtifactDirectory(root, ".artifacts/x/y")).toBe(resolve(realpathSync.native(resolve(root, ".artifacts")), "x", "y"));
  });
});

describe("assertSeparateDirectories", () => {
  it("rejects the same, a nested or an enclosing comparison directory", () => {
    const output = resolve(root, ".artifacts/after");
    expect(() => assertSeparateDirectories(output, output)).toThrow("must not overlap");
    expect(() => assertSeparateDirectories(output, resolve(output, "compare"))).toThrow("must not overlap");
    expect(() => assertSeparateDirectories(resolve(output, "nested"), output)).toThrow("must not overlap");
    expect(() => assertSeparateDirectories(output, resolve(root, ".artifacts/before"))).not.toThrow();
  });
});

describe("prepareOutputDirectory", () => {
  it("leaves no untracked path if a managed screenshot fails to render", async () => {
    const output = resolveArtifactDirectory(root, ".artifacts/run");
    const reference = resolveArtifactDirectory(root, ".artifacts/reference");
    prepareOutputDirectory(output);
    prepareOutputDirectory(reference);
    writeFileSync(resolve(reference, "before.png"), "previous evidence");
    const written = [];
    const screenshot = async () => Buffer.from("captured evidence");
    await captureAuditScreenshot(output, "390/patient/first.png", screenshot, { written });
    const cause = new Error("renderer failed before producing bytes");
    let failure;
    try {
      await captureAuditScreenshot(output, "1440/owner/failed.png", async () => { throw cause; }, { written });
    } catch (error) {
      failure = error;
    }
    const cleaned = await runCleanupSteps([
      ["resource cleanup", () => { throw new Error("cleanup failure"); }],
      ["persist manifest", () => writeOutputManifest(output, written)],
    ]);
    expect(failure).toBe(cause);
    expect(() => settleRun({ failed: true, error: failure }, cleaned, () => {})).toThrow(cause);
    expect(existsSync(resolve(output, "1440"))).toBe(false);
    expect(readFileSync(resolve(output, "390/patient/first.png"), "utf8")).toBe("captured evidence");
    expect(JSON.parse(readFileSync(resolve(output, OUTPUT_MANIFEST), "utf8"))).toEqual(["390/patient/first.png"]);
    prepareOutputDirectory(output);
    await captureAuditScreenshot(output, "1440/owner/failed.png", screenshot, { written: [] });
    expect(readFileSync(resolve(output, "1440/owner/failed.png"), "utf8")).toBe("captured evidence");
    expect(readFileSync(resolve(reference, "before.png"), "utf8")).toBe("previous evidence");
    expect(readFileSync(resolve(outside, "keep.txt"), "utf8")).toBe("outside");
  });

  it("keeps the direct screenshot path for unmanaged output", async () => {
    const output = resolveArtifactDirectory(root, ".artifacts/unmanaged");
    await captureAuditScreenshot(output, "390/patient/first.png", async ({ path, fullPage }) => {
      expect(fullPage).toBe(true);
      writeFileSync(path, "captured evidence");
    }, { fullPage: true });
    expect(readFileSync(resolve(output, "390/patient/first.png"), "utf8")).toBe("captured evidence");
  });

  it("recovers the first comparison after a later composition fails", async () => {
    const before = resolveArtifactDirectory(root, ".artifacts/before");
    const output = resolveArtifactDirectory(root, ".artifacts/after");
    prepareOutputDirectory(before);
    prepareOutputDirectory(output);
    const png = await sharp({ create: { width: 2, height: 2, channels: 3, background: "white" } }).png().toBuffer();
    writeFileSync(resolve(before, "first.png"), png);
    writeFileSync(resolve(output, "first.png"), png);
    const written = ["first.png"];
    writeFileSync(resolve(before, "second.png"), "not a PNG");
    writeFileSync(resolve(output, "second.png"), png);
    written.push("second.png");
    let error;
    try {
      await composeEvidenceComparisons(before, output, ["first.png", "second.png"], written);
    } catch (failure) {
      error = failure;
    }
    const cleaned = await runCleanupSteps([
      ["failing resource cleanup", () => { throw new Error("cleanup failure"); }],
      ["persist manifest", () => writeOutputManifest(output, written)],
    ]);
    expect(() => settleRun({ failed: true, error }, cleaned, () => {})).toThrow("unsupported image format");
    expect(JSON.parse(readFileSync(resolve(output, OUTPUT_MANIFEST), "utf8")))
      .toEqual(["compare/first.png", "first.png", "second.png"]);
    expect((await sharp(resolve(output, "compare/first.png")).metadata()).width).toBe(28);
    expect(existsSync(resolve(output, "compare/second.png"))).toBe(false);
    prepareOutputDirectory(output);
    expect(existsSync(resolve(output, "compare"))).toBe(false);
    expect(readFileSync(resolve(before, "first.png"))).toEqual(png);
    expect(readFileSync(resolve(outside, "keep.txt"), "utf8")).toBe("outside");
  });

  it("records ownership of a partial write and preserves the exact write error", async () => {
    const output = resolveArtifactDirectory(root, ".artifacts/partial");
    prepareOutputDirectory(output);
    const cause = new Error("injected write failure");
    const written = [];
    const capture = writeEvidenceFile(output, "compare/partial.png", () => Buffer.from("unused"), written, (fd) => {
      writeFileSync(fd, "partial");
      throw cause;
    });
    await expect(capture).rejects.toBe(cause);
    expect(written).toEqual(["compare/partial.png"]);
    writeOutputManifest(output, written);
    prepareOutputDirectory(output);
    expect(existsSync(resolve(output, "compare"))).toBe(false);
  });

  it("reports a missing declared comparison instead of silently skipping it", async () => {
    await expect(composeEvidenceComparisons(outside, root, ["missing.png"], []))
      .rejects.toThrow("Missing comparison screenshot: missing.png");
  });
  it("creates a missing directory and accepts an empty one", () => {
    const output = resolve(root, ".artifacts/new");
    prepareOutputDirectory(output);
    expect(existsSync(output)).toBe(true);
    prepareOutputDirectory(output);
  });

  it("refuses a non-empty directory without a manifest and deletes nothing", () => {
    const output = resolve(root, ".artifacts/foreign");
    mkdirSync(output, { recursive: true });
    writeFileSync(resolve(output, "notes.md"), "keep");
    expect(() => prepareOutputDirectory(output)).toThrow(`no ${OUTPUT_MANIFEST}`);
    expect(readFileSync(resolve(output, "notes.md"), "utf8")).toBe("keep");
  });

  it("removes exactly the files of the previous run and keeps unlisted content", () => {
    const output = resolve(root, ".artifacts/run");
    mkdirSync(resolve(output, "compare"), { recursive: true });
    for (const name of ["a.png", "summary.json", "compare/a.png"]) writeFileSync(resolve(output, name), "x");
    writeOutputManifest(output, ["a.png", "summary.json", "compare/a.png"]);
    prepareOutputDirectory(output);
    expect(existsSync(resolve(output, "compare"))).toBe(false);
    expect(existsSync(resolve(output, OUTPUT_MANIFEST))).toBe(false);

    writeFileSync(resolve(output, "a.png"), "x");
    writeFileSync(resolve(output, "mine.txt"), "keep");
    writeOutputManifest(output, ["a.png"]);
    expect(() => prepareOutputDirectory(output)).toThrow("unlisted content remains (mine.txt)");
    expect(readFileSync(resolve(output, "mine.txt"), "utf8")).toBe("keep");
  });

  it("refuses manifest entries that escape the directory or resolve through a link", () => {
    const output = resolve(root, ".artifacts/tampered");
    mkdirSync(output, { recursive: true });
    writeFileSync(resolve(output, OUTPUT_MANIFEST), JSON.stringify(["../../src/keep.ts"]));
    expect(() => prepareOutputDirectory(output)).toThrow("escapes");
    expect(existsSync(resolve(root, "src/keep.ts"))).toBe(true);

    writeFileSync(resolve(output, OUTPUT_MANIFEST), JSON.stringify(["compare/keep.txt"]));
    link(outside, resolve(output, "compare"));
    expect(() => prepareOutputDirectory(output)).toThrow("resolves outside");
    expect(existsSync(resolve(outside, "keep.txt"))).toBe(true);
  });

  it("refuses a malformed manifest", () => {
    const output = resolve(root, ".artifacts/malformed");
    mkdirSync(output, { recursive: true });
    writeFileSync(resolve(output, OUTPUT_MANIFEST), JSON.stringify({ files: [] }));
    expect(() => prepareOutputDirectory(output)).toThrow("Malformed");
  });

  it("never records an output file outside the directory", () => {
    const output = resolve(root, ".artifacts/record");
    mkdirSync(output, { recursive: true });
    expect(() => writeOutputManifest(output, ["../escape.png"])).toThrow("escapes");
  });
});
