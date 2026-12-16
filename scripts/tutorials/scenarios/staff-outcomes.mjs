import { click, explain, heading, link, patient } from "./staff.mjs";

const path = "/app/patients/[rel]/programs/[pid]";
const reportStart = { path: path + "/report", visible: heading("ผลการจัดบริการรายครั้ง") };
const results = { ...reportStart, visible: heading("PAM / PROMs") };
export const report = {
  ...patient, id: "hospital-staff-program-report", fixture: "staff-report", category: "รายงาน",
  title: "การตรวจสอบความคืบหน้าในรายงานโปรแกรม",
  purpose: "ตรวจสอบสถานะครั้งบริการและข้อมูลที่บันทึกไว้ในโปรแกรมของผู้ป่วย",
  prerequisite: "เปิดรายชื่อผู้ป่วยของโรงพยาบาลที่มีโปรแกรมและประวัติการจัดบริการ",
  caution: "การไม่มีข้อมูลไม่ใช่ผลตรวจที่มีค่าเป็นศูนย์",
  outcome: "ตรวจสอบสถานะครั้งบริการ ค่าตรวจและผลประเมินในโปรแกรมแล้ว",
  warmup: [...patient.warmup, reportStart], completion: results,
  steps: [
    ...patient.steps,
    click(link("รายงานโปรแกรม"), "เปิดรายงานโปรแกรม", "จากภาพรวมของผู้ป่วย เลือกรายงานโปรแกรม", reportStart),
    explain(reportStart, "เปรียบเทียบสถานะรายครั้ง", "ตัวอย่างนี้จบครั้งแรกแล้ว ส่วนครั้งที่สองยังไม่จบ เลื่อนดูตารางเพื่อตรวจรายละเอียด"),
    explain({ ...reportStart, visible: heading("ค่าตรวจรายครั้ง") }, "ตรวจค่าที่บันทึก", "แยกรายการที่ยังไม่มีข้อมูลออกจากค่าที่บันทึกเป็นศูนย์"),
    explain(results, "ตรวจผลประเมินในโปรแกรม", "ตรวจ PAM และ PROMs แยกกัน หากไม่มีข้อมูลในโปรแกรม อย่านำผลจากรายการอื่นมาแทน"),
  ],
};

const date = { role: "label", name: "วันที่ประเมินวันที่ประเมินจริง เลือกย้อนหลังได้แต่เลือกวันในอนาคตไม่ได้" };
const weight = { role: "label", name: "น้ำหนักค่าดิบ · ป้ายกำกับปัจจุบัน: kgเว้นว่างได้ หากไม่มีค่ารายการนี้" };
const saved = { path, visible: heading("ข้อมูล Final Assessment ที่บันทึกไว้") };
const assessment = { path, visible: date };
const details = link("รายละเอียดโปรแกรม");
const ready = "โปรแกรมยังเปิดอยู่ มีครั้งบริการอย่างน้อยหกครั้งและจบทุกครั้งที่เปิดแล้ว";
export const final = {
  ...patient, id: "hospital-staff-final-assessment", fixture: "staff-final", category: "โปรแกรม",
  title: "การบันทึกการประเมินสุดท้าย", purpose: "บันทึกข้อมูลการประเมินสุดท้ายในโปรแกรม",
  prerequisite: ready, caution: "น้ำหนักเป็นข้อมูลสมมติ บันทึกแล้วแก้ไขไม่ได้",
  outcome: "ระบบแสดงข้อมูลการประเมินที่บันทึกไว้ โปรแกรมยังไม่จบ",
  warmup: [...patient.warmup, assessment], completion: saved,
  steps: [
    ...patient.steps,
    click(details, "ตรวจข้อกำหนดก่อนประเมิน", "เปิดรายละเอียดโปรแกรมเมื่อเปิดครบอย่างน้อยหกครั้งและจบทุกครั้งที่เปิดแล้ว", assessment),
    { ...explain(assessment, "ตรวจสอบวันที่ประเมิน", "ตรวจว่าวันที่ตรงกับวันที่ประเมินจริงก่อนกรอกข้อมูล"), capture: "assessmentDate" },
    { action: "fill", target: weight, value: "64", heading: "กรอกข้อมูลที่มี",
      description: "กรอกอย่างน้อยหนึ่งรายการ ตัวอย่างนี้ใช้น้ำหนักสมมติ 64 กิโลกรัมเพื่อสาธิตเท่านั้น",
      expected: { path, visible: weight, value: "64" } },
    click({ role: "button", name: "บันทึก Final Assessment" }, "ตรวจสอบก่อนบันทึก",
      "ตรวจวันที่และข้อมูลทุกช่องให้ถูกต้องก่อนบันทึก เพราะแก้ไขภายหลังไม่ได้", saved),
    explain(saved, "บันทึกการประเมินแล้ว", "ตรวจข้อมูลที่แสดง การจบโปรแกรมเป็นอีกขั้นตอนหนึ่ง"),
  ],
};

