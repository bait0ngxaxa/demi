// Routes the mobile layout audit visits (docs/engineering/MOBILE_LAYOUT_AUDIT.md). Shared by
// scripts/mobile-layout-audit.mjs and the coverage guard scripts/mobile-layout-route-coverage.test.mjs: every
// app/**/page.tsx is either listed here or excluded, with a reason, in scripts/mobile-layout-route-exclusions.json.

/**
 * Placeholders a route path may use for a bracket segment. The audit resolves each one after seeding: the ids come
 * from the fixture (tests/mobile-layout/mobile-layout-fixture.ts), the Terms label and id from the published version
 * the fixture accepted. `[net-*]` belong to the network Parent's own Patient, whose Program has reached round 3.
 */
export const PLACEHOLDERS = [
  "[rel]", "[pid]", "[aid]", "[terms-label]", "[terms-id]", "[hid]", "[followup]", "[goal]", "[screening]", "[report]",
  "[content]", "[onboarding]", "[osm-rel]", "[member-rel]", "[caregiver-rel]", "[grant]", "[net-rel]", "[net-pid]",
  "[net-goal]", "[net-followup]",
];

/** The roles the audit signs in as, in run order. PUBLIC runs without a session; every other role is a fixture account. */
export const ROLES = ["PATIENT", "OSM", "OWNER", "PUBLIC", "ADMIN", "MEMBER", "CAREGIVER", "NETWORK_OWNER"];

/**
 * `page` is the file route: the page.tsx directory under app/, bracket segments exactly as on disk. `path` is what
 * the audit visits: the same segments, each bracket segment replaced by a placeholder or a literal value. `path` is
 * also the route name in summary.json, the screenshot file name and the allowlist key.
 * @type {ReadonlyArray<{ page: string, path: string, role: "PATIENT" | "OSM" | "OWNER" | "PUBLIC" | "ADMIN" | "MEMBER" | "CAREGIVER" | "NETWORK_OWNER" }>}
 */
