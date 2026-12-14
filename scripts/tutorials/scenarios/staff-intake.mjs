import { patient, click, explain, heading, link } from "./staff.mjs";

const name = "มาลี ตัวอย่าง";
const target = heading(name);
const detail = { ...patient.completion, visible: target };
const open = { role: "button", name: "เปิดโปรแกรม" };
const started = { ...detail, visible: link("เริ่มการจัดบริการครั้งที่ 1 สำหรับ" + name) };

export const program = {
  ...patient, id: "hospital-staff-program-open", fixture: "staff-open",
  title: "การเปิดโปรแกรมดูแลผู้ป่วย", category: "โปรแกรม",
  initial: { ...patient.initial, visible: target }, warmup: [detail], completion: started,
  purpose: "เริ่มโปรแกรมและตรวจสอบครั้งบริการแรก",
  prerequisite: "เปิดรายชื่อผู้ป่วยของโรงพยาบาลที่มีข้อมูลตั้งต้นและยังไม่มีโปรแกรม",
  outcome: "ระบบเปิดโปรแกรมพร้อมครั้งบริการแรก",
  steps: [
    click(target, "ตรวจสอบผู้ป่วย", "ตรวจสอบชื่อและ HN แล้วเลือกผู้ป่วยที่ต้องการเปิดโปรแกรม", detail),
    click(link("ประวัติ"), "ตรวจสอบประวัติ", "เลือกประวัติเพื่อตรวจว่ามีข้อมูลตั้งต้นแล้ว", { ...detail, visible: link("ดูข้อมูลตั้งต้น") }),
    click(link("ภาพรวม"), "กลับหน้าภาพรวม", "เลือกภาพรวมเพื่อดูขั้นตอนถัดไปของผู้ป่วย", { ...detail, visible: open }),
    click(open, "เริ่มโปรแกรม", "ตรวจสอบผู้ป่วยให้ถูกต้อง แล้วเลือกเปิดโปรแกรม", started),
    explain(started, "เปิดโปรแกรมแล้ว", "ระบบเปิดบริการครั้งที่ 1 ให้อัตโนมัติ เลือกเริ่มครั้งที่ 1 เมื่อพร้อมให้บริการ"),
  ],
};
