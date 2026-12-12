import type {
  PatientProgramHealthChoiceContactChannel,
  PatientProgramHealthChoiceOption,
} from "@prisma/client";

/**
 * Verbatim texts of the customer's booklets (G-D1, 2026-12-11): "สมุดสุขภาพ DiActive Journey" and "แนวทางการทำงาน
 * อสม." (both 9 ต.ค. Final). Every form, read-only view and report label uses these; keep the Thai exactly.
 */

/** ทางเลือกสุขภาพ (booklet p.8 / p.32). */
export const HEALTH_CHOICE_TITLE = "เบาหวานดูแลได้หลายทาง — มาเลือกทางที่เหมาะกับชีวิตคุณด้วยกัน";
export const HEALTH_CHOICE_SUBTITLE =
  "ทุกทางมีการดูแลการกินอยู่ ไม่มีทางไหนถูกที่สุดสำหรับทุกคน คุณเลือกได้ และเปลี่ยนทางได้เมื่อชีวิตเปลี่ยน";

export type HealthChoicePath = {
  option: Exclude<PatientProgramHealthChoiceOption, "UNDECIDED">;
  title: string;
  rows: readonly { label: string; text: string }[];
};

const COMPARISON_ROW_LABELS = ["ทำอะไร", "ข้อดี", "ต้องรู้", "ทีมช่วยอะไร", "เหมาะกับคนที่"] as const;

function path(option: HealthChoicePath["option"], title: string, texts: readonly string[]): HealthChoicePath {
  return { option, title, rows: COMPARISON_ROW_LABELS.map((label, index) => ({ label, text: texts[index] ?? "" })) };
}

export const HEALTH_CHOICE_PATHS: readonly HealthChoicePath[] = [
  path("A", "ทาง A · ยาเป็นหลัก", [
    "กินยาตามแพทย์สั่งทุกวัน ปรับการกินอยู่พื้นฐานเท่าที่ทำได้",
    "ทำง่าย ไม่ต้องเปลี่ยนชีวิตมาก",
    "นานไปมักต้องเพิ่มยา",
    "ติดตามการกินยาและผลข้างเคียง",
    "ช่วงนี้มีภาระหรือเวลาจำกัดมาก",
  ]),
  path("B", "ทาง B · ยา + ปรับการกินอยู่", [
    "กินยา + เลือก 1–2 เรื่องที่จะปรับ เช่น ลดหวาน เดินเพิ่ม",
    "คุมน้ำตาลได้ดี อาจลดยาได้ในอนาคต",
    "ต้องตั้งเป้าเล็กๆ และมีคนติดตาม",
    "พี่เลี้ยงสุขภาพ + อสม. คุยทุก 2–4 สัปดาห์",
    "อยากคุมโรคให้ดี และพอมีเวลาปรับได้บ้าง",
  ]),
  path("C", "ทาง C · ปรับการกินอยู่อย่างจริงจัง เพื่อมีโอกาสหยุดยา", [
    "ลดน้ำหนักให้ได้มาก ปรับอาหารและการเคลื่อนไหวอย่างจริงจัง แพทย์ช่วยปรับลดยา",
    "มีโอกาสหยุดยาได้ ถ้าลดน้ำหนักได้มากพอ",
    "ต้องตั้งใจมาก ติดตามบ่อย ไม่ได้ผลทุกคน และไม่เหมาะกับทุกคน (หมอจะประเมินก่อน)",
    "โปรแกรมเข้มข้น + ติดตามใกล้ชิด + หมอดูแลเรื่องยา",
    "เพิ่งเป็นเบาหวานไม่นาน น้ำหนักเกิน และพร้อมเปลี่ยนจริงจัง",
  ]),
];

export const HEALTH_CHOICE_OPTION_LABELS: Readonly<Record<PatientProgramHealthChoiceOption, string>> = {
  A: "ทาง A",
  B: "ทาง B",
  C: "ทาง C",
  UNDECIDED: "ขอไปคิด/ปรึกษาครอบครัวก่อน",
};

