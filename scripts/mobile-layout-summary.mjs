// Renders .artifacts/mobile-layout/summary.json (written by scripts/mobile-layout-audit.mjs) as a Markdown table for
// the GitHub Actions step summary. Prints to stdout; the workflow appends it to $GITHUB_STEP_SUMMARY.
// A missing file is reported, not an error: the audit step has already failed when it never wrote the summary.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const MOBILE_LAYOUT_SUMMARY_PATH = resolve(import.meta.dirname, "../.artifacts/mobile-layout/summary.json");

/** Failures first, in the order a reviewer acts on them; passing results last. */
const STATUS_ORDER = ["error", "overflow", "escape", "stale-allowlist", "known-overflow", "ok"];

/** @param {string} value */
function cell(value) {
  return value.replaceAll("|", "\\|").replace(/\s+/gu, " ").trim();
}

/** @param {unknown} result */
function isResult(result) {
  if (!result || typeof result !== "object") return false;
  const { viewport, role, route, status } = /** @type {Record<string, unknown>} */ (result);
  return [viewport, role, route, status].every((value) => typeof value === "string");
}

/**
 * @param {unknown} results Parsed summary.json.
 * @returns {string} Markdown, ending with a newline.
 */
export function renderMobileLayoutSummary(results) {
  if (!Array.isArray(results) || !results.every(isResult)) throw new Error("summary.json must be an array of mobile layout results");
  // An unknown status sorts before everything: it is a harness change the table should not hide.
  const rank = (status) => STATUS_ORDER.indexOf(status);
  const sorted = results.map((result, index) => ({ result, index }))
    .sort((left, right) => rank(left.result.status) - rank(right.result.status) || left.index - right.index)
    .map(({ result }) => result);
  const counts = STATUS_ORDER.map((status) => `${status} ${results.filter((result) => result.status === status).length}`).join(" · ");
  const lines = [
    "### Mobile layout audit",
    "",
    `${results.length} route/viewport results: ${counts}`,
    "",
    "| Status | Role | Route | Viewport | Overflow | Detail |",
    "| --- | --- | --- | --- | --- | --- |",
    ...sorted.map((result) => {
      const overflow = result.overflow && typeof result.overflow === "object"
        ? `yes (${result.overflow.scrollWidth} > ${result.overflow.innerWidth})`
        : "no";
      const detail = typeof result.detail === "string" ? cell(result.detail) : "";
      return `| ${cell(result.status)} | ${cell(result.role)} | \`${cell(result.route)}\` | ${cell(result.viewport)} | ${overflow} | ${detail} |`;
    }),
  ];
  return `${lines.join("\n")}\n`;
}

/**
 * @param {string} path
 * @returns {string} Markdown for the step summary.
 */
export function renderMobileLayoutSummaryFile(path) {
  if (!existsSync(path)) {
    return "### Mobile layout audit\n\nNo summary.json was written: the audit stopped before checking routes. See the audit step log.\n";
  }
  return renderMobileLayoutSummary(JSON.parse(readFileSync(path, "utf8")));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(renderMobileLayoutSummaryFile(MOBILE_LAYOUT_SUMMARY_PATH));
}
