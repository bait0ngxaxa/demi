import { habit, reflection } from "../fixtures.mjs";
import { click, explain, heading, link } from "./staff.mjs";
import { navigation } from "./staff-round.mjs";

const save = { role: "button", name: "บันทึกกิจกรรม" };
const first = navigation.completion;
const second = { ...first, path: "/app/patients/[rel]/programs/[pid]/rounds/2" };

function showPlan(round, count, name) {
  return { ...click({ role: "text", name: "ขั้นตอนที่ 1/" + count + " · ข้อมูลทั่วไปและสัญญาณชีพ · ยังไม่ได้บันทึก" },
    "เปิดแผนครั้งนี้", "บนมือถือ แตะหัวข้อขั้นตอนเพื่อดูกิจกรรมตามแผน",
    { ...round, visible: { role: "text", scope: "timeline", name } }), mobileOnly: true };
}

const goal = { role: "label", name: "เป้าหมายของฉันคือ... ตัวอย่าง: ตื่นมาแกว่งแขน 15 นาที · ดื่มกาแฟดำ · ลดเครื่องปรุงรสในอาหาร" };
const date = { role: "label", name: "จะทำให้ได้ถึงวันที่" };
const change = { ...first, visible: { ...heading("การเปลี่ยนแปลงของฉัน"), level: 2 } };
const microMenu = showPlan(first, 10, "เส้นทางสุขภาพ · เป้าหมายพฤติกรรมเล็กๆ");

export const micro = {
  ...navigation, id: "hospital-staff-round-micro-habit", fixture: "staff-habit",
  title: "การบันทึกเป้าหมายพฤติกรรมเล็ก ๆ", purpose: "ระบุเป้าหมายและวันที่ตามที่ผู้ป่วยตั้งใจไว้",
  outcome: "บันทึกเป้าหมายและเปิดกิจกรรมถัดไป",
  caution: "ข้อความและวันในตัวอย่างใช้สาธิตเท่านั้น ให้ใช้ข้อมูลที่ได้จากผู้ป่วยจริง",
  completion: change,
  steps: [
    ...navigation.steps.slice(0, 3), microMenu,
    click(microMenu.expected.visible, "เปิดเป้าหมายพฤติกรรมเล็ก ๆ", "เลือกกิจกรรมเป้าหมายพฤติกรรมเล็ก ๆ ในแผน", { ...first, visible: goal }),
    { action: "fill", target: goal, heading: "กรอกเป้าหมาย", description: "บันทึกสิ่งที่ผู้ป่วยตั้งใจทำ ตัวอย่างสมมติคือการจดกิจกรรมลงสมุด",
      value: habit, expected: { ...first, visible: goal, value: habit } },
    { action: "schedule", target: date, heading: "ระบุวันที่", description: "เลือกวันที่ผู้ป่วยตั้งใจจะทำให้ได้ ตัวอย่างนี้เลือกอีกหนึ่งสัปดาห์",
      expected: { ...first, visible: save } },
    click(save, "ตรวจเป้าหมายและวันที่", "ตรวจสอบข้อมูลแล้วเลือกบันทึกกิจกรรม", change),
    explain(change, "บันทึกเป้าหมายแล้ว", "ระบบเปิดกิจกรรมถัดไปในแผนครั้งนี้"),
  ],
};

const reviewMenu = showPlan(second, 6, "ทบทวนแผนสุขภาพ");
const notes = { role: "label", name: "เกิดอะไรขึ้นบ้าง?" };
const ruler = { ...second, visible: { ...heading("ไม้บรรทัดวัดใจ"), level: 2 } };

