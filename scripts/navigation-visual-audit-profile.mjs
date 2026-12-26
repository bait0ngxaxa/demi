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
    // Stack screen: the patients tab stays active for the detail (ADR-0036), and so does its menu in the sidebar.
    { route: "/app/patients/[rel]", sidebar: [OSM_PATIENTS], tab: OSM_PATIENTS, brand: false },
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
    // Flow screen. "นัดหมายใหม่" is the action button, so "รายการนัดหมาย" is the one current row.
    { route: "/app/appointments/new", sidebar: [APPOINTMENT_HISTORY], tab: "hidden", brand: false },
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

// Static fixture projections reviewed in VI.9. Each sidebar group declares its heading and ordered links.
// A link can have a different accessible name when it carries a pending action.
const workHome = ["/app", "หน้าหลัก"];
const settings = ["/app/settings", "ตั้งค่าบัญชีส่วนตัว"];
const support = ["/app/support", "แจ้งปัญหาการใช้งาน"];
const workAccount = [["/app/family", "ครอบครัวและผู้ดูแล"], settings, support];
const appointment = ["/app/appointments", "รายการนัดหมาย"];
const osmPending = "นัดหมายรอคุณตอบรับ 1 รายการ";
const osmAppointment = ["/app/appointments?tab=AWAITING_MY_ACCEPTANCE&hospitalId=[hid]", appointment[1], osmPending];
const assigned = ["/app/patients/assigned", "ผู้ป่วยที่ดูแล"];
const patients = ["/app/patients", "รายชื่อผู้ป่วย"];
const services = ["/app/services", "จัดบริการ"];
const reporting = ["/app/hospitals/reporting", "รายงานโรงพยาบาล"];
const content = ["/app/hospitals/content", "ข่าวสารและความรู้"];
const contacts = ["/app/hospitals/contacts", "ติดต่อโรงพยาบาล"];
const workPrimary = [null, workHome];
const care = ["ดูแลผู้ป่วย", appointment, patients, services, ["/app/patients/service-requests", "คำขอรับบริการ"],
  ["/app/patients/assign-osm", "มอบหมาย อสม."]];
const ownerCare = [...care, ["/app/patients/provision", "นำเข้าผู้ป่วย"]];
const hospitalReports = ["รายงานและข่าวสาร", reporting, content, contacts];
const ownerReports = ["รายงานและข่าวสาร", reporting, content, ["/app/hospitals/knowledge", "เผยแพร่ข่าวสาร"], contacts];
const users = ["/app/users", "ผู้ใช้และสิทธิ์"];
const hospitalSettings = ["/app/hospitals/settings", "ตั้งค่าโรงพยาบาล"];
const onboardingPending = "คำขอขึ้นทะเบียนโรงพยาบาลรอพิจารณา 1 รายการ";
const onboarding = ["/app/admin/hospital-onboarding", "คำขอขึ้นทะเบียน รพ.", onboardingPending];
const hospitals = ["/app/admin/hospitals", "โรงพยาบาลทั้งหมด"];
const systemReporting = ["/app/admin/reporting", "รายงานระบบ"];
const admin = [workPrimary,
  ["คำขอรอตรวจ", onboarding, ["/app/admin/support?status=NEW", "กล่องแจ้งปัญหา", "รายงานปัญหาใหม่รอดำเนินการ 1 รายการ"]],
  ["กำกับดูแล", hospitals, systemReporting, ["/app/admin/recovery", "กู้คืนบัญชีผู้ใช้"], ["/app/admin/legal", "จัดการข้อกำหนดและนโยบาย"]],
];
const personalPrimary = [null, ["/app/personal", "หน้าหลัก"], ["/app/personal/health", "ข้อมูลสุขภาพ"],
  ["/app/personal/appointments", "นัดหมาย"], ["/app/personal/care", "บริการ"], ["/app/more", "โปรไฟล์"]];
const family = ["/app/family", "ครอบครัวของฉัน"];
const personalShortcuts = [["/app/personal/medications", "ยา"], ["/app/personal/wellness", "Food & Fitness"],
  ["/app/personal#personal-hospital-contact", "ติดต่อเรา"]];

function sidebarGroups(role, personal) {
  if (personal) return [
    personalPrimary,
    ["เมนูด่วน", ["/app/personal/appointments?tab=history", "ประวัติการนัดหมาย"], ...(role === "PATIENT_ADMIN" ? [] : [family]), ...personalShortcuts],
    ["บริการและความรู้", ["/app/personal/services", "ขอรับบริการ"], ["/app/personal/measurements", "ค่าที่วัดเอง"],
      ["/app/personal/news", "ข่าวสาร"], ["/app/personal/knowledge", "สื่อความรู้"]],
  ];
  switch (role) {
    case "OSM":
    case "PATIENT_OSM":
      return [workPrimary, ["ดูแลผู้ป่วย", role === "OSM" ? osmAppointment : appointment, assigned, services],
        ["ข่าวสารและติดต่อ", content, contacts]];
    case "MEMBER":
    case "PATIENT_MEMBER":
      return [workPrimary, care, hospitalReports];
    case "OWNER":
      return [workPrimary, ownerCare, ownerReports, ["บริหารโรงพยาบาล", users, hospitalSettings]];
    case "NETWORK_OWNER":
      return [workPrimary, ownerCare, ownerReports,
        ["บริหารโรงพยาบาล", users, ["/app/hospitals/network", "จัดการลูกข่าย"], hospitalSettings]];
    case "ADMIN":
    case "PATIENT_ADMIN":
      return admin;
    case "RESTRICTED_MEMBER":
      return [workPrimary];
    default:
      throw new Error(`No sidebar contract for ${role}`);
  }
}

