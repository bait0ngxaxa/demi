import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { expectedHomeAuditCases } from "./home-visual-audit-profile.mjs";

/** One audited Home view: a role, route and viewport combination. */
const caseKey = ({ role, viewport, route }) => `${role} ${viewport} ${route}`;

/**
 * Normalizes one `mobile-layout-audit --home` summary and validates its case identities: every row is ok, carries
 * Home links and appears once, and the rows are exactly the expected matrix (by default the shared Home audit
 * profile), with nothing missing and nothing extra.
 */
export function readHomeAuditRows(rows, label, expected = expectedHomeAuditCases()) {
  assert(Array.isArray(rows) && rows.length > 0, `Empty Home audit at ${label}`);
  const normalized = rows.map(({ role, viewport, route, status, homeLinks }) => {
    assert(typeof role === "string" && typeof viewport === "string" && typeof route === "string", `${label}: incomplete case identity`);
    assert.equal(status, "ok", `${label}: ${role} ${viewport} ${route}`);
    assert(Array.isArray(homeLinks), `Missing Home links for ${role} ${viewport} ${route}`);
    return { role, viewport, route, homeLinks };
  });
  const seen = new Set();
  for (const row of normalized) {
    const key = caseKey(row);
    assert(!seen.has(key), `${label}: duplicate Home audit case ${key}`);
    seen.add(key);
  }
  const expectedKeys = new Set(expected.map(caseKey));
  assert.equal(expectedKeys.size, expected.length, "The expected Home audit matrix has duplicate cases");
  assert.deepEqual({
    missing: [...expectedKeys].filter((key) => !seen.has(key)),
    unexpected: [...seen].filter((key) => !expectedKeys.has(key)),
  }, { missing: [], unexpected: [] }, `${label}: Home audit cases differ from the expected matrix`);
  return normalized;
}

const contract = (rows) => rows.map(({ homeLinks, ...row }) => ({
  ...row, links: homeLinks.map(({ href, text, group }) => ({ href, text, group })),
}));

/** Before and after must cover exactly the same cases; reports what is missing on either side. */
function assertSameCases(before, after) {
  const beforeKeys = new Set(before.map(caseKey));
  const afterKeys = new Set(after.map(caseKey));
  assert.deepEqual({
    missingAfter: [...beforeKeys].filter((key) => !afterKeys.has(key)),
    missingBefore: [...afterKeys].filter((key) => !beforeKeys.has(key)),
  }, { missingAfter: [], missingBefore: [] }, "Home audits cover different role, viewport and route cases");
}

/**
 * `original` (VI.5): `before` is the pre-artwork Home and `after` adds artwork to every approved link.
 * `same`: both audits must present identical artwork and touch targets, for example an ordinary browser and
 * Workspace LIFF capture of the same build.
 */
export function compareHomeAudits(beforeRows, afterRows, { presentation = "original", expected = expectedHomeAuditCases() } = {}) {
  assert(["original", "same"].includes(presentation), `Unknown presentation mode ${presentation}`);
  const before = readHomeAuditRows(beforeRows, "before", expected);
  const after = readHomeAuditRows(afterRows, "after", expected);
  assertSameCases(before, after);
  const beforeByKey = new Map(before.map((row) => [caseKey(row), row]));
  const ordered = after.map((row) => beforeByKey.get(caseKey(row)));
  assert.deepEqual(contract(after), contract(ordered), "Home routes, destinations, labels, descriptions or grouping differ");
  if (presentation === "original") {
    assert(before.every(({ homeLinks }) => homeLinks.every(({ artwork }) => !artwork)), "Expected the original Home presentation");
  }
  for (const [index, { role, route, viewport, homeLinks }] of after.entries()) {
    for (const [linkIndex, { artwork, touchHeight, touchWidth, href }] of homeLinks.entries()) {
      const reference = ordered[index].homeLinks[linkIndex];
      assert(touchHeight >= 44 && touchWidth >= 44, `Small touch target: ${role} ${viewport} ${href}`);
      assert(touchHeight >= reference.touchHeight, `Shorter touch target: ${role} ${viewport} ${href}`);
      if (presentation === "same") {
        assert.equal(artwork, reference.artwork, `Different artwork: ${role} ${viewport} ${href}`);
        assert(Math.abs(touchHeight - reference.touchHeight) <= 0.5 && Math.abs(touchWidth - reference.touchWidth) <= 0.5,
          `Different touch target: ${role} ${viewport} ${href}`);
      } else {
        const usesArtwork = href !== "/app/more" && !(route === "/app" && ["ADMIN", "PATIENT_ADMIN"].includes(role));
        assert.equal(Boolean(artwork), usesArtwork, `Unexpected artwork state: ${role} ${viewport} ${href}`);
      }
    }
  }
  const total = (rows, select) => rows.reduce((count, { homeLinks }) => count + homeLinks.filter(select).length, 0);
  return {
    views: after.length,
    links: total(after, () => true),
    illustratedLinks: total(after, ({ artwork }) => Boolean(artwork)),
    contractSha256: createHash("sha256").update(JSON.stringify(contract(after))).digest("hex"),
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const paths = process.argv.slice(2).filter((value) => !value.startsWith("--"));
  const presentation = process.argv.includes("--same-presentation") ? "same" : "original";
  const [beforePath, afterPath] = paths;
  assert(beforePath && afterPath && paths.length === 2,
    "Usage: node scripts/compare-home-visual-audits.mjs [--same-presentation] <before summary.json> <after summary.json>");
  const read = async (path) => JSON.parse(await readFile(path, "utf8"));
  console.log(JSON.stringify(compareHomeAudits(await read(beforePath), await read(afterPath), { presentation }), null, 2));
}
