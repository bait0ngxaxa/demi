import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

import { LINE_WEB_NAVIGATION_PATHS } from "../src/modules/line/domain/line-navigation-intents";

import { assertNavigationPending, compareNavigationAudits, navigationDimensionTable, readNavigationAuditRows, validateCurrentNavigationAudit } from "./compare-navigation-visual-audits.mjs";
import {
  NAVIGATION_AUDIT_CASES, NAVIGATION_AUDIT_LIFF_PATHS, NAVIGATION_AUDIT_WIDTHS, NAVIGATION_GOVERNANCE_CASES, NAVIGATION_PENDING_CASES,
  accountMenuExpectation, expectedNavigationAuditCases, navigationAuditRoutes, sidebarActionExpectation, sidebarDestinationExpectation,
} from "./navigation-visual-audit-profile.mjs";
import { COMPACT_ARTWORK_KEYS, getCompactArtwork } from "../src/lib/artwork/compact-registry";
import { withCurrentWellnessLabel } from "../tests/support/reviewed-evidence-labels";

const box = (x, y, width, height) => ({ x, y, width, height });
function sidebarLink(href, { current = false, src = null } = {}) {
  return {
    href, name: href, label: href, current: current ? "page" : null, tooltip: null, box: box(12, 100, 256, 40),
    icon: { kind: src ? "img" : "svg", src, box: src ? box(22, 108, 24, 24) : box(24, 110, 20, 20), slot: box(24, 110, 20, 20) },
    labelBox: box(56, 110, 200, 20), count: null,
  };
}
function desktop({ artwork = false, brand = false, state = "expanded" } = {}) {
  const src = artwork ? "/assets/artwork-compact/hospital-user-permissions.svg" : null;
  const images = [
    ...(src ? [{ src, alt: "", hidden: "true", loaded: true, tabIndex: -1, inCurrentLink: true, inBrand: false, box: box(22, 108, 24, 24) }] : []),
    ...(brand ? [{ src: "/assets/artwork/workspace-entry.svg", alt: "", hidden: "true", loaded: true, tabIndex: -1, inCurrentLink: false, inBrand: true, box: box(20, 20, 32, 32) }] : []),
  ];
  return {
    screen: "root", sidebarState: state,
    sidebar: {
      box: box(0, 0, state === "collapsed" ? 72 : 272, 1000), transition: "0.2s",
      brand: { box: box(0, 0, 272, 72), text: "DEMIระบบบริการสุขภาพ", artwork: brand ? "/assets/artwork/workspace-entry.svg" : null, toggle: "ย่อเมนู" },
      workspaceSwitch: [], sections: ["บริหารโรงพยาบาล"],
      links: [sidebarLink("/app"), sidebarLink("/app/users", { current: true, src })],
    },
    bottom: null, topBarImages: null, dotAnimation: null, images,
  };
}
const expected = [{ role: "OWNER", viewport: "1440", route: "/app/users" }];
const pending = { spinner: true, busy: false, images: [], announcement: "กำลังเปิดหน้า" };
const row = (measured, extra = {}) => ({ ...expected[0], status: "ok", pending, navigation: measured, collapsed: { ...measured, sidebarState: "collapsed", sidebar: { ...measured.sidebar, box: box(0, 0, 72, 1000), brand: { ...measured.sidebar.brand, artwork: null } }, images: measured.images.filter(({ inBrand }) => !inBrand) }, ...extra });

// Read through the label correction: the recorded evidence predates it and stays as captured.
const reviewedNavigation = withCurrentWellnessLabel(JSON.parse(readFileSync(new URL("../docs/verification/navigation-visual-identity/after-summary.json", import.meta.url), "utf8")));
/**
 * The historical capture predates the task groups, the action button, the account menu, the count and legal management.
 * Every other current link must still be one of its recorded links, so a destination that disappears fails here.
 */
