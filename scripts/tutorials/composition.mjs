import assert from "node:assert/strict";
import { z } from "zod";
import { registry } from "./registry.mjs";

const id = z.string().regex(/^[a-z][a-z0-9-]*$/u);
const thai = z.string().regex(/[ก-๙]/u).regex(/^[^\r\n|;#=\\]+$/u);
const definition = z.strictObject({
  id, role: z.string().min(1), title: thai, audience: thai, purpose: thai,
  devices: z.array(z.enum(["desktop", "mobile"])).min(1),
  chapters: z.array(z.strictObject({ id, title: thai, scenarios: z.array(id).min(1) })).min(1),
});

/** @returns {object} */
export function validateComposition(input, scenarios = registry()) {
  const result = definition.parse(input);
  const unique = values => assert.equal(new Set(values).size, values.length);
  unique(result.devices);
  assert.deepEqual(result.devices, ["desktop", "mobile"]);
  unique(result.chapters.map(c => c.id));
  const ids = result.chapters.flatMap(c => c.scenarios);
  unique(ids);
  for (const key of ids) {
    const scene = scenarios.get(key);
    assert(scene && scene.role === result.role, "Unknown or unauthorized scene");
    assert(result.devices.every(device => scene.devices.includes(device)));
  }
  assert.equal(ids.length, [...scenarios.values()].filter(s => s.role === result.role).length);
  return result;
}

function chapter(key, title, names, prefix = "hospital-staff-") {
  return { id: key, title, scenarios: names.split(" ").map(name => prefix + name) };
}

export const hospital = validateComposition({
  id: "hospital-staff", role: "MEMBER", audience: "เจ้าหน้าที่โรงพยาบาล",
  title: "คู่มือการใช้งาน DEMI สำหรับเจ้าหน้าที่โรงพยาบาล",
  purpose: "ฝึกค้นหาผู้ป่วย จัดบริการ ติดตามผล และตรวจรายงานตามสิทธิ์ที่ได้รับ",
  devices: ["desktop", "mobile"],
  chapters: [
    chapter("search", "เริ่มต้นใช้งานและค้นหาผู้ป่วย", "patient-search"),
    chapter("patient", "การจัดการข้อมูลผู้ป่วย", "patient-baseline patient-baseline-create patient-classification patient-assign-osm"),
    chapter("program", "การเปิดโปรแกรมและจัดบริการ", "program-open service-round-navigation"),
    chapter("first", "การจัดบริการครั้งแรก", "round-vitals-save round-know-self round-pam round-proms round-floating-chart round-routine round-health-choice round-micro-habit round-my-change"),
    chapter("ongoing", "การจัดบริการต่อเนื่อง", "round-skip round-complete extra-round-open round-confidence round-dream health-path-review"),
    chapter("plans", "แผนสุขภาพและการติดตาม", "round-plan-review health-plan-create program-followup health-plan-adjust"),
    chapter("appointments", "การนัดหมายและคำขอรับบริการ", "appointment-list appointment-create appointment-manage appointment-cancel service-request-process"),
    chapter("reports", "การประเมินผลและรายงาน", "achieve-score final-assessment program-complete program-report hospital-report"),
  ],
});
export const osm = validateComposition({
  id: "osm", role: "OSM", audience: "อาสาสมัครสาธารณสุขประจำหมู่บ้าน (อสม.)",
  title: "คู่มือการใช้งาน DEMI สำหรับ อสม.",
  purpose: "ฝึกดูแลผู้ป่วยที่รับผิดชอบ จัดบริการ ติดตามผล และประสานงานเฉพาะนัด",
  devices: ["desktop", "mobile"],
  chapters: [
    chapter("workspace", "เริ่มต้นใช้งานและค้นหาผู้ป่วยที่รับผิดชอบ", "workspace-navigation assigned-patient-search", "osm-"),
    chapter("services", "การตรวจข้อมูลผู้ป่วยและเข้าสู่การจัดบริการ", "patient-baseline patient-baseline-create program-open services", "osm-"),
    chapter("first", "การจัดบริการครั้งแรกและแบบประเมิน", "round-vitals-save round-know-self round-pam round-proms", "osm-"),
    chapter("tools", "เครื่องมือสุขภาพและกิจกรรมตามแผน", "round-floating-chart round-confidence round-routine round-health-choice round-micro-habit round-dream round-my-change", "osm-"),
    chapter("ongoing", "การจัดบริการต่อเนื่องและจบรอบบริการ", "round-repeat-vitals round-plan-management round-skip round-complete extra-round-open", "osm-"),
    chapter("plans", "แผนสุขภาพและการติดตามผล", "health-plan-view round-plan-review health-plan-create program-followup health-plan-adjust", "osm-"),
    chapter("appointments", "การนัดหมายและการลงพื้นที่", "appointment-list appointment-accept appointment-acknowledge appointment-reschedule-request appointment-coordination home-visit-create one-off-visit one-off-visit-accept one-off-visit-coordination", "osm-"),
    chapter("progress", "การทบทวนผลและข้อจำกัดด้านสิทธิ์", "health-path-review round-history final-assessment program-complete program-report", "osm-"),
  ],
});
export const compositions = new Map([[hospital.role, hospital], [osm.role, osm]]);
export const notice = "แต่ละหัวข้อใช้ข้อมูลสมมติที่เตรียมแยกกัน ข้อมูลผู้ป่วยจึงอาจต่างกัน";

/** @returns {object} */
export function timeline(plan, device, clips, scenarios = registry()) {
  assert(plan.devices.includes(device));
  const segments = [], chapters = [], topics = [];
  let ms = 0;
  function add(item, frames) {
    assert(Number.isSafeInteger(frames) && frames > 0);
    segments.push({ ...item, start: ms, frames });
    ms += frames * 40;
  }
  add({ label: device === "desktop" ? "คอมพิวเตอร์" : "โทรศัพท์มือถือ", title: plan.title }, 125);
  for (const [i, group] of plan.chapters.entries()) {
    const label = "บทที่ " + String(i + 1).padStart(2, "0");
    const chapter = { title: group.title, start: ms };
    chapters.push(chapter);
    add({ label, title: group.title, note: i === 0 ? notice : "" }, 125);
    for (const key of group.scenarios) {
      const clip = clips[topics.length];
      assert(clip?.scenario === key && clip.device === device);
      const { title } = scenarios.get(key);
      topics.push({ scenario: key, title, start: ms });
      if (title !== group.title) add({ label: label + "  ·  หัวข้อ " + topics.length, title }, title.length > 44 ? 100 : 75);
      add({ scenario: key }, clip.frames);
    }
    chapter.end = ms;
  }
  assert.equal(topics.length, clips.length);
  add({ label: plan.audience, title: "จบบทเรียน" }, 75);
  chapters.at(-1).end = ms;
  return { device, segments, chapters, topics, duration: ms };
}

/** @returns {string} */
export function timestamp(ms) {
  assert(Number.isSafeInteger(ms) && ms >= 0 && ms < 86400000 && ms % 40 === 0);
  return new Date(ms).toISOString().slice(11, 22);
}

/** @returns {string} */
export function guide(plan, videos, revision, scenarios = registry()) {
  const rows = [plan.title, plan.purpose, "สำหรับ" + plan.audience,
    "ก่อนเริ่ม ให้เข้าสู่ระบบด้วยบัญชีที่ได้รับสิทธิ์และตรวจสอบข้อมูลก่อนบันทึก", notice,
    "## สารบัญ", "| บท | คอมพิวเตอร์ | โทรศัพท์มือถือ |\n|---|---|---|"];
  const times = (kind, index) => plan.devices.map(device => timestamp(videos[device][kind][index].start));
  let toc = rows.pop(), n = 0;
  const body = [];
  for (const [i, c] of plan.chapters.entries()) {
    toc += "\n| " + (i + 1) + ". " + c.title + " | " + times("chapters", i).join(" | ") + " |";
    body.push("## บทที่ " + (i + 1) + " " + c.title);
    for (const key of c.scenarios) {
      const s = scenarios.get(key);
      const [desktop, mobile] = times("topics", n++);
      body.push("### " + s.title, "คอมพิวเตอร์ " + desktop + " · โทรศัพท์มือถือ " + mobile,
        "**จุดประสงค์** " + s.purpose, "**ก่อนเริ่ม** " + s.prerequisite,
        s.steps.map((step, j) => (j + 1) + ". " + (step.mobileOnly ? "**เฉพาะโทรศัพท์มือถือ** " : "") +
          "**" + step.heading + "** — " + step.description).join("\n"),
        "**ผลที่ได้** " + s.outcome, "**ข้อควรระวัง** " + s.caution);
    }
  }
  return "# " + [...rows, toc, ...body, "ฉบับรวม 1 · ต้นฉบับ " + revision + "\n"].join("\n\n");
}
