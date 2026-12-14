import { click, explain, link } from "./staff.mjs";

const menu = { ...link("รายการนัดหมาย"), scope: "mobileNavigation" };
const list = { path: "/app/appointments", visible: { role: "text", name: "สมชาย ตรวจหน้าจอ" } };
const schedule = { path: "/app/patients/[rel]/appointments/[aid]", visible: { role: "text", name: "วันและเวลานัดหมาย" } };
const assignment = { ...schedule, visible: { role: "text", name: "อสม. ตอนสร้างนัด" } };

export default {
  id: "hospital-staff-appointment-list", title: "การตรวจสอบนัดหมายและผู้รับผิดชอบ",
  role: "MEMBER", category: "นัดหมาย", devices: ["desktop", "mobile"], fixture: "staff-appointment",
  purpose: "ตรวจวันเวลาและผู้รับผิดชอบก่อนประสานงาน",
  prerequisite: "มีนัดติดตามผลของโรงพยาบาลที่มอบหมายให้ อสม. แล้ว",
  caution: "ชื่อ อสม. ตอนสร้างนัดไม่ยืนยันการตอบรับงาน",
  outcome: "เปิดรายละเอียดนัดและตรวจสอบข้อมูลผู้รับผิดชอบแล้ว",
  initial: { path: "/app", visible: menu }, warmup: [list, schedule], completion: assignment,
  steps: [
    click(menu, "เปิดรายการนัดหมาย", "เลือกเมนูรายการนัดหมายเพื่อดูนัดของโรงพยาบาล", list),
    click(list.visible, "เลือกนัดของผู้ป่วย", "ตรวจชื่อผู้ป่วย ประเภทนัด และสถานะ แล้วเลือกนัดที่ต้องการดู", schedule),
    explain(schedule, "ตรวจวันและเวลานัดหมาย", "ตรวจสอบวันและเวลาให้ตรงกับนัดที่ต้องการประสานงาน"),
    explain(assignment, "แยกผู้รับผิดชอบจากข้อมูลเดิม", "ตรวจผู้รับผิดชอบปัจจุบันด้วย ชื่อ อสม. ตอนสร้างนัดไม่ได้ยืนยันการตอบรับงาน"),
  ],
};
