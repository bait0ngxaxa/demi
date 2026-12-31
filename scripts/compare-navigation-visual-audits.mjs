import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

import {
  NAVIGATION_AUDIT_COLLAPSED_WIDTHS, NAVIGATION_GOVERNANCE_CASES, accountMenuExpectation, bottomTabExpectation, expectedNavigationAuditCases, navigationExpectation,
  navigationPendingExpectation, sidebarActionExpectation, sidebarDestinationExpectation,
} from "./navigation-visual-audit-profile.mjs";

const caseKey = ({ role, viewport, route }) => `${role} ${viewport} ${route}`;
const COMPACT = "/assets/artwork-compact/";
const BRAND_MARK = "/assets/artwork/workspace-entry.svg";

/**
 * Normalizes one `mobile-layout-audit --navigation` summary: every row is ok, carries navigation geometry, appears
 * once, and the rows are exactly the expected matrix. Desktop widths in NAVIGATION_AUDIT_COLLAPSED_WIDTHS carry a
 * collapsed-rail measurement too.
 */
export function readNavigationAuditRows(rows, label, expected = expectedNavigationAuditCases()) {
  assert(Array.isArray(rows) && rows.length > 0, `Empty navigation audit at ${label}`);
  const seen = new Set();
  const normalized = rows.map(({ role, viewport, route, status, navigation, collapsed, pending }) => {
    assert(typeof role === "string" && typeof viewport === "string" && typeof route === "string", `${label}: incomplete case identity`);
    const key = caseKey({ role, viewport, route });
    assert.equal(status, "ok", `${label}: ${key}`);
    assert(navigation && typeof navigation === "object", `${label}: missing navigation geometry for ${key}`);
    const desktop = NAVIGATION_AUDIT_COLLAPSED_WIDTHS.includes(Number(viewport));
    assert.equal(Boolean(collapsed), desktop, `${label}: ${desktop ? "missing" : "unexpected"} collapsed rail for ${key}`);
    assert(!seen.has(key), `${label}: duplicate navigation audit case ${key}`);
    seen.add(key);
    return { role, viewport, route, navigation, collapsed: collapsed ?? null, pending: pending ?? null };
  });
  const expectedKeys = new Set(expected.map(caseKey));
  assert.equal(expectedKeys.size, expected.length, "The expected navigation audit matrix has duplicate cases");
  assert.deepEqual({
    missing: [...expectedKeys].filter((key) => !seen.has(key)),
    unexpected: [...seen].filter((key) => !expectedKeys.has(key)),
  }, { missing: [], unexpected: [] }, `${label}: navigation audit cases differ from the expected matrix`);
  return normalized;
}

const linkIdentity = ({ href, name, label, current, tooltip, count }) => ({ href, name, label: label ?? null, current, tooltip: tooltip ?? null, count: count?.text ?? null });
const tabIdentity = ({ href, name, label, current }) => ({ href, name, label, current });
const linkGeometry = ({ box, icon, labelBox, count }) => ({
  box, slot: icon?.slot ?? null, labelOffset: labelBox ? labelBox.x - box.x : null, labelY: labelBox?.y ?? null, count: count?.box ?? null,
});
const tabGeometry = ({ box, slot, labelBox, dot }) => ({ box, slot, labelBox, dot: dot?.box ?? null });

