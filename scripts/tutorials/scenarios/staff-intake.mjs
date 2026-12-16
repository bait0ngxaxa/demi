import { patient, click, explain, heading, link } from "./staff.mjs";

const name = "มาลี ตัวอย่าง";
const target = heading(name);
const detail = { ...patient.completion, visible: target };
const open = { role: "button", name: "เปิดโปรแกรม" };
const started = { ...detail, visible: link("เริ่มการจัดบริการครั้งที่ 1 สำหรับ" + name) };

export const program = {
  ...patient, id: "hospital-staff-program-open", fixture: "staff-open",
  title: "การเปิดโปรแกรมดูแลผู้ป่วย", category: "โปรแกรม",
  initial: { ...patient.initial, visible: target }, warmup: [detail], completion: started,
  purpose: "เริ่มโปรแกรมและตรวจสอบครั้งบริการแรก",
  prerequisite: "เปิดรายชื่อผู้ป่วยของโรงพยาบาลที่มีข้อมูลตั้งต้นและยังไม่มีโปรแกรม",
  outcome: "ระบบเปิดโปรแกรมพร้อมครั้งบริการแรก",
  steps: [
    click(target, "ตรวจสอบผู้ป่วย", "ตรวจสอบชื่อและ HN แล้วเลือกผู้ป่วยที่ต้องการเปิดโปรแกรม", detail),
    click(link("ประวัติ"), "ตรวจสอบประวัติ", "เลือกประวัติเพื่อตรวจว่ามีข้อมูลตั้งต้นแล้ว", { ...detail, visible: link("ดูข้อมูลตั้งต้น") }),
    click(link("ภาพรวม"), "กลับหน้าภาพรวม", "เลือกภาพรวมเพื่อดูขั้นตอนถัดไปของผู้ป่วย", { ...detail, visible: open }),
    click(open, "เริ่มโปรแกรม", "ตรวจสอบผู้ป่วยให้ถูกต้อง แล้วเลือกเปิดโปรแกรม", started),
    explain(started, "เปิดโปรแกรมแล้ว", "ระบบเปิดบริการครั้งที่ 1 ให้อัตโนมัติ เลือกเริ่มครั้งที่ 1 เมื่อพร้อมให้บริการ"),
  ],
};

const field = { role: "combobox", name: "อสม. ที่ต้องการมอบหมาย" };
const choose = { path: detail.path + "/assignment", visible: field };
const submit = { role: "button", name: "มอบหมายผู้รับผิดชอบ" };
const assigned = { ...choose, visible: { role: "text", name: "มอบหมายผู้ป่วยให้ อสม. เรียบร้อยแล้ว" } };

export const assign = {
  ...program, id: "hospital-staff-patient-assign-osm", fixture: "staff-assignment",
  title: "การมอบหมายผู้ป่วยให้ อสม.", category: "ผู้ป่วย",
  purpose: "เลือก อสม. ผู้รับผิดชอบผู้ป่วยของโรงพยาบาล",
  prerequisite: "เปิดรายชื่อผู้ป่วยที่ยังไม่มีผู้รับผิดชอบและมี อสม. ที่รับงานได้",
  outcome: "ระบบยืนยันการมอบหมายผู้ป่วยให้ อสม.",
  warmup: [detail, choose], completion: assigned,
  steps: [
    click(target, "เลือกผู้ป่วย", "ตรวจสอบชื่อและ HN ของผู้ป่วยที่ต้องการมอบหมาย", detail),
    click(link("จัดการผู้รับผิดชอบ"), "ตรวจสอบผู้รับผิดชอบเดิม", "เมื่อยังไม่มีผู้รับผิดชอบ ให้เลือกจัดการผู้รับผิดชอบ", choose),
    { action: "select", target: field, byLabel: true, value: "สมใจ อสม.", heading: "เลือก อสม.",
      description: "เลือกชื่อ อสม. ที่รับผิดชอบจากรายชื่อของโรงพยาบาล", expected: { ...choose, visible: submit } },
    click(submit, "ยืนยันการมอบหมาย", "ตรวจชื่อผู้ป่วยและ อสม. แล้วเลือกมอบหมายผู้รับผิดชอบ", assigned),
    explain(assigned, "มอบหมายเรียบร้อยแล้ว", "ตรวจสอบข้อความยืนยันและชื่อ อสม. ในการมอบหมายปัจจุบัน"),
  ],
};

const baseline = { path: detail.path + "/baseline", visible: { role: "label", name: "วันที่บันทึกวันที่นี้คือวันที่ข้อมูลเริ่มต้นถูกบันทึกหรือใช้เป็นจุดอ้างอิง ไม่ใช่เวลาที่ระบบสร้างรายการ" } };
const measurement = { role: "label", name: "น้ำหนัก (kg)" };
const reviewBaseline = { role: "button", name: "ตรวจสอบข้อมูลก่อนบันทึก" };
const saveBaseline = { role: "button", scope: "dialog", name: "ยืนยันบันทึกข้อมูลตั้งต้น" };
const saved = { ...baseline, visible: { role: "text", name: "64 kg" } };
export const createBaseline = {
  ...program, id: "hospital-staff-patient-baseline-create", category: "ข้อมูลผู้ป่วย", fixture: "staff-baseline",
  title: "การบันทึกข้อมูลตั้งต้นก่อนเปิดโปรแกรม",
  prerequisite: "ผู้ป่วยในโรงพยาบาลยังไม่มีข้อมูลตั้งต้นและยังไม่เปิดโปรแกรม",
  purpose: "บันทึกข้อมูลสุขภาพที่มีอยู่ก่อนเริ่มโปรแกรม",
  outcome: "แสดงข้อมูลสุขภาพตั้งต้นที่บันทึกไว้",
  caution: "แก้ไขได้จนกว่าจะเปิดโปรแกรม ตัวเลขนี้ใช้สาธิตเท่านั้น",
  completion: saved, warmup: [detail, baseline],
  steps: [
    click(target, "ตรวจผู้ป่วย", "ตรวจชื่อและ HN แล้วเปิดผู้ป่วยที่จะบันทึกข้อมูลตั้งต้น", detail),
    click(link("บันทึกข้อมูลตั้งต้นให้" + name), "เริ่มบันทึก", "เลือกบันทึกข้อมูลตั้งต้นในหน้าภาพรวมผู้ป่วย", baseline),
    { ...explain(baseline, "ตรวจวันที่บันทึก", "ตรวจวันที่ให้ตรงกับข้อมูลที่บันทึก"), capture: "baselineDate" },
    { action: "fill", target: measurement, value: "64", heading: "กรอกข้อมูลที่มี",
      description: "กรอกตามข้อมูลจริง ตัวอย่างนี้ใช้น้ำหนักสมมติ 64 กิโลกรัม", expected: { ...baseline, visible: measurement, value: "64" } },
    click(reviewBaseline, "ตรวจสอบข้อมูล", "ตรวจชื่อผู้ป่วย วันที่ และค่าที่กรอกก่อนยืนยัน", { ...baseline, visible: saveBaseline }),
    click(saveBaseline, "ยืนยันข้อมูลตั้งต้น", "หากข้อมูลถูกต้อง เลือกยืนยันบันทึกข้อมูลตั้งต้น", saved),
    explain(saved, "บันทึกข้อมูลตั้งต้นแล้ว", "ตรวจค่าที่บันทึกไว้ หากต้องแก้ไขให้ทำก่อนเปิดโปรแกรม"),
  ],
};
