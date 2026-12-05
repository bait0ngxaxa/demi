// The Phase VI.8 compact navigation audit matrix. Used by scripts/mobile-layout-audit.mjs --navigation (what is
// captured) and scripts/compare-navigation-visual-audits.mjs (what must be present). The expected artwork below is
// declared by hand from the approved Hybrid Navigation mapping; it is never derived from a run's observations.

const PATIENT_WORKSPACE = "patient-workspace.svg";
const APPOINTMENT_HISTORY = "appointment-history.svg";
const OSM_PATIENTS = "osm-patients.svg";
const OSM_WORKFLOW = "osm-workspace.svg";
const PATIENT_DIRECTORY = "hospital-patient-directory.svg";

/**
 * Cases by fixture role key, in run order. For each route:
 * - `sidebar`: compact files the desktop sidebar shows, one per active (aria-current) item that has an identity.
 *   An empty list means every active item keeps its glyph.
 * - `tab`: the compact file on the active bottom tab, `null` for a glyph (or no active tab), `"hidden"` on a flow
 *   screen without bottom navigation (ADR-0036).
 * - `brand`: whether the desktop brand row shows the 32 px `workspace-entry` mark (Personal workspace only).
 */
export const NAVIGATION_AUDIT_CASES = Object.freeze({
  PATIENT: [
    { route: "/app/personal", sidebar: [PATIENT_WORKSPACE], tab: PATIENT_WORKSPACE, brand: true },
    { route: "/app/personal/appointments", sidebar: [APPOINTMENT_HISTORY], tab: APPOINTMENT_HISTORY, brand: true },
    { route: "/app/personal/health", sidebar: [], tab: null, brand: true },
    { route: "/app/personal/care", sidebar: ["patient-care.svg"], tab: "patient-care.svg", brand: true },
    { route: "/app/more", sidebar: [], tab: null, brand: true },
    { route: "/app/personal/password", sidebar: [], tab: "hidden", brand: true },
  ],
  OSM: [
    { route: "/app", sidebar: [], tab: null, brand: false },
    { route: "/app/patients/assigned", sidebar: [OSM_PATIENTS], tab: OSM_PATIENTS, brand: false },
    { route: "/app/services", sidebar: [OSM_WORKFLOW], tab: OSM_WORKFLOW, brand: false },
    // Stack screen: the patients tab stays active for the detail (ADR-0036); the sidebar has no exact match.
    { route: "/app/patients/[rel]", sidebar: [], tab: OSM_PATIENTS, brand: false },
  ],
  MEMBER: [
    { route: "/app/patients", sidebar: [PATIENT_DIRECTORY], tab: PATIENT_DIRECTORY, brand: false },
    { route: "/app/appointments", sidebar: [APPOINTMENT_HISTORY], tab: APPOINTMENT_HISTORY, brand: false },
  ],
  OWNER: [
    // Neither destination is among the Owner's four Work tabs, so no tab is active.
    { route: "/app/users", sidebar: ["hospital-user-permissions.svg"], tab: null, brand: false },
    { route: "/app/hospitals/reporting", sidebar: ["hospital-reporting.svg"], tab: null, brand: false },
    { route: "/app/settings", sidebar: [], tab: null, brand: false },
    // Flow screen. The prefix item "รายการนัดหมาย" and the exact item "นัดหมายใหม่" are both current today.
    { route: "/app/appointments/new", sidebar: [APPOINTMENT_HISTORY, "appointment-create.svg"], tab: "hidden", brand: false },
  ],
  NETWORK_OWNER: [
    { route: "/app/hospitals/network", sidebar: ["hospital-network-management.svg"], tab: null, brand: false },
  ],
  ADMIN: [
    { route: "/app", sidebar: [], tab: null, brand: false },
    { route: "/app/admin/hospitals", sidebar: [], tab: null, brand: false },
  ],
  PATIENT_ADMIN: [
    { route: "/app", sidebar: [], tab: null, brand: false },
    { route: "/app/personal", sidebar: [PATIENT_WORKSPACE], tab: PATIENT_WORKSPACE, brand: true },
  ],
  PATIENT_MEMBER: [
    { route: "/app/personal", sidebar: [PATIENT_WORKSPACE], tab: PATIENT_WORKSPACE, brand: true },
    { route: "/app/patients", sidebar: [PATIENT_DIRECTORY], tab: PATIENT_DIRECTORY, brand: false },
  ],
  PATIENT_OSM: [
    { route: "/app", sidebar: [], tab: null, brand: false },
    { route: "/app/patients/assigned", sidebar: [OSM_PATIENTS], tab: OSM_PATIENTS, brand: false },
  ],
  RESTRICTED_MEMBER: [
    { route: "/app", sidebar: [], tab: null, brand: false },
  ],
});

