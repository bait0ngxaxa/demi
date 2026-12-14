const menu = { role: "link", name: "ยา", scope: "main" };
const item = { role: "heading", name: "ยาลดความดัน" };
const open = { role: "link", name: "ดูรายละเอียด ยาลดความดัน" };
const times = { role: "heading", name: "เวลาที่ต้องการแจ้งเตือน" };
const list = { path: "/app/personal/medications", visible: item };
const detail = { ...list, visible: times };

const scenario = {
  id: "patient-medications",
  title: "การดูรายการยาประจำตัวของผู้ป่วย",
  role: "PATIENT",
  category: "สุขภาพส่วนตัว",
  fixture: "personal-medication",
  purpose: "ดูชื่อยา ข้อความประกอบ และเวลาที่บันทึกไว้ในรายการของคุณ",
  prerequisite: "เข้าสู่พื้นที่ส่วนตัวและมีรายการยาที่กำลังติดตาม",
  outcome: "เห็นรายละเอียดและเวลาที่บันทึกไว้สำหรับยาที่เลือก",
  caution: "เวลาที่แสดงเป็นเวลาที่บันทึกไว้สำหรับการแจ้งเตือน",
  devices: ["desktop", "mobile"],
  initial: { path: "/app/personal", visible: menu },
  warmup: [list],
  completion: detail,
  steps: [
    {
      action: "click", target: menu, heading: "เปิดรายการยาของฉัน",
      description: "ในพื้นที่ส่วนตัว เลือก “ยา” จากเมนูด่วนเพื่อดูรายการของคุณ",
      expected: list,
    },
    {
      action: "scroll", target: { role: "heading", name: "กำลังติดตาม" }, heading: "ตรวจสอบชื่อยา",
      description: "ดูชื่อยาในหัวข้อ “กำลังติดตาม” ตัวอย่างนี้เลือก “ยาลดความดัน”",
      cursor: false, expected: { ...list, visible: open },
    },
    {
      action: "click", target: open, heading: "เปิดรายละเอียด",
      description: "เลือก “ดูรายละเอียด” ของยาที่ต้องการ เพื่อดูข้อความที่คุณบันทึกไว้",
      expected: { ...list, visible: { role: "text", name: "ข้อความประกอบที่คุณบันทึก" } },
    },
    {
      action: "instruction", target: times, heading: "ดูเวลาแจ้งเตือนได้แล้ว",
      description: "ดูเวลาที่บันทึกไว้ในหัวข้อ “เวลาที่ต้องการแจ้งเตือน” โดยไม่ต้องแก้ไขรายการ",
      cursor: false, expected: detail,
    },
  ],
};
export default scenario;
