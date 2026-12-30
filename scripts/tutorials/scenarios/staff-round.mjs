import { exampleName } from "../fixtures.mjs";
import osm from "./osm-services.mjs";
import vitals from "./osm-round-vitals-save.mjs";
import { click, explain, link } from "./staff.mjs";

export const navigation = {
  ...osm, id: "hospital-staff-service-round-navigation", role: "MEMBER",
  title: "การเปิดครั้งบริการของผู้ป่วยสำหรับเจ้าหน้าที่โรงพยาบาล",
  fixture: "staff-round",
  prerequisite: "เข้าสู่พื้นที่ทำงานของโรงพยาบาลและมีผู้ป่วยที่เปิดโปรแกรมแล้ว",
  steps: [
    { ...osm.steps[0], description: "เลือกจัดบริการเพื่อดูผู้ป่วยของโรงพยาบาลและครั้งบริการปัจจุบัน" },
    ...osm.steps.slice(1, 3),
    explain(osm.completion, "ตรวจสอบกิจกรรมครั้งนี้", "เริ่มจากข้อมูลทั่วไปและสัญญาณชีพในตัวอย่างนี้ กิจกรรมแต่ละครั้งขึ้นอยู่กับแผนบริการ"),
  ],
};

export const staffVitals = {
  ...vitals, id: "hospital-staff-round-vitals-save", role: "MEMBER",
  title: "การบันทึกสัญญาณชีพสำหรับเจ้าหน้าที่โรงพยาบาล",
  prerequisite: navigation.prerequisite,
  steps: [...navigation.steps.slice(0, 3), ...vitals.steps.slice(3)],
};

const nameForm = { ...vitals.completion, visible: { role: "label", name: "ชื่อที่อยากให้เรียก" } };
const vitalsStep = { ...navigation.completion, requireStep: true, query: { step: "VITALS" } };
const afterSkip = { ...vitalsStep, visible: { role: "text", name: "ข้ามแล้ว · เหตุผล: ผู้ป่วยปฏิเสธ" } };
const plannedVitals = { role: "text", scope: "timeline", name: "ข้อมูลทั่วไปและสัญญาณชีพ" };
const choice = { role: "text", name: "ผู้ป่วยปฏิเสธ" };
const saveSkip = { role: "button", name: "บันทึกการข้าม" };
export const skip = {
  ...navigation, id: "hospital-staff-round-skip", fixture: "staff-skip",
  title: "การระบุเหตุผลเมื่อข้ามกิจกรรมในครั้งบริการ",
  purpose: "บันทึกเหตุผลตามจริงเมื่อไม่ได้ดำเนินกิจกรรม",
  caution: "ตัวอย่างนี้สมมติว่าผู้ป่วยปฏิเสธ ห้ามใช้เหตุผลนี้หากไม่ตรงกับข้อเท็จจริง",
  outcome: "แสดงสถานะข้ามแล้วพร้อมเหตุผลในกิจกรรมที่เลือก",
  completion: afterSkip,
  steps: [
    ...navigation.steps.slice(0, 3),
    { ...click({ role: "text", name: "ขั้นตอนที่ 1/10 · ข้อมูลทั่วไปและสัญญาณชีพ · ยังไม่ได้บันทึก" },
      "เปิดแผนครั้งนี้", "บนมือถือ แตะหัวข้อขั้นตอนเพื่อดูกิจกรรมตามแผน",
      { ...navigation.completion, visible: plannedVitals }), mobileOnly: true },
    click(plannedVitals, "เลือกกิจกรรมจากแผน", "เลือกข้อมูลทั่วไปและสัญญาณชีพเพื่อตรวจสถานะของรายการนี้", vitalsStep),
    click({ role: "button", name: "ข้ามรายการนี้" }, "ตรวจสอบกิจกรรมก่อนข้าม",
      "ในตัวอย่างนี้ผู้ป่วยปฏิเสธการวัดสัญญาณชีพ เลือกข้ามรายการนี้เพื่อระบุเหตุผล",
      { ...navigation.completion, visible: choice }),
    click(choice, "เลือกเหตุผลตามจริง", "เลือกผู้ป่วยปฏิเสธเฉพาะเมื่อผู้ป่วยปฏิเสธกิจกรรมนี้",
      { ...navigation.completion, visible: saveSkip }),
    click(saveSkip, "บันทึกการข้าม", "ตรวจสอบเหตุผลแล้วเลือกบันทึกการข้าม ระบบจะเปิดขั้นถัดไปให้", nameForm),
    { ...click({ role: "text", name: "ขั้นตอนที่ 2/10 · รู้จักตัวฉันเอง · ยังไม่ได้บันทึก" },
      "เปิดแผนครั้งนี้อีกครั้ง", "บนมือถือ แตะหัวข้อขั้นตอนเพื่อกลับไปดูรายการที่ข้าม",
      { ...nameForm, visible: plannedVitals }), mobileOnly: true },
    click(plannedVitals, "เปิดรายการที่ข้าม", "เลือกข้อมูลทั่วไปและสัญญาณชีพเพื่อตรวจเหตุผลที่บันทึก", afterSkip),
    explain(afterSkip, "ตรวจเหตุผลที่บันทึกไว้", "ระบบเก็บเหตุผลไว้ในครั้งบริการนี้ หากทำกิจกรรมได้ภายหลังให้บันทึกผลก่อนจบบริการ"),
  ],
};

const pam = { path: navigation.completion.path, visible: link("ทำแบบประเมิน PAM"), query: { step: "PAM" } };
export const knowSelf = {
  ...navigation, id: "hospital-staff-round-know-self", fixture: "staff-name",
  title: "การบันทึกชื่อที่ผู้ป่วยอยากให้เรียก", purpose: "ระบุชื่อในขั้นรู้จักตัวฉันเอง",
  prerequisite: "เปิดครั้งบริการแรกที่ยังไม่มีชื่อที่อยากให้เรียก",
  caution: "ใช้ชื่อที่ผู้ป่วยแจ้ง ชื่อในตัวอย่างเป็นชื่อสมมติ",
  outcome: "ระบบบันทึกชื่อแล้วและแสดงทางเข้าแบบประเมิน PAM",
  completion: pam,
  steps: [
    ...navigation.steps.slice(0, 3),
    click(link("ขั้นตอนถัดไป"), "เปิดขั้นรู้จักตัวฉันเอง",
      "เลือกขั้นตอนถัดไปเพื่อไปยังช่องบันทึกชื่อ การเปลี่ยนขั้นยังไม่บันทึกสัญญาณชีพ", nameForm),
    { action: "fill", target: nameForm.visible, heading: "กรอกชื่อที่อยากให้เรียก",
      description: "กรอกชื่อตามที่ผู้ป่วยแจ้ง ตัวอย่างนี้ใช้ชื่อสมมติ “" + exampleName + "”", value: exampleName,
      expected: { ...nameForm, value: exampleName } },
    click({ role: "button", name: "บันทึกและไปขั้นตอนถัดไป" }, "ตรวจสอบชื่อแล้วบันทึก",
      "เลือกบันทึกและไปขั้นตอนถัดไปหลังตรวจสอบการสะกดชื่อ", pam),
    explain(pam, "บันทึกชื่อแล้ว", "ในตัวอย่างนี้ระบบแสดงแบบประเมิน PAM ต่อ ไม่ต้องกรอกชื่อซ้ำทุกครั้งบริการ"),
  ],
};
