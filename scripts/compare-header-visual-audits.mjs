import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { HEADER_AUDIT_COLLAPSED_WIDTHS, expectedHeaderAuditCases, headerExpectation } from "./header-visual-audit-profile.mjs";

const caseKey = ({ role, viewport, route }) => `${role} ${viewport} ${route}`;

/**
 * Normalizes one `mobile-layout-audit --header` summary: every row is ok, carries header geometry, appears once,
 * and the rows are exactly the expected matrix. Desktop widths in HEADER_AUDIT_COLLAPSED_WIDTHS carry a collapsed
 * sidebar measurement too.
 */
export function readHeaderAuditRows(rows, label, expected = expectedHeaderAuditCases()) {
  assert(Array.isArray(rows) && rows.length > 0, `Empty header audit at ${label}`);
  const seen = new Set();
  const normalized = rows.map(({ role, viewport, route, status, header, collapsed }) => {
    assert(typeof role === "string" && typeof viewport === "string" && typeof route === "string", `${label}: incomplete case identity`);
    const key = caseKey({ role, viewport, route });
    assert.equal(status, "ok", `${label}: ${key}`);
    assert(header && typeof header === "object", `${label}: missing header geometry for ${key}`);
    const desktop = HEADER_AUDIT_COLLAPSED_WIDTHS.includes(Number(viewport));
    assert.equal(Boolean(collapsed), desktop, `${label}: ${desktop ? "missing" : "unexpected"} collapsed sidebar for ${key}`);
    assert(!seen.has(key), `${label}: duplicate header audit case ${key}`);
    seen.add(key);
    return { role, viewport, route, header, collapsed: collapsed ?? null };
  });
  const expectedKeys = new Set(expected.map(caseKey));
  assert.equal(expectedKeys.size, expected.length, "The expected header audit matrix has duplicate cases");
  assert.deepEqual({
    missing: [...expectedKeys].filter((key) => !seen.has(key)),
    unexpected: [...seen].filter((key) => !expectedKeys.has(key)),
  }, { missing: [], unexpected: [] }, `${label}: header audit cases differ from the expected matrix`);
  return normalized;
}

const height = (measured, part) => measured?.[part]?.box?.height ?? null;
const artworkOf = (measured) => measured.artwork.map(({ src }) => src);
const appArtworkOf = (measured) => measured.appHeader?.artwork.map(({ src }) => src) ?? [];

export function assertDeclaredHeader(measured, identity, label = caseKey(identity)) {
  const expected = headerExpectation(identity);
  assert.equal(measured.screen, expected.screen, `Screen kind differs: ${label}`);
  assert.equal(Boolean(measured.appHeader), expected.appHeader, `AppHeader presence differs: ${label}`);
  assert.deepEqual(artworkOf(measured), expected.content, `Content header artwork differs: ${label}`);
  assert.deepEqual(appArtworkOf(measured), expected.appHeaderArtwork, `AppHeader artwork differs: ${label}`);
}

export function validateCurrentHeaderAudit(rows, expected = expectedHeaderAuditCases()) {
  const current = readHeaderAuditRows(rows, "current", expected);
  for (const row of current) {
    assertDeclaredHeader(row.header, row);
    if (row.collapsed) assertDeclaredHeader(row.collapsed, row, `${caseKey(row)} collapsed`);
  }
  return { cases: current.length };
}

function assertSameScreenContract(before, after, key) {
  assert.equal(after.screen, before.screen, `Screen kind changed: ${key}`);
  assert.equal(after.heading.text, before.heading.text, `Heading changed: ${key}`);
  assert.equal(Boolean(after.appHeader), Boolean(before.appHeader), `AppHeader presence changed: ${key}`);
  assert.equal(height(after, "appHeader"), height(before, "appHeader"), `AppHeader height changed: ${key}`);
  assert.equal(after.appHeader?.text ?? null, before.appHeader?.text ?? null, `AppHeader text changed: ${key}`);
  assert.equal(Boolean(after.topBar), Boolean(before.topBar), `MobileTopBar presence changed: ${key}`);
  assert.equal(after.topBar?.control ?? null, before.topBar?.control ?? null, `MobileTopBar control changed: ${key}`);
  assert.equal(height(after, "topBar"), height(before, "topBar"), `MobileTopBar height changed: ${key}`);
}

/**
 * `change`: `before` is the baseline headers and `after` has the artwork; screen contracts must match, the baseline has no
 * header artwork, and plain screens stay plain. `same`: two captures of one build (ordinary browser and Workspace
 * LIFF) must present identical header geometry and artwork.
 */
