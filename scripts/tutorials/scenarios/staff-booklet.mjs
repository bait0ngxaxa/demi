import { habit, reflection, otherPlan, adjustedGoal, adjustedFood } from "../fixtures.mjs";
import { click, explain, heading, link } from "./staff.mjs";
import { navigation } from "./staff-round.mjs";

const save = { role: "button", name: "บันทึกกิจกรรม" };
const first = navigation.completion;
const second = { ...first, path: "/app/patients/[rel]/programs/[pid]/rounds/2" };

export function showPlan(round, count, name) {
  return { ...click({ role: "text", name: "ขั้นตอนที่ 1/" + count + " · ข้อมูลทั่วไปและสัญญาณชีพ · ยังไม่ได้บันทึก" },
    "เปิดแผนครั้งนี้", "บนมือถือ แตะหัวข้อขั้นตอนเพื่อดูกิจกรรมตามแผน",
    { ...round, visible: { role: "text", scope: "timeline", name } }), mobileOnly: true };
}

const goal = { role: "label", name: "เป้าหมายของฉันคือ...ตัวอย่าง: ตื่นมาแกว่งแขน 15 นาที · ดื่มกาแฟดำ · ลดเครื่องปรุงรสในอาหาร" };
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
    { action: "schedule", capture: "targetDate", target: date, heading: "ระบุวันที่", description: "เลือกวันที่ผู้ป่วยตั้งใจจะทำให้ได้ ตัวอย่างนี้เลือกอีกหนึ่งสัปดาห์",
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

const sixth = { ...first, path: "/app/patients/[rel]/programs/[pid]/rounds/6" };
const pathMenu = showPlan(sixth, 5, "ทบทวนเส้นทางสุขภาพ");
const confirmPath = { role: "button", name: "ยืนยันว่าได้ทบทวนเส้นทางสุขภาพแล้ว" };
const afterPath = { ...sixth, visible: { ...heading("ทบทวนแผนสุขภาพ"), level: 2 } };
const reviewedPath = { ...sixth, visible: { role: "text", name: "บันทึกแล้ว", scope: "reviewedPath" } };
export const pathReview = {
  ...navigation, id: "hospital-staff-health-path-review", fixture: "staff-path",
  title: "การทบทวนเส้นทางสุขภาพ", purpose: "ตรวจข้อมูลร่วมกับผู้ป่วยและยืนยันการทบทวน",
  prerequisite: "เปิดครั้งที่หก มีข้อมูลสัญญาณชีพครั้งแรกและรายการทบทวนเส้นทางสุขภาพ",
  outcome: "แผนครั้งนี้แสดงว่าบันทึกการทบทวนเส้นทางสุขภาพแล้ว",
  caution: "ค่าในตัวอย่างเป็นข้อมูลสมมติ ยืนยันหลังทบทวนกับผู้ป่วยจริงเท่านั้น",
  warmup: [navigation.warmup[0], sixth], completion: reviewedPath,
  steps: [
    navigation.steps[0],
    click(link("เริ่มครั้งที่ 6 สำหรับสมชาย ตรวจหน้าจอ"), "เปิดครั้งที่หก", "ตรวจชื่อผู้ป่วยแล้วเลือกเริ่มครั้งที่ 6", sixth),
    pathMenu,
    click(pathMenu.expected.visible, "เปิดเส้นทางสุขภาพ", "เลือกทบทวนเส้นทางสุขภาพเพื่อตรวจข้อมูลแต่ละครั้ง", { ...sixth, visible: confirmPath }),
    explain({ ...sixth, visible: { ...heading("ทบทวนเส้นทางสุขภาพ"), level: 2 } }, "ทบทวนกับผู้ป่วย",
      "ทบทวนข้อมูลตั้งแต่ครั้งแรก ค่าที่เห็นเป็นตัวอย่างสมมติ ช่องว่างหมายถึงไม่มีข้อมูล"),
    click(confirmPath, "ยืนยันหลังทบทวน", "เมื่อทบทวนร่วมกันแล้วจึงเลือกยืนยัน ระบบจะเปิดขั้นถัดไปให้", afterPath),
    { ...click({ role: "text", name: "ขั้นตอนที่ 3/5 · ทบทวนแผนสุขภาพ · ยังไม่ได้บันทึก" },
      "เปิดแผนครั้งนี้อีกครั้ง", "บนมือถือ แตะหัวข้อขั้นตอนเพื่อดูสถานะของรายการที่ยืนยัน", reviewedPath), mobileOnly: true },
    explain(reviewedPath, "ตรวจผลการทบทวน", "ตรวจสถานะบันทึกแล้วของรายการทบทวนเส้นทางสุขภาพในครั้งนี้"),
  ],
};

const goalMenu = showPlan(second, 6, "แผนดูแลตนเองใน 1 เดือน");
const openGoal = link("สร้างแผนสุขภาพ");
const other = { role: "textbox", name: "โดย ฉันจะ … (ไม่บังคับ)" };
const form = { path: "/app/patients/[rel]/programs/[pid]/goals/new", visible: other };
const remaining = second;
export const monthPlan = {
  ...review, id: "hospital-staff-health-plan-create", fixture: "staff-goal",
  title: "การสร้างแผนดูแลตนเองในหนึ่งเดือน", purpose: "บันทึกแผนแรกในโปรแกรมโดยใช้หัวข้ออื่น ๆ",
  prerequisite: "ครั้งที่สองยังเปิดอยู่ มีรายการแผนดูแลตนเองและยังไม่มีแผนแรก",
  caution: "ตัวอย่างนี้ตั้งเป้าด้านอื่นเท่านั้น ให้ใช้แผนที่ตกลงกับผู้ป่วยจริง",
  outcome: "ระบบบันทึกแผนแรกแล้วกลับไปยังกิจกรรมค้างในครั้งที่สอง", completion: remaining,
  steps: [
    ...review.steps.slice(0, 2), goalMenu,
    click(goalMenu.expected.visible, "เลือกแผนหนึ่งเดือน", "เปิดแผนดูแลตนเองใน 1 เดือนจากรายการครั้งนี้", { ...second, visible: openGoal }),
    click(openGoal, "เริ่มแผนแรก", "เลือกสร้างแผนสุขภาพ ตรวจชื่อผู้ป่วยและโปรแกรม", form),
    ...["ฉันจะคุมอาหาร", "ฉันจะออกกำลังกาย / เพิ่มกิจกรรมทางกาย"].map((group, index) =>
      click({ role: "checkbox", name: "ไม่ได้ตั้งเป้า", group }, index === 0 ? "ตรวจหัวข้ออาหาร" : "ตรวจหัวข้อกิจกรรมทางกาย",
        "เฉพาะกรณีที่ไม่ได้ตั้งเป้าในหัวข้อนี้ ให้เลือกไม่ได้ตั้งเป้าเหมือนในตัวอย่าง", form)),
    { action: "fill", target: other, heading: "ระบุแผนในหัวข้ออื่น ๆ",
      description: "ตัวอย่างสมมติคือจดกิจกรรมลงสมุดทุกวัน ให้กรอกตามที่ตกลงกับผู้ป่วย",
      value: otherPlan, expected: { ...form, value: otherPlan } },
    click({ role: "button", name: "ตรวจสอบและบันทึกแผน" }, "ตรวจข้อมูลก่อนบันทึก",
      "ทบทวนแผนและข้อมูลผู้ลงชื่อ แล้วเลือกตรวจสอบและบันทึกแผน", remaining),
    explain(remaining, "บันทึกแผนแล้ว", "ในตัวอย่างนี้ระบบกลับไปยังสัญญาณชีพที่ยังไม่ได้บันทึกในครั้งที่สอง"),
  ],
};

const fourth = { path: "/app/patients/[rel]/programs/[pid]/rounds/4", visible: { ...heading("กราฟวัดลอยจม"), level: 2 } };
const selectPlan = { role: "text", scope: "timeline", name: "แผนสุขภาพดีของฉัน" };
const createAdjusted = link("สร้างแผนสุขภาพดีของฉัน");
const custom = { role: "label", name: "ฉันจะ …" };
const food = { role: "textbox", group: "ฉันจะคุมอาหาร", name: "โดย ฉันจะ …" };
const adjusted = { path: form.path, visible: custom };
export const adjustment = {
  ...navigation, id: "hospital-staff-health-plan-adjust", fixture: "staff-adjust",
  title: "การสร้างแผนสุขภาพฉบับปรับปรุงจากผลติดตาม",
  purpose: "เชื่อมแผนฉบับใหม่กับผลติดตามที่ตกลงปรับแผน",
  prerequisite: "ครั้งที่สี่มีผลติดตามที่เลือกปรับแผนและยังไม่ได้สร้างแผนฉบับใหม่",
  caution: "หากตกลงใช้แผนเดิม ไม่ต้องสร้างแผนใหม่ ข้อมูลในบทเรียนเป็นตัวอย่างสมมติ",
  outcome: "ระบบบันทึกแผนใหม่จากผลติดตามและกลับสู่กิจกรรมที่ยังค้าง",
  warmup: [navigation.warmup[0], fourth], completion: fourth,
  steps: [
    navigation.steps[0],
    click(link("ทำต่อครั้งที่ 4 สำหรับสมชาย ตรวจหน้าจอ"), "เปิดบริการครั้งที่สี่", "ตรวจชื่อผู้ป่วยแล้วเลือกทำต่อครั้งที่ 4", fourth),
    { ...click({ role: "text", name: "ขั้นตอนที่ 3/8 · กราฟวัดลอยจม · ยังไม่ได้บันทึก" }, "ดูแผนครั้งนี้",
      "บนมือถือ แตะหัวข้อขั้นตอนเพื่อดูกิจกรรมตามแผน", { ...fourth, visible: selectPlan }), mobileOnly: true },
    click(selectPlan, "ตรวจผลติดตาม", "เปิดแผนสุขภาพดีของฉัน ตรวจว่าครั้งนี้เลือกปรับแผนไว้", { ...fourth, visible: createAdjusted }),
    click(createAdjusted, "สร้างแผนฉบับใหม่", "เลือกสร้างแผนสุขภาพดีของฉันจากผลติดตามครั้งนี้", adjusted),
    { action: "fill", target: custom, heading: "ระบุเป้าหมายใหม่", description: "ตัวอย่างสมมติคือบันทึกสิ่งที่เลือกในแต่ละสัปดาห์",
      value: adjustedGoal, expected: { ...adjusted, value: adjustedGoal } },
    { action: "fill", target: food, heading: "เขียนแผนด้านอาหาร", description: "กรอกตามข้อตกลง ตัวอย่างนี้ใช้การจดเครื่องดื่ม",
      value: adjustedFood, expected: { ...adjusted, visible: food, value: adjustedFood } },
    click({ role: "checkbox", name: "ลดหวาน" }, "เลือกกิจกรรม", "ตัวอย่างสมมติเลือกลดหวานและคงค่าหนึ่งวันต่อสัปดาห์", adjusted),
    click({ role: "checkbox", name: "ไม่ได้ตั้งเป้า", group: "ฉันจะออกกำลังกาย / เพิ่มกิจกรรมทางกาย" },
      "ตรวจแผนกิจกรรมทางกาย", "เฉพาะตัวอย่างนี้ไม่ได้ตั้งเป้าในหัวข้อนี้", adjusted),
    click({ role: "button", name: "ตรวจสอบและบันทึกแผน" }, "ตรวจข้อมูลและบันทึก", "ตรวจข้อมูลตามที่ตกลงกับผู้ป่วยแล้วบันทึกแผน", fourth),
    explain(fourth, "บันทึกแผนฉบับใหม่แล้ว", "ระบบกลับสู่กิจกรรมที่ยังค้างในครั้งที่สี่"),
  ],
};
