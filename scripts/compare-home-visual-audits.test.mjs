import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import { compareHomeAudits, readHomeAuditRows, validateCurrentHomeAudit } from "./compare-home-visual-audits.mjs";
import { expectedHomeAuditCases, homeShortcutExpectation, HOME_AUDIT_ROUTES, HOME_AUDIT_WIDTHS } from "./home-visual-audit-profile.mjs";
import { withCurrentWellnessLabel } from "../tests/support/reviewed-evidence-labels";

const link = (href, artwork = null, size = 60) => ({ href, text: href, group: null, touchHeight: size, touchWidth: size, artwork });
const row = (role, viewport, route, homeLinks) => ({ role, viewport, route, status: "ok", homeLinks });
const audit = (artwork) => ["320", "390"].flatMap((viewport) => [
  row("PATIENT", viewport, "/app/personal", [link("/app/personal/medications", artwork && "/assets/artwork/medication.svg")]),
  row("OWNER", viewport, "/app", [link("/app/users", artwork && "/assets/artwork/hospital-user-permissions.svg"), link("/app/more")]),
]);
const expected = audit(true).map(({ role, viewport, route }) => ({ role, viewport, route }));
const same = { presentation: "same", expected };
// Read through the label correction: the recorded evidence predates it and stays as captured.
const reviewedHome = withCurrentWellnessLabel(JSON.parse(readFileSync(new URL("../docs/verification/workspace-liff-visual-identity/home/ordinary-summary.json", import.meta.url), "utf8")));

// Extend only the test fixture. The historical capture predates the ADMIN legal shortcut and the task groups, so each
// recorded shortcut takes its current group and place; a missing or unknown one still fails.
function currentCapture() {
  const rows = structuredClone(reviewedHome);
  for (const entry of rows) {
    const { homeLinks, role, route } = entry;
    if (route === "/app" && ["ADMIN", "PATIENT_ADMIN"].includes(role)) {
      homeLinks.push({ ...link("/app/admin/legal"), text: "จัดการข้อกำหนดและนโยบาย", group: homeLinks.at(-1).group });
    }
    const expectedLinks = homeShortcutExpectation(entry);
    expect(homeLinks.map(({ href }) => href).sort()).toEqual(expectedLinks.map(([href]) => href).sort());
    entry.homeLinks = expectedLinks.map(([href, , group]) => ({ ...homeLinks.find((candidate) => candidate.href === href), group }));
  }
  return rows;
}

/** A complete summary for the shared profile, with one illustrated link per case. */
const profileAudit = () => expectedHomeAuditCases().map(({ role, viewport, route }) =>
  row(role, viewport, route, [link(`${route}/x`, "/assets/artwork/medication.svg")]));

describe("shared Home audit profile", () => {
  it("declares the 91-case Phase VI.5 matrix", () => {
    expect(HOME_AUDIT_WIDTHS).toEqual([320, 360, 390, 430, 1024, 1440, 1920]);
    expect(Object.keys(HOME_AUDIT_ROUTES)).toHaveLength(10);
    expect(expectedHomeAuditCases()).toHaveLength(91);
  });

  it("accepts a complete profile summary by default", () => {
    expect(readHomeAuditRows(profileAudit(), "after")).toHaveLength(91);
    expect(compareHomeAudits(profileAudit(), profileAudit(), { presentation: "same" }).views).toBe(91);
  });

  it("fails when both summaries lack the same viewport", () => {
    const without320 = () => profileAudit().filter(({ viewport }) => viewport !== "320");
    expect(() => compareHomeAudits(without320(), without320(), { presentation: "same" }))
      .toThrow("Home audit cases differ from the expected matrix");
  });

  it("fails when both summaries lack the same role", () => {
    const withoutOwner = () => profileAudit().filter(({ role }) => role !== "OWNER");
    expect(() => compareHomeAudits(withoutOwner(), withoutOwner(), { presentation: "same" }))
      .toThrow("Home audit cases differ from the expected matrix");
  });

  it("fails on a case outside the profile", () => {
    const extra = [...profileAudit(), row("PATIENT", "390", "/app", [link("/app/x")])];
    expect(() => readHomeAuditRows(extra, "after")).toThrow("differ from the expected matrix");
  });
});

