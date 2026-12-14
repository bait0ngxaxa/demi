const menu = { role: "link", name: "รายชื่อผู้ป่วย", scope: "mobileNavigation" };
const field = { role: "label", name: "ชื่อผู้ป่วย" };
const patient = { role: "heading", name: "สมชาย ตรวจหน้าจอ" };
const directory = { path: "/app/patients", visible: field };
const detail = { path: "/app/patients/[rel]", visible: patient };
const term = "สมชาย";

const scenario = {
  id: "hospital-staff-patient-search",
  title: "การค้นหาและเปิดข้อมูลผู้ป่วยสำหรับเจ้าหน้าที่โรงพยาบาล",
  role: "MEMBER",
  category: "รายชื่อผู้ป่วย",
  fixture: "hospital-directory",
  purpose: "ค้นหาผู้ป่วยด้วยชื่อและเปิดข้อมูลของคนที่ต้องการ",
  prerequisite: "เข้าสู่พื้นที่ทำงานของโรงพยาบาลที่คุณมีสิทธิ์ดูแลผู้ป่วย",
  outcome: "หน้ารายละเอียดแสดงชื่อผู้ป่วยที่เลือก",
  caution: "หากชื่อซ้ำ ให้ตรวจสอบเลขประจำตัวผู้ป่วยของโรงพยาบาลก่อนเปิดข้อมูล",
  devices: ["desktop", "mobile"],
  initial: { path: "/app", visible: menu },
  warmup: [directory, detail],
  completion: detail,
  steps: [
    {
      action: "click", target: menu, heading: "เปิดรายชื่อผู้ป่วย",
      description: "เลือก “รายชื่อผู้ป่วย” บนคอมพิวเตอร์ หรือ “ผู้ป่วย” ที่แถบล่างบนมือถือ",
      expected: directory,
    },
    {
      action: "fill", target: field, heading: "ค้นหาด้วยชื่อ",
      description: "พิมพ์ชื่อหรือนามสกุลในช่อง “ชื่อผู้ป่วย” ตัวอย่างนี้ใช้ชื่อ “สมชาย”",
      value: term, expected: { ...directory, value: term },
    },
    {
      action: "click", target: { role: "button", name: "ค้นหา" }, heading: "แสดงผลการค้นหา",
      description: "เลือก “ค้นหา” เพื่อดูรายชื่อที่ตรงกับคำค้น",
      expected: { ...directory, visible: patient, search: term },
    },
    {
      action: "click", target: patient, heading: "เลือกผู้ป่วย",
      description: "ตรวจสอบชื่อ นามสกุล และ HN ของโรงพยาบาล แล้วเลือกชื่อผู้ป่วย",
      expected: detail,
    },
    {
      action: "instruction", target: patient, heading: "เปิดข้อมูลผู้ป่วยแล้ว",
      description: "ตรวจสอบชื่อที่ด้านบนของหน้ารายละเอียดอีกครั้งก่อนใช้งานต่อ",
      cursor: false, expected: detail,
    },
  ],
};
export default scenario;
