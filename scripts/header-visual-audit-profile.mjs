// The Phase VI.7 workspace header audit matrix. Used by scripts/mobile-layout-audit.mjs --header (what is captured)
// and scripts/compare-header-visual-audits.mjs (what must be present). It is separate from the Home profile
// (scripts/home-visual-audit-profile.mjs), which stays unchanged: this one adds the 768 px tablet width, module
// headers, a stack detail screen and flow screens, and records header geometry rather than Home links.

/** Routes by fixture role key, in run order: Homes, artwork-enabled module landings, then plain stack/flow screens. */
export const HEADER_AUDIT_ROUTES = Object.freeze({
  PATIENT: [
    "/app/personal", "/app/personal/appointments", "/app/personal/care", "/app/personal/medications",
    "/app/personal/wellness", "/app/family", "/app/personal/password",
  ],
  PATIENT_LONG_NAME: ["/app/personal"],
  OSM: ["/app", "/app/patients/assigned", "/app/services", "/app/patients/[rel]"],
  MEMBER: ["/app", "/app/patients"],
  OWNER: [
    "/app", "/app/appointments", "/app/users", "/app/hospitals/reporting", "/app/hospitals/knowledge",
    "/app/hospitals/content", "/app/patients/provision", "/app/hospitals/network", "/app/appointments/new",
  ],
  NETWORK_OWNER: ["/app", "/app/hospitals/network"],
  ADMIN: ["/app", "/app/admin/hospitals"],
  PATIENT_ADMIN: ["/app", "/app/personal"],
  PATIENT_MEMBER: ["/app", "/app/personal"],
  PATIENT_OSM: ["/app", "/app/personal"],
  RESTRICTED_MEMBER: ["/app"],
});

/**
 * Narrow phone, common phone, the 768 px tablet (mobile screen model below lg) and desktop. A reduced set agreed with
 * the owner for VI.7; the Home profile keeps its own seven widths.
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
export function expectedHeaderAuditCases({ liff = false } = {}) {
  const routes = headerAuditRoutes({ liff });
  return HEADER_AUDIT_VIEWPORTS.flatMap(({ name }) => Object.entries(routes)
    .flatMap(([role, paths]) => paths.map((route) => ({ role, viewport: name, route }))));
}
