import search from "./hospital-staff-patient-search.mjs";

export const detail = search.completion;
export const heading = name => ({ role: "heading", name });
export const link = name => ({ role: "link", name });
export const click = (target, heading, description, expected) => ({ action: "click", target, heading, description, expected });
export const explain = (expected, heading, description) => ({
  action: "instruction", cursor: false, target: expected.visible, heading, description, expected,
});

const directory = { path: "/app/patients", visible: detail.visible };
export const patient = {
  ...search, initial: directory, warmup: [detail],
  steps: [click(detail.visible, "เปิดข้อมูลผู้ป่วย", "จากรายชื่อผู้ป่วย ตรวจสอบชื่อและ HN แล้วเลือกผู้ป่วยที่ต้องการ", detail)],
};
const baseline = { path: detail.path + "/baseline", visible: heading("ข้อมูลสุขภาพตั้งต้น") };
export const history = {
  ...patient, id: "hospital-staff-patient-baseline", title: "การตรวจสอบข้อมูลผู้ป่วยและประวัติสุขภาพตั้งต้น",
  fixture: "hospital-baseline", purpose: "ตรวจสอบข้อมูลเดิมก่อนเริ่มให้บริการ",
  prerequisite: "เปิดรายชื่อผู้ป่วยของโรงพยาบาลที่มีข้อมูลตั้งต้นแล้ว",
  outcome: "ตรวจสอบข้อมูลตั้งต้นแล้วกลับมาที่หน้าผู้ป่วย",
  warmup: [detail, baseline],
  steps: [
    ...patient.steps,
    click(link("ข้อมูลผู้ป่วย"), "ตรวจสอบข้อมูลทั่วไป", "เลือกข้อมูลผู้ป่วยเพื่อตรวจสอบรายละเอียดของผู้ป่วยรายนี้", { ...detail, visible: heading("ข้อมูลทั่วไป") }),
    click(link("ประวัติ"), "ดูประวัติ", "เลือกประวัติเพื่อค้นหาข้อมูลที่บันทึกไว้ก่อนหน้านี้", { ...detail, visible: link("ดูข้อมูลตั้งต้น") }),
    click(link("ดูข้อมูลตั้งต้น"), "เปิดข้อมูลตั้งต้น", "ตรวจสอบวันที่บันทึก แล้วเลือกดูข้อมูลตั้งต้น", baseline),
    explain(baseline, "ตรวจสอบข้อมูลสุขภาพตั้งต้น", "ข้อมูลนี้เป็นข้อมูลเดิมของผู้ป่วย ให้แยกจากค่าที่วัดในการให้บริการครั้งใหม่"),
    click(link("กลับรายละเอียดผู้ป่วย"), "กลับหน้าผู้ป่วย", "เลือกกลับรายละเอียดผู้ป่วยเมื่อตรวจสอบเสร็จแล้ว", detail),
    explain(detail, "ตรวจสอบเรียบร้อยแล้ว", "ตรวจชื่อผู้ป่วยอีกครั้งก่อนทำรายการต่อ"),
  ],
};
