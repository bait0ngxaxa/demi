// The targeted Home visual audit matrix (Phase VI.5, reused by VI.6). Shared by scripts/mobile-layout-audit.mjs --home
// (what is captured) and scripts/compare-home-visual-audits.mjs (what must be present), so a summary that lacks a
// role, route or width fails comparison even when both compared summaries lack it.

/** Home routes by fixture role key, in run order. */
export const HOME_AUDIT_ROUTES = Object.freeze({
  PATIENT: ["/app/personal"], OSM: ["/app"], MEMBER: ["/app"], OWNER: ["/app"], NETWORK_OWNER: ["/app"], ADMIN: ["/app"],
  PATIENT_ADMIN: ["/app", "/app/personal"], PATIENT_MEMBER: ["/app", "/app/personal"],
  PATIENT_OSM: ["/app", "/app/personal"], RESTRICTED_MEMBER: ["/app"],
});

export const HOME_AUDIT_WIDTHS = Object.freeze([320, 360, 390, 430, 1024, 1440, 1920]);

/** Playwright viewports for the Home profile; `name` is the summary's `viewport` value. */
export const HOME_AUDIT_VIEWPORTS = Object.freeze(HOME_AUDIT_WIDTHS.map((width) => Object.freeze({
  name: String(width), width, height: width < 1024 ? 844 : 1000, phone: width < 1024,
})));

/** Every role, route and viewport case one complete Home audit summary must contain exactly once. */
export function expectedHomeAuditCases() {
  return HOME_AUDIT_VIEWPORTS.flatMap(({ name }) => Object.entries(HOME_AUDIT_ROUTES)
    .flatMap(([role, routes]) => routes.map((route) => ({ role, viewport: name, route }))));
}
