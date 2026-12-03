// Coverage guard for the mobile layout audit (docs/engineering/MOBILE_LAYOUT_AUDIT.md): every app page is either
// audited (scripts/mobile-layout-routes.mjs) or excluded with a reason (scripts/mobile-layout-route-exclusions.json).
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { EXCLUSION_CATEGORIES, EXPECTED_REDIRECTS, PLACEHOLDERS, ROLES, ROUTES, pathMatchesPage } from "./mobile-layout-routes.mjs";

const root = resolve(import.meta.dirname, "..");
const PAGE_FILE = /^page\.(?:tsx|ts|jsx|js)$/u;

/** File routes of every app page: route groups `(...)` drop out of the path, private folders `_...` are not routes. */
function listPages(directory = resolve(root, "app"), segments = []) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    if (entry.isFile()) return PAGE_FILE.test(entry.name) ? [`/${segments.join("/")}`] : [];
    if (!entry.isDirectory() || entry.name.startsWith("_")) return [];
    const routeSegments = /^\(.*\)$/u.test(entry.name) ? segments : [...segments, entry.name];
    return listPages(join(directory, entry.name), routeSegments);
  });
}

const pages = listPages().sort();
const pageSet = new Set(pages);
const exclusions = JSON.parse(readFileSync(resolve(root, "scripts/mobile-layout-route-exclusions.json"), "utf8"));
const allowlist = JSON.parse(readFileSync(resolve(root, "scripts/mobile-layout-known-overflow.json"), "utf8"));
const auditedPages = new Set(ROUTES.map(({ page }) => page));
const excludedPages = new Set(exclusions.map(({ page }) => page));

function list(items) {
  return items.map((item) => `  - ${item}`).join("\n");
}

describe("mobile layout audit route coverage", () => {
  it("finds the app pages", () => {
    expect(pages.length).toBeGreaterThan(0);
    expect(pageSet.has("/login")).toBe(true);
  });

  it("audits or excludes every app page", () => {
    const missing = pages.filter((page) => !auditedPages.has(page) && !excludedPages.has(page));
    expect(missing, missing.length === 0 ? "" :
      `These pages are neither audited nor excluded. Add each to ROUTES in scripts/mobile-layout-routes.mjs (preferred), ` +
      `or to scripts/mobile-layout-route-exclusions.json with a category and a concrete reason:\n${list(missing)}`).toEqual([]);
  });

  it("does not both audit and exclude a page", () => {
    const both = [...excludedPages].filter((page) => auditedPages.has(page));
    expect(both, `Audited pages must not be excluded; remove them from the exclusions file:\n${list(both)}`).toEqual([]);
  });

  it("names only pages that exist", () => {
    const staleRoutes = [...auditedPages].filter((page) => !pageSet.has(page));
    const staleExclusions = [...excludedPages].filter((page) => !pageSet.has(page));
    expect(staleRoutes, `ROUTES names pages that no longer exist:\n${list(staleRoutes)}`).toEqual([]);
    expect(staleExclusions, `The exclusions file names pages that no longer exist:\n${list(staleExclusions)}`).toEqual([]);
  });

  it("keeps every exclusion well formed", () => {
    expect(Array.isArray(exclusions)).toBe(true);
    const problems = [];
    const seen = new Set();
    for (const entry of exclusions) {
      const name = entry?.page ?? JSON.stringify(entry);
      if (!entry || typeof entry !== "object" || JSON.stringify(Object.keys(entry).sort()) !== JSON.stringify(["category", "page", "reason", "removedBy"])) {
        problems.push(`${name}: needs exactly page, category, reason, removedBy`);
        continue;
      }
      if (seen.has(entry.page)) problems.push(`${name}: listed more than once`);
      seen.add(entry.page);
      if (!EXCLUSION_CATEGORIES.includes(entry.category)) problems.push(`${name}: category must be one of ${EXCLUSION_CATEGORIES.join(", ")}`);
      if (typeof entry.reason !== "string" || entry.reason.trim().length < 12 || /^\s*(?:not tested|todo|tbd|n\/a)\b/iu.test(entry.reason)) {
        problems.push(`${name}: reason must say concretely what is missing`);
      }
      if (entry.category === "pending-fixture" && (typeof entry.removedBy !== "string" || !/^M\d+(?:-\d+[a-z]?)?$/u.test(entry.removedBy))) {
        problems.push(`${name}: pending-fixture needs removedBy naming the phase that adds the fixture (e.g. M6-2b)`);
      }
      if (entry.category !== "pending-fixture" && entry.removedBy !== null) problems.push(`${name}: removedBy must be null for ${entry.category}`);
    }
    expect(problems, `Invalid exclusions:\n${list(problems)}`).toEqual([]);
  });

  it("has no pending-fixture exclusion left (M6-2b added every account and record they named)", () => {
    const pending = exclusions.filter((entry) => entry?.category === "pending-fixture").map(({ page, removedBy }) => `${page} (removedBy ${removedBy})`);
    expect(pending, `Extend the fixture and audit these pages instead of excluding them:
${list(pending)}`).toEqual([]);
  });

  it("visits each page by a path that matches its file route", () => {
    const problems = [];
    const seen = new Set();
    for (const route of ROUTES) {
      if (!ROLES.includes(route.role)) problems.push(`${route.path}: unknown role ${route.role}`);
      if (!pathMatchesPage(route.page, route.path)) problems.push(`${route.role} ${route.path} does not match ${route.page} segment by segment`);
      const key = `${route.role} ${route.path}`;
      if (seen.has(key)) problems.push(`${key}: listed more than once`);
      seen.add(key);
    }
    expect(problems, `Invalid routes:\n${list(problems)}`).toEqual([]);
  });

  it("keeps expected redirects and allowlist entries on audited routes", () => {
    const paths = new Set(ROUTES.map(({ path }) => path));
    const stale = [...Object.keys(EXPECTED_REDIRECTS), ...allowlist.map(({ route }) => route)].filter((path) => !paths.has(path));
    expect(stale, `These redirect/allowlist entries name routes that are not audited:\n${list(stale)}`).toEqual([]);
  });
});

describe("pathMatchesPage", () => {
  it("accepts placeholders and literals for bracket segments", () => {
    expect(pathMatchesPage("/app/patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]", "/app/patients/[rel]/programs/[pid]/rounds/1")).toBe(true);
    expect(pathMatchesPage("/legal/[kind]/[versionLabel]", "/legal/terms/[terms-label]")).toBe(true);
    expect(pathMatchesPage("/", "/")).toBe(true);
  });

  it("rejects a different static segment, a different depth or an unknown placeholder", () => {
    expect(pathMatchesPage("/app/patients/[relationshipId]/goals", "/app/patients/[rel]/followups")).toBe(false);
    expect(pathMatchesPage("/app/patients/[relationshipId]", "/app/patients/[rel]/goals")).toBe(false);
    expect(pathMatchesPage("/app/patients/[relationshipId]", "/app/patients/[relationship]")).toBe(false);
    expect(pathMatchesPage("/app/settings", "/app/[rel]")).toBe(false);
    expect(PLACEHOLDERS).not.toContain("[relationship]");
  });
});
