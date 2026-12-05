import { describe, expect, it } from "vitest";

import { LINE_WEB_NAVIGATION_PATHS } from "../src/modules/line/domain/line-navigation-intents";

import { compareHeaderAudits, headerDimensionTable, readHeaderAuditRows, validateCurrentHeaderAudit } from "./compare-header-visual-audits.mjs";
import {
  HEADER_AUDIT_LIFF_PATHS,
  HEADER_AUDIT_ROUTES,
  HEADER_AUDIT_WIDTHS,
  NETWORK_REPORTING_ROUTE,
  expectedHeaderAuditCases,
  headerAuditRoutes,
} from "./header-visual-audit-profile.mjs";
import { expectedHomeAuditCases } from "./home-visual-audit-profile.mjs";
import { ROUTES } from "./mobile-layout-routes.mjs";

const box = (height, width = 300) => ({ x: 0, y: 0, width, height });
function header({ artwork = [], screen = "root", height = 120, appHeader = true, topBar = null } = {}) {
  return {
    screen, headingCount: 1, heading: { text: "หัวข้อ", box: box(32), clipped: false }, contentHeader: { tag: "header", box: box(height) },
    artwork: artwork.map((src) => ({ src, box: box(48, 48) })), artworkOverlapsHeading: false, artworkOutsideHeader: false,
    appHeader: appHeader ? { box: box(56), text: "DEMIพื้นที่ส่วนตัว", artwork: [], controls: 0 } : null,
    topBar, firstShortcutTop: null,
  };
}
const expected = [
  { role: "PATIENT", viewport: "390", route: "/app/personal/appointments" },
  { role: "OSM", viewport: "390", route: "/app/patients/[rel]" },
];
const audit = ({ artwork, height = 120 }) => [
  { ...expected[0], status: "ok", header: header({ artwork: artwork ? ["/assets/artwork/appointment-history.svg"] : [], height }) },
  { ...expected[1], status: "ok", header: header({ screen: "stack", appHeader: false, topBar: { box: box(56), images: 0, control: "ย้อนกลับ" } }) },
];
const withPersonalBar = (rows) => {
  rows[0].header.appHeader.artwork = [{ src: "/assets/artwork/workspace-entry.svg" }];
  return rows;
};

describe("header audit profile", () => {
  it("adds the tablet width and keeps the Home profile unchanged", () => {
    expect(HEADER_AUDIT_WIDTHS).toEqual([320, 390, 768, 1440]);
    expect(expectedHomeAuditCases()).toHaveLength(91);
    expect(expectedHeaderAuditCases()).toHaveLength(35 * 4);
    expect(expectedHeaderAuditCases({ historical: true })).toHaveLength(34 * 4);
    expect(expectedHeaderAuditCases().filter(({ route }) => route === NETWORK_REPORTING_ROUTE).map(({ role }) => role))
      .toEqual(Array(4).fill("NETWORK_OWNER"));
  });

  it("uses standard routes plus the targeted Network reporting destination", () => {
    const audited = new Set(ROUTES.map(({ path }) => path));
    expect(audited.has(NETWORK_REPORTING_ROUTE.split("?")[0])).toBe(true);
    audited.add(NETWORK_REPORTING_ROUTE);
    for (const route of Object.values(HEADER_AUDIT_ROUTES).flat()) expect(audited.has(route), route).toBe(true);
  });

  it("limits the Workspace LIFF run to fixed LINE destinations", () => {
    expect([...HEADER_AUDIT_LIFF_PATHS].sort()).toEqual(
      Object.values(LINE_WEB_NAVIGATION_PATHS).filter((path) => Object.values(HEADER_AUDIT_ROUTES).flat().includes(path)).sort(),
    );
    expect(Object.values(headerAuditRoutes({ liff: true })).flat().every((route) => HEADER_AUDIT_LIFF_PATHS.includes(route))).toBe(true);
  });
});

