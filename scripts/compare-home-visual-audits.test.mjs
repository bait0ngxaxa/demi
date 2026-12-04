import { describe, expect, it } from "vitest";

import { compareHomeAudits, readHomeAuditRows } from "./compare-home-visual-audits.mjs";

const link = (href, artwork = null, size = 60) => ({ href, text: href, group: null, touchHeight: size, touchWidth: size, artwork });
const row = (role, viewport, route, homeLinks) => ({ role, viewport, route, status: "ok", homeLinks });
const audit = (artwork) => ["320", "390"].flatMap((viewport) => [
  row("PATIENT", viewport, "/app/personal", [link("/app/personal/medications", artwork && "/assets/artwork/medication.svg")]),
  row("OWNER", viewport, "/app", [link("/app/users", artwork && "/assets/artwork/hospital-user-permissions.svg"), link("/app/more")]),
]);

describe("Home audit case identities", () => {
  it("accepts a complete matrix of unique cases", () => {
    expect(readHomeAuditRows(audit(true), "after")).toHaveLength(4);
  });

  it("rejects a duplicate role, viewport and route case", () => {
    const rows = audit(true);
    expect(() => readHomeAuditRows([...rows, rows[0]], "after")).toThrow("duplicate Home audit case PATIENT 320 /app/personal");
  });

  it("rejects a role and route missing at one audited viewport", () => {
    const rows = audit(true).filter(({ role, viewport }) => !(role === "OWNER" && viewport === "390"));
    expect(() => readHomeAuditRows(rows, "after")).toThrow("missing Home audit cases");
  });

  it("rejects failed or incomplete rows", () => {
    expect(() => readHomeAuditRows([{ ...audit(true)[0], status: "error" }], "after")).toThrow("after: PATIENT 320 /app/personal");
    expect(() => readHomeAuditRows([{ ...audit(true)[0], route: undefined }], "after")).toThrow("incomplete case identity");
    expect(() => readHomeAuditRows([], "after")).toThrow("Empty Home audit");
  });
});

describe("Home audit comparison", () => {
  it("keeps the VI.5 original-to-artwork contract", () => {
    expect(compareHomeAudits(audit(false), audit(true))).toMatchObject({ views: 4, links: 6, illustratedLinks: 4 });
    expect(() => compareHomeAudits(audit(true), audit(true))).toThrow("Expected the original Home presentation");
  });

  it("matches cases by identity, independent of capture order", () => {
    expect(compareHomeAudits(audit(true).reverse(), audit(true), { presentation: "same" }).views).toBe(4);
  });

  it("rejects cases present on only one side", () => {
    const before = audit(true);
    const after = audit(true).map((entry) => (entry.role === "OWNER" ? { ...entry, role: "MEMBER" } : entry));
    expect(() => compareHomeAudits(before, after, { presentation: "same" })).toThrow("cover different role, viewport and route cases");
  });

  it("requires identical artwork and touch targets in same-presentation mode", () => {
    const changedArtwork = audit(true).map((entry) => (entry.role === "PATIENT"
      ? { ...entry, homeLinks: [link("/app/personal/medications", "/assets/artwork/wellness.svg")] } : entry));
    expect(() => compareHomeAudits(audit(true), changedArtwork, { presentation: "same" })).toThrow("Different artwork");
    const taller = audit(true).map((entry) => ({ ...entry, homeLinks: entry.homeLinks.map((item) => ({ ...item, touchHeight: 72 })) }));
    expect(() => compareHomeAudits(audit(true), taller, { presentation: "same" })).toThrow("Different touch target");
  });

  it("rejects changed destinations, labels or order", () => {
    const reordered = audit(true).map((entry) => ({ ...entry, homeLinks: [...entry.homeLinks].reverse() }));
    expect(() => compareHomeAudits(audit(true), reordered, { presentation: "same" })).toThrow("Home routes, destinations");
  });
});
