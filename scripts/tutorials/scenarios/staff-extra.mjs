import { extraTitle } from "../fixtures.mjs";
import { patient, click, explain, link, heading } from "./staff.mjs";

const path = "/app/patients/[rel]/programs/[pid]/rounds";
const add = { role: "button", name: "เพิ่มครั้งบริการ" };
const list = { path, visible: add };
const seventh = { role: "text", name: "ครั้งที่ 7 · บริการเพิ่มเติม" };
const empty = { path: path + "/7", visible: { role: "text", name: "ยังไม่มีรายการ เพิ่มรายการที่จะทำในครั้งนี้" } };
const choice = { role: "combobox", scope: "dialog", name: "รายการ" };
const title = { role: "label", name: "ชื่อรายการ (ไม่เกิน 120 ตัวอักษร)" };
const updated = { path: empty.path, visible: heading(extraTitle) };

const scenario = {
  ...patient, id: "hospital-staff-extra-round-open", fixture: "staff-extra", category: "แผนบริการ",
  title: "การเพิ่มครั้งบริการและกำหนดกิจกรรมในแผน",
  purpose: "เปิดครั้งที่เจ็ดและเพิ่มรายการที่ต้องการทำในครั้งนี้",
  prerequisite: "โปรแกรมยังเปิดอยู่และจบครั้งที่หนึ่งถึงหกแล้ว",
  caution: "เพิ่มได้ถึงครั้งที่สิบสอง การเพิ่มรายการยังไม่ใช่การบันทึกผลกิจกรรม",
  outcome: "มีครั้งบริการเพิ่มเติมพร้อมรายการที่กำหนดเอง",
  warmup: [...patient.warmup, list], completion: updated,
  steps: [
    ...patient.steps,
    click(link("ดูการจัดบริการรายครั้ง"), "ตรวจประวัติการจัดบริการ", "เปิดรายการทั้งหมดและตรวจว่าจบครบทั้งหกครั้งแล้ว", list),
    click(add, "เพิ่มครั้งบริการ", "หากต้องให้บริการต่อ เลือกเพิ่มครั้งบริการเพื่อเปิดครั้งที่เจ็ด", { path, visible: seventh }),
    click(seventh, "เปิดครั้งที่เจ็ด", "เลือกบริการเพิ่มเติมที่เพิ่งเปิดเพื่อตรวจแผนครั้งนี้", empty),
    explain(empty, "เริ่มจากแผนว่าง", "ครั้งเพิ่มเติมยังไม่มีรายการ ให้กำหนดกิจกรรมที่จะทำในครั้งนี้"),
    click({ role: "button", name: "เพิ่มรายการ" }, "เปิดตัวเลือกรายการ", "เลือกเพิ่มรายการเพื่อจัดแผนครั้งบริการ", { ...empty, visible: choice }),
    { action: "select", target: choice, heading: "เลือกรายการเพิ่มเติม",
      description: "เลือกรายการเพิ่มเติมเมื่อต้องการระบุชื่อกิจกรรมเอง", value: "CUSTOM", expected: { ...empty, visible: title } },
    { action: "fill", target: title, heading: "ระบุชื่อกิจกรรม", description: "กรอกชื่อกิจกรรมให้ชัดเจน ตัวอย่างนี้ใช้ชื่อสมมติ",
      value: extraTitle, expected: { ...empty, visible: title, value: extraTitle } },
    click({ role: "button", name: "เพิ่มในแผน" }, "บันทึกแผน", "ตรวจสอบชื่อกิจกรรมแล้วเลือกเพิ่มในแผน", updated),
    explain(updated, "ตรวจสอบกิจกรรมในแผน", "กิจกรรมที่เพิ่มยังไม่ได้ทำ ให้บันทึกผลเมื่อดำเนินการจริง"),
  ],
};

export default scenario;
