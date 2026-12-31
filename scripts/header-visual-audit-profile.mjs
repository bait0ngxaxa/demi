// The workspace header audit matrix. Used by scripts/mobile-layout-audit.mjs --header (what is captured)
// and scripts/compare-header-visual-audits.mjs (what must be present). It is separate from the Home profile
// (scripts/home-visual-audit-profile.mjs), which stays unchanged: this one adds the 768 px tablet width, module
// headers, a stack detail screen and flow screens, and records header geometry rather than Home links.

export const NETWORK_REPORTING_ROUTE = "/app/hospitals/reporting?scope=network";

// Each tuple declares route, mobile screen kind, content SVG filename stem and optional Personal root bar.
// The fixtures determine workspace context. Keep these expectations independent of the application resolver.
const HEADERS = {
  PATIENT: [
    ["/app/personal", "root", "patient-workspace", true],
    ["/app/personal/appointments", "root", "appointment-history", true],
    ["/app/personal/care", "root", "patient-care", true],
    ["/app/personal/medications", "stack", "medication"],
    ["/app/personal/wellness", "stack", "wellness"],
    ["/app/family", "stack", "family-care"],
    ["/app/personal/password", "flow", null],
  ],
  PATIENT_LONG_NAME: [["/app/personal", "root", "patient-workspace", true]],
  OSM: [
    ["/app", "root", "osm-workspace"], ["/app/patients/assigned", "root", "osm-patients"],
    ["/app/services", "root", "osm-workspace"], ["/app/patients/[rel]", "stack", null],
  ],
  MEMBER: [["/app", "root", "hospital-workspace"], ["/app/patients", "root", "hospital-patient-directory"]],
  OWNER: [
    ["/app", "root", "hospital-workspace"], ["/app/appointments", "root", "appointment-history"],
    ["/app/users", "stack", "hospital-user-permissions"], ["/app/hospitals/reporting", "stack", "hospital-reporting"],
    ["/app/hospitals/knowledge", "stack", "hospital-publishing"], ["/app/hospitals/content", "stack", "hospital-reading"],
    ["/app/patients/provision", "stack", "hospital-patient-import"], ["/app/hospitals/network", "stack", "hospital-network-management"],
    ["/app/appointments/new", "flow", null],
  ],
  NETWORK_OWNER: [
    ["/app", "root", "hospital-workspace"], ["/app/hospitals/network", "stack", "hospital-network-management"],
    [NETWORK_REPORTING_ROUTE, "stack", "hospital-network-reporting"],
  ],
  ADMIN: [["/app", "root", null], ["/app/admin/hospitals", "root", null]],
  PATIENT_ADMIN: [["/app", "root", null], ["/app/personal", "root", "patient-workspace", true]],
  PATIENT_MEMBER: [["/app", "root", "hospital-workspace"], ["/app/personal", "root", "patient-workspace", true]],
  PATIENT_OSM: [["/app", "root", "osm-workspace"], ["/app/personal", "root", "patient-workspace", true]],
  RESTRICTED_MEMBER: [["/app", "root", "workspace-entry"]],
};

export const HEADER_AUDIT_ROUTES = Object.freeze(Object.fromEntries(Object.entries(HEADERS)
  .map(([role, entries]) => [role, Object.freeze(entries.map(([route]) => route))])));

export function headerExpectation({ role, route, viewport }) {
  const declared = HEADERS[role]?.find(([path]) => path === route);
  if (!declared) throw new Error(`No declared header expectation for ${role} ${route}`);
  const [, screen, file, personalBar] = declared;
  const mobile = !HEADER_AUDIT_COLLAPSED_WIDTHS.includes(Number(viewport));
  return {
    screen,
    content: file ? [`/assets/artwork/${file}.svg`] : [],
    appHeaderArtwork: mobile && personalBar ? ["/assets/artwork/workspace-entry.svg"] : [],
    appHeader: mobile && screen === "root",
  };
}

/**
 * Narrow phone, common phone, the 768 px tablet (mobile screen model below lg) and desktop. A reduced set agreed with
 * the owner for the header audit; the Home profile keeps its own seven widths.
 */
export const HEADER_AUDIT_WIDTHS = Object.freeze([320, 390, 768, 1440]);

/** Desktop widths that are also measured with the sidebar collapsed. */
export const HEADER_AUDIT_COLLAPSED_WIDTHS = Object.freeze([1440]);

export const HEADER_AUDIT_VIEWPORTS = Object.freeze(HEADER_AUDIT_WIDTHS.map((width) => Object.freeze({
  name: String(width), width, height: width < 1024 ? 844 : 1000, phone: width < 768,
})));

/**
 * The Workspace LIFF variant opens only fixed LINE destinations (`LINE_WEB_NAVIGATION_PATHS`, ADR-0031/0033), so it
 * covers the profile routes on that list. Kept literal here; scripts/compare-header-visual-audits.test.mjs checks it.
 */
export const HEADER_AUDIT_LIFF_PATHS = Object.freeze([
  "/app/personal", "/app", "/app/patients/assigned", "/app/services", "/app/patients/provision",
  "/app/personal/appointments", "/app/personal/wellness", "/app/personal/medications", "/app/personal/care",
  "/app/appointments", "/app/family",
]);

/** The route lists a run covers: every route, or only the LINE destinations for `--liff`. */
export function headerAuditRoutes({ liff = false } = {}) {
  return Object.fromEntries(Object.entries(HEADER_AUDIT_ROUTES)
    .map(([role, routes]) => [role, liff ? routes.filter((route) => HEADER_AUDIT_LIFF_PATHS.includes(route)) : [...routes]])
    .filter(([, routes]) => routes.length > 0));
}

/** Every role, route and viewport case one complete header audit summary must contain exactly once. */
export function expectedHeaderAuditCases({ liff = false, historical = false } = {}) {
  const routes = headerAuditRoutes({ liff });
  return HEADER_AUDIT_VIEWPORTS.flatMap(({ name }) => Object.entries(routes)
    .flatMap(([role, paths]) => paths.filter((route) => !historical || route !== NETWORK_REPORTING_ROUTE)
      .map((route) => ({ role, viewport: name, route }))));
}