describe("Home audit case identities", () => {
  it("accepts a complete matrix of unique cases", () => {
    expect(readHomeAuditRows(audit(true), "after", expected)).toHaveLength(4);
  });

  it("rejects a duplicate role, viewport and route case", () => {
    const rows = audit(true);
    expect(() => readHomeAuditRows([...rows, rows[0]], "after", expected)).toThrow("duplicate Home audit case PATIENT 320 /app/personal");
  });

  it("rejects a role and route missing at one expected viewport", () => {
    const rows = audit(true).filter(({ role, viewport }) => !(role === "OWNER" && viewport === "390"));
    expect(() => readHomeAuditRows(rows, "after", expected)).toThrow("differ from the expected matrix");
  });

  it("rejects failed or incomplete rows", () => {
    expect(() => readHomeAuditRows([{ ...audit(true)[0], status: "error" }], "after", expected)).toThrow("after: PATIENT 320 /app/personal");
    expect(() => readHomeAuditRows([{ ...audit(true)[0], route: undefined }], "after", expected)).toThrow("incomplete case identity");
    expect(() => readHomeAuditRows([], "after", expected)).toThrow("Empty Home audit");
  });
});

describe("Home audit comparison", () => {
  it.each([
    ["missing", (links) => links.pop()],
    ["unexpected", (links) => links.push({ ...links[0], href: "/app/support" })],
    ["duplicate", (links) => links.splice(1, 0, { ...links[0] })],
    ["reordered", (links) => links.reverse()],
    ["wrong group", (links) => { links[0].group = links.at(-1).group; }],
    ["wrong label", (links) => { links[0].text = "ข้อความอื่น"; }],
    ["wrong hospital", (links) => { links[0].href = links[0].href.replace("[hid]", "[network-hid]"); }],
  ])("rejects a %s shortcut in the complete current matrix", (_change, mutate) => {
    const rows = currentCapture();
    mutate(rows.find(({ role, viewport }) => role === "OWNER" && viewport === "1440").homeLinks);
    expect(readHomeAuditRows(rows, "current")).toHaveLength(91);
    expect(() => validateCurrentHomeAudit(rows)).toThrow("Home shortcuts differ");
  });
  it("validates a current capture without a pre-artwork reference", () => {
    expect(validateCurrentHomeAudit(currentCapture())).toEqual({ views: 91, links: 451 });
    const rows = currentCapture();
    rows[0].homeLinks[0].artwork = null;
    expect(() => validateCurrentHomeAudit(rows)).toThrow("Home artwork differs");
    rows[0].homeLinks[0].artwork = "/assets/artwork/wellness.svg";
    expect(() => validateCurrentHomeAudit(rows)).toThrow("Home artwork differs");
  });

  it("keeps the VI.5 original-to-artwork contract", () => {
    expect(compareHomeAudits(audit(false), audit(true), { expected })).toMatchObject({ views: 4, links: 6, illustratedLinks: 4 });
    expect(() => compareHomeAudits(audit(true), audit(true), { expected })).toThrow("Expected the original Home presentation");
  });

  it("matches cases by identity, independent of capture order", () => {
    expect(compareHomeAudits(audit(true).reverse(), audit(true), same).views).toBe(4);
  });

  it("rejects cases present on only one side", () => {
    const after = audit(true).map((entry) => (entry.role === "OWNER" ? { ...entry, role: "MEMBER" } : entry));
    expect(() => compareHomeAudits(audit(true), after, same)).toThrow("after: Home audit cases differ from the expected matrix");
  });

  it("requires identical artwork and touch targets in same-presentation mode", () => {
    const changedArtwork = audit(true).map((entry) => (entry.role === "PATIENT"
      ? { ...entry, homeLinks: [link("/app/personal/medications", "/assets/artwork/wellness.svg")] } : entry));
    expect(() => compareHomeAudits(audit(true), changedArtwork, same)).toThrow("Different artwork");
    const taller = audit(true).map((entry) => ({ ...entry, homeLinks: entry.homeLinks.map((item) => ({ ...item, touchHeight: 72 })) }));
    expect(() => compareHomeAudits(audit(true), taller, same)).toThrow("Different touch target");
  });

  it("rejects changed destinations, labels or order", () => {
    const reordered = audit(true).map((entry) => ({ ...entry, homeLinks: [...entry.homeLinks].reverse() }));
    expect(() => compareHomeAudits(audit(true), reordered, same)).toThrow("Home routes, destinations");
  });
});