function currentCapture() {
  const rows = structuredClone(reviewedNavigation);
  for (const entry of rows.filter(({ collapsed }) => collapsed)) {
    const railNames = new Map(entry.collapsed.sidebar.links.map(({ href, name }) => [href, name]));
    for (const [measured, collapsed] of [[entry.navigation, false], [entry.collapsed, true]]) {
      const recorded = new Map(measured.sidebar.links.map((link) => [link.href, link]));
      const expected = sidebarDestinationExpectation(entry, collapsed);
      const action = sidebarActionExpectation(entry, collapsed);
      const account = accountMenuExpectation(entry);
      const take = (href) => {
        const source = recorded.get(href === "/app/admin/legal" ? "/app/admin/recovery" : href);
        if (!source) throw new Error(`No recorded link for ${href}`);
        return structuredClone(source);
      };
      const known = new Set([...expected.links, ...account, ...(action ? [action] : [])].map(({ href }) => href));
      expect([...recorded.keys()].filter((href) => !known.has(href))).toEqual([]);
      measured.sidebar.sections = expected.sections;
      measured.sidebar.links = expected.links.map(({ href, section, count, current }) => {
        const link = take(href);
        if (href === "/app/admin/legal") {
          const name = "จัดการข้อกำหนดและนโยบาย";
          Object.assign(link, { href, name, label: collapsed ? null : name, tooltip: collapsed ? name : null });
        } else if (!collapsed) link.name = railNames.get(href).replace(" · ", " ");
        // A patient page now marks the menu it belongs to, with that menu's artwork.
        if (current && !link.current) Object.assign(link, { current, icon: { ...link.icon, src: "/assets/artwork-compact/osm-patients.svg" } });
        return { ...link, section, dot: undefined, count: count && { text: count, box: link.dot.box } };
      });
      measured.sidebar.action = action && { ...take(action.href), current: action.current };
      measured.sidebar.account = {
        links: account.map(({ href }) => { const { label, tooltip, current } = take(href); return { href, label: label ?? tooltip, current }; }),
        logout: "ออกจากระบบ", current: account.some(({ current }) => current) ? "true" : null,
      };
    }
  }
  return rows;
}

describe("navigation audit profile", () => {
  it("declares a focused matrix: 26 routes at four widths, the collapsed rail at 1440", () => {
    expect(NAVIGATION_AUDIT_WIDTHS).toEqual([320, 390, 768, 1440]);
    expect(Object.values(NAVIGATION_AUDIT_CASES).flat()).toHaveLength(26);
    expect(expectedNavigationAuditCases()).toHaveLength(26 * 4);
  });

  it("declares artwork only from the compact registry, and none for Platform governance", () => {
    const files = new Set(COMPACT_ARTWORK_KEYS.map((key) => getCompactArtwork(key).path.split("/").pop()));
    for (const [role, cases] of Object.entries(NAVIGATION_AUDIT_CASES)) {
      for (const { route, sidebar, tab } of cases) {
        for (const declared of [...sidebar, ...(tab && tab !== "hidden" ? [tab] : [])]) expect(files.has(declared), `${role} ${route}: ${declared}`).toBe(true);
        if (NAVIGATION_GOVERNANCE_CASES.includes(`${role} ${route}`)) expect({ sidebar, tab }).toEqual({ sidebar: [], tab: null });
      }
    }
  });

  it("limits the Workspace LIFF run to fixed LINE destinations at one phone width", () => {
    const linePaths = Object.values(LINE_WEB_NAVIGATION_PATHS);
    expect(NAVIGATION_AUDIT_LIFF_PATHS.every((path) => linePaths.includes(path))).toBe(true);
    expect(Object.values(navigationAuditRoutes({ liff: true })).flat().every((route) => NAVIGATION_AUDIT_LIFF_PATHS.includes(route))).toBe(true);
    expect(new Set(expectedNavigationAuditCases({ liff: true }).map(({ viewport }) => viewport))).toEqual(new Set(["390"]));
  });

  it("declares one current menu at most, in the list or in the account menu", () => {
    for (const [role, cases] of Object.entries(NAVIGATION_AUDIT_CASES)) {
      for (const { route } of cases) {
        const current = [...sidebarDestinationExpectation({ role, route }, false).links, ...accountMenuExpectation({ role, route })]
          .filter((link) => link.current).map(({ href }) => href);
        expect(current, `${role} ${route}`).toHaveLength(route === "/app/personal/password" ? 0 : 1);
      }
    }
    expect(sidebarDestinationExpectation({ role: "OWNER", route: "/app/appointments/new" }, false).links.find(({ current }) => current)?.href).toBe("/app/appointments");
    expect(sidebarActionExpectation({ role: "OWNER", route: "/app/appointments/new" }, true)).toMatchObject({ current: "page", tooltip: "นัดหมายใหม่" });
    expect(sidebarActionExpectation({ role: "PATIENT_MEMBER", route: "/app/personal" }, false)).toBeNull();
  });

  it("captures pending navigation only on declared cases", () => {
    const keys = new Set(expectedNavigationAuditCases().map(({ role, viewport, route }) => `${role} ${viewport} ${route}`));
    for (const { role, viewport, route } of NAVIGATION_PENDING_CASES) expect(keys.has(`${role} ${viewport} ${route}`)).toBe(true);
  });
});