/** The business navigation contract and the geometry the navigation artwork must not move. */
function assertSameNavigationContract(then, now, key) {
  assert.equal(now.screen, then.screen, `Screen kind changed: ${key}`);
  assert.equal(now.sidebarState, then.sidebarState, `Sidebar state changed: ${key}`);
  assert.equal(Boolean(now.sidebar), Boolean(then.sidebar), `Sidebar presence changed: ${key}`);
  if (now.sidebar) {
    assert.deepEqual(now.sidebar.box, then.sidebar.box, `Sidebar box changed: ${key}`);
    assert.deepEqual(now.sidebar.brand.box, then.sidebar.brand.box, `Brand row box changed: ${key}`);
    assert.equal(now.sidebar.brand.text, then.sidebar.brand.text, `Brand text changed: ${key}`);
    assert.equal(now.sidebar.brand.toggle, then.sidebar.brand.toggle, `Sidebar toggle changed: ${key}`);
    assert.deepEqual(now.sidebar.sections, then.sidebar.sections, `Navigation sections changed: ${key}`);
    assert.deepEqual(now.sidebar.links.map(linkIdentity), then.sidebar.links.map(linkIdentity), `Sidebar destinations, order, names or current state changed: ${key}`);
    assert.deepEqual(now.sidebar.links.map(linkGeometry), then.sidebar.links.map(linkGeometry), `Sidebar row, icon slot, label or count geometry changed: ${key}`);
    assert.deepEqual(now.sidebar.action ?? null, then.sidebar.action ?? null, `Action button changed: ${key}`);
    assert.deepEqual(now.sidebar.account ?? null, then.sidebar.account ?? null, `Account menu changed: ${key}`);
    assert.deepEqual(
      now.sidebar.workspaceSwitch.map(({ images, ...link }) => { void images; return link; }),
      then.sidebar.workspaceSwitch.map(({ images, ...link }) => { void images; return link; }),
      `Workspace switch changed: ${key}`,
    );
    assert(now.sidebar.workspaceSwitch.every(({ images }) => images === 0), `Workspace switch gained artwork: ${key}`);
  }
  assert.equal(Boolean(now.bottom), Boolean(then.bottom), `Bottom navigation presence changed: ${key}`);
  if (now.bottom) {
    assert.deepEqual(now.bottom.box, then.bottom.box, `Bottom navigation box changed: ${key}`);
    assert.deepEqual(now.bottom.tabs.map(tabIdentity), then.bottom.tabs.map(tabIdentity), `Bottom tabs, order, names or current state changed: ${key}`);
    assert.deepEqual(now.bottom.tabs.map(tabGeometry), then.bottom.tabs.map(tabGeometry), `Bottom tab, icon slot, label or dot geometry changed: ${key}`);
  }
  assert.equal(now.topBarImages, then.topBarImages, `MobileTopBar images changed: ${key}`);
}

const sidebarArtwork = (measured) => (measured.sidebar?.links ?? []).flatMap(({ icon }) => icon?.src ? [icon.src] : []);
const tabArtwork = (measured) => (measured.bottom?.tabs ?? []).flatMap(({ icon }) => icon?.src ? [icon.src] : []);

/** The declared navigation artwork of one capture. */
export function assertDeclaredNavigationArtwork(measured, { role, route }, key) {
  const expectation = navigationExpectation(role, route);
  const governance = NAVIGATION_GOVERNANCE_CASES.includes(`${role} ${route}`);
  if (governance) assert.deepEqual(measured.images, [], `Platform governance gained artwork: ${key}`);
  if (measured.sidebar) {
    assert.deepEqual(sidebarArtwork(measured), expectation.sidebar.map((file) => `${COMPACT}${file}`), `Sidebar artwork differs from the declared mapping: ${key}`);
    const expanded = measured.sidebarState !== "collapsed";
    assert.equal(measured.sidebar.brand.artwork, expectation.brand && expanded ? BRAND_MARK : null, `Brand mark differs from the declared mapping: ${key}`);
  }
  if (expectation.tab === "hidden") {
    assert(measured.sidebar || !measured.bottom, `Flow screen shows bottom navigation: ${key}`);
  } else if (measured.bottom) {
    assert.deepEqual(tabArtwork(measured), expectation.tab ? [`${COMPACT}${expectation.tab}`] : [], `Tab artwork differs from the declared mapping: ${key}`);
  }
}

export function assertNavigationPending(pending, identity, { liff = false, label = caseKey(identity) } = {}) {
  const expected = navigationPendingExpectation(identity, { liff });
  assert.equal(pending != null, Boolean(expected), `${expected ? "Missing" : "Unexpected"} pending capture: ${label}`);
  if (!expected) return;
  assert.equal(pending.spinner, true, `Pending navigation keeps the established spinner: ${label}`);
  assert.equal(pending.announcement, expected.announcement, `Pending announcement changed: ${label}`);
  assert.equal(pending.busy, expected.busy, `Pending aria-busy changed: ${label}`);
  assert.deepEqual(pending.images, [], `Unexpected artwork on the pending destination: ${label}`);
}

