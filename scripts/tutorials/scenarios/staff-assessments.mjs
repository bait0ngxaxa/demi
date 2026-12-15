import { click, explain, heading, link } from "./staff.mjs";
import { navigation } from "./staff-round.mjs";

// Exact visible choices from the current booklet. The database verifier independently
// checks the instrument, version and numeric response for every question.
const pamChoices = [
  "เห็นด้วย 70%",
  "มั่นใจประมาณ 70% เพราะฉันยังไม่รู้เรื่องยาที่ใช้อยู่ทั้งหมด",
  "มั่นใจประมาณ 60–70% เพราะเพิ่งเริ่มปรับมาได้ไม่นาน ยังไม่แน่ใจว่าทำถูกไหม",
  "ยากพอสมควร แต่ฉันมีแผนสุขภาพ และเริ่มปรับพฤติกรรมตามเป้าหมายแล้ว",
  "รู้ และเพิ่งเริ่มปรับพฤติกรรมมาได้ 2–3 เดือน",
];

function assessment(label, choices, next) {
  const instrument = label.toUpperCase();
  const round = navigation.completion;
  const entry = { role: "text", name: label, scope: "timeline" };
  const start = link("ทำแบบประเมิน " + label);
  const form = { path: "/app/patients/[rel]/screenings/new", query: { instrument } };
  const targets = choices.map((name, i) => ({ role: "text", name, question: i + 1 }));
  const submit = { role: "button", name: "ตรวจสอบและบันทึกแบบประเมิน" };
  const complete = { path: round.path, visible: next };
  return {
    ...navigation, id: "hospital-staff-round-" + instrument.toLowerCase(), fixture: "staff-" + instrument.toLowerCase(),
    title: "การบันทึกแบบประเมิน " + label + " ในครั้งบริการ",
    purpose: "บันทึกคำตอบของผู้ป่วยในแบบประเมิน " + label + " ที่อยู่ในแผน",
    prerequisite: "เปิดโปรแกรมที่มีแบบประเมินนี้ในแผนครั้งแรกและยังไม่ได้บันทึกคำตอบ",
    caution: "คำตอบทั้งหมดเป็นข้อมูลสมมติ ให้บันทึกตามคำตอบจริงของผู้ป่วยเท่านั้น",
    outcome: "บันทึกแบบประเมิน " + label + " แล้วและกลับสู่กิจกรรมถัดไป",
    completion: complete,
    steps: [
      ...navigation.steps.slice(0, 3),
      { ...click({ role: "text", name: "ขั้นตอนที่ 1/10 · ข้อมูลทั่วไปและสัญญาณชีพ · ยังไม่ได้บันทึก" },
        "ดูรายการกิจกรรม", "บนมือถือ แตะหัวข้อขั้นตอนเพื่อเปิดรายการกิจกรรม", { ...round, visible: entry }), mobileOnly: true },
      click(entry, "เลือก " + label, "เลือกแบบประเมินในแผนของครั้งนี้", { ...round, visible: start }),
      click(start, "เปิดแบบประเมิน", "ตรวจสอบชื่อแบบประเมินก่อนเริ่ม คำตอบต่อไปนี้เป็นข้อมูลสมมติ", { ...form, visible: targets[0] }),
      ...targets.map((target, i) => click(target, "ตอบข้อที่ " + (i + 1),
        "อ่านคำถามและเลือกคำตอบเดียวตามที่ผู้ป่วยแจ้ง ตัวเลือกที่แสดงใช้สาธิตเท่านั้น",
        { ...form, visible: { role: "text", name: "ตอบแล้ว " + (i + 1) + "/" + choices.length + " ข้อ" } })),
      click(submit, "ตรวจสอบก่อนส่ง", "ทบทวนคำตอบทุกข้อ เมื่อครบและถูกต้องแล้วเลือกตรวจสอบและบันทึกแบบประเมิน", complete),
      explain(complete, "บันทึกแบบประเมินแล้ว", "ระบบกลับสู่แผนครั้งบริการ ตรวจสอบกิจกรรมถัดไปก่อนดำเนินการต่อ"),
    ],
  };
}

export const pam = assessment("PAM", pamChoices, link("ทำแบบประเมิน PROMs"));
export const proms = assessment("PROMs", ["3", "3", "3", "3"], { ...heading("กราฟวัดลอยจม"), level: 2 });