export function compareHeaderAudits(beforeRows, afterRows, { presentation = "change", expected = expectedHeaderAuditCases() } = {}) {
  assert(["change", "same"].includes(presentation), `Unknown presentation mode ${presentation}`);
  // `same` may compare a complete ordinary run with the Workspace LIFF subset: only the expected cases are read.
  const expectedKeys = new Set(expected.map(caseKey));
  if (presentation === "same") beforeRows = beforeRows.filter((row) => expectedKeys.has(caseKey(row)));
  const before = readHeaderAuditRows(beforeRows, "before", expected);
  const after = readHeaderAuditRows(afterRows, "after", expected);
  const beforeByKey = new Map(before.map((row) => [caseKey(row), row]));
  const rows = after.map((row) => {
    const key = caseKey(row);
    const reference = beforeByKey.get(key);
    const pairs = [[reference.header, row.header], ...(row.collapsed ? [[reference.collapsed, row.collapsed]] : [])];
    for (const [index, [then, now]] of pairs.entries()) {
      const layout = index ? `${key} collapsed` : key;
      assertSameScreenContract(then, now, layout);
      if (presentation === "same") {
        assertDeclaredHeader(then, row, `before ${layout}`);
        assert(Math.abs(height(now, "contentHeader") - height(then, "contentHeader")) <= 0.5, `Different header height: ${layout}`);
      } else {
        assert.deepEqual(artworkOf(then), [], `Expected the baseline header without artwork: ${layout}`);
        assert.deepEqual(appArtworkOf(then), [], `Expected the baseline AppHeader without artwork: ${layout}`);
      }
      assertDeclaredHeader(now, row, `after ${layout}`);
    }
    return {
      role: row.role, viewport: row.viewport, route: row.route, screen: row.header.screen,
      artwork: artworkOf(row.header)[0] ?? null,
      appHeaderArtwork: row.header.appHeader?.artwork[0]?.src ?? null,
      headerHeight: { before: height(reference.header, "contentHeader"), after: height(row.header, "contentHeader") },
      headingWidth: { before: reference.header.heading.box.width, after: row.header.heading.box.width },
      appHeaderHeight: height(row.header, "appHeader"),
      firstShortcutTop: { before: reference.header.firstShortcutTop, after: row.header.firstShortcutTop },
      collapsedHeaderHeight: row.collapsed
        ? { before: height(reference.collapsed, "contentHeader"), after: height(row.collapsed, "contentHeader") }
        : null,
    };
  });
  const growth = rows.map(({ headerHeight }) => headerHeight.after - headerHeight.before);
  return {
    cases: rows.length,
    illustratedHeaders: rows.filter(({ artwork }) => artwork).length,
    illustratedAppHeaders: rows.filter(({ appHeaderArtwork }) => appHeaderArtwork).length,
    maxHeaderGrowth: Math.max(...growth),
    minHeaderGrowth: Math.min(...growth),
    rows,
  };
}

/** One Markdown row per case: header height before → after, its change, and the first shortcut's top. */
export function headerDimensionTable(rows) {
  const lines = ["| Viewport | Role | Route | Screen | Artwork | Header height (px) | Change | First shortcut top (px) |", "| --- | --- | --- | --- | --- | --- | --- | --- |"];
  for (const row of rows) {
    const { before, after } = row.headerHeight;
    const shortcut = row.firstShortcutTop.before === null ? "—" : `${row.firstShortcutTop.before} → ${row.firstShortcutTop.after}`;
    const artwork = row.artwork ? row.artwork.replace(/^\/assets\/artwork\//u, "") : "—";
    lines.push(`| ${row.viewport} | ${row.role} | \`${row.route}\` | ${row.screen} | ${artwork} | ${before} → ${after} | ${after - before >= 0 ? "+" : ""}${after - before} | ${shortcut} |`);
  }
  return `${lines.join("\n")}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const paths = process.argv.slice(2).filter((value) => !value.startsWith("--"));
  const presentation = process.argv.includes("--same-presentation") ? "same" : "change";
  const liff = process.argv.includes("--liff");
  const historical = process.argv.includes("--vi7-matrix");
  const read = async (path) => JSON.parse(await readFile(path, "utf8"));
  const expected = expectedHeaderAuditCases({ liff, historical });
  if (process.argv.includes("--current")) {
    assert.equal(paths.length, 1, "Usage: node scripts/compare-header-visual-audits.mjs --current [--liff] <summary.json>");
    console.log(JSON.stringify(validateCurrentHeaderAudit(await read(paths[0]), expected), null, 2));
  } else {
    const [beforePath, afterPath] = paths;
    assert(beforePath && afterPath && paths.length === 2,
      "Usage: node scripts/compare-header-visual-audits.mjs [--same-presentation] [--liff] [--vi7-matrix] [--markdown] <before summary.json> <after summary.json>");
    const before = await read(beforePath);
    if (liff && presentation === "same") validateCurrentHeaderAudit(before, expectedHeaderAuditCases({ historical }));
    const result = compareHeaderAudits(before, await read(afterPath), { presentation, expected });
    if (process.argv.includes("--markdown")) process.stdout.write(headerDimensionTable(result.rows));
    else console.log(JSON.stringify({ ...result, rows: undefined }, null, 2));
  }
}