export function validateCurrentNavigationAudit(rows, { liff = false, expected = expectedNavigationAuditCases({ liff }) } = {}) {
  const current = readNavigationAuditRows(rows, "current", expected);
  for (const row of current) {
    const key = caseKey(row);
    const desktop = NAVIGATION_AUDIT_COLLAPSED_WIDTHS.includes(Number(row.viewport));
    const expectation = navigationExpectation(row.role, row.route);
    assert.equal(Boolean(row.navigation.sidebar), desktop, `Sidebar presence differs: ${key}`);
    assert.equal(Boolean(row.navigation.bottom), !desktop && expectation.tab !== "hidden", `Bottom navigation presence differs: ${key}`);
    assertDeclaredNavigationArtwork(row.navigation, row, key);
    if (row.navigation.bottom) {
      assert.deepEqual(row.navigation.bottom.tabs.map(tabIdentity), bottomTabExpectation(row), `Bottom tabs differ: ${key}`);
    }
    if (row.navigation.sidebar) assertSidebarDestinations(row.navigation.sidebar, row, false);
    if (row.collapsed) {
      assert.equal(row.collapsed.sidebarState, "collapsed", `Sidebar did not collapse: ${key}`);
      assert(row.collapsed.sidebar && !row.collapsed.bottom, `Collapsed sidebar measurement is incomplete: ${key}`);
      assertDeclaredNavigationArtwork(row.collapsed, row, `${key} collapsed`);
      assertSidebarDestinations(row.collapsed.sidebar, row, true);
    }
    assertNavigationPending(row.pending, row, { liff });
  }
  return { cases: current.length, pending: current.filter(({ pending }) => pending).length };
}

function assertSidebarDestinations(sidebar, row, collapsed) {
  const key = `${caseKey(row)} ${collapsed ? "collapsed" : "expanded"}`;
  const expected = sidebarDestinationExpectation(row, collapsed);
  assert.deepEqual(sidebar.sections, expected.sections, `Sidebar sections differ: ${key}`);
  assert.deepEqual(sidebar.links.map((link) => ({ ...linkIdentity(link), section: link.section })), expected.links, `Sidebar links differ: ${key}`);
  const action = sidebar.action && (({ href, name, label, tooltip, current }) => ({ href, name, label, tooltip, current }))(sidebar.action);
  assert.deepEqual(action ?? null, sidebarActionExpectation(row, collapsed), `Action button differs: ${key}`);
  const accountLinks = accountMenuExpectation(row);
  assert(sidebar.account, `Missing account menu measurement: ${key}`);
  assert.deepEqual(sidebar.account.links, accountLinks, `Account menu links differ: ${key}`);
  assert.equal(sidebar.account.logout, "ออกจากระบบ", `Account menu logout differs: ${key}`);
  assert.equal(sidebar.account.current, accountLinks.some(({ current }) => current) ? "true" : null, `Account button current state differs: ${key}`);
  const workspace = sidebar.workspaceSwitch.map(({ href, text, name, current, images }) => ({ href, text, name, current, images }));
  assert.deepEqual(workspace, expected.workspaceSwitch.map((link) => ({ ...link, images: 0 })), `Workspace switch differs: ${key}`);
}

/**
 * `change`: `before` is the baseline navigation and `after` has the artwork. The navigation contract and geometry must
 * match, the baseline has no navigation artwork, and the after run shows exactly the declared artwork. `same`: two
 * captures of one build (ordinary browser and Workspace LIFF) must present identical navigation and artwork.
 */