const finish = { role: "button", name: "จบโปรแกรมและเก็บเป็นประวัติ" };
const confirm = { role: "button", scope: "dialog", name: "จบโปรแกรม" };
const closed = { path, visible: heading("บันทึกในโปรแกรม") };
export const end = {
  ...patient, id: "hospital-staff-program-complete", fixture: "staff-end", category: "โปรแกรม",
  title: "การจบโปรแกรมและเก็บเป็นประวัติ", purpose: "ปิดโปรแกรมเมื่อดำเนินงานและตรวจข้อมูลครบแล้ว",
  prerequisite: "ตัวอย่างนี้ใช้โปรแกรมที่จบทุกครั้งบริการและมีผลประเมินสุดท้ายแล้ว",
  caution: "เมื่อจบแล้วจะบันทึกเพิ่มหรือเปิดโปรแกรมเดิมซ้ำไม่ได้",
  outcome: "ระบบแสดงว่าโปรแกรมนี้จบแล้ว",
  warmup: [...patient.warmup, saved], completion: closed,
  steps: [
    ...patient.steps,
    click(details, "เปิดรายละเอียดโปรแกรม", "ตรวจสอบผู้ป่วยและเลือกดูรายละเอียดโปรแกรมที่จะจบ", saved),
    explain(saved, "ตรวจประวัติการประเมิน", "ทบทวนข้อมูลที่บันทึกไว้และตรวจให้แน่ใจว่าไม่มีรายการค้าง"),
    click(finish, "เลือกจบโปรแกรม", "เลือกจบโปรแกรมและเก็บเป็นประวัติเพื่อเปิดข้อความยืนยัน", { path, visible: confirm }),
    click(confirm, "ยืนยันเมื่อพร้อมเท่านั้น", "เมื่อจบแล้วจะบันทึกเพิ่มหรือเปิดโปรแกรมเดิมซ้ำไม่ได้", closed),
    explain(closed, "จบโปรแกรมเรียบร้อยแล้ว", "ตรวจสถานะเสร็จสิ้นแล้ว จากนั้นดูประวัติได้ในส่วนบันทึกในโปรแกรม"),
  ],
};

const hospital = { path: "/app/hospitals/reporting", visible: heading("โรงพยาบาลตรวจหน้าจอมือถือ") };
const services = { ...hospital, visible: heading("รายงานการจัดบริการ") };
export const hospitalReport = {
  ...report, id: "hospital-staff-hospital-report", title: "การอ่านรายงานการจัดบริการของโรงพยาบาล",
  purpose: "แยกจำนวนรายการผู้ป่วยกับโปรแกรมและดูรายงานการจัดบริการในหน่วยงาน",
  prerequisite: "เปิดรายงานโรงพยาบาลของหน่วยที่เป็นสมาชิกโดยตรง",
  caution: "ตรวจขอบเขตโรงพยาบาลก่อนอ่านเสมอ ผู้ป่วยคนเดียวอาจมีหลายโปรแกรม",
  outcome: "เปิดมุมมองรายงานการจัดบริการในโรงพยาบาลที่ตรวจสอบแล้ว",
  initial: hospital, warmup: [], completion: services,
  steps: [
    explain(hospital, "ตรวจโรงพยาบาล", "ดูชื่อโรงพยาบาลที่เลือกก่อนอ่านตัวเลขสรุป"),
    explain({ ...hospital, visible: { role: "text", name: "ผู้ป่วยหนึ่งคนอาจมีหลายโปรแกรม" } },
      "แยกโปรแกรมกับจำนวนผู้ป่วย", "ดูยอดโปรแกรมทั้งหมดแยกจากจำนวนผู้ป่วย เพราะผู้ป่วยคนเดียวอาจมีหลายโปรแกรม"),
    explain({ ...hospital, visible: heading("ภาพรวมการจัดบริการ") }, "อ่านภาพรวม",
      "ตัวเลขในส่วนนี้นับจากชุดข้อมูลที่เลือก ไม่เปลี่ยนตามการค้นหารายการด้านล่าง"),
    click({ role: "button", name: "รายงานการจัดบริการ" }, "เปลี่ยนมุมมอง", "เลือกรายงานการจัดบริการเพื่อดูข้อมูลในแต่ละโปรแกรม", services),
    explain(services, "ตรวจรายงานการจัดบริการ", "ตรวจโปรแกรมที่ต้องการ การมีบันทึกกิจกรรมไม่ได้แปลว่าจบบริการแล้ว"),
  ],
};
