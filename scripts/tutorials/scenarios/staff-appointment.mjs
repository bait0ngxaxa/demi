import { click, explain, link, patient, detail } from "./staff.mjs";

const menu = { ...link("รายการนัดหมาย"), scope: "mobileNavigation" };
const list = { path: "/app/appointments", visible: { role: "text", name: "สมชาย ตรวจหน้าจอ" } };
const schedule = { path: "/app/patients/[rel]/appointments/[aid]", visible: { role: "text", name: "วันและเวลานัดหมาย" } };
const assignment = { ...schedule, visible: { role: "text", name: "อสม. ตอนสร้างนัด" } };

const appointments = {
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

export default appointments;

const path = detail.path + "/appointments";
const history = { path, visible: link("สร้างนัดหมาย") };
const time = { role: "label", name: "วันและเวลานัดหมายกรุณาเลือกวันและเวลาในเขตเวลาไทย" };
const create = { path: path + "/new", visible: time };
const edit = { path: schedule.path + "/edit", visible: time };
const assignee = { role: "text", name: "อสม. ผู้ดูแล · สมใจ อสม." };
const created = { ...schedule, path: path + "/[created]" };
const review = { role: "heading", name: "ตรวจสอบก่อนบันทึก" };

function setTime(form) {
  return { action: "schedule", capture: "schedule", target: time, heading: "กำหนดวันและเวลานัด",
    description: "เลือกวันและเวลาตามเวลาไทย ตัวอย่างนี้นัดอีกหนึ่งสัปดาห์ เวลา 10.30 น.", expected: form };
}

export const book = {
  ...appointments, id: "hospital-staff-appointment-create", fixture: "staff-book",
  title: "การสร้างนัดติดตามและมอบหมายให้ อสม. ผู้ดูแล",
  purpose: "สร้างนัดติดตามอีกหนึ่งนัดโดยระบุ อสม. ที่ดูแลผู้ป่วย",
  prerequisite: "เปิดรายชื่อผู้ป่วยที่มี อสม. ผู้ดูแลในโรงพยาบาล",
  caution: "ตรวจสอบนัดเดิมเพื่อป้องกันการนัดซ้ำ การมอบหมายยังไม่ใช่การตอบรับงาน",
  outcome: "เปิดรายละเอียดนัดใหม่ที่บันทึกไว้",
  initial: patient.initial, warmup: [...patient.warmup, history, create], completion: created,
  steps: [
    ...patient.steps,
    click(link("ประวัติ"), "ดูประวัติผู้ป่วย", "เลือกประวัติเพื่อเปิดรายการนัดของผู้ป่วย", { ...detail, visible: link("ดูนัดหมาย") }),
    click(link("ดูนัดหมาย"), "ตรวจสอบนัดเดิม", "เลือกดูนัดหมายและตรวจว่ามีนัดที่ต้องการแล้วหรือไม่", history),
    click(history.visible, "สร้างนัดใหม่", "หากต้องการนัดเพิ่มเติม ให้เลือกสร้างนัดหมาย", create),
    setTime(create),
    { action: "select", target: { role: "combobox", name: "ประเภทนัดหมาย ใช้เพื่อจัดประเภทและแสดงผลเท่านั้น ยังไม่มีพฤติกรรมอัตโนมัติตามประเภท" },
      heading: "เลือกประเภทนัดหมาย", description: "เลือกติดตามสำหรับนัดตัวอย่างนี้", value: "FOLLOW_UP",
      expected: { ...create, visible: assignee } },
    click(assignee, "เลือกผู้รับผิดชอบ", "เลือก อสม. ผู้ดูแล และตรวจชื่อให้ตรงกับผู้รับผิดชอบนัดนี้", { ...create, visible: review }),
    click({ role: "button", name: "บันทึกนัดหมาย" }, "ตรวจสอบก่อนบันทึก", "ตรวจวันเวลา ประเภท และผู้รับผิดชอบ แล้วเลือกบันทึกนัดหมาย", created),
    explain(created, "ตรวจสอบนัดใหม่", "ตรวจสอบกำหนดการและผู้รับผิดชอบในรายละเอียดนัดหมาย"),
  ],
};

export const reschedule = {
  ...appointments, id: "hospital-staff-appointment-manage", fixture: "staff-reschedule",
  title: "การเลื่อนวันและเวลานัดหมาย", purpose: "เปลี่ยนเวลาของนัดเดิมโดยคงผู้รับผิดชอบไว้",
  outcome: "รายละเอียดนัดเดิมแสดงกำหนดการใหม่", completion: schedule,
  warmup: [...appointments.warmup, edit],
  steps: [
    ...appointments.steps.slice(0, 2),
    click(link("เลื่อนนัดหมาย"), "เปิดนัดที่ต้องการเลื่อน", "ตรวจวันเวลาเดิมแล้วเลือกเลื่อนนัดหมาย", edit),
    setTime(edit),
    click({ role: "button", name: "บันทึกการเลื่อนนัดหมาย" }, "ตรวจสอบกำหนดการใหม่",
      "ตรวจวันเวลาและผู้รับผิดชอบก่อนเลือกบันทึกการเลื่อนนัดหมาย", schedule),
    explain(schedule, "ตรวจวันและเวลาหลังเลื่อน", "ตรวจสอบเวลาใหม่ในนัดเดิม การเลื่อนนัดไม่ใช่การบันทึกผลติดตาม"),
  ],
};

const pending = { path: "/app/patients/service-requests", visible: { role: "button", name: "ยืนยันนัด" } };
const visit = { role: "label", scope: "dialog", name: "วันและเวลานัด (เวลาไทย)" };
const submit = { role: "button", scope: "dialog", name: "ยืนยันนัดและสร้างนัดหมาย" };
const open = link("เปิดนัดหมายที่ยืนยันแล้ว");
export const request = {
  ...appointments, id: "hospital-staff-service-request-process", fixture: "staff-request",
  title: "การยืนยันคำขอบริการเป็นนัดหมาย", purpose: "ยืนยันนัดจากคำขอคัดกรองที่รอตรวจสอบ",
  prerequisite: "เปิดหน้าคำขอบริการผู้ป่วยในโรงพยาบาล มีคำขอที่รอตรวจสอบ",
  caution: "การยืนยันนัดยังไม่ใช่การให้บริการเสร็จ การเลือก อสม. เฉพาะนัดไม่เปลี่ยนผู้ดูแลประจำ",
  outcome: "เปิดนัดหมายที่สร้างจากคำขอได้",
  initial: pending, warmup: [], completion: created,
  steps: [
    click(pending.visible, "ตรวจคำขอที่รอพิจารณา", "ตรวจผู้ป่วยและบริการที่ขอ แล้วเลือกยืนยันนัดเพื่อเปิดรายละเอียด", { ...pending, visible: visit }),
    { ...setTime({ ...pending, visible: submit }), target: visit },
    click(submit, "ยืนยันผู้รับผิดชอบและวันเวลา", "ตัวอย่างนี้ใช้ อสม. ผู้ดูแลปัจจุบัน ตรวจข้อมูลแล้วเลือกยืนยันนัดและสร้างนัดหมาย",
      { ...pending, visible: open }),
    click(open, "เปิดนัดที่ยืนยันแล้ว", "ตรวจสอบรายละเอียดนัดที่สร้างจากคำขอนี้", created),
    explain(created, "สร้างนัดหมายแล้ว", "การยืนยันนัดยังไม่ใช่การให้บริการเสร็จ ให้ตรวจวันเวลานัดกับผู้รับผิดชอบ"),
  ],
};

const cancel = { role: "button", name: "ยกเลิกนัดหมาย" };
const confirm = { ...cancel, scope: "dialog" };
const cancelled = { ...schedule, visible: { role: "text", name: "ยกเลิกแล้ว" } };
export const cancellation = {
  ...appointments, id: "hospital-staff-appointment-cancel", fixture: "staff-cancel",
  title: "การยกเลิกนัดหมายเดิม", purpose: "ยกเลิกนัดที่ไม่ต้องให้บริการตามกำหนดแล้ว",
  caution: "ตรวจสอบกับผู้เกี่ยวข้องก่อนยืนยัน หากต้องการเปลี่ยนวันเวลาให้ใช้เลื่อนนัดหมาย",
  outcome: "นัดหมายเดิมแสดงสถานะยกเลิกแล้ว", completion: cancelled,
  steps: [
    ...appointments.steps.slice(0, 2),
    click(cancel, "ตรวจนัดที่จะยกเลิก", "ตรวจชื่อผู้ป่วย วันเวลาและผู้รับผิดชอบ แล้วเลือกยกเลิกนัดหมาย", { ...schedule, visible: confirm }),
    click(confirm, "ยืนยันการยกเลิก", "ตรวจสอบว่าเป็นนัดที่ต้องการยกเลิกจริง แล้วเลือกยกเลิกนัดหมายในหน้าต่างยืนยัน", cancelled),
    explain(cancelled, "ตรวจสถานะนัด", "นัดหมายเดิมแสดงว่ายกเลิกแล้ว ไม่มีการสร้างนัดใหม่"),
  ],
};
