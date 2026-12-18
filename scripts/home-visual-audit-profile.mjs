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

// Fixture destinations reviewed in the VI.9 Home evidence. The grouped lists describe desktop Work tools.
const care = "ดูแลผู้ป่วย";
const reports = "รายงานและข้อมูล";
const administration = "บริหารโรงพยาบาล";
const workTools = {
  appointments: ["/app/appointments", "รายการนัดหมาย", care],
  patients: ["/app/patients", "รายชื่อผู้ป่วย", care],
  services: ["/app/services", "จัดบริการ", care],
  create: ["/app/appointments/new", "นัดหมายใหม่", care],
  import: ["/app/patients/provision", "นำเข้าผู้ป่วย", "นำเข้าผู้ป่วย"],
  reporting: ["/app/hospitals/reporting", "รายงานโรงพยาบาล", reports],
  content: ["/app/hospitals/content", "ข่าวสารและความรู้", reports],
  contacts: ["/app/hospitals/contacts", "ติดต่อโรงพยาบาล", reports],
  users: ["/app/users", "ผู้ใช้และสิทธิ์", administration],
  knowledge: ["/app/hospitals/knowledge", "เผยแพร่ข่าวสาร", administration],
  settings: ["/app/hospitals/settings", "ตั้งค่าโรงพยาบาล", administration],
  network: ["/app/hospitals/network", "จัดการลูกข่าย", administration],
  networkReporting: ["/app/hospitals/reporting?scope=network", "รายงานลูกข่าย", "อื่น ๆ"],
  onboarding: ["/app/admin/hospital-onboarding", "คำขอขึ้นทะเบียน รพ.", "คำขอรอตรวจ"],
  hospitals: ["/app/admin/hospitals", "โรงพยาบาลทั้งหมด", "กำกับดูแล"],
  legal: ["/app/admin/legal", "จัดการข้อกำหนดและนโยบาย", "กำกับดูแล"],
  systemReporting: ["/app/admin/reporting", "รายงานระบบ", "กำกับดูแล"],
  more: ["/app/more", "ทั้งหมด", null],
};

const osmTools = ["appointments", "services"];
const governanceTools = ["onboarding", "hospitals", "systemReporting", "legal"];
const memberMobile = ["appointments", "patients", "reporting", "services", "create", "content", "contacts"];
const memberDesktop = ["appointments", "patients", "services", "create", "reporting", "content", "contacts"];
const ownerMobile = ["appointments", "patients", "reporting", "users", "knowledge", "services", "create", "more"];
const ownerDesktop = ["appointments", "patients", "services", "create", "import", "reporting", "content", "contacts", "users", "knowledge", "settings"];

const workByRole = {
  OSM: ["[hid]", osmTools, osmTools],
  MEMBER: ["[hid]", memberMobile, memberDesktop],
  OWNER: ["[hid]", ownerMobile, ownerDesktop],
  NETWORK_OWNER: ["[network-hid]", ownerMobile, [...ownerDesktop, "network", "networkReporting"]],
  ADMIN: [null, governanceTools, governanceTools],
  PATIENT_ADMIN: [null, governanceTools, governanceTools],
  PATIENT_MEMBER: ["[long-hid]", memberMobile, memberDesktop],
  PATIENT_OSM: ["[long-hid]", osmTools, osmTools],
  RESTRICTED_MEMBER: [null, [], []],
};

const personalRelationship = {
  PATIENT: "[rel]", PATIENT_ADMIN: "[patient_admin-rel]", PATIENT_MEMBER: "[patient_member-rel]", PATIENT_OSM: "[patient_osm-rel]",
};

export function homeShortcutExpectation({ role, route, viewport }) {
  if (route === "/app/personal" && Object.hasOwn(personalRelationship, role)) {
    const hospital = personalRelationship[role];
    return [
      [`/app/personal/appointments?subject=me&tab=history&hospital=${hospital}`, "ประวัติการนัดหมาย", null],
      ...(role === "PATIENT_ADMIN" ? [] : [["/app/family", "ครอบครัวของฉัน", null]]),
      ["/app/personal/medications", "ยา", null],
      ["/app/personal/wellness", "Food & Fitness", null],
      [`/app/personal?hospital=${hospital}#personal-hospital-contact`, "ติดต่อเรา", null],
    ];
  }
  if (route !== "/app" || !Object.hasOwn(workByRole, role)) throw new Error(`No Home shortcut contract for ${role} ${route}`);
  const [hospital, mobile, desktop] = workByRole[role];
  const phone = Number(viewport) < 1024;
  return (phone ? mobile : desktop).map((key) => {
    const [href, label, group] = workTools[key];
    const scopedHref = hospital && !["more", "networkReporting"].includes(key) ? `${href}?hospitalId=${hospital}` : href;
    return [scopedHref, label, phone ? null : group];
  });
}