describe("compareNavigationAudits", () => {
  it.each([
    ["missing inactive tab", "390", (entry) => entry.navigation.bottom.tabs.pop(), "Bottom tabs differ"],
    ["unexpected tab", "390", (entry) => entry.navigation.bottom.tabs.push({ ...entry.navigation.bottom.tabs[1], href: "/app/support" }), "Bottom tabs differ"],
    ["duplicate tab", "390", (entry) => entry.navigation.bottom.tabs.push({ ...entry.navigation.bottom.tabs[1] }), "Bottom tabs differ"],
    ["reordered tabs", "390", (entry) => entry.navigation.bottom.tabs.reverse(), "Bottom tabs differ"],
    ["wrong tab label", "390", (entry) => { entry.navigation.bottom.tabs[1].label = "อื่น"; }, "Bottom tabs differ"],
    ["wrong tab name", "390", (entry) => { entry.navigation.bottom.tabs[1].name = "อื่น"; }, "Bottom tabs differ"],
    ["wrong active tab", "390", (entry) => { entry.navigation.bottom.tabs[0].current = null; entry.navigation.bottom.tabs[1].current = "page"; }, "Bottom tabs differ"],
    ["missing inactive sidebar link", "1440", (entry) => entry.navigation.sidebar.links.pop(), "Sidebar links differ"],
    ["duplicate sidebar link", "1440", (entry) => entry.navigation.sidebar.links.push({ ...entry.navigation.sidebar.links.at(-1) }), "Sidebar links differ"],
    ["wrong sidebar label", "1440", (entry) => { entry.navigation.sidebar.links.at(-1).label = "อื่น"; }, "Sidebar links differ"],
    ["wrong sidebar section order", "1440", (entry) => entry.navigation.sidebar.sections.reverse(), "Sidebar sections differ"],
    ["wrong sidebar group", "1440", (entry) => { entry.navigation.sidebar.links.at(-1).section = "เมนูด่วน"; }, "Sidebar links differ"],
    ["wrong rail name", "1440", (entry) => { entry.collapsed.sidebar.links.at(-1).name = "อื่น"; }, "Sidebar links differ"],
    ["wrong rail destination", "1440", (entry) => { entry.collapsed.sidebar.links.at(-1).href = "/app/users"; }, "Sidebar links differ"],
    ["wrong account link", "1440", (entry) => entry.navigation.sidebar.account.links.pop(), "Account menu links differ"],
    ["missing logout", "1440", (entry) => { entry.collapsed.sidebar.account.logout = null; }, "Account menu logout differs"],
    ["unexpected action button", "1440", (entry) => { entry.navigation.sidebar.action = { ...entry.navigation.sidebar.links[0] }; }, "Action button differs"],
    ["unexpected count", "1440", (entry) => { entry.navigation.sidebar.links[0].count = { text: "1" }; }, "Sidebar links differ"],
    ["wrong active sidebar link", "1440", (entry) => { entry.navigation.sidebar.links[0].current = null; entry.navigation.sidebar.links[1].current = "page"; }, "Sidebar links differ"],
  ])("rejects %s in the complete current matrix", (_change, width, mutate, error) => {
    const rows = currentCapture();
    mutate(rows.find(({ role, route, viewport }) => role === "PATIENT" && route === "/app/personal" && viewport === width));
    expect(readNavigationAuditRows(rows, "current")).toHaveLength(104);
    expect(() => validateCurrentNavigationAudit(rows)).toThrow(error);
  });
  it("validates declared current artwork and pending evidence without a baseline", () => {
    const rows = currentCapture();
    expect(validateCurrentNavigationAudit(rows)).toEqual({ cases: 104, pending: 2 });
    const liffKeys = new Set(expectedNavigationAuditCases({ liff: true }).map(({ role, viewport, route }) => `${role} ${viewport} ${route}`));
    const liff = rows.filter(({ role, viewport, route }) => liffKeys.has(`${role} ${viewport} ${route}`))
      .map((entry) => ({ ...entry, pending: null }));
    expect(validateCurrentNavigationAudit(liff, { liff: true })).toEqual({ cases: 14, pending: 0 });
    const owner = rows.find(({ role, viewport, route }) => role === "OWNER" && viewport === "1440" && route === "/app/users");
    owner.pending = null;
    expect(() => validateCurrentNavigationAudit(rows)).toThrow("Missing pending capture");
    owner.navigation.sidebar.links.find(({ current }) => current).icon.src = null;
    expect(() => validateCurrentNavigationAudit(rows)).toThrow("Sidebar artwork differs");
  });

  it("rejects a workspace switch link using the wrong current workspace", () => {
    const rows = currentCapture();
    const personal = rows.find(({ role, route, viewport }) => role === "PATIENT_ADMIN" && route === "/app/personal" && viewport === "1440");
    personal.collapsed.sidebar.workspaceSwitch[0].current = null;
    personal.collapsed.sidebar.workspaceSwitch[1].current = "location";
    expect(() => validateCurrentNavigationAudit(rows)).toThrow("Workspace switch differs");
  });

  it("rejects when both historical summaries omit a required pending capture", () => {
    const before = row(desktop(), { pending: undefined });
    const after = row(desktop({ artwork: true }), { pending: undefined });
    expect(() => compareNavigationAudits([before], [after], { expected })).toThrow("Missing pending capture");
    expect(() => compareNavigationAudits([row(desktop())], [after], { expected })).toThrow(/Missing pending capture: after/u);
  });

  it.each([
    [{ spinner: false }, "spinner"], [{ announcement: "อื่น" }, "announcement"], [{ busy: false }, "aria-busy"],
    [{ images: ["/assets/artwork-compact/appointment-history.svg"] }, "Unexpected artwork"],
  ])("rejects invalid mobile pending evidence %j", (overrides, message) => {
    const [, mobile] = NAVIGATION_PENDING_CASES;
    const capture = { spinner: true, announcement: "กำลังเปิดนัดหมาย", busy: true, images: [] };
    expect(() => assertNavigationPending({ ...capture, ...overrides }, mobile)).toThrow(message);
  });

  it("requires ordinary pending evidence and forbids it in mocked LIFF", () => {
    const [, mobile] = NAVIGATION_PENDING_CASES;
    const capture = { spinner: true, announcement: "กำลังเปิดนัดหมาย", busy: true, images: [] };
    const navigation = { screen: "root", sidebarState: null, sidebar: null, bottom: null, topBarImages: null, images: [] };
    const before = { ...mobile, status: "ok", navigation, pending: capture };
    const after = { ...before, pending: null };
    const options = { expected: [mobile], presentation: "same", liff: true };
    expect(compareNavigationAudits([before], [after], options).cases).toBe(1);
    expect(() => compareNavigationAudits([before], [before], options)).toThrow("Unexpected pending capture");
    expect(() => assertNavigationPending(capture, expected[0], { liff: true })).toThrow("Unexpected pending capture");
  });
  it("accepts the declared artwork over an unchanged contract and reports the dimensions", () => {
    const result = compareNavigationAudits([row(desktop())], [row(desktop({ artwork: true }))], { expected });
    expect(result).toMatchObject({ cases: 1, sidebarArtworkCases: 1, brandMarkCases: 0 });
    expect(navigationDimensionTable(result.rows)).toContain("| 1440 | OWNER | `/app/users` | root | 272 / 72 | 72 | 40 | 44 | — | — | hospital-user-permissions.svg |");
  });

  it("rejects artwork that differs from the declared mapping, a baseline with artwork and a brand mark outside Personal", () => {
    expect(() => compareNavigationAudits([row(desktop())], [row(desktop())], { expected })).toThrow("Sidebar artwork differs");
    expect(() => compareNavigationAudits([row(desktop({ artwork: true }))], [row(desktop({ artwork: true }))], { expected })).toThrow("baseline navigation without artwork");
    expect(() => compareNavigationAudits([row(desktop())], [row(desktop({ artwork: true, brand: true }))], { expected })).toThrow("Brand mark differs");
  });

  it("rejects a changed destination, current state or geometry", () => {
    const renamed = desktop({ artwork: true });
    renamed.sidebar.links[0] = { ...renamed.sidebar.links[0], name: "หน้าแรก" };
    expect(() => compareNavigationAudits([row(desktop())], [row(renamed)], { expected })).toThrow("Sidebar destinations");
    const shifted = desktop({ artwork: true });
    shifted.sidebar.links[1] = { ...shifted.sidebar.links[1], labelBox: box(58, 110, 198, 20) };
    expect(() => compareNavigationAudits([row(desktop())], [row(shifted)], { expected })).toThrow("label or count geometry");
    const taller = desktop({ artwork: true });
    taller.sidebar.links[1] = { ...taller.sidebar.links[1], box: box(12, 100, 256, 44) };
    expect(() => compareNavigationAudits([row(desktop())], [row(taller)], { expected })).toThrow("Sidebar row");
  });

  it("requires the exact matrix, unique cases and the collapsed rail", () => {
    expect(() => readNavigationAuditRows([], "after", expected)).toThrow("Empty navigation audit");
    expect(() => readNavigationAuditRows([row(desktop()), row(desktop())], "after", expected)).toThrow("duplicate");
    expect(() => readNavigationAuditRows([{ ...row(desktop()), collapsed: undefined }], "after", expected)).toThrow("missing collapsed rail");
    expect(() => readNavigationAuditRows([{ ...row(desktop()), route: "/app/other" }], "after", expected)).toThrow("differ from the expected matrix");
    expect(() => readNavigationAuditRows([{ ...row(desktop()), status: "error" }], "after", expected)).toThrow();
  });

  it("compares a Workspace LIFF subset against the matching ordinary cases only", () => {
    const ordinary = [row(desktop({ artwork: true })), { ...row(desktop({ artwork: true })), route: "/app/settings" }];
    expect(compareNavigationAudits(ordinary, [row(desktop({ artwork: true }))], { presentation: "same", expected }).cases).toBe(1);
    expect(() => compareNavigationAudits([row(desktop({ artwork: true }))], [row(desktop())], { presentation: "same", expected })).toThrow("Different navigation artwork");
  });
});