describe("compareHeaderAudits", () => {
  it("applies the declared artwork contract to the current matrix without a baseline", () => {
    expect(validateCurrentHeaderAudit(withPersonalBar(audit({ artwork: true })), expected)).toEqual({ cases: 2 });
    expect(() => validateCurrentHeaderAudit(withPersonalBar(audit({ artwork: false })), expected)).toThrow("Content header artwork");
  });

  it.each([[[]], [["/assets/artwork/wellness.svg"]], [Array(2).fill("/assets/artwork/appointment-history.svg")]])(
    "rejects missing, incorrect and duplicate content artwork (%j)",
    (artwork) => {
      const after = withPersonalBar(audit({ artwork: true }));
      after[0].header.artwork = artwork.map((src) => ({ src }));
      expect(() => compareHeaderAudits(audit({ artwork: false }), after, { expected })).toThrow("Content header artwork");
    },
  );
  it("reports header growth and keeps screen contracts", () => {
    const result = compareHeaderAudits(audit({ artwork: false }), withPersonalBar(audit({ artwork: true, height: 128 })), { expected });
    expect(result).toMatchObject({ cases: 2, illustratedHeaders: 1, maxHeaderGrowth: 8, minHeaderGrowth: 0 });
    expect(headerDimensionTable(result.rows)).toContain("| 390 | PATIENT | `/app/personal/appointments` | root | appointment-history.svg | 120 → 128 | +8 | — |");
  });

  it("rejects a baseline that already has artwork, or a plain screen that gains it", () => {
    expect(() => compareHeaderAudits(audit({ artwork: true }), audit({ artwork: true }), { expected })).toThrow("baseline header without artwork");
    const decorated = withPersonalBar(audit({ artwork: true }));
    decorated[1].header.artwork = [{ src: "/assets/artwork/hospital-patient-directory.svg", box: box(48, 48) }];
    expect(() => compareHeaderAudits(audit({ artwork: false }), decorated, { expected })).toThrow("Content header artwork");
  });

  it("rejects artwork in governance and incorrect AppHeader artwork", () => {
    const identity = { role: "ADMIN", viewport: "390", route: "/app" };
    const before = { ...identity, status: "ok", header: header() };
    const after = { ...before, header: header({ artwork: ["/assets/artwork/workspace-entry.svg"] }) };
    expect(() => compareHeaderAudits([before], [after], { expected: [identity] })).toThrow("Content header artwork");
    const wrongBar = withPersonalBar(audit({ artwork: true }));
    wrongBar[0].header.appHeader.artwork[0].src = "/assets/artwork/patient-workspace.svg";
    expect(() => compareHeaderAudits(audit({ artwork: false }), wrongBar, { expected })).toThrow("AppHeader artwork");
  });

  it("rejects incorrect artwork in the collapsed layout", () => {
    const identity = { role: "OWNER", viewport: "1440", route: "/app/users" };
    const plain = header({ screen: "stack", appHeader: false });
    const before = { ...identity, status: "ok", header: plain, collapsed: plain };
    const after = { ...before, header: header({ screen: "stack", appHeader: false, artwork: ["/assets/artwork/hospital-user-permissions.svg"] }) };
    expect(() => compareHeaderAudits([before], [after], { expected: [identity] })).toThrow(/Content header artwork.*collapsed/u);
  });

  it("rejects a changed screen contract", () => {
    const changed = withPersonalBar(audit({ artwork: true }));
    changed[1].header.topBar = { box: box(56), images: 0, control: "ปิด" };
    expect(() => compareHeaderAudits(audit({ artwork: false }), changed, { expected })).toThrow("MobileTopBar control changed");
    const taller = audit({ artwork: true });
    taller[0].header.appHeader.box = box(64);
    expect(() => compareHeaderAudits(audit({ artwork: false }), taller, { expected })).toThrow("AppHeader height changed");
  });

  it("requires identical presentation in same mode, reading only the expected subset of the reference run", () => {
    const reference = [...withPersonalBar(audit({ artwork: true })), { role: "OWNER", viewport: "390", route: "/app/users", status: "ok", header: header() }];
    expect(compareHeaderAudits(reference, withPersonalBar(audit({ artwork: true })), { presentation: "same", expected }).cases).toBe(2);
    expect(() => compareHeaderAudits(reference, withPersonalBar(audit({ artwork: true, height: 130 })), { presentation: "same", expected }))
      .toThrow("Different header height");
  });

  it("requires the exact matrix, unique cases and collapsed desktop measurements", () => {
    expect(() => readHeaderAuditRows(audit({ artwork: true }).slice(0, 1), "after", expected)).toThrow("differ from the expected matrix");
    expect(() => readHeaderAuditRows([...audit({ artwork: true }), audit({ artwork: true })[0]], "after", expected)).toThrow("duplicate");
    const desktop = [{ role: "OWNER", viewport: "1440", route: "/app/users" }];
    expect(() => readHeaderAuditRows([{ ...desktop[0], status: "ok", header: header() }], "after", desktop)).toThrow("missing collapsed sidebar");
    expect(() => readHeaderAuditRows([{ ...expected[0], status: "error", header: header() }, audit({})[1]], "after", expected)).toThrow();
  });
});
