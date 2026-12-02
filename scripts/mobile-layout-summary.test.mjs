import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { renderMobileLayoutSummary, renderMobileLayoutSummaryFile } from "./mobile-layout-summary.mjs";

const ok = { viewport: "390x844", role: "PATIENT", route: "/app/personal", status: "ok", overflow: null, detail: null };
const overflow = {
  viewport: "360x740", role: "OSM", route: "/app/patients/[rel]", status: "overflow",
  overflow: { scrollWidth: 412, innerWidth: 360, elements: [] }, detail: null,
};
const error = { viewport: "1280x800", role: "OWNER", route: "/app/users", status: "error", overflow: null, detail: "HTTP 500 | upstream" };

function tableRows(markdown) {
  return markdown.split("\n").filter((line) => line.startsWith("| ") && !line.startsWith("| Status") && !line.startsWith("| ---"));
}

describe("renderMobileLayoutSummary", () => {
  it("lists failures before passing results and keeps audit order within a status", () => {
    const second = { ...ok, route: "/app/more" };
    const rows = tableRows(renderMobileLayoutSummary([ok, overflow, second, error]));
    expect(rows).toEqual([
      "| error | OWNER | `/app/users` | 1280x800 | no | HTTP 500 \\| upstream |",
      "| overflow | OSM | `/app/patients/[rel]` | 360x740 | yes (412 > 360) |  |",
      "| ok | PATIENT | `/app/personal` | 390x844 | no |  |",
      "| ok | PATIENT | `/app/more` | 390x844 | no |  |",
    ]);
  });

  it("counts every status in the heading line", () => {
    expect(renderMobileLayoutSummary([ok, overflow, error])).toContain(
      "3 route/viewport results: error 1 · overflow 1 · stale-allowlist 0 · known-overflow 0 · ok 1",
    );
  });

  it("rejects a summary that is not an array of results", () => {
    expect(() => renderMobileLayoutSummary({ results: [] })).toThrow("array of mobile layout results");
    expect(() => renderMobileLayoutSummary([{ route: "/app" }])).toThrow("array of mobile layout results");
  });
});

describe("renderMobileLayoutSummaryFile", () => {
  let directory;
  afterEach(() => {
    if (directory) rmSync(directory, { recursive: true, force: true });
    directory = undefined;
  });

  it("reports a missing summary instead of failing", () => {
    directory = mkdtempSync(join(tmpdir(), "demi-mobile-summary-"));
    expect(renderMobileLayoutSummaryFile(join(directory, "summary.json"))).toContain("No summary.json was written");
  });

  it("renders a written summary", () => {
    directory = mkdtempSync(join(tmpdir(), "demi-mobile-summary-"));
    const path = join(directory, "summary.json");
    writeFileSync(path, JSON.stringify([ok]), "utf8");
    expect(tableRows(renderMobileLayoutSummaryFile(path))).toEqual(["| ok | PATIENT | `/app/personal` | 390x844 | no |  |"]);
  });
});