/** Platform governance cases: identical to the baseline, with no artwork anywhere in the shell. */
export const NAVIGATION_GOVERNANCE_CASES = Object.freeze(["ADMIN /app", "ADMIN /app/admin/hospitals", "PATIENT_ADMIN /app"]);

/** Narrow phone, common phone, the 768 px tablet (bottom tabs below lg) and desktop (sidebar). */
export const NAVIGATION_AUDIT_WIDTHS = Object.freeze([320, 390, 768, 1440]);

/** Desktop widths also measured with the sidebar collapsed to its 72 px rail. */
export const NAVIGATION_AUDIT_COLLAPSED_WIDTHS = Object.freeze([1440]);

/** Desktop width captured with `prefers-reduced-motion: reduce`: the sidebar transition and pending pulse must be off. */
export const NAVIGATION_REDUCED_MOTION_WIDTH = 1440;

export const NAVIGATION_AUDIT_VIEWPORTS = Object.freeze(NAVIGATION_AUDIT_WIDTHS.map((width) => Object.freeze({
  name: String(width), width, height: width < 1024 ? 844 : 1000, phone: width < 768,
})));

/** The Workspace LIFF variant: fixed LINE destinations (ADR-0031/0033) at one phone width. */
export const NAVIGATION_AUDIT_LIFF_PATHS = Object.freeze([
  "/app/personal", "/app", "/app/patients/assigned", "/app/services", "/app/personal/appointments", "/app/personal/care",
  "/app/appointments",
]);
export const NAVIGATION_AUDIT_LIFF_VIEWPORTS = Object.freeze(NAVIGATION_AUDIT_VIEWPORTS.filter(({ width }) => width === 390));

/**
 * Pending-navigation captures: on this case the harness holds the target's request, clicks the link and measures the
 * established loading state before releasing it. `link` is the accessible name of the link to click.
 */
export const NAVIGATION_PENDING_CASES = Object.freeze([
  Object.freeze({ role: "OWNER", viewport: "1440", route: "/app/users", link: "รายงานโรงพยาบาล", target: "/app/hospitals/reporting",
    announcement: "กำลังเปิดหน้า", busy: false }),
  Object.freeze({ role: "PATIENT", viewport: "390", route: "/app/personal", link: "นัดหมาย", target: "/app/personal/appointments",
    announcement: "กำลังเปิดนัดหมาย", busy: true }),
]);

export function navigationPendingExpectation({ role, viewport, route }, { liff = false } = {}) {
  if (liff) return undefined;
  return NAVIGATION_PENDING_CASES.find((entry) => entry.role === role && entry.viewport === viewport && entry.route === route);
}

/** Route lists by role for one run: every case, or only the LINE destinations for `--liff`. */
export function navigationAuditRoutes({ liff = false } = {}) {
  return Object.fromEntries(Object.entries(NAVIGATION_AUDIT_CASES)
    .map(([role, cases]) => [role, cases.map(({ route }) => route).filter((route) => !liff || NAVIGATION_AUDIT_LIFF_PATHS.includes(route))])
    .filter(([, routes]) => routes.length > 0));
}

export function navigationAuditViewports({ liff = false } = {}) {
  return liff ? NAVIGATION_AUDIT_LIFF_VIEWPORTS : NAVIGATION_AUDIT_VIEWPORTS;
}

/** Every role, route and viewport case one complete navigation audit summary must contain exactly once. */
export function expectedNavigationAuditCases({ liff = false } = {}) {
  const routes = navigationAuditRoutes({ liff });
  return navigationAuditViewports({ liff }).flatMap(({ name }) => Object.entries(routes)
    .flatMap(([role, paths]) => paths.map((route) => ({ role, viewport: name, route }))));
}

/** The declared expectation of one role and route. */
export function navigationExpectation(role, route) {
  const expectation = NAVIGATION_AUDIT_CASES[role]?.find((entry) => entry.route === route);
  if (!expectation) throw new Error(`No declared navigation expectation for ${role} ${route}`);
  return expectation;
}