export const HEALTH_CHOICE_CONTACT_CHANNEL_LABELS: Readonly<Record<PatientProgramHealthChoiceContactChannel, string>> = {
  UNIT: "มาที่หน่วย",
  LINE: "LINE",
  PHONE: "โทร",
  OSM: "อสม.",
};

export const HEALTH_CHOICE_FIELD_LABELS = {
  importantNow: "สิ่งที่สำคัญกับฉันตอนนี้ คือ",
  choice: "ฉันเลือก",
  concerns: "สิ่งที่ยังกังวล / อยากถาม",
  helperName: "ผู้ช่วยของฉัน",
  nextTalkDate: "คุยกันอีกครั้ง วันที่",
  contactChannels: "ทาง:",
} as const;

/** เส้นทางสุขภาพ (booklet p.9). */
export const MICRO_HABIT_HEADING = "1. เป้าหมายพฤติกรรมเล็กๆ (Micro-habits Tracker)";
export const MICRO_HABIT_SUBHEADING = "เริ่มต้นสิ่งเล็กๆ ทันที";
export const MICRO_HABIT_EXAMPLES = ["ตื่นมาแกว่งแขน 15 นาที", "ดื่มกาแฟดำ", "ลดเครื่องปรุงรสในอาหาร"] as const;
export const MICRO_HABIT_FIELD_LABELS = {
  goal: "เป้าหมายของฉันคือ...",
  targetDate: "จะทำให้ได้ถึงวันที่",
  contractMade: "ทำสัญญาใจ",
  companionName: "ผู้ร่วมทาง",
} as const;

/** ทบทวนแผนสุขภาพ, round 2 (booklet p.13 and the OSM guide). */
export const PLAN_REVIEW_FIELD_LABELS = {
  whatHappened: "เกิดอะไรขึ้นบ้าง?",
  followedPlan: "ทำตามแผนได้หรือไม่",
  planAdjusted: "ปรับแผน",
  adjustmentNote: "พูดคุย ให้ความรู้ ปรับแผน",
} as const;
export const PLAN_REVIEW_FOLLOWED_LABELS = { true: "ทำตามแผนได้", false: "ทำตามแผนไม่ได้" } as const;
export const PLAN_REVIEW_ADJUSTED_LABELS = { true: "ปรับ", false: "ไม่ปรับ" } as const;
export const PLAN_REVIEW_FOLLOWED_HINT = "ถ้าผู้ป่วยบอกว่า “ทำได้บ้างบางวัน” ให้ถือว่า “ทำได้”";
export const PLAN_REVIEW_GUIDANCE =
  "เน้นชื่นชมในความพยายาม ทำความเข้าใจว่าทำไมผู้ป่วยถึงทำตามแผนได้หรือไม่ได้";

/** G-D13: การเปลี่ยนแปลงของฉัน — บันทึกการเดินทางของฉัน (booklet p.58 and the OSM guide), rounds 1 and 5. */
export const MY_CHANGE_TITLE = "การเปลี่ยนแปลงของฉัน";
export const MY_CHANGE_SUBTITLE = "บันทึกการเดินทางของฉัน";
export const MY_CHANGE_FIELDS = {
  currentText: {
    label: "ปัจจุบัน",
    hint: "ถ่ายรูป หรือเขียนถึงตัวเองในปัจจุบัน",
    example: "ใส่เสื้อผ้าตัวโปรดไม่ได้ เหนื่อยง่าย ปวดเข่า เดินลำบาก",
  },
  futureText: {
    label: "อนาคต",
    hint: "วางเป้าหมายความฝันในเรื่องสุขภาพ โดยใช้ภาพหรือเขียนแรงบันดาลใจ",
    example: "ได้ใส่เสื้อผ้าตัวโปรดไปเที่ยว เดินแล้วไม่เจ็บเข่า และเหนื่อยน้อยลง",
  },
  threeMonthsLaterText: {
    label: "3 เดือนต่อมา",
    hint: "ถ่ายรูป หรือเขียนถึงการเปลี่ยนแปลง",
    example: "รอบเอวลดลง น้ำหนักลดลง มีแต่คนชมว่าสวยขึ้น",
  },
} as const;
