import { createHash } from "node:crypto";

const roles = { MEMBER: "เจ้าหน้าที่โรงพยาบาล", PATIENT: "ผู้ป่วย", OSM: "อสม." };

/** @returns {string} */
export function scenarioHash(scenario) {
  return createHash("sha256").update(JSON.stringify(scenario)).digest("hex");
}

/** @returns {string} */
export function manual(scenario, revision) {
  return [
    "# " + scenario.title,
    "สำหรับ " + roles[scenario.role],
    "## จุดประสงค์", scenario.purpose,
    "## ก่อนเริ่ม", scenario.prerequisite,
    "## วิธีใช้งาน",
    ...scenario.steps.map((step, i) => `${i + 1}. **${step.heading}** — ${step.description}`),
    "## ผลที่ได้", scenario.outcome,
    "## ข้อควรระวัง", scenario.caution,
    `ฉบับ ${scenarioHash(scenario).slice(0, 12)} · ต้นฉบับ ${revision}\n`,
  ].join("\n\n");
}