export const ROUTES = [
  // PATIENT
  { role: "PATIENT", page: "/app/personal", path: "/app/personal" },
  { role: "PATIENT", page: "/app/personal/appointments", path: "/app/personal/appointments" },
  { role: "PATIENT", page: "/app/personal/appointments/[relationshipId]", path: "/app/personal/appointments/[rel]" },
  { role: "PATIENT", page: "/app/personal/appointments/[relationshipId]/[appointmentId]", path: "/app/personal/appointments/[rel]/[aid]" },
  { role: "PATIENT", page: "/app/personal/care", path: "/app/personal/care" },
  { role: "PATIENT", page: "/app/personal/care/[relationshipId]", path: "/app/personal/care/[rel]" },
  { role: "PATIENT", page: "/app/personal/care/[relationshipId]/followups/[followupId]", path: "/app/personal/care/[rel]/followups/[followup]" },
  { role: "PATIENT", page: "/app/personal/care/[relationshipId]/goal-plans/[goalPlanId]", path: "/app/personal/care/[rel]/goal-plans/[goal]" },
  { role: "PATIENT", page: "/app/personal/care/[relationshipId]/programs/[programId]", path: "/app/personal/care/[rel]/programs/[pid]" },
  { role: "PATIENT", page: "/app/personal/care/[relationshipId]/programs/[programId]/rounds", path: "/app/personal/care/[rel]/programs/[pid]/rounds" },
  { role: "PATIENT", page: "/app/personal/care/[relationshipId]/programs/[programId]/rounds/[roundNumber]/steps/[stepKey]", path: "/app/personal/care/[rel]/programs/[pid]/rounds/1/steps/PAM" },
  { role: "PATIENT", page: "/app/personal/health", path: "/app/personal/health" },
  { role: "PATIENT", page: "/app/personal/medications", path: "/app/personal/medications" },
  { role: "PATIENT", page: "/app/personal/measurements", path: "/app/personal/measurements" },
  { role: "PATIENT", page: "/app/personal/services", path: "/app/personal/services" },
  { role: "PATIENT", page: "/app/personal/knowledge", path: "/app/personal/knowledge" },
  { role: "PATIENT", page: "/app/personal/knowledge/[contentId]", path: "/app/personal/knowledge/[content]" },
  { role: "PATIENT", page: "/app/personal/news", path: "/app/personal/news" },
  { role: "PATIENT", page: "/app/personal/wellness", path: "/app/personal/wellness" },
  { role: "PATIENT", page: "/app/personal/profile", path: "/app/personal/profile" },
  { role: "PATIENT", page: "/app/personal/profile/[relationshipId]", path: "/app/personal/profile/[rel]" },
  { role: "PATIENT", page: "/app/personal/password", path: "/app/personal/password" },
  { role: "PATIENT", page: "/app/family", path: "/app/family" },
  // Without an invitation token in the URL fragment the page shows its invalid-link state.
  { role: "PATIENT", page: "/app/family/invitations", path: "/app/family/invitations" },
  { role: "PATIENT", page: "/app/line/account", path: "/app/line/account" },
  { role: "PATIENT", page: "/app/settings", path: "/app/settings" },
  { role: "PATIENT", page: "/app/settings/devices", path: "/app/settings/devices" },
  { role: "PATIENT", page: "/app/settings/legal", path: "/app/settings/legal" },
  { role: "PATIENT", page: "/app/support", path: "/app/support" },
  { role: "PATIENT", page: "/app/support/reports", path: "/app/support/reports" },
  { role: "PATIENT", page: "/app/support/reports/[reportId]", path: "/app/support/reports/[report]" },
  { role: "PATIENT", page: "/app/more", path: "/app/more" },
  // No page answers this address: the not-found page inside the shell.
  { role: "PATIENT", page: "/app/[...missing]", path: "/app/no-such-page" },

  // OSM
  { role: "OSM", page: "/app", path: "/app" },
  { role: "OSM", page: "/app/patients/assigned", path: "/app/patients/assigned" },
  { role: "OSM", page: "/app/patients/[relationshipId]", path: "/app/patients/[rel]" },
  { role: "OSM", page: "/app/patients/[relationshipId]/appointments", path: "/app/patients/[rel]/appointments" },
  { role: "OSM", page: "/app/patients/[relationshipId]/appointments/[appointmentId]", path: "/app/patients/[rel]/appointments/[aid]" },
  { role: "OSM", page: "/app/patients/[relationshipId]/followups", path: "/app/patients/[rel]/followups" },
  { role: "OSM", page: "/app/patients/[relationshipId]/followups/new", path: "/app/patients/[rel]/followups/new" },
  { role: "OSM", page: "/app/patients/[relationshipId]/followups/[followupId]", path: "/app/patients/[rel]/followups/[followup]" },
  { role: "OSM", page: "/app/patients/[relationshipId]/goals", path: "/app/patients/[rel]/goals" },
  { role: "OSM", page: "/app/patients/[relationshipId]/goals/new", path: "/app/patients/[rel]/goals/new" },
  { role: "OSM", page: "/app/patients/[relationshipId]/goals/[goalPlanId]", path: "/app/patients/[rel]/goals/[goal]" },
  { role: "OSM", page: "/app/patients/[relationshipId]/screenings", path: "/app/patients/[rel]/screenings" },
  { role: "OSM", page: "/app/patients/[relationshipId]/screenings/new", path: "/app/patients/[rel]/screenings/new" },
  { role: "OSM", page: "/app/patients/[relationshipId]/screenings/[screeningId]", path: "/app/patients/[rel]/screenings/[screening]" },
  { role: "OSM", page: "/app/patients/[relationshipId]/evidence", path: "/app/patients/[rel]/evidence" },
  { role: "OSM", page: "/app/patients/[relationshipId]/programs/[programId]", path: "/app/patients/[rel]/programs/[pid]" },
  { role: "OSM", page: "/app/patients/[relationshipId]/programs/[programId]/rounds", path: "/app/patients/[rel]/programs/[pid]/rounds" },
  { role: "OSM", page: "/app/patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]", path: "/app/patients/[rel]/programs/[pid]/rounds/1" },
  { role: "OSM", page: "/app/patients/[relationshipId]/programs/[programId]/followups", path: "/app/patients/[rel]/programs/[pid]/followups" },
  { role: "OSM", page: "/app/patients/[relationshipId]/programs/[programId]/followups/new", path: "/app/patients/[rel]/programs/[pid]/followups/new" },
  { role: "OSM", page: "/app/patients/[relationshipId]/programs/[programId]/goals", path: "/app/patients/[rel]/programs/[pid]/goals" },
  { role: "OSM", page: "/app/patients/[relationshipId]/programs/[programId]/goals/new", path: "/app/patients/[rel]/programs/[pid]/goals/new" },
  { role: "OSM", page: "/app/patients/[relationshipId]/programs/[programId]/report", path: "/app/patients/[rel]/programs/[pid]/report" },
  { role: "OSM", page: "/app/services", path: "/app/services" },
  { role: "OSM", page: "/app/more", path: "/app/more" },

  // OWNER
  { role: "OWNER", page: "/app", path: "/app" },
  { role: "OWNER", page: "/app/patients", path: "/app/patients" },
  { role: "OWNER", page: "/app/patients/[relationshipId]", path: "/app/patients/[rel]" },
  { role: "OWNER", page: "/app/patients/[relationshipId]/profile", path: "/app/patients/[rel]/profile" },
  { role: "OWNER", page: "/app/patients/[relationshipId]/assignment", path: "/app/patients/[rel]/assignment" },
  { role: "OWNER", page: "/app/patients/[relationshipId]/baseline", path: "/app/patients/[rel]/baseline" },
  { role: "OWNER", page: "/app/patients/[relationshipId]/appointments/new", path: "/app/patients/[rel]/appointments/new" },
  { role: "OWNER", page: "/app/patients/[relationshipId]/appointments/[appointmentId]/edit", path: "/app/patients/[rel]/appointments/[aid]/edit" },
  { role: "OWNER", page: "/app/patients/activation", path: "/app/patients/activation" },
  { role: "OWNER", page: "/app/patients/assign-osm", path: "/app/patients/assign-osm" },
  { role: "OWNER", page: "/app/patients/provision", path: "/app/patients/provision" },
  { role: "OWNER", page: "/app/patients/service-requests", path: "/app/patients/service-requests" },
  { role: "OWNER", page: "/app/appointments", path: "/app/appointments" },
  { role: "OWNER", page: "/app/appointments/new", path: "/app/appointments/new" },
  { role: "OWNER", page: "/app/users", path: "/app/users" },
  { role: "OWNER", page: "/app/users/[kind]/[relationshipId]", path: "/app/users/patient/[rel]" },
  { role: "OWNER", page: "/app/workforce", path: "/app/workforce" },
  { role: "OWNER", page: "/app/workforce/[kind]/[relationshipId]", path: "/app/workforce/osm/[osm-rel]" },
  { role: "OWNER", page: "/app/workforce/[kind]/[relationshipId]", path: "/app/workforce/staff/[member-rel]" },
  { role: "OWNER", page: "/app/workforce/new", path: "/app/workforce/new" },
  { role: "OWNER", page: "/app/workforce/import", path: "/app/workforce/import" },
  { role: "OWNER", page: "/app/hospitals/reporting", path: "/app/hospitals/reporting" },
  { role: "OWNER", page: "/app/hospitals/reporting/export", path: "/app/hospitals/reporting/export" },
  // The fixture Hospital is not a network parent: the page shows its no-network state.
  { role: "OWNER", page: "/app/hospitals/network", path: "/app/hospitals/network" },
  { role: "OWNER", page: "/app/hospitals/contact", path: "/app/hospitals/contact" },
  { role: "OWNER", page: "/app/hospitals/contacts", path: "/app/hospitals/contacts" },
  { role: "OWNER", page: "/app/hospitals/content", path: "/app/hospitals/content" },
  { role: "OWNER", page: "/app/hospitals/content/[contentId]", path: "/app/hospitals/content/[content]" },
  { role: "OWNER", page: "/app/hospitals/knowledge", path: "/app/hospitals/knowledge" },
  { role: "OWNER", page: "/app/hospitals/knowledge/[contentId]", path: "/app/hospitals/knowledge/[content]" },
  { role: "OWNER", page: "/app/hospitals/knowledge/new", path: "/app/hospitals/knowledge/new" },
  { role: "OWNER", page: "/app/hospitals/settings", path: "/app/hospitals/settings" },
  { role: "OWNER", page: "/app/more", path: "/app/more" },

  // PUBLIC (no session). No LINE variables are set, so LINE pages show their not-configured state.
  { role: "PUBLIC", page: "/login", path: "/login" },
  { role: "PUBLIC", page: "/register", path: "/register" },
  { role: "PUBLIC", page: "/recover", path: "/recover" },
  { role: "PUBLIC", page: "/recover/line", path: "/recover/line" },
  { role: "PUBLIC", page: "/activate/patient", path: "/activate/patient" },
  { role: "PUBLIC", page: "/activate/workforce", path: "/activate/workforce" },
  { role: "PUBLIC", page: "/hospital/onboarding", path: "/hospital/onboarding" },
  // Where a relative without an account signs up; without a token it shows its invalid-link state.
  { role: "PUBLIC", page: "/app/family/invitations", path: "/app/family/invitations" },
  { role: "PUBLIC", page: "/line/account", path: "/line/account" },
  { role: "PUBLIC", page: "/line/account/recover", path: "/line/account/recover" },
  { role: "PUBLIC", page: "/legal/[kind]", path: "/legal/terms" },
  { role: "PUBLIC", page: "/legal/[kind]/[versionLabel]", path: "/legal/terms/[terms-label]" },

  // ADMIN (platform)
  { role: "ADMIN", page: "/app", path: "/app" },
  { role: "ADMIN", page: "/app/admin/hospitals", path: "/app/admin/hospitals" },
  { role: "ADMIN", page: "/app/admin/hospitals/[hospitalId]", path: "/app/admin/hospitals/[hid]" },
  { role: "ADMIN", page: "/app/admin/hospital-onboarding", path: "/app/admin/hospital-onboarding" },
  { role: "ADMIN", page: "/app/admin/hospital-onboarding/[id]", path: "/app/admin/hospital-onboarding/[onboarding]" },
  { role: "ADMIN", page: "/app/admin/legal", path: "/app/admin/legal" },
  { role: "ADMIN", page: "/app/admin/legal/[versionId]", path: "/app/admin/legal/[terms-id]" },
  { role: "ADMIN", page: "/app/admin/recovery", path: "/app/admin/recovery" },
  { role: "ADMIN", page: "/app/admin/reporting", path: "/app/admin/reporting" },
  { role: "ADMIN", page: "/app/admin/reporting/hospitals/[hospitalId]", path: "/app/admin/reporting/hospitals/[hid]" },
  { role: "ADMIN", page: "/app/admin/support", path: "/app/admin/support" },
  { role: "ADMIN", page: "/app/admin/support/[reportId]", path: "/app/admin/support/[report]" },

  // MEMBER: staff pages that differ by membership type (home ranks OWNER tools first; navigation differs).
  { role: "MEMBER", page: "/app", path: "/app" },
  { role: "MEMBER", page: "/app/patients", path: "/app/patients" },
  { role: "MEMBER", page: "/app/more", path: "/app/more" },

  // CAREGIVER of the fixture Patient, with an accepted appointment grant.
  { role: "CAREGIVER", page: "/app/family", path: "/app/family" },
  { role: "CAREGIVER", page: "/app/family/members/[relationshipId]", path: "/app/family/members/[caregiver-rel]" },
  { role: "CAREGIVER", page: "/app/family/grants/[grantId]/appointments", path: "/app/family/grants/[grant]/appointments" },
  { role: "CAREGIVER", page: "/app/family/grants/[grantId]/appointments/[appointmentId]", path: "/app/family/grants/[grant]/appointments/[aid]" },

  // NETWORK_OWNER: OWNER of a separate network Parent with one Child (F2).
  { role: "NETWORK_OWNER", page: "/app/hospitals/areas", path: "/app/hospitals/areas" },
  { role: "NETWORK_OWNER", page: "/app/hospitals/network", path: "/app/hospitals/network" },
  { role: "NETWORK_OWNER", page: "/app/patients/[relationshipId]/programs/[programId]/goals/[goalPlanId]", path: "/app/patients/[net-rel]/programs/[net-pid]/goals/[net-goal]" },
  { role: "NETWORK_OWNER", page: "/app/patients/[relationshipId]/programs/[programId]/followups/[followupId]", path: "/app/patients/[net-rel]/programs/[net-pid]/followups/[net-followup]" },
];

