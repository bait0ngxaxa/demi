import { click, explain, link, patient } from "./staff.mjs";
import { review } from "./staff-booklet.mjs";
import extra from "./staff-extra.mjs";
import vitals from "./osm-round-vitals-save.mjs";
import services from "./osm-services.mjs";
import { progress } from "./osm-directory.mjs";

const second = review.steps[1].expected;
const notes = review.steps[3].expected;
export const repeat = {
  ...vitals, id: "osm-round-repeat-vitals", fixture: "osm-repeat",
  title: "การบันทึกสัญญาณชีพในครั้งถัดไป", purpose: "บันทึกค่าที่วัดใหม่ในครั้งที่สองตามแผน",
  prerequisite: "ผู้ป่วยที่คุณดูแลจบครั้งแรกแล้วและมีรายการสัญญาณชีพในแผนครั้งที่สอง",
  outcome: "บันทึกค่าครั้งที่สองแล้วเข้าสู่การทบทวนแผนสุขภาพ", warmup: review.warmup, completion: notes,
  steps: [services.steps[0], review.steps[1],
    ...vitals.steps.slice(3, -2).map(step => ({ ...step, expected: { ...step.expected, path: second.path } })),
    { ...vitals.steps.at(-2), expected: notes },
    explain(notes, "ตรวจขั้นตอนถัดไป", "ตัวอย่างนี้เข้าสู่การทบทวนแผนสุขภาพ ให้ตรวจรายการในแผนของผู้ป่วยแต่ละราย"),
  ],
};

const empty = extra.steps[3].expected;
const remove = { role: "button", name: "ตัดออก" };
const confirm = { ...remove, scope: "dialog" };
export const manage = {
  ...extra, id: "osm-round-plan-management", role: "OSM", fixture: "osm-manage", initial: progress.initial,
  title: "การตัดรายการที่ยังไม่ได้ทำออกจากแผน", purpose: "แก้ไขแผนเมื่อเพิ่มกิจกรรมผิดในครั้งบริการเพิ่มเติม",
  prerequisite: "ผู้ป่วยที่คุณดูแลจบหกครั้งแรกแล้วและต้องจัดบริการเพิ่มเติม",
  outcome: "รายการที่เพิ่มผิดถูกตัดออกจากแผน", completion: empty,
  caution: "ตัดออกเมื่อไม่ควรมีรายการนี้ในแผน หากมีรายการแต่ไม่ได้ทำ ให้เลือกข้ามพร้อมระบุเหตุผลตามจริง",
  steps: [...extra.steps.slice(0, -1),
    click(remove, "ตัดรายการที่เพิ่มผิด", "ตัวอย่างนี้เพิ่มรายการผิดและยังไม่ได้ทำ เลือกตัดออกเพื่อตรวจชื่อรายการ", { ...empty, visible: confirm }),
    click(confirm, "ยืนยันตัดออก", "ตรวจชื่อกิจกรรมอีกครั้งแล้วเลือกตัดออก", empty),
    explain(empty, "ตรวจแผนหลังแก้ไข", "ตัวอย่างนี้ไม่มีรายการเหลือ ต้องเพิ่มและทำกิจกรรมก่อนจบครั้งบริการ"),
  ],
};

const list = { ...extra.steps[1].expected, visible: { role: "text", name: "ครั้งที่ 1 · รู้จักตัวเอง" } };
const closed = { ...services.completion, visible: { role: "text", name: "ครั้งนี้จบบริการแล้ว" } };
export const history = {
  ...progress, id: "osm-round-history", fixture: "osm-history", title: "การดูประวัติครั้งบริการที่จบแล้ว",
  purpose: "ตรวจสอบสถานะครั้งบริการก่อนหน้า", outcome: "เห็นข้อความยืนยันว่าจบครั้งบริการแล้ว",
  caution: "เมื่อจบครั้งบริการแล้วจะเปลี่ยนรายการหรือแก้ไขผลของครั้งนั้นไม่ได้",
  warmup: [...patient.warmup, list, closed], completion: closed,
  steps: [...patient.steps,
    click(link("ดูการจัดบริการรายครั้ง"), "เปิดประวัติการจัดบริการ", "ตรวจหมายเลขครั้งบริการที่ต้องการทบทวน", list),
    click(list.visible, "เปิดครั้งที่จบแล้ว", "ตัวอย่างนี้เลือกครั้งที่หนึ่งเพื่อทบทวนข้อมูลเดิม", closed),
    explain(closed, "ตรวจสถานะก่อนทบทวน", "ครั้งนี้จบบริการแล้ว ดูข้อมูลเดิมได้ แต่เพิ่มหรือแก้ไขกิจกรรมในครั้งนี้ไม่ได้"),
  ],
};

const goal = { path: "/app/patients/[rel]/programs/[pid]", visible: { role: "text", name: "เป้าหมายหลัก" } };
const activities = { ...goal, visible: { role: "text", name: "กิจกรรมและค่าเป้าหมาย" } };
export const plan = {
  ...progress, id: "osm-health-plan-view", fixture: "osm-plan", category: "แผนสุขภาพ",
  title: "การตรวจแผนสุขภาพที่บันทึกไว้", purpose: "ทบทวนเป้าหมายและกิจกรรมของผู้ป่วยก่อนติดตามผล",
  prerequisite: "ผู้ป่วยที่คุณดูแลมีแผนสุขภาพในโปรแกรมปัจจุบัน", outcome: "เห็นเป้าหมายและกิจกรรมในแผนเดิม",
  caution: "ข้อมูลตัวอย่างเป็นข้อมูลสมมติ ให้ตรวจตามแผนของผู้ป่วยแต่ละราย",
  warmup: [...patient.warmup, goal], completion: activities,
  steps: [...patient.steps,
    click(link("รายละเอียดโปรแกรม"), "ดูแผนในโปรแกรม", "ตรวจชื่อผู้ป่วยแล้วเปิดรายละเอียดโปรแกรมเพื่อดูแผนสุขภาพ", goal),
    explain(goal, "ตรวจเป้าหมายหลัก", "อ่านเป้าหมายที่ผู้ป่วยตั้งไว้ในแผนล่าสุด"),
    explain(activities, "ทบทวนกิจกรรม", "ตรวจรายการและค่าเป้าหมายก่อนพูดคุยกับผู้ป่วย การเปิดดูยังไม่บันทึกผลติดตาม"),
  ],
};