export const review = {
  ...navigation, id: "hospital-staff-round-plan-review", fixture: "staff-review",
  title: "การทบทวนแผนสุขภาพในครั้งที่สอง", purpose: "บันทึกผลพูดคุยและการตัดสินใจเรื่องปรับแผน",
  prerequisite: "จบครั้งแรกแล้ว ครั้งที่สองมีรายการทบทวนแผนสุขภาพ",
  caution: "ใช้คำตอบสมมติเพื่อสาธิต การทบทวนครั้งที่สองไม่ใช่การบันทึกติดตามผลครั้งแรก",
  outcome: "ระบบบันทึกการทบทวนและแสดงไม้บรรทัดวัดใจ",
  warmup: [navigation.warmup[0], second], completion: ruler,
  steps: [
    navigation.steps[0],
    click(link("เริ่มครั้งที่ 2 สำหรับสมชาย ตรวจหน้าจอ"), "เปิดบริการครั้งที่สอง", "ตรวจชื่อผู้ป่วยแล้วเลือกเริ่มครั้งที่ 2", second),
    reviewMenu,
    click(reviewMenu.expected.visible, "เปิดการทบทวน", "เลือกทบทวนแผนสุขภาพเพื่อบันทึกผลพูดคุย", { ...second, visible: notes }),
    { action: "fill", target: notes, heading: "บันทึกสิ่งที่เกิดขึ้น", description: "บันทึกสิ่งที่ผู้ป่วยเล่า ตัวอย่างนี้ใช้เรื่องสมมติ",
      value: reflection, expected: { ...second, visible: notes, value: reflection } },
    click({ role: "text", name: "ทำตามแผนได้" }, "ระบุผลตามที่ผู้ป่วยแจ้ง", "ในตัวอย่างนี้ผู้ป่วยแจ้งว่าทำตามแผนได้", { ...second, visible: notes }),
    click({ role: "text", name: "ไม่ปรับ" }, "ระบุการตัดสินใจ", "ตัวอย่างนี้ตกลงใช้แผนเดิม จึงเลือกไม่ปรับ", { ...second, visible: save }),
    click(save, "บันทึกการทบทวน", "ตรวจข้อความและคำตอบก่อนบันทึกกิจกรรม", ruler),
    explain(ruler, "บันทึกผลการทบทวนแล้ว", "ขั้นต่อไปในแผนตัวอย่างคือไม้บรรทัดวัดใจ"),
  ],
};

function choiceActivity(base, round, menu, id, fixture, title, answer, instruction) {
  const selected = { role: "text", name: answer };
  const next = { ...round, visible: goal };
  return {
    ...base, id: "hospital-staff-round-" + id, fixture, title,
    purpose: instruction, outcome: "บันทึกคำตอบแล้วเข้าสู่เป้าหมายพฤติกรรมเล็ก ๆ",
    caution: "คำตอบในบทเรียนใช้สาธิตเท่านั้น ให้บันทึกตามที่ผู้ป่วยแจ้ง",
    completion: next,
    steps: [
      ...base.steps.slice(0, base === navigation ? 3 : 2), menu,
      click(menu.expected.visible, "เลือกกิจกรรม", instruction, { ...round, visible: selected }),
      click(selected, "เลือกคำตอบตามที่ผู้ป่วยแจ้ง", "ตัวอย่างสมมตินี้เลือก “" + answer + "”", { ...round, visible: save }),
      click(save, "ตรวจคำตอบก่อนบันทึก", "ตรวจสอบว่าตรงกับคำตอบของผู้ป่วย แล้วเลือกบันทึกกิจกรรม", next),
      explain(next, "บันทึกคำตอบแล้ว", "ระบบเปิดกิจกรรมเป้าหมายพฤติกรรมเล็ก ๆ ตามแผนครั้งนี้"),
    ],
  };
}

export const choice = choiceActivity(navigation, first, showPlan(first, 10, "ทางเลือกสุขภาพ"),
  "health-choice", "staff-choice", "การบันทึกทางเลือกสุขภาพ", "ขอไปคิด/ปรึกษาครอบครัวก่อน",
  "เปิดทางเลือกสุขภาพเพื่อบันทึกการตัดสินใจของผู้ป่วย");
export const confidence = choiceActivity(review, second, showPlan(second, 6, "ไม้บรรทัดวัดใจ"),
  "confidence", "staff-ruler", "การบันทึกไม้บรรทัดวัดใจ", "8",
  "เปิดไม้บรรทัดวัดใจเพื่อบันทึกระดับความมั่นใจที่ผู้ป่วยเลือก");
