import { reason } from "../fixtures/visits.mjs";
import appointments, { book } from "./staff-appointment.mjs";
import { click, explain, heading } from "./staff.mjs";

const [list, detail] = appointments.warmup;
const assignment = { ...detail, visible: heading("การตอบรับงานของ อสม.") };
const limitation = "การได้รับมอบหมายเฉพาะนัด ไม่ได้หมายความว่าได้รับมอบหมายให้ดูแลผู้ป่วยรายนี้เป็นประจำ";
const menu = {
  ...appointments.initial.visible,
  name: "รายการนัดหมาย นัดหมายรอคุณตอบรับ 1 รายการ",
  mobile: "รายการนัดหมาย · นัดหมายรอคุณตอบรับ 1 รายการ",
};
const regular = {
  ...appointments, id: "osm-appointment-list", role: "OSM", fixture: "osm-appointments",
  prerequisite: "มีนัดเยี่ยมบ้านของผู้ป่วยที่คุณดูแลและคุณเป็นผู้รับผิดชอบนัด",
  initial: { ...appointments.initial, visible: menu }, completion: assignment,
  steps: [
    click(menu, "เปิดรายการนัดหมาย", "เลือกเมนูรายการนัดหมายเพื่อตรวจงานของคุณ", list),
    appointments.steps[1], appointments.steps[2],
    explain(assignment, "ตรวจผู้รับผิดชอบปัจจุบัน", "ตรวจชื่อ อสม. ผู้รับผิดชอบนัดและสถานะตอบรับก่อนลงพื้นที่"),
  ],
};
const visit = {
  ...regular, id: "osm-one-off-visit", title: "การตรวจงานที่มอบหมายเฉพาะนัด", fixture: "osm-visit",
  prerequisite: "คุณได้รับมอบหมายเฉพาะนัดที่ยังมีผลในโรงพยาบาลที่คุณสังกัด",
  caution: limitation,
  steps: [
    ...regular.steps.slice(0, 2),
    explain(detail, "ตรวจวันและเวลานัด", "สิทธิ์เฉพาะนัดมีถึง 24 ชั่วโมงหลังเวลานัด หากเปลี่ยนผู้รับผิดชอบหรือยกเลิกนัด สิทธิ์เดิมสิ้นสุดทันที"),
    explain(assignment, "ตรวจงานที่มอบหมายเฉพาะนัด", limitation),
  ],
};
const button = name => ({ role: "button", name });
const confirm = { ...button("ยืนยันตอบรับ"), scope: "dialog" };

function accept(base, id, fixture) {
  return {
    ...base, id, fixture, title: base === visit ? "การตอบรับงานเยี่ยมเฉพาะนัด" : "การตอบรับนัดเยี่ยมผู้ป่วยที่ดูแล",
    purpose: "ยืนยันว่าคุณรับงานตามกำหนดการนี้", outcome: "เห็นสถานะตอบรับงานของคุณในนัดเดิม",
    steps: [...base.steps,
      click(button("ตอบรับนัดหมาย"), "ตอบรับงานเยี่ยม", "ตรวจชื่อผู้ป่วยและเวลาที่คุณไปได้ก่อนเลือกตอบรับนัดหมาย", { ...detail, visible: confirm }),
      click(confirm, "ยืนยันตอบรับ", "เลือกยืนยันตอบรับเมื่อตรวจสอบข้อมูลแล้ว", assignment),
      explain(assignment, "ตรวจสถานะการตอบรับ", "ตรวจข้อความตอบรับพร้อมเวลา หากกำหนดการเปลี่ยน ให้ตรวจและตอบรับใหม่"),
    ],
  };
}

function coordinate(base, id, fixture) {
  const saved = { ...detail, visible: { role: "text", name: "บันทึกเวลาและผู้ประสานงานแล้ว" } };
  return {
    ...base, id, fixture, completion: saved,
    title: base === visit ? "การบันทึกการประสานงานเฉพาะนัด" : "การบันทึกการประสานงานกับผู้ป่วยที่ดูแล",
    purpose: "บันทึกเวลาและผู้ประสานงานหลังติดต่อผู้ป่วย", outcome: "เห็นรายการประสานงานโดยกำหนดการเดิมยังคงอยู่",
    steps: [...base.steps,
      click(button("บันทึกว่าประสานงานแล้ว"), "บันทึกหลังประสานงาน", "เลือกเมื่อประสานงานแล้วเท่านั้น การบันทึกนี้ไม่ใช่การรับทราบแทนผู้ป่วย", saved),
      explain(saved, "ตรวจผลการประสานงาน", "ตรวจเวลาและชื่อผู้ประสานงานในนัดเดิม"),
    ],
  };
}

