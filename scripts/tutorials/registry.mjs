import assert from "node:assert/strict";
import { schema } from "./scenario-schema.mjs";
import vitals from "./scenarios/osm-round-vitals-save.mjs";
import { history, classification } from "./scenarios/staff.mjs";
import { navigation, staffVitals, skip, knowSelf } from "./scenarios/staff-round.mjs";
import appointment, { book, reschedule, request, cancellation } from "./scenarios/staff-appointment.mjs";
import score from "./scenarios/staff-score.mjs";
import { program, assign, createBaseline } from "./scenarios/staff-intake.mjs";
import closure from "./scenarios/staff-close.mjs";
import { pam, proms } from "./scenarios/staff-assessments.mjs";
import { report, final, end, hospitalReport } from "./scenarios/staff-outcomes.mjs";
import extra from "./scenarios/staff-extra.mjs";
import { routine, change, dream, chart } from "./scenarios/staff-tools.mjs";
import follow from "./scenarios/staff-follow.mjs";
import { review, micro, choice, confidence, pathReview, monthPlan, adjustment } from "./scenarios/staff-booklet.mjs";
import osm from "./scenarios/osm-services.mjs";
import staff from "./scenarios/hospital-staff-patient-search.mjs";
import { assignedActivity } from "./scenarios/osm-activity.mjs";
import { workspace, assignedSearch, baseline, progress } from "./scenarios/osm-directory.mjs";
import { osmAppointments } from "./scenarios/osm-appointments.mjs";
import { history as roundHistory, manage, plan, repeat } from "./scenarios/osm-continuing.mjs";
import patient from "./scenarios/patient-medications.mjs";

/** @returns {Map<string, object>} */
export function register(definitions) {
  const scenarios = new Map();
  for (const definition of definitions) {
    const scenario = schema.parse(definition);
    assert(!scenarios.has(scenario.id), "Duplicate tutorial ID");
    scenarios.set(scenario.id, scenario);
  }
  return scenarios;
}

/** @returns {Map<string, object>} */
export function registry() {
  return register([
    roundHistory, manage, plan, repeat, ...osmAppointments, workspace, assignedSearch, baseline, progress,
    { ...createBaseline, id: "osm-patient-baseline-create", fixture: "osm-intake", role: "OSM",
      initial: { ...createBaseline.initial, path: "/app/patients/assigned" },
      prerequisite: "ผู้ป่วยที่คุณดูแลยังไม่มีข้อมูลตั้งต้นและยังไม่เปิดโปรแกรม" },
    { ...program, id: "osm-program-open", fixture: "osm-open", role: "OSM",
      initial: { ...program.initial, path: "/app/patients/assigned" },
      prerequisite: "เลือกผู้ป่วยที่คุณดูแลซึ่งมีข้อมูลตั้งต้นแล้วและยังไม่มีโปรแกรมที่เปิดอยู่" },
    { ...final, id: "osm-final-assessment", fixture: "osm-final", role: "OSM", initial: progress.initial,
      prerequisite: "เปิดรายชื่อผู้ป่วยที่คุณดูแล " + final.prerequisite },
    { ...end, id: "osm-program-complete", fixture: "osm-end", role: "OSM", initial: progress.initial,
      prerequisite: "เปิดรายชื่อผู้ป่วยที่คุณดูแล " + end.prerequisite },
    assignedActivity(knowSelf, "osm-round-know-self", "osm-name"),
    assignedActivity(pam, "osm-round-pam", "osm-pam"),
    assignedActivity(proms, "osm-round-proms", "osm-proms"),
    assignedActivity(chart, "osm-round-floating-chart", "osm-chart"),
    assignedActivity(confidence, "osm-round-confidence", "osm-ruler"),
    assignedActivity(routine, "osm-round-routine", "osm-routine"),
    assignedActivity(choice, "osm-round-health-choice", "osm-choice"),
    assignedActivity(micro, "osm-round-micro-habit", "osm-habit"),
    assignedActivity(dream, "osm-round-dream", "osm-dream"),
    assignedActivity(change, "osm-round-my-change", "osm-change"),
    assignedActivity(skip, "osm-round-skip", "osm-skip"),
    assignedActivity(closure, "osm-round-complete", "osm-closing"),
    { ...extra, role: "OSM", id: "osm-extra-round-open", fixture: "osm-extra", initial: progress.initial,
      prerequisite: "เลือกผู้ป่วยที่คุณดูแลซึ่งจบครั้งที่ 1–6 แล้วและโปรแกรมยังเปิดอยู่" },
    assignedActivity(review, "osm-round-plan-review", "osm-review"),
    assignedActivity(monthPlan, "osm-health-plan-create", "osm-goal"),
    assignedActivity(follow, "osm-program-followup", "osm-follow"),
    assignedActivity(adjustment, "osm-health-plan-adjust", "osm-adjust"),
    assignedActivity(pathReview, "osm-health-path-review", "osm-path"),
    osm, staff, patient, vitals, history, classification, navigation, staffVitals, skip, appointment, score, program, assign, createBaseline, knowSelf, closure, pam, proms, report, final, end, extra, book, reschedule, request, cancellation, review, micro, choice, confidence, pathReview, monthPlan, adjustment, follow, routine, change, dream, chart, hospitalReport]);
}
