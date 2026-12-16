import search from "./hospital-staff-patient-search.mjs";
import { click, explain, history } from "./staff.mjs";
import { report } from "./staff-outcomes.mjs";

const menu = { role: "link", name: "ผู้ป่วยที่ดูแล", scope: "mobileNavigation" };
const directory = { path: "/app/patients/assigned", visible: search.steps[1].target };
const open = click(menu, "เปิดรายชื่อที่รับผิดชอบ",
  "เลือก “ผู้ป่วยที่ดูแล” บนมือถือให้เลือกแท็บผู้ป่วย รายชื่อนี้แสดงเฉพาะผู้ป่วยที่คุณรับผิดชอบ", directory);

export const workspace = {
  ...search, id: "osm-workspace-navigation", title: "การเปิดรายชื่อผู้ป่วยจากพื้นที่ทำงาน อสม.",
  role: "OSM", fixture: "osm-directory", initial: { path: "/app", visible: menu },
  purpose: "ดูรายชื่อผู้ป่วยที่อยู่ในความรับผิดชอบของคุณ",
  prerequisite: "เข้าสู่พื้นที่ทำงาน อสม. และมีผู้ป่วยที่ได้รับมอบหมาย",
  outcome: "เห็นช่องค้นหาชื่อผู้ป่วยในรายชื่อที่รับผิดชอบ",
  caution: "การรับผิดชอบเฉพาะนัดไม่ได้เพิ่มผู้ป่วยในรายชื่อที่ดูแลประจำ",
  warmup: [directory], completion: directory,
  steps: [open, explain(directory, "ตรวจรายชื่อที่ดูแล", "ค้นหาจากรายชื่อที่ได้รับมอบหมาย หากไม่พบผู้ป่วย ให้ตรวจสอบการมอบหมายกับโรงพยาบาล")],
};

export const assignedSearch = {
  ...search, id: "osm-assigned-patient-search", role: "OSM", fixture: "osm-directory",
  title: "การค้นหาและตรวจสอบชื่อผู้ป่วยที่รับผิดชอบ", prerequisite: workspace.prerequisite,
  initial: directory, warmup: [search.completion],
  steps: search.steps.slice(1).map(step => step.expected.path === "/app/patients"
    ? { ...step, expected: { ...step.expected, path: directory.path } } : step),
};

const assignedList = { ...directory, visible: search.completion.visible };
export const baseline = {
  ...history, id: "osm-patient-baseline", role: "OSM", fixture: "osm-baseline", initial: assignedList,
  prerequisite: "เปิดรายชื่อผู้ป่วยที่คุณดูแลและเลือกผู้ป่วยที่มีข้อมูลสุขภาพตั้งต้นแล้ว",
};
export const progress = {
  ...report, id: "osm-program-report", role: "OSM", fixture: "osm-report", initial: assignedList,
  prerequisite: "เปิดรายชื่อผู้ป่วยที่คุณดูแลและเลือกผู้ป่วยที่มีประวัติการจัดบริการในโปรแกรม",
};
