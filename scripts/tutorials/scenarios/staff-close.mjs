import { navigation } from "./staff-round.mjs";
import { click, explain, link } from "./staff.mjs";

const round = navigation.completion;
const resume = link("ทำต่อครั้งที่ 1 สำหรับสมชาย ตรวจหน้าจอ");
const summary = { role: "text", name: "สรุปและจบบริการครั้งที่ 1", scope: "timeline" };
const finish = { role: "button", name: "จบบริการครั้งที่ 1" };
const confirm = { ...finish, scope: "dialog" };
// Finishing goes back to the list the round was opened from.
const second = link("เริ่มครั้งที่ 2 สำหรับสมชาย ตรวจหน้าจอ");
const list = { path: "/app/services", visible: second };
const next = { path: "/app/patients/[rel]/programs/[pid]/rounds/2",
  visible: { role: "heading", name: "ครั้งที่ 2 · ทำแผนสุขภาพ เป้าหมายเล็กๆที่ตั้งไว้" } };

const scenario = {
  ...navigation, id: "hospital-staff-round-complete", fixture: "staff-closing",
  title: "การจบบริการครั้งแรกและตรวจสอบครั้งถัดไป",
  purpose: "ตรวจรายการค้างก่อนจบบริการและดูครั้งที่ระบบเปิดให้",
  prerequisite: "โปรแกรมยังเปิดอยู่และมีกิจกรรมที่ทำแล้วอย่างน้อยหนึ่งรายการในครั้งแรก",
  caution: "หลังจบจะแก้ไขกิจกรรมในแผนครั้งนี้ไม่ได้ โปรดตรวจสอบก่อนยืนยัน",
  outcome: "ครั้งแรกจบแล้วและระบบเปิดครั้งที่สองพร้อมแผนกิจกรรม",
  completion: next,
  steps: [
    navigation.steps[0],
    click(resume, "ทำต่อในครั้งบริการเดิม", "ตรวจสอบชื่อผู้ป่วยและเลือกทำต่อครั้งที่ 1", round),
    { ...click({ role: "text", name: "ขั้นตอนที่ 1/11 · ข้อมูลทั่วไปและสัญญาณชีพ · ยังไม่ได้บันทึก" },
      "เปิดรายการขั้นตอน", "บนมือถือ แตะหัวข้อขั้นตอนเพื่อดูแผนครั้งนี้", { ...round, visible: summary }), mobileOnly: true },
    click(summary, "เปิดสรุปครั้งบริการ", "เลือกสรุปและจบบริการครั้งที่ 1 เพื่อตรวจรายการในแผน", { ...round, visible: finish }),
    click(finish, "ตรวจสอบก่อนจบ", "ตรวจรายการที่ทำแล้วและรายการที่ยังค้าง จากนั้นเลือกจบบริการเพื่อดูสรุปก่อนยืนยัน", { ...round, visible: confirm }),
    click(confirm, "ยืนยันเมื่อพร้อมเท่านั้น", "รายการค้างจะถูกระบุว่ายังไม่ได้ทำเมื่อจบบริการ ตรวจสอบให้ครบก่อนยืนยัน", list),
    explain(list, "กลับมาที่รายการจัดบริการ", "เมื่อจบครั้งบริการ ระบบพากลับมาหน้าที่เปิดเข้าไป และแสดงครั้งถัดไปของผู้ป่วย"),
    click(second, "เปิดครั้งที่สอง", "ตรวจสอบชื่อผู้ป่วยแล้วเลือกเริ่มครั้งที่ 2 เพื่อดูแผนครั้งถัดไป", next),
    explain(next, "ระบบเปิดครั้งที่สองแล้ว", "ตรวจสอบแผนครั้งถัดไปได้ที่นี่ โดยไม่ต้องเปิดครั้งที่สองเอง"),
  ],
};

export default scenario;