export function compareNavigationAudits(beforeRows, afterRows, { presentation = "change", liff = false, expected = expectedNavigationAuditCases({ liff }) } = {}) {
  assert(["change", "same"].includes(presentation), `Unknown presentation mode ${presentation}`);
  const expectedKeys = new Set(expected.map(caseKey));
  if (presentation === "same") beforeRows = beforeRows.filter((row) => expectedKeys.has(caseKey(row)));
  const before = readNavigationAuditRows(beforeRows, "before", expected);
  const after = readNavigationAuditRows(afterRows, "after", expected);
  const beforeByKey = new Map(before.map((row) => [caseKey(row), row]));
  const rows = after.map((row) => {
    const key = caseKey(row);
    const reference = beforeByKey.get(key);
    // Same-build LIFF checks use an ordinary reference (which still captures pending).
    assertNavigationPending(reference.pending, reference, { liff: liff && presentation === "change", label: `before ${key}` });
    assertNavigationPending(row.pending, row, { liff, label: `after ${key}` });
    const pairs = [[reference.navigation, row.navigation], ...(row.collapsed ? [[reference.collapsed, row.collapsed]] : [])];
    for (const [then, now] of pairs) {
      assertSameNavigationContract(then, now, key);
      if (presentation === "same") {
        assert.deepEqual(now.images.map(({ src }) => src), then.images.map(({ src }) => src), `Different navigation artwork: ${key}`);
        assertDeclaredNavigationArtwork(then, row, key);
        assertDeclaredNavigationArtwork(now, row, key);
      } else {
        assert.deepEqual(then.images, [], `Expected baseline navigation without artwork: ${key}`);
        assertDeclaredNavigationArtwork(now, row, key);
      }
    }
    const current = row.navigation.sidebar?.links.find(({ current: state }) => state === "page") ?? null;
    const currentTab = row.navigation.bottom?.tabs.find(({ current: state }) => state === "page") ?? null;
    return {
      role: row.role, viewport: row.viewport, route: row.route, screen: row.navigation.screen,
      sidebarWidth: row.navigation.sidebar?.box.width ?? null,
      collapsedWidth: row.collapsed?.sidebar?.box.width ?? null,
      brandHeight: row.navigation.sidebar?.brand.box.height ?? null,
      brandMark: row.navigation.sidebar?.brand.artwork ?? null,
      currentRowHeight: current?.box.height ?? null,
      labelOffset: current?.labelBox ? current.labelBox.x - current.box.x : null,
      bottomHeight: row.navigation.bottom?.box.height ?? null,
      currentTabHeight: currentTab?.box.height ?? null,
      sidebarArtwork: sidebarArtwork(row.navigation),
      tabArtwork: tabArtwork(row.navigation),
      counts: (row.navigation.sidebar?.links ?? []).filter(({ count }) => count).length,
      dots: (row.navigation.bottom?.tabs ?? []).filter(({ dot }) => dot).length,
      pending: row.pending,
    };
  });
  return {
    cases: rows.length,
    sidebarArtworkCases: rows.filter(({ sidebarArtwork: list }) => list.length > 0).length,
    tabArtworkCases: rows.filter(({ tabArtwork: list }) => list.length > 0).length,
    brandMarkCases: rows.filter(({ brandMark }) => brandMark).length,
    rows,
  };
}

const file = (path) => path.replace(/^\/assets\/artwork(?:-compact)?\//u, "");
const cell = (value) => value === null || value === undefined ? "—" : String(value);

/** One Markdown row per case: the measured shell dimensions and the artwork the after run shows. */
export function navigationDimensionTable(rows) {
  const lines = [
    "| Viewport | Role | Route | Screen | Sidebar / rail (px) | Brand row (px) | Current row (px) | Label offset (px) | Bottom bar (px) | Current tab (px) | Artwork |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const row of rows) {
    const width = row.sidebarWidth === null ? "—" : `${row.sidebarWidth}${row.collapsedWidth === null ? "" : ` / ${row.collapsedWidth}`}`;
    const artwork = [...row.sidebarArtwork, ...row.tabArtwork, ...(row.brandMark ? [row.brandMark] : [])].map(file).join(", ") || "—";
    lines.push(`| ${row.viewport} | ${row.role} | \`${row.route}\` | ${cell(row.screen)} | ${width} | ${cell(row.brandHeight)} | ${cell(row.currentRowHeight)} | ${cell(row.labelOffset)} | ${cell(row.bottomHeight)} | ${cell(row.currentTabHeight)} | ${artwork} |`);
  }
  return `${lines.join("\n")}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const paths = process.argv.slice(2).filter((value) => !value.startsWith("--"));
  const presentation = process.argv.includes("--same-presentation") ? "same" : "change";
  const liff = process.argv.includes("--liff");
  const read = async (path) => JSON.parse(await readFile(path, "utf8"));
  if (process.argv.includes("--current")) {
    assert.equal(paths.length, 1, "Usage: node scripts/compare-navigation-visual-audits.mjs --current [--liff] <summary.json>");
    console.log(JSON.stringify(validateCurrentNavigationAudit(await read(paths[0]), { liff }), null, 2));
  } else {
    const [beforePath, afterPath] = paths;
    assert(beforePath && afterPath && paths.length === 2,
      "Usage: node scripts/compare-navigation-visual-audits.mjs [--same-presentation] [--liff] [--markdown] <before summary.json> <after summary.json>");
    const before = await read(beforePath);
    const after = await read(afterPath);
    if (liff && presentation === "same") {
      validateCurrentNavigationAudit(before);
      validateCurrentNavigationAudit(after, { liff });
    }
    const result = compareNavigationAudits(before, after, { presentation, liff });
    if (process.argv.includes("--markdown")) process.stdout.write(navigationDimensionTable(result.rows));
    else console.log(JSON.stringify({ ...result, rows: undefined }, null, 2));
  }
}