const isPersonal = ({ role, route }) => role === "PATIENT" || route === "/app/personal";

/** The account menu behind the name: the links of the visible account section, before logout. */
export function accountMenuExpectation({ role, route }) {
  const personal = isPersonal({ role, route });
  const links = personal
    ? [["/app/personal/profile", "ข้อมูลของฉัน"], settings, ...(role === "PATIENT_ADMIN" ? [] : [support])]
    : role === "ADMIN" ? [] : role === "PATIENT_ADMIN" ? [settings] : workAccount;
  return links.map(([href, label]) => ({ href, label, current: href === route ? "page" : null }));
}

/** The action button above the list, or `null` for an actor that may not create an appointment. */
export function sidebarActionExpectation({ role, route }, collapsed) {
  if (isPersonal({ role, route }) || !["OWNER", "NETWORK_OWNER", "MEMBER", "PATIENT_MEMBER"].includes(role)) return null;
  const label = "นัดหมายใหม่";
  return {
    href: "/app/appointments/new", name: label, label: collapsed ? null : label, tooltip: collapsed ? label : null,
    current: route === "/app/appointments/new" ? "page" : null,
  };
}

/** Pages whose current menu is not their own path. */
const sidebarMenuByRoute = { "/app/appointments/new": "/app/appointments", "/app/patients/[rel]": "/app/patients/assigned" };

const activeTabsByRoute = {
  "/app": "/app", "/app/personal": "/app/personal", "/app/personal/health": "/app/personal/health",
  "/app/personal/appointments": "/app/personal/appointments", "/app/personal/care": "/app/personal/care",
  "/app/more": "/app/more", "/app/patients/assigned": "/app/patients/assigned", "/app/patients/[rel]": "/app/patients/assigned",
  "/app/appointments": "/app/appointments", "/app/services": "/app/services", "/app/patients": "/app/patients",
  "/app/admin/hospitals": "/app/admin/hospitals",
};

export function sidebarDestinationExpectation({ role, route }, collapsed) {
  const personal = isPersonal({ role, route });
  const groups = sidebarGroups(role, personal);
  const active = sidebarMenuByRoute[route] ?? route;
  const workspaceSwitch = ["PATIENT_ADMIN", "PATIENT_MEMBER", "PATIENT_OSM"].includes(role)
    ? [["/app/personal", "ส่วนตัว", "พื้นที่ส่วนตัว", personal], ["/app", "งาน", "พื้นที่งาน", !personal]].map(
      ([href, label, name, current]) => ({
        href, text: collapsed ? "" : label, name: collapsed ? name : null, current: current ? "location" : null,
      }),
    ) : [];
  return {
    sections: groups.flatMap(([section]) => section === null ? [] : [section]),
    links: groups.flatMap(([section, ...links]) => links.map(([href, label, pending]) => ({
      href, section, label: collapsed ? null : label, tooltip: collapsed ? label : null,
      name: pending ? `${label}${collapsed ? " · " : " "}${pending}` : label,
      // Every pending item of the fixture holds one request.
      current: active === href ? "page" : null, count: pending ? "1" : null,
    }))),
    workspaceSwitch,
  };
}

export function bottomTabExpectation({ role, route }) {
  if (navigationExpectation(role, route).tab === "hidden") return [];
  const personal = isPersonal({ role, route });
  const multi = ["PATIENT_ADMIN", "PATIENT_MEMBER", "PATIENT_OSM"].includes(role);
  const more = multi ? `/app/more?workspace=${personal ? "personal" : "work"}` : "/app/more";
  const governance = ["ADMIN", "PATIENT_ADMIN"].includes(role) && !personal;
  const workMoreName = governance ? "เปิดเมนูเพิ่มเติม · งานรอดำเนินการในเมนูเพิ่มเติม 1 รายการ" : "เปิดเมนูเพิ่มเติม";
  const osm = ["OSM", "PATIENT_OSM"].includes(role);
  const tabs = personal
    ? personalPrimary.slice(1).map(([href, label]) => [href === "/app/more" ? more : href, label, label])
    : [
      ["/app", "หน้าแรก", "หน้าหลักงาน"],
      ...(governance ? [
        [hospitals[0], "รพ.", "การกำกับดูแลโรงพยาบาล"],
        [systemReporting[0], "รายงาน", systemReporting[1]],
        [onboarding[0], "คำขอ", `คำขอขึ้นทะเบียนโรงพยาบาล · ${onboardingPending}`],
      ] : role === "RESTRICTED_MEMBER" ? [] : [
        [role === "OSM" ? osmAppointment[0] : appointment[0], "นัดหมาย", role === "OSM" ? `${appointment[1]} · ${osmPending}` : appointment[1]],
        osm ? [assigned[0], "ผู้ป่วย", assigned[1]] : [patients[0], "ผู้ป่วย", patients[1]],
        [services[0], services[1], "จัดบริการผู้ป่วย"],
      ]),
      [more, "เพิ่มเติม", workMoreName],
    ];
  return tabs.map(([href, label, name]) => ({ href, label, name, current: href === activeTabsByRoute[route] ? "page" : null }));
}
