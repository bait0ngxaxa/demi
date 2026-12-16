import { chartScores, changeText, dreamText, routineEntry } from "../fixtures.mjs";
import { click, explain, heading, link } from "./staff.mjs";
import { navigation } from "./staff-round.mjs";
import { showPlan } from "./staff-booklet.mjs";

const first = navigation.completion;
const third = { ...first, path: "/app/patients/[rel]/programs/[pid]/rounds/3" };

function fill(name, value, heading) {
  return { action: "fill", target: { role: "label", name }, value, heading,
    description: "บันทึกตามที่ผู้ป่วยเล่า ตัวอย่างสมมติคือ “" + value + "”" };
}

function tool(id, fixture, name, next, entries, round = first, submit = "บันทึกกิจกรรม") {
  const menu = showPlan(round, round === first ? 10 : 6, name);
  const completion = { ...round, visible: { ...heading(next), level: 2 } };
  const start = round === first ? navigation.steps.slice(0, 3) : [
    navigation.steps[0],
    click(link("เริ่มครั้งที่ 3 สำหรับสมชาย ตรวจหน้าจอ"), "เปิดครั้งที่สาม", "ตรวจชื่อผู้ป่วยแล้วเลือกเริ่มครั้งที่ 3", third),
  ];
  return {
    ...navigation, id: "hospital-staff-round-" + id, fixture, title: "การบันทึก" + name,
    purpose: "บันทึกข้อมูลจากผู้ป่วยในกิจกรรม “" + name + "”",
    prerequisite: "เปิดครั้งบริการที่มีรายการนี้ในแผนและยังไม่ได้บันทึกผล",
    caution: "ข้อมูลทั้งหมดใช้สาธิตเท่านั้น ให้บันทึกคำตอบจริงของผู้ป่วย",
    outcome: "บันทึกผลแล้วเข้าสู่ขั้น “" + next + "”",
    warmup: [navigation.warmup[0], round], completion,
    steps: [
      ...start, menu,
      click(menu.expected.visible, "เปิดกิจกรรม", "เลือก “" + name + "” จากแผนครั้งนี้",
        { ...round, visible: entries[0].target }),
      ...entries.map(step => ({ ...step, expected: { ...round, visible: step.target, value: step.value } })),
      click({ role: "button", name: submit }, "ตรวจข้อมูลก่อนบันทึก", "ทบทวนคำตอบให้ถูกต้อง แล้วเลือก" + submit, completion),
      explain(completion, "บันทึกผลแล้ว", "ระบบเปิดขั้น “" + next + "” ตามแผนครั้งนี้"),
    ],
  };
}

export const routine = tool("routine", "staff-routine", "ตารางชีวิตของฉัน", "ทางเลือกสุขภาพ", [
  { action: "today", capture: "routineDate", target: { role: "label", name: "วัน เดือน ปี" }, heading: "เลือกวันที่ของตาราง",
    description: "เลือกวันที่ตรงกับกิจวัตรที่บันทึก ตัวอย่างนี้ใช้วันนี้" },
  fill("เวลา", routineEntry.timeText, "ระบุเวลา"),
  fill("กิจวัตรประจำวัน", routineEntry.activity, "บันทึกกิจวัตรในช่วงเวลานี้"),
], first, "บันทึกตารางชีวิต");

export const change = tool("my-change", "staff-change", "การเปลี่ยนแปลงของฉัน", "ข้อมูลทั่วไปและสัญญาณชีพ", [
  fill("ปัจจุบันถ่ายรูป หรือเขียนถึงตัวเองในปัจจุบัน", changeText.currentText, "บันทึกเรื่องราวในปัจจุบัน"),
  fill("อนาคตวางเป้าหมายความฝันในเรื่องสุขภาพ โดยใช้ภาพหรือเขียนแรงบันดาลใจ", changeText.futureText, "บันทึกภาพอนาคตที่ต้องการ"),
]);

export const dream = tool("dream", "staff-dream", "ความฝันของฉัน", "เส้นทางสุขภาพ · เป้าหมายพฤติกรรมเล็กๆ", [
  fill("ความฝันของฉัน (สิ่งที่อยากทำให้ได้/อยากไป/อยากทำ)", dreamText.dream, "บันทึกความฝันของผู้ป่วย"),
  fill("เป้าหมายเล็ก ๆ สัปดาห์นี้ (หนึ่งก้าวเล็ก ๆ เพื่อไปสู่ความฝัน)", dreamText.weeklyGoal, "ระบุเป้าหมายของสัปดาห์นี้"),
], third);

const dimensions = {
  familyScore: "ครอบครัว", eatingScore: "การกิน", workScore: "การงาน", healthScore: "สุขภาพ",
  financeScore: "การเงิน", travelScore: "เดินทาง", exerciseScore: "ออกกำลังกาย", wellbeingScore: "ไม้บรรทัดวัดทุกข์สุข",
};
export const chart = tool("floating-chart", "staff-chart", "กราฟวัดลอยจม", "ตารางชีวิตของฉัน",
  Object.entries(dimensions).map(([field, label]) => ({
    action: "click", target: { role: "button", group: "เลือกคะแนน" + label, name: chartScores[field] + " คะแนน" },
    heading: "เลือกคะแนน “" + label + "”",
    description: "เลือกตามคำตอบของผู้ป่วย ตัวอย่างสมมติใช้ " + chartScores[field] + " คะแนน",
  })));
