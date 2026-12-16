import { measurements, progressNote } from "../fixtures.mjs";
import { click, explain, link } from "./staff.mjs";
import { navigation } from "./staff-round.mjs";

const third = { ...navigation.completion, path: "/app/patients/[rel]/programs/[pid]/rounds/3" };
const start = { ...link("บันทึกการติดตามผลของครั้งนี้"), scope: "followupSummary" };
const date = { role: "label", name: "วันที่ติดตาม" };
const form = { path: "/app/patients/[rel]/programs/[pid]/followups/new", visible: date };
const confirmed = { ...third, visible: link("ดูแบบบันทึกการติดตามผล") };
const save = { role: "button", name: "บันทึกการติดตามผล" };
const proceed = { role: "button", scope: "dialog", name: "บันทึกต่อ" };

function fill(name, value, heading, description, role = "label") {
  const target = { role, name };
  return { action: "fill", target, value, heading, description, expected: { ...form, visible: target, value } };
}

const follow = {
  ...navigation, id: "hospital-staff-program-followup", fixture: "staff-follow",
  title: "การบันทึกผลติดตามครั้งแรกและใช้แผนเดิม",
  purpose: "บันทึกความคืบหน้าตามแผนในบริการครั้งที่สาม",
  prerequisite: "มีแผนแรกและเปิดบริการครั้งที่สามซึ่งยังไม่ได้บันทึกผลติดตาม",
  outcome: "ระบบแสดงผลติดตามในครั้งบริการที่สามโดยยังใช้แผนเดิม",
  caution: "ตัวเลขและคำตอบเป็นตัวอย่างสมมติ ให้กรอกตามข้อมูลจริงและข้อตกลงกับผู้ป่วย",
  warmup: [navigation.warmup[0], third], completion: confirmed,
  steps: [
    navigation.steps[0],
    click(link("เริ่มครั้งที่ 3 สำหรับสมชาย ตรวจหน้าจอ"), "เปิดบริการครั้งที่สาม",
      "ตรวจชื่อผู้ป่วยแล้วเลือกเริ่มครั้งที่ 3 ซึ่งเป็นการติดตามครั้งแรก", third),
    click(start, "เปิดแบบติดตาม", "เลือกบันทึกการติดตามผลของครั้งนี้ในส่วนการติดตาม", form),
    { ...explain(form, "ตรวจวันที่ติดตาม", "ตรวจวันที่และแผนที่ใช้ ตัวอย่างนี้ติดตามโดยไม่ผูกกับนัด"), capture: "followupDate" },
    ...Object.entries(measurements).map(([field, [name, value]]) => fill(
      field === "bloodSugar" ? "น้ำตาลในเลือด / DTX (DTX / mg%)"
        : field === "heightCm" ? "ส่วนสูง (cm)เติมค่าล่าสุดให้แล้ว แก้ไขได้หากวัดใหม่" : name,
      value, "กรอก" + name, "ใช้ค่าที่วัดได้ ตัวเลข " + value + " เป็นข้อมูลสมมติเพื่อสาธิตเท่านั้น")),
    click({ role: "text", name: "ทำตามแผนได้" }, "ระบุผลตามที่ผู้ป่วยแจ้ง",
      "ตัวอย่างนี้ผู้ป่วยแจ้งว่าทำตามแผนได้", form),
    fill("เกิดอะไรขึ้นบ้าง?", progressNote, "บันทึกสิ่งที่เกิดขึ้น", "สรุปสิ่งที่ผู้ป่วยเล่า ตัวอย่างนี้เป็นข้อมูลสมมติ", "textbox"),
    { action: "select", target: { role: "combobox", name: "สถานะความคืบหน้า" }, value: "DONE",
      heading: "ระบุความคืบหน้า", description: "เลือกทำได้ตามแผนสำหรับกิจกรรมตัวอย่าง", expected: form },
    fill("จำนวนวันที่ทำได้ (0–7 วัน)นับในช่วง 7 วันก่อนวันที่ติดตาม เทียบกับเป้าหมาย 4 วัน/สัปดาห์",
      "4", "ระบุจำนวนวันที่ทำได้", "นับในช่วงเจ็ดวันก่อนวันที่ติดตาม ตัวอย่างนี้ทำได้สี่วัน"),
    click({ role: "text", name: "ไม่ปรับแผน" }, "ตรวจการตัดสินใจ", "ตัวอย่างนี้ตกลงใช้แผนเดิม จึงเลือกไม่ปรับแผน", form),
    click({ role: "text", name: "ไม่มีอุปสรรค" }, "ระบุอุปสรรค", "ตัวอย่างนี้ผู้ป่วยแจ้งว่าไม่มีอุปสรรค", { ...form, visible: save }),
    click(save, "เปิดหน้าตรวจทาน", "เลือกบันทึกการติดตามผลเพื่อตรวจข้อมูลก่อนยืนยัน", { ...form, visible: proceed }),
    click(proceed, "ยืนยันข้อมูล", "ตรวจทานผลติดตามและคำตอบเรื่องแผนให้ถูกต้อง แล้วเลือกบันทึกต่อ", confirmed),
    explain(confirmed, "บันทึกการติดตามแล้ว", "เปิดดูแบบบันทึกการติดตามผลจากสรุปครั้งนี้ได้"),
  ],
};

export default follow;