const acknowledged = { ...detail, visible: { role: "text", name: "บันทึกการรับทราบแทนผู้ป่วยแล้ว" } };
const proposal = { role: "label", name: "ตัวเลือก 1 (จำเป็น)" };
const why = { role: "label", name: "เหตุผลที่ขอเลื่อนนัด" };
const sent = { ...detail, visible: { role: "text", name: "ส่งคำขอเลื่อนนัดแล้ว รอเจ้าหน้าที่พิจารณา" } };
export const osmAppointments = [
  regular, accept(regular, "osm-appointment-accept", "osm-accept"),
  {
    ...regular, id: "osm-appointment-acknowledge", fixture: "osm-acknowledge", completion: acknowledged,
    title: "การบันทึกการรับทราบแทนผู้ป่วย", purpose: "บันทึกว่าผู้ป่วยรับทราบกำหนดการแล้ว",
    outcome: "เห็นผลการรับทราบแทนผู้ป่วย", caution: "บันทึกเมื่อผู้ป่วยรับทราบกำหนดการจริงเท่านั้น",
    steps: [...regular.steps,
      click(button("บันทึกว่าผู้ป่วยรับทราบนัดหมายแล้ว"), "บันทึกแทนผู้ป่วย", "เมื่อผู้ป่วยรับทราบวันเวลาแล้ว ให้เลือกบันทึกว่าผู้ป่วยรับทราบนัดหมายแล้ว", acknowledged),
      explain(acknowledged, "ตรวจผลการรับทราบ", "ตรวจสถานะการรับทราบของผู้ป่วยแยกจากการตอบรับงานของคุณ"),
    ],
  },
  {
    ...regular, id: "osm-appointment-reschedule-request", fixture: "osm-request", completion: sent,
    title: "การขอเลื่อนนัดแทนผู้ป่วย", purpose: "เสนอเวลาที่ผู้ป่วยสะดวกให้เจ้าหน้าที่พิจารณา",
    outcome: "ส่งคำขอแล้วแต่วันเวลาเดิมยังไม่เปลี่ยน", caution: "รอผลพิจารณาและตรวจเวลานัดอีกครั้งก่อนลงพื้นที่",
    steps: [...regular.steps,
      click(button("ขอเลื่อนนัด"), "เปิดคำขอเลื่อนนัด", "เลือกขอเลื่อนนัดเมื่อผู้ป่วยแจ้งว่าไม่สะดวกตามเวลาเดิม", { ...detail, visible: proposal }),
      { action: "schedule", capture: "schedule", target: proposal, heading: "เสนอเวลาใหม่",
        description: "เลือกวันเวลาที่ตกลงกับผู้ป่วย ตัวอย่างนี้เสนอเวลาในสัปดาห์หน้า", expected: { ...detail, visible: why } },
      { action: "fill", target: why, heading: "ระบุเหตุผล", description: "ระบุเหตุผลตามที่ผู้ป่วยแจ้ง ตัวอย่างนี้ใช้ข้อมูลสมมติ",
        value: reason, expected: { ...detail, visible: why, value: reason } },
      click(button("ส่งคำขอเลื่อนนัด"), "ตรวจแล้วส่งคำขอ", "ตรวจวันเวลาและเหตุผลแล้วส่งคำขอ", sent),
      explain(sent, "รอผลจากเจ้าหน้าที่", "เวลาที่เสนอเป็นเพียงคำขอ กำหนดการเดิมยังไม่เปลี่ยน"),
    ],
  },
  coordinate(regular, "osm-appointment-coordination", "osm-coordinate"),
  {
    ...book, id: "osm-home-visit-create", role: "OSM", fixture: "osm-home",
    initial: { ...book.initial, path: "/app/patients/assigned" },
    title: "การสร้างนัดเยี่ยมบ้านสำหรับผู้ป่วยที่ดูแล", purpose: "นัดติดตามที่บ้านโดยคุณเป็นผู้รับผิดชอบ",
    prerequisite: "เปิดรายชื่อผู้ป่วยที่คุณรับผิดชอบและตกลงวันเวลากับผู้ป่วยแล้ว",
    caution: "ตรวจสอบนัดเดิมก่อนสร้างนัด ระบบมอบหมายงานและบันทึกการตอบรับให้คุณ",
    steps: [
      ...book.steps.slice(0, 5),
      { ...book.steps[5], expected: book.steps[6].expected },
      click(book.steps[7].target, "ตรวจสอบก่อนบันทึก", "ตรวจวันเวลา สถานที่เยี่ยมบ้าน และชื่อของคุณก่อนบันทึกนัดหมาย", book.completion),
      explain(book.completion, "ตรวจสอบนัดเยี่ยมบ้าน", "ตรวจเวลาอีกครั้ง ระบบบันทึกการตอบรับงานของคุณแล้ว"),
    ],
  },
  visit, accept(visit, "osm-one-off-visit-accept", "osm-visit-accept"),
  coordinate(visit, "osm-one-off-visit-coordination", "osm-visit-coordinate"),
];