/** Routes (by path) that redirect by design; the screenshot shows where they land. */
export const EXPECTED_REDIRECTS = {
  // AF-4: while care is ongoing, the per-Hospital history opens the appointment hub instead.
  "/app/personal/appointments/[rel]": "/app/personal/appointments",
  // app/app/family/grants/[grantId]/appointments/page.tsx only redirects to the appointment hub for that grant.
  "/app/family/grants/[grant]/appointments": "/app/personal/appointments",
  // app/app/hospitals/areas/page.tsx only redirects to the network view of hospital reporting.
  "/app/hospitals/areas": "/app/hospitals/reporting",
};

/** Exclusion categories (scripts/mobile-layout-route-exclusions.json). */
export const EXCLUSION_CATEGORIES = ["pending-fixture", "requires-external", "non-page"];

const isBracket = (segment) => /^\[[^/]+\]$/u.test(segment);

/**
 * Whether `path` visits the page at file route `page`: the same number of segments, static segments equal, each
 * bracket segment replaced by a known placeholder or a literal (non-bracket) value.
 * @param {string} page
 * @param {string} path
 * @returns {boolean}
 */
export function pathMatchesPage(page, path) {
  const pageSegments = page.split("/").slice(1);
  const pathSegments = path.split("/").slice(1);
  if (pageSegments.length !== pathSegments.length) return false;
  return pageSegments.every((segment, index) => {
    const visited = pathSegments[index];
    if (!isBracket(segment)) return visited === segment;
    if (visited.length === 0) return false;
    return isBracket(visited) ? PLACEHOLDERS.includes(visited) : true;
  });
}
