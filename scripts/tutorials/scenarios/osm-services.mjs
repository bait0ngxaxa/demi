const menu = { role: "link", name: "จัดบริการ", mobile: "จัดบริการผู้ป่วย" };
const patient = { role: "heading", name: "สมชาย ตรวจหน้าจอ" };
const open = { role: "link", name: "เริ่มครั้งที่ 1 สำหรับสมชาย ตรวจหน้าจอ" };
const next = { role: "heading", name: "ข้อมูลทั่วไปและสัญญาณชีพ" };
const list = { path: "/app/services", visible: patient };
const round = { path: "/app/patients/[rel]/programs/[pid]/rounds/1", visible: next };

const scenario = {
  id: "osm-services",
  title: "การเข้าเมนูจัดบริการและเลือกผู้ป่วยสำหรับ อสม.",
  role: "OSM",
  devices: ["desktop", "mobile"],
  category: "จัดบริการ",
  fixture: "assigned-round",
  purpose: "เปิดหน้าบริการครั้งแรกของผู้ป่วยที่รับผิดชอบ",
  prerequisite: "เข้าสู่พื้นที่ทำงานของ อสม. และมีผู้ป่วยที่พร้อมรับบริการครั้งแรก",
  outcome: "เห็นหัวข้อข้อมูลทั่วไปและสัญญาณชีพของผู้ป่วยที่เลือก",
  caution: "ตรวจสอบชื่อผู้ป่วยทุกครั้งก่อนบันทึกข้อมูล",
  initial: { path: "/app", visible: menu },
  warmup: [list, round],
  completion: round,
  steps: [
    {
      action: "click",
      target: menu,
      heading: "เปิดเมนูจัดบริการ",
      description: "จากพื้นที่ทำงานของ อสม. เลือก “จัดบริการ” เพื่อดูรายชื่อผู้ป่วยที่ดูแล",
      expected: list,
    },
    {
      action: "scroll",
      target: patient,
      heading: "ตรวจสอบชื่อผู้ป่วย",
      description: "เลื่อนดูรายชื่อ แล้วตรวจสอบชื่อและนามสกุลให้ตรงกับผู้ป่วยที่จะให้บริการ",
      expected: { ...list, visible: open },
      cursor: false,
    },
    {
      action: "click",
      target: open,
      heading: "เปิดบริการครั้งที่ 1",
      description: "เลือก “เริ่มครั้งที่ 1” สำหรับผู้ป่วยที่ตรวจสอบแล้ว",
      expected: round,
    },
    {
      action: "instruction",
      target: next,
      heading: "เปิดหน้าบริการเรียบร้อยแล้ว",
      description: "ขั้นต่อไป ให้ตรวจสอบข้อมูลทั่วไปและสัญญาณชีพของผู้ป่วยก่อนบันทึก",
      expected: round,
      cursor: false,
    },
  ],
};
export default scenario;
