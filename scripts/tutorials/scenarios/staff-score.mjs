import { exampleScore } from "../fixtures.mjs";
import { navigation } from "./staff-round.mjs";
import { click, explain } from "./staff.mjs";

const field = { role: "label", name: "Achieve score (%)" };
const result = { ...navigation.completion, visible: { role: "text", name: "บันทึก Achieve score แล้ว" } };

const scenario = {
  ...navigation, id: "hospital-staff-achieve-score", fixture: "staff-score",
  title: "การบันทึก Achieve score รายครั้ง",
  purpose: "บันทึกคะแนนของครั้งบริการที่เลือก",
  outcome: "ระบบยืนยันว่าบันทึกคะแนนแล้ว โดยครั้งบริการยังเปิดอยู่",
  caution: "คะแนนสมมติใช้สาธิตเท่านั้น การแก้ไขคะแนนแยกจากการจบบริการ",
  completion: result,
  steps: [
    ...navigation.steps.slice(0, 3),
    { action: "fill", target: field, heading: "กรอกคะแนนของครั้งนี้",
      description: "ตัวอย่างนี้ใช้คะแนนสมมติ " + exampleScore + " เพื่อสาธิตการกรอกเท่านั้น",
      value: exampleScore, expected: { ...navigation.completion, visible: field, value: exampleScore } },
    click({ role: "button", name: "บันทึก Achieve score" }, "ตรวจคะแนนก่อนบันทึก",
      "ตรวจคะแนนและครั้งบริการ แล้วเลือกบันทึก Achieve score", result),
    explain(result, "ตรวจข้อความยืนยัน", "บันทึกคะแนนเรียบร้อยแล้ว การบันทึกคะแนนไม่ได้จบครั้งบริการ"),
  ],
};

export default scenario;
