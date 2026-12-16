import { prepareVisit } from "./fixtures/visits.mjs";
import { prepareAssessment } from "./fixtures/assessments.mjs";
import assert from "node:assert/strict";

const profiles = {
  "staff-assignment": { roles: ["MEMBER"], intake: true, patientOnly: true, verify: prepareAssignment },
  "staff-baseline": { roles: ["MEMBER"], stage: "baseline", patientOnly: true, intake: true, verify: prepareBaseline },
  "staff-open": { roles: ["MEMBER"], intake: true, patientOnly: true, verify: prepareProgram },
  "staff-classification": { roles: ["MEMBER"], verify: prepareClassification, patientOnly: true },
  "staff-request": { roles: ["MEMBER"], stage: "request", patientOnly: true, verify: prepareRequest },
  "staff-book": { roles: ["MEMBER"], patientOnly: true, verify: context => appointmentCheck(context, true) },
  "staff-cancel": { roles: ["MEMBER"], patientOnly: true, verify: prepareCancellation },
  "staff-reschedule": { stage: "reschedule", roles: ["MEMBER"], patientOnly: true, verify: context => appointmentCheck(context, false) },
  "staff-appointment": { roles: ["MEMBER"], check: async (db, id, fixture) => {
    assert(fixture.appointmentId);
    assert.equal(await db.patientAppointment.count({ where: {
      id: fixture.appointmentId, patientHospitalRelationshipId: id, status: "SCHEDULED",
      type: "FOLLOW_UP", assignedOsmUserId: { not: null }, scheduledAt: { gt: new Date() },
    } }), 1);
  } },
  "hospital-baseline": { roles: ["MEMBER"], check: async (db, id) => {
    assert.equal(await db.patientBaseline.count({ where: { patientHospitalRelationshipId: id } }), 1);
  } },
  "hospital-directory": { roles: ["MEMBER"] },
  "personal-medication": { roles: ["PATIENT"] },
  "staff-path": { roles: ["MEMBER"], stage: "path", verify: preparePath },
  "staff-goal": { roles: ["MEMBER"], stage: "second", verify: prepareGoal },
  "staff-adjust": { roles: ["MEMBER"], stage: "fourth", verify: prepareAdjustment },
  "staff-follow": { roles: ["MEMBER"], stage: "third", verify: prepareFollow },
  "staff-review": { roles: ["MEMBER"], stage: "second", verify: prepareReview },
  "staff-choice": { roles: ["MEMBER"], verify: ({ db, actor, round }) =>
    bookletCheck(db, actor, round, "HEALTH_CHOICE", db.patientProgramServiceOneHealthChoice,
      "patient_program.service_one.health_choice_recorded", () => ({ choice: "UNDECIDED" })) },
  "staff-ruler": { roles: ["MEMBER"], stage: "second", verify: ({ db, actor, scope }) =>
    bookletCheck(db, actor, { ...scope, roundNumber: 2 }, "CONFIDENCE_RULER", db.patientProgramServiceOneConfidence,
      "patient_program.service_one.confidence_recorded", () => ({ score: 8, improvementPlan: null })) },
  "staff-chart": { roles: ["MEMBER"], verify: ({ db, actor, round }) =>
    bookletCheck(db, actor, round, "FLOATING_CHART", db.patientProgramServiceOneFloatingChart,
      "patient_program.service_one.floating_chart_recorded", () => chartScores) },
  "staff-routine": { roles: ["MEMBER"], verify: prepareRoutine },
  "staff-change": { roles: ["MEMBER"], verify: ({ db, actor, round }) =>
    bookletCheck(db, actor, round, "MY_CHANGE", db.patientProgramServiceOneMyChange,
      "patient_program.service_one.my_change_recorded", () => changeText) },
  "staff-dream": { roles: ["MEMBER"], stage: "third", verify: ({ db, actor, scope }) =>
    bookletCheck(db, actor, { ...scope, roundNumber: 3 }, "DREAM_CARD", db.patientProgramServiceOneDreamCard,
      "patient_program.service_one.dream_card_recorded", () => dreamText) },
  "staff-habit": { roles: ["MEMBER"], verify: prepareHabit },
  "staff-report": { roles: ["MEMBER"], stage: "second" },
  "staff-extra": { roles: ["MEMBER"], stage: "six", verify: prepareExtra },
  "staff-final": { roles: ["MEMBER"], stage: "six", verify: prepareFinal },
  "staff-end": { roles: ["MEMBER"], stage: "assessed", verify: prepareEnd },
  "staff-closing": { roles: ["MEMBER"], closing: true, verify: prepareClosure },
  "staff-pam": { roles: ["MEMBER"], verify: context => prepareAssessment(context, "PAM", 5) },
  "staff-proms": { roles: ["MEMBER"], verify: context => prepareAssessment(context, "PROMS", 4) },
  "staff-name": { roles: ["MEMBER"], verify: prepareName },
  "staff-score": { roles: ["MEMBER"], verify: prepareScore },
  "staff-skip": { roles: ["MEMBER"], verify: prepareSkip },
  "staff-round": { roles: ["MEMBER"], round: true },
  "osm-name": { roles: ["OSM"], verify: prepareName },
  "osm-pam": { roles: ["OSM"], verify: context => prepareAssessment(context, "PAM", 5) },
  "osm-proms": { roles: ["OSM"], verify: context => prepareAssessment(context, "PROMS", 4) },
  "osm-home": { roles: ["OSM"], appointment: true, verify: prepareHomeVisit },
  "osm-appointments": { roles: ["OSM"], appointment: true },
  "osm-visit": { roles: ["OSM"], appointment: true, stage: "visit" },
  "osm-accept": { roles: ["OSM"], appointment: true, verify: context => prepareVisit(context, false, "accept") },
  "osm-acknowledge": { roles: ["OSM"], appointment: true, verify: context => prepareVisit(context, false, "acknowledge") },
  "osm-request": { roles: ["OSM"], appointment: true, verify: context => prepareVisit(context, false, "request") },
  "osm-coordinate": { roles: ["OSM"], appointment: true, verify: context => prepareVisit(context, false, "coordinate") },
  "osm-visit-accept": { roles: ["OSM"], appointment: true, stage: "visit", verify: context => prepareVisit(context, true, "accept") },
  "osm-visit-coordinate": { roles: ["OSM"], appointment: true, stage: "visit", verify: context => prepareVisit(context, true, "coordinate") },
  "osm-directory": { roles: ["OSM"], stage: "directory" },
  "osm-baseline": { roles: ["OSM"], stage: "directory" },
  "osm-report": { roles: ["OSM"], stage: "second" },
  "assigned-round": { roles: ["OSM"] },
  "round-vitals-ready": { roles: ["OSM", "MEMBER"], verify: prepareVitals },
};

function assigned(profile) {
  return { ...profile, roles: ["OSM"] };
}

export const fixtures = {
  ...profiles,
  "osm-choice": assigned(profiles["staff-choice"]),
  "osm-ruler": assigned(profiles["staff-ruler"]),
  "osm-chart": assigned(profiles["staff-chart"]),
  "osm-routine": assigned(profiles["staff-routine"]),
  "osm-change": assigned(profiles["staff-change"]),
  "osm-dream": assigned(profiles["staff-dream"]),
  "osm-habit": assigned(profiles["staff-habit"]),
  "osm-skip": assigned(profiles["staff-skip"]),
  "osm-intake": { roles: ["OSM"], stage: "osm-baseline", intake: true, verify: prepareBaseline },
  "osm-open": { roles: ["OSM"], stage: "osm-open", intake: true, verify: prepareProgram },
  "osm-final": assigned(profiles["staff-final"]),
  "osm-end": assigned(profiles["staff-end"]),
  "osm-history": { roles: ["OSM"], stage: "second" },
  "osm-plan": { roles: ["OSM"], stage: "third", check: async (db, scope) => {
    assert.equal(await db.patientGoalPlan.count({ where: scope }), 1);
  } },
  "osm-repeat": { roles: ["OSM"], stage: "second", verify: ({ db, actor, scope }) => {
    const round = { ...scope, roundNumber: 2 };
    return prepareVitals({ db, actor, round, open: async () => {
      assert.equal(await db.patientProgramRoundCompletion.count({ where: round }), 0);
      assert.equal(await db.patientProgramRound.count({ where: { ...round, patientProgram: { status: "ACTIVE" } } }), 1);
    } });
  } },
  "osm-manage": { roles: ["OSM"], stage: "six", verify: context => prepareExtra(context, true) },
  "osm-extra": assigned(profiles["staff-extra"]),
  "osm-goal": assigned(profiles["staff-goal"]),
  "osm-adjust": assigned(profiles["staff-adjust"]),
  "osm-follow": assigned(profiles["staff-follow"]),
  "osm-review": assigned(profiles["staff-review"]),
  "osm-path": assigned(profiles["staff-path"]),
  "osm-closing": assigned(profiles["staff-closing"]),
};

export const measurements = {
  weight: ["น้ำหนัก (kg)", "64"],
  heightCm: ["ส่วนสูง (cm)", "165"],
  waistCircumference: ["รอบเอว (cm)", "82"],
  bloodSugar: ["น้ำตาลในเลือด / DTX (mg/dL)", "105"],
  systolicBloodPressure: ["ความดันตัวบน (mmHg)", "120"],
  diastolicBloodPressure: ["ความดันตัวล่าง (mmHg)", "78"],
};

/** Only called with the harness client after its guarded reset and seed.
 * @returns {Promise<undefined | (() => Promise<void>)>} */
export async function verifyFixture(db, fixture, scenario) {
  const profile = fixtures[scenario.fixture];
  assert(profile.roles.includes(scenario.role));
  const { hospitalId, relationshipId, programId } = fixture;
  const account = fixture.accounts.find(a => a.role === scenario.role);
  assert(account?.authSubject && hospitalId && relationshipId);
  const actor = await db.user.findUniqueOrThrow({
    where: { authSubject: account.authSubject, status: "ACTIVE" }, select: { id: true, personId: true },
  });
  const relationship = await db.patientHospitalRelationship.findUniqueOrThrow({
    where: { id: relationshipId, hospitalId, endedAt: null }, select: { patientProfileId: true },
  });
  const active = { userId: actor.id, hospitalId, status: "ACTIVE" };
  if (scenario.role === "MEMBER") {
    assert.equal(await db.hospitalMembership.count({ where: { ...active, membershipType: "MEMBER" } }), 1);
    if (profile.patientOnly) return profile.verify({ db, actor, relationship, fixture });
    await profile.check?.(db, relationshipId, fixture);
    if (profile.stage) return verifyHistory(db, actor, fixture, profile);
    if (!profile.verify && !profile.round) return;
  }
  if (scenario.role === "PATIENT") {
    assert.equal(await db.personalMedication.count({ where: {
      patientProfileId: relationship.patientProfileId, patientProfile: { personId: actor.personId },
      medicationName: "ยาลดความดัน", status: "ACTIVE",
    } }), 1);
    return;
  }
  assert(programId);
  if (scenario.role === "OSM") {
    assert.equal(await db.osmHospitalRelationship.count({ where: { ...active, hospital: { status: "ACTIVE" } } }), 1);
    if (profile.appointment) {
      const context = { db, actor, fixture };
      return profile.verify ? profile.verify(context) : prepareVisit(context, profile.stage === "visit");
    }
    assert.equal(await db.patientOsmAssignment.count({ where: {
      patientHospitalRelationshipId: relationshipId, osmUserId: actor.id, endedAt: null,
    } }), 1);
    if (profile.intake) return profile.verify({ db, actor, fixture });
    if (profile.stage === "directory") {
      if (scenario.fixture === "osm-baseline") await profiles["hospital-baseline"].check(db, relationshipId);
      return;
    }
    if (profile.stage) return verifyHistory(db, actor, fixture, profile);
  }
  const round = { patientProgramId: programId, patientHospitalRelationshipId: relationshipId, roundNumber: 1 };
  const open = async () => {
    assert.equal(await db.patientProgramRound.count({ where: { ...round, patientProgram: { status: "ACTIVE" } } }), 1);
    assert.equal(await db.patientProgramRoundCompletion.count({ where: round }), 0);
  };
  await open();
  return profile.verify?.({ db, actor, round, open });
}

async function prepareVitals({ db, actor, round, open }) {
  for (const stepCode of ["VITALS", round.roundNumber === 2 ? "HEALTH_PLAN_REVIEW" : "KNOW_SELF"]) {
    assert.equal(await db.patientProgramRoundPlanItem.count({ where: { ...round, stepCode, removedAt: null } }), 1);
    assert.equal(await db.patientProgramRoundStepSkip.count({ where: { ...round, stepCode } }), 0);
  }
  const vitals = db.patientProgramRoundVitals;
  assert.equal(await vitals.count({ where: round }), 0);
  const before = await vitals.count();
  const audit = { action: "patient_program_round.vitals_recorded", resourceType: "PatientProgramRoundVitals" };
  const events = await db.auditEvent.count({ where: audit });
  return async ({ serviceDate }) => {
    await open();
    assert.equal(await vitals.count(), before + 1);
    const values = Object.fromEntries(Object.entries(measurements).map(([key, [, value]]) => [key, Number(value)]));
    const row = await vitals.findFirstOrThrow({
      where: { ...round, ...values, recordedByUserId: actor.id }, select: { id: true, serviceDate: true },
    });
    // Compare the displayed Bangkok calendar day with the date-only column.
    assert.equal(row.serviceDate.toISOString(), serviceDate + "T00:00:00.000Z");
    assert.equal(await db.auditEvent.count({ where: audit }), events + 1);
    assert.equal(await db.auditEvent.count({ where: { ...audit, resourceId: row.id, actorUserId: actor.id } }), 1);
  };
}

async function prepareSkip({ db, actor, round, open }) {
  const stepCode = "VITALS";
  const item = await db.patientProgramRoundPlanItem.findFirstOrThrow({
    where: { ...round, stepCode, removedAt: null }, select: { id: true },
  });
  const skips = db.patientProgramRoundStepSkip;
  assert.equal(await skips.count({ where: round }), 0);
  assert.equal(await db.patientProgramRoundVitals.count({ where: round }), 0);
  const before = await skips.count();
  const audit = { action: "patient_program_round.step_skipped", resourceType: "PatientProgramRoundStepSkip",
    resourceId: round.patientProgramId, actorUserId: actor.id };
  assert.equal(await db.auditEvent.count({ where: audit }), 0);
  return async () => {
    await open();
    assert.equal(await skips.count(), before + 1);
    assert.equal(await skips.count({ where: { ...round, planItemId: item.id, stepCode,
      reasonCode: "PATIENT_DECLINED", skippedByUserId: actor.id } }), 1);
    assert.equal(await db.patientProgramRoundVitals.count({ where: round }), 0);
    assert.equal(await db.auditEvent.count({ where: audit }), 1);
  };
}

export const exampleScore = "72";

async function prepareScore({ db, actor, round, open }) {
  const scores = db.patientProgramRoundAchieveScore;
  const audit = { action: "patient_program_round.achieve_score_recorded", resourceType: "PatientProgramRoundAchieveScore" };
  assert.equal(await scores.count({ where: round }), 0);
  const before = await scores.count();
  const events = await db.auditEvent.count({ where: audit });
  return async () => {
    await open();
    assert.equal(await scores.count(), before + 1);
    const row = await scores.findFirstOrThrow({
      where: { ...round, score: Number(exampleScore), recordedByUserId: actor.id }, select: { id: true },
    });
    assert.equal(await db.auditEvent.count({ where: audit }), events + 1);
    assert.equal(await db.auditEvent.count({ where: { ...audit, actorUserId: actor.id, resourceId: row.id } }), 1);
  };
}

async function prepareClassification({ db, actor, relationship }) {
  const { patientProfileId } = relationship;
  const current = db.patientClassification;
  const history = db.patientClassificationHistory;
  assert.equal(await current.count({ where: { patientProfileId } }), 0);
  assert.equal(await history.count({ where: { patientProfileId } }), 0);
  const before = await current.count();
  const changes = await history.count();
  return async () => {
    assert.equal(await current.count(), before + 1);
    const row = await current.findFirstOrThrow({
      where: { patientProfileId, classification: "RISK", updatedByUserId: actor.id }, select: { id: true },
    });
    assert.equal(await history.count(), changes + 1);
    assert.equal(await history.count({ where: { patientProfileId, fromClassification: null,
      toClassification: "RISK", changedByUserId: actor.id } }), 1);
    assert.equal(await db.auditEvent.count({ where: {
      action: "patient_classification.created", resourceType: "PatientClassification",
      resourceId: row.id, actorUserId: actor.id,
    } }), 1);
  };
}

async function prepareProgram({ db, actor, fixture }) {
  const patientHospitalRelationshipId = fixture.relationshipId;
  const where = { patientHospitalRelationshipId };
  const baseline = await db.patientBaseline.findUniqueOrThrow({ where, select: { id: true } });
  assert.equal(await db.patientProgram.count({ where }), 0);
  assert(fixture.initialPlan.length > 0);
  const before = await db.patientProgram.count();
  return async () => {
    assert.equal(await db.patientProgram.count(), before + 1);
    const program = await db.patientProgram.findFirstOrThrow({
      where: { ...where, createdByUserId: actor.id, initialBaselineId: baseline.id, status: "ACTIVE" },
      select: { id: true },
    });
    const round = { ...where, patientProgramId: program.id };
    assert.equal(await db.patientProgramRound.count({ where: round }), 1);
    assert.equal(await db.patientProgramRound.count({ where: {
      ...round, roundNumber: 1, openedByUserId: actor.id, origin: "GUIDELINE",
    } }), 1);
    const items = await db.patientProgramRoundPlanItem.findMany({
      where: { ...round, roundNumber: 1, removedAt: null, origin: "GUIDELINE" },
      select: { stepCode: true }, orderBy: { position: "asc" },
    });
    assert.deepEqual(items.map(item => item.stepCode), fixture.initialPlan);
    assert.equal(await db.auditEvent.count({ where: {
      resourceId: program.id, actorUserId: actor.id, action: "patient_program.created", resourceType: "PatientProgram",
    } }), 1);
  };
}

async function prepareAssignment({ db, actor, fixture }) {
  const scope = { patientHospitalRelationshipId: fixture.relationshipId };
  const assignments = db.patientOsmAssignment;
  assert.equal(await assignments.count({ where: scope }), 0);
  assert.equal(await db.patientAppointment.count({ where: scope }), 0);
  assert(fixture.osmRelationshipId);
  const osm = await db.osmHospitalRelationship.findUniqueOrThrow({
    where: { id: fixture.osmRelationshipId, hospitalId: fixture.hospitalId, status: "ACTIVE" },
    select: { userId: true },
  });
  const before = await assignments.count();
  return async () => {
    assert.equal(await assignments.count(), before + 1);
    const row = await assignments.findFirstOrThrow({
      where: { ...scope, endedAt: null, assignedByUserId: actor.id, osmUserId: osm.userId }, select: { id: true },
    });
    assert.equal(await db.auditEvent.count({ where: {
      resourceId: row.id, actorUserId: actor.id, action: "patient.osm_assigned", resourceType: "PatientOsmAssignment",
    } }), 1);
  };
}

export const exampleName = "คุณชาย";

async function prepareName({ db, actor, round, open }) {
  const where = { patientHospitalRelationshipId: round.patientHospitalRelationshipId };
  const profiles = db.patientHospitalProfile;
  const activities = db.patientProgramRoundActivity;
  const entry = { ...round, toolCode: "KNOW_SELF" };
  assert.equal(await profiles.count({ where: { ...where, preferredName: { not: null } } }), 0);
  assert.equal(await activities.count({ where: entry }), 0);
  assert.equal(await db.patientProgramRoundPlanItem.count({ where: {
    ...round, stepCode: "KNOW_SELF", removedAt: null,
  } }), 1);
  const before = await activities.count();
  const audit = { action: "patient_program_round.profile_updated", resourceType: "PatientHospitalProfile",
    resourceId: round.patientHospitalRelationshipId, actorUserId: actor.id };
  assert.equal(await db.auditEvent.count({ where: audit }), 0);
  return async () => {
    await open();
    assert.equal(await profiles.count({ where: { ...where, preferredName: exampleName } }), 1);
    assert.equal(await activities.count(), before + 1);
    assert.equal(await activities.count({ where: { ...entry, mode: "RECORDED", recordedByUserId: actor.id } }), 1);
    assert.equal(await db.auditEvent.count({ where: audit }), 1);
  };
}

async function prepareClosure({ db, actor, round, open }) {
  await open();
  const next = { ...round, roundNumber: 2 };
  const rounds = db.patientProgramRound;
  const plans = db.patientProgramRoundPlanItem;
  const skips = db.patientProgramRoundStepSkip;
  assert.equal(await rounds.count({ where: next }), 0);
  assert.equal(await skips.count({ where: round }), 0);
  assert.equal(await plans.count({ where: { ...round, stepCode: "CUSTOM", doneAt: { not: null } } }), 1);
  const pending = await plans.findMany({
    where: { ...round, removedAt: null, origin: "GUIDELINE" }, select: { id: true },
  });
  assert(pending.length);
  return async () => {
    const closed = await db.patientProgramRoundCompletion.findFirstOrThrow({
      where: { ...round, completedByUserId: actor.id }, select: { id: true },
    });
    assert.equal(await db.auditEvent.count({ where: {
      action: "patient_program_round.completed", actorUserId: actor.id,
      resourceType: "PatientProgramRoundCompletion", resourceId: closed.id,
    } }), 1);
    assert.equal(await skips.count({ where: round }), pending.length);
    assert.equal(await skips.count({ where: { ...round, reasonCode: "NOT_DONE_AT_CLOSE",
      skippedByUserId: actor.id, planItemId: { in: pending.map(item => item.id) } } }), pending.length);
    assert.equal(await rounds.count({ where: { ...next, origin: "GUIDELINE", openedByUserId: actor.id } }), 1);
    assert.equal(await rounds.count({ where: { patientProgramId: round.patientProgramId } }), 2);
    assert.equal(await db.patientProgramRoundCompletion.count({ where: next }), 0);
    assert.equal(await plans.count({ where: { ...next, stepCode: "HEALTHY_PLAN", removedAt: null } }), 1);
  };
}

async function verifyHistory(db, actor, fixture, profile) {
  const scope = { patientProgramId: fixture.programId, patientHospitalRelationshipId: fixture.relationshipId };
  assert(scope.patientProgramId);
  const current = { id: scope.patientProgramId, patientHospitalRelationshipId: fixture.relationshipId, status: "ACTIVE" };
  assert.equal(await db.patientProgram.count({ where: current }), 1);
  const reporting = profile.stage === "second";
  const rounds = await db.patientProgramRound.findMany({
    where: scope, orderBy: { roundNumber: "asc" }, select: { roundNumber: true },
  });
  if (profile.stage === "third" || profile.stage === "fourth") {
    const previous = profile.stage === "third" ? [1, 2] : [1, 2, 3];
    const roundNumber = previous.length + 1;
    assert.deepEqual(rounds.map(row => row.roundNumber), [...previous, roundNumber]);
    assert.equal(await db.patientProgramRoundCompletion.count({ where: { ...scope, roundNumber: { in: previous } } }), previous.length);
    assert.equal(await db.patientProgramRoundCompletion.count({ where: { ...scope, roundNumber } }), 0);
    if (profile.check) return profile.check(db, scope);
    return profile.verify({ db, actor, scope });
  }
  assert.deepEqual(rounds.map(row => row.roundNumber), reporting ? [1, 2] : [1, 2, 3, 4, 5, 6]);
  assert.equal(await db.patientProgramRoundCompletion.count({ where: scope }), reporting ? 1 : profile.stage === "path" ? 5 : 6);
  if (reporting) {
    assert.equal(await db.patientProgramRoundCompletion.count({ where: { ...scope, roundNumber: 1 } }), 1);
    return profile.verify?.({ db, actor, scope });
  }
  assert.equal(await db.patientFinalAssessment.count({ where: scope }), profile.stage === "assessed" ? 1 : 0);
  return profile.verify({ db, actor, scope, current });
}

async function prepareFinal({ db, actor, scope, current }) {
  const assessments = db.patientFinalAssessment;
  const before = await assessments.count();
  return async ({ assessmentDate: serviceDate }) => {
    assert.equal(await assessments.count(), before + 1);
    const row = await assessments.findFirstOrThrow({
      where: { ...scope, recordedByUserId: actor.id, weight: 64 }, select: { id: true, serviceDate: true },
    });
    assert.equal(row.serviceDate.toISOString(), serviceDate + "T00:00:00.000Z");
    assert.equal(await db.patientProgram.count({ where: current }), 1);
    assert.equal(await db.auditEvent.count({ where: {
      action: "patient_final_assessment.created", resourceType: "PatientFinalAssessment",
      resourceId: row.id, actorUserId: actor.id,
    } }), 1);
  };
}

async function prepareEnd({ db, actor, scope, current }) {
  const audit = { action: "patient_program.completed", resourceType: "PatientProgram", resourceId: current.id };
  assert.equal(await db.auditEvent.count({ where: audit }), 0);
  return async () => {
    assert.equal(await db.patientProgram.count({ where: {
      ...current, status: "COMPLETED", completedAt: { not: null },
    } }), 1);
    assert.equal(await db.patientFinalAssessment.count({ where: scope }), 1);
    assert.equal(await db.auditEvent.count({ where: audit }), 1);
    assert.equal(await db.auditEvent.count({ where: { ...audit, actorUserId: actor.id } }), 1);
  };
}

export const extraTitle = "ทบทวนตารางกิจกรรมกับผู้ป่วย";

async function prepareExtra({ db, actor, scope }, removed = false) {
  const round = { ...scope, roundNumber: 7 };
  const plans = db.patientProgramRoundPlanItem;
  assert.equal(await plans.count({ where: round }), 0);
  return async () => {
    assert.equal(await db.patientProgramRound.count({ where: scope }), 7);
    const opened = await db.patientProgramRound.findFirstOrThrow({
      where: { ...round, origin: "EXTRA", openedByUserId: actor.id }, select: { id: true },
    });
    assert.equal(await plans.count({ where: round }), 1);
    const item = await plans.findFirstOrThrow({
      where: { ...round, origin: "ADDED", stepCode: "CUSTOM", customTitle: extraTitle,
        addedByUserId: actor.id, doneAt: null,
        ...(removed ? { removedAt: { not: null }, removedByUserId: actor.id } : { removedAt: null }) }, select: { id: true },
    });
    for (const [resourceId, action, resourceType] of [
      ...(removed ? [[item.id, "patient_program_round_plan_item.removed", "PatientProgramRoundPlanItem"]] : []),
      [opened.id, "patient_program_round.opened", "PatientProgramRound"],
      [item.id, "patient_program_round_plan_item.added", "PatientProgramRoundPlanItem"],
    ]) {
      assert.equal(await db.auditEvent.count({ where: {
        resourceId, action, resourceType, actorUserId: actor.id,
      } }), 1);
    }
  };
}

async function prepareRequest(context) {
  const { db, actor, fixture } = context;
  const where = { patientHospitalRelationshipId: fixture.relationshipId, hospitalId: fixture.hospitalId,
    serviceCode: "SCREENING", status: "PENDING" };
  assert.equal(await db.patientServiceRequest.count({ where }), 1);
  const request = await db.patientServiceRequest.findFirstOrThrow({ where, select: { id: true } });
  assert.equal(await db.patientAppointment.count({ where: { sourceServiceRequestId: request.id } }), 0);
  const verify = await appointmentCheck(context, true, request.id);
  return async observed => {
    await verify(observed);
    assert.equal(await db.patientServiceRequest.count({ where: {
      ...where, id: request.id, status: "STARTED", reviewedByUserId: actor.id, startedByUserId: actor.id,
    } }), 1);
    assert.equal(await db.auditEvent.count({ where: {
      actorUserId: actor.id, resourceId: request.id, resourceType: "PatientServiceRequest",
      action: "PATIENT_SERVICE_REQUEST_STARTED",
    } }), 1);
  };
}

async function prepareHomeVisit(context) {
  await prepareVisit(context, false);
  const { db, actor, fixture } = context;
  const check = await appointmentCheck(context, true, null, true);
  const before = await db.patientAppointment.findUniqueOrThrow({ where: { id: fixture.appointmentId } });
  return async observed => {
    await check(observed);
    assert.deepEqual(await db.patientAppointment.findUniqueOrThrow({ where: { id: fixture.appointmentId } }), before);
    const appointmentId = observed.appointmentId;
    const saved = await db.patientAppointment.findUniqueOrThrow({
      where: { id: appointmentId, assignedOsmUserId: actor.id, locationDetail: null }, select: { updatedAt: true },
    });
    assert.equal(await db.patientAppointmentAssigneeAcceptance.count({ where: { appointmentId,
      acceptedByUserId: actor.id, sourceAppointmentUpdatedAt: saved.updatedAt } }), 1);
    assert.equal(await db.auditEvent.count({ where: { actorUserId: actor.id, resourceId: appointmentId,
      resourceType: "PatientAppointment", action: "appointment.assignment_accepted" } }), 1);
    await prepareVisit(context, false);
  };
}

async function appointmentCheck({ db, actor, fixture }, create, sourceServiceRequestId = null, homeVisit = false) {
  const appointments = db.patientAppointment;
  const patientHospitalRelationshipId = fixture.relationshipId;
  const existing = await appointments.findUniqueOrThrow({
    where: { id: fixture.appointmentId, patientHospitalRelationshipId, type: "FOLLOW_UP", status: "SCHEDULED" },
    select: { assignedOsmUserId: true, scheduledAt: true, createdByUserId: true,
      locationType: true, locationDetail: true, note: true, durationMinutes: true, serviceCode: true,
      osmAssignmentIdAtCreation: true, submissionNonce: true, creationRequestHash: true },
  });
  assert(existing.assignedOsmUserId);
  const scope = { patientHospitalRelationshipId, assignedOsmUserId: existing.assignedOsmUserId,
    responsibleUserId: null, status: "SCHEDULED", sourceServiceRequestId, type: sourceServiceRequestId ? "ASSESSMENT" : "FOLLOW_UP" };
  assert.equal(await db.patientOsmAssignment.count({ where: {
    patientHospitalRelationshipId, osmUserId: existing.assignedOsmUserId, endedAt: null,
  } }), 1);
  assert.equal(await appointments.count({ where: { patientHospitalRelationshipId } }), 1);
  const assignment = await db.patientOsmAssignment.findFirstOrThrow({
    where: { patientHospitalRelationshipId, osmUserId: existing.assignedOsmUserId, endedAt: null },
    select: { id: true },
  });
  const before = await appointments.count();
  return async ({ schedule, appointmentId }) => {
    const id = create ? appointmentId : fixture.appointmentId;
    assert(id && (!create || id !== fixture.appointmentId));
    const scheduledAt = new Date(schedule + ":00+07:00");
    assert(scheduledAt > existing.scheduledAt);
    assert.equal(await appointments.count(), before + Number(create));
    assert.equal(await appointments.count({ where: {
      ...(create ? {
        locationType: sourceServiceRequestId || homeVisit ? "HOME_VISIT" : "CLINIC",
        serviceCode: sourceServiceRequestId ? "SCREENING" : null,
        osmAssignmentIdAtCreation: assignment.id,
      } : existing),
      ...scope, id, scheduledAt, createdByUserId: create ? actor.id : existing.createdByUserId,
    } }), 1);
    assert.equal(await db.auditEvent.count({ where: {
      actorUserId: actor.id, resourceId: id, resourceType: "PatientAppointment",
      action: create ? "appointment.created" : "appointment.rescheduled",
    } }), 1);
    const intents = await db.appointmentLineNotification.findMany({
      where: { appointmentId: id }, select: { state: true, eventKind: true },
    });
    assert(intents.some(row => row.eventKind === (create ? "CREATED" : "RESCHEDULED")));
    assert(intents.every(row => row.state === "SUPPRESSED"));
  };
}

export const habit = "จดกิจกรรมของฉันลงสมุด";
export const reflection = "ตัวอย่าง ผู้ป่วยเล่าว่าได้จดกิจกรรมลงสมุดตามที่ตั้งใจ";

async function prepareReview({ db, actor, scope }) {
  return bookletCheck(db, actor, { ...scope, roundNumber: 2 }, "HEALTH_PLAN_REVIEW",
    db.patientProgramServiceOnePlanReview, "patient_program.service_one.plan_review_recorded",
    () => ({ followedPlan: true, whatHappened: reflection, planAdjusted: false, adjustmentNote: null }));
}

async function prepareHabit({ db, actor, round }) {
  return bookletCheck(db, actor, round, "MICRO_HABIT",
    db.patientProgramServiceOneMicroHabit, "patient_program.service_one.micro_habit_recorded",
    ({ targetDate }) => ({ goal: habit, contractMade: false, targetDate: new Date(targetDate + "T00:00:00Z") }));
}

async function bookletCheck(db, actor, round, toolCode, records, action, expected) {
  const { patientProgramId, roundNumber } = round;
  const where = { patientProgramId, roundNumber };
  assert.equal(await db.patientProgramRoundPlanItem.count({ where: { ...round, stepCode: toolCode, removedAt: null } }), 1);
  assert.equal(await records.count({ where }), 0);
  const before = await records.count();
  return async observed => {
    assert.equal(await records.count(), before + 1);
    const row = await records.findFirstOrThrow({
      where: { ...where, recordedByUserId: actor.id, ...expected(observed) }, select: { id: true, recordedAt: true },
    });
    assert.equal(await db.patientProgramRoundActivity.count({ where: {
      ...round, recordedByUserId: actor.id, linkedRecordId: row.id, toolCode, mode: "RECORDED", performedAt: row.recordedAt,
    } }), 1);
    assert.equal(await db.auditEvent.count({ where: { action, actorUserId: actor.id, resourceId: row.id } }), 1);
  };
}

async function preparePath({ db, actor, scope }) {
  const round = { ...scope, roundNumber: 6 };
  const where = { ...round, toolCode: "HEALTH_PATH" };
  const activities = db.patientProgramRoundActivity;
  assert.equal(await db.patientProgramRoundVitals.count({ where: { ...scope, roundNumber: 1 } }), 1);
  assert.equal(await db.patientProgramRoundCompletion.count({ where: round }), 0);
  assert.equal(await db.patientProgramRoundPlanItem.count({ where: { ...round, stepCode: "HEALTH_PATH_REVIEW", removedAt: null } }), 1);
  assert.equal(await activities.count({ where }), 0);
  return async () => {
    assert.equal(await activities.count({ where }), 1);
    const row = await activities.findFirstOrThrow({
      where: { ...where, mode: "REVIEWED", recordedByUserId: actor.id }, select: { id: true },
    });
    assert.equal(await db.auditEvent.count({ where: {
      resourceId: row.id, actorUserId: actor.id, action: "patient_program_round.activity_reviewed",
      resourceType: "PatientProgramRoundActivity",
    } }), 1);
  };
}

export const otherPlan = "จดกิจกรรมของฉันลงสมุดทุกวัน";

async function prepareGoal({ db, actor, scope }) {
  const goals = db.patientGoalPlan;
  const round = { ...scope, roundNumber: 2 };
  assert.equal(await db.patientProgramRoundPlanItem.count({ where: { ...round, removedAt: null, stepCode: "HEALTHY_PLAN" } }), 1);
  assert.equal(await goals.count({ where: scope }), 0);
  const before = await goals.count();
  return async () => {
    assert.equal(await goals.count(), before + 1);
    assert.equal(await goals.count({ where: scope }), 1);
    const plan = await goals.findFirstOrThrow({
      where: { ...scope, roundNumber: 1, createdByUserId: actor.id, sourceFollowupId: null,
        foodNotSet: true, exerciseNotSet: true, otherPlanText: otherPlan, otherStartDate: null, items: { none: {} } },
      select: { id: true },
    });
    assert.equal(await db.auditEvent.count({ where: {
      action: "goal_plan.created", actorUserId: actor.id, resourceId: plan.id, resourceType: "PatientGoalPlan",
    } }), 1);
    assert.equal(await db.patientProgramRoundCompletion.count({ where: round }), 0);
  };
}

export const progressNote = "ตัวอย่าง ผู้ป่วยแจ้งว่าทำกิจกรรมได้สี่วัน";

async function prepareFollow({ db, actor, scope }) {
  const followups = db.patientFollowup;
  assert.equal(await followups.count({ where: scope }), 0);
  const before = await followups.count();
  assert.equal(await db.patientProgramRoundPlanItem.count({ where: {
    ...scope, roundNumber: 3, stepCode: { in: ["VITALS", "HEALTH_PLAN_REVIEW"] }, removedAt: null,
  } }), 2);
  const plan = await db.patientGoalPlan.findFirstOrThrow({
    where: { ...scope, roundNumber: 1 }, select: { id: true, items: { select: { activityCode: true, targetDays: true } } },
  });
  assert.deepEqual(plan.items, [{ activityCode: "stop_sweet", targetDays: 4 }]);
  return async ({ followupDate: serviceDate }) => {
    assert.equal(await followups.count(), before + 1);
    assert.equal(await followups.count({ where: scope }), 1);
    const row = await followups.findFirstOrThrow({
      where: { ...scope, sourceGoalPlanId: plan.id, createdByUserId: actor.id, roundNumber: 1, appointmentId: null,
        serviceDate: new Date(serviceDate + "T00:00:00Z"), followedPlan: true, planAdjusted: false, hasObstacle: false,
        reflectionNote: progressNote, ...Object.fromEntries(Object.entries(measurements).map(([k, [, v]]) => [k, Number(v)])) },
      select: { id: true, activityProgress: { select: { goalActivityCode: true, achievedDays: true, status: true } } },
    });
    assert.deepEqual(row.activityProgress, [{ goalActivityCode: "stop_sweet", achievedDays: 4, status: "DONE" }]);
    assert.equal(await db.patientGoalPlan.count({ where: scope }), 1);
    assert.equal(await db.auditEvent.count({ where: {
      resourceId: row.id, actorUserId: actor.id, action: "followup.created", resourceType: "PatientFollowup",
    } }), 1);
  };
}

export const chartScores = {
  familyScore: 2, eatingScore: 1, workScore: 2, healthScore: 1, financeScore: 2,
  travelScore: 1, exerciseScore: 2, wellbeingScore: 1,
};
export const changeText = { currentText: "ฉันชอบใช้เวลากับครอบครัว", futureText: "ฉันอยากไปเที่ยวกับครอบครัว" };
export const dreamText = { dream: "ไปเที่ยวกับครอบครัว", weeklyGoal: "คุยกันเรื่องสถานที่ที่อยากไป" };
export const routineEntry = { timeText: "07:00", activity: "รับประทานอาหารเช้า", adjustment: null };

async function prepareRoutine({ db, actor, round }) {
  const records = db.patientProgramServiceOneRoutine;
  const verify = await bookletCheck(db, actor, round, "ROUTINE", records, "patient_program.service_one.routine_recorded",
    ({ routineDate }) => ({ routineDate: new Date(routineDate + "T00:00:00Z") }));
  return async observed => {
    await verify(observed);
    const row = await records.findFirstOrThrow({
      where: { patientProgramId: round.patientProgramId, roundNumber: 1 },
      select: { entries: { select: { timeText: true, activity: true, adjustment: true } } },
    });
    assert.deepEqual(row.entries, [routineEntry]);
  };
}

export const adjustedGoal = "บันทึกสิ่งที่เลือกในแต่ละสัปดาห์";
export const adjustedFood = "จดเครื่องดื่มที่เลือกในวันทำกิจกรรม";

async function prepareAdjustment({ db, actor, scope }) {
  const plans = db.patientGoalPlan;
  assert.equal(await plans.count({ where: scope }), 1);
  const first = await plans.findFirstOrThrow({ where: { ...scope, roundNumber: 1 }, select: { id: true } });
  const source = await db.patientFollowup.findFirstOrThrow({
    where: { ...scope, roundNumber: 2, planAdjusted: true, sourceGoalPlanId: first.id }, select: { id: true },
  });
  assert.equal(await db.patientProgramRoundPlanItem.count({ where: {
    ...scope, roundNumber: 4, removedAt: null, stepCode: "HEALTHY_PLAN",
  } }), 1);
  assert.equal(await plans.count({ where: { sourceFollowupId: source.id } }), 0);
  const before = await plans.count();
  return async () => {
    assert.equal(await plans.count(), before + 1);
    assert.equal(await plans.count({ where: scope }), 2);
    const record = await plans.findFirstOrThrow({
      where: { ...scope, roundNumber: 2, sourceFollowupId: source.id, createdByUserId: actor.id,
        goalCustomText: adjustedGoal, foodPlanText: adjustedFood, foodNotSet: false, exerciseNotSet: true },
      select: { id: true, items: { select: { activityCode: true, targetDays: true } } },
    });
    assert.deepEqual(record.items, [{ activityCode: "stop_sweet", targetDays: 1 }]);
    assert.equal(await db.auditEvent.count({ where: {
      resourceId: record.id, actorUserId: actor.id, action: "goal_plan.created", resourceType: "PatientGoalPlan",
    } }), 1);
  };
}

async function prepareBaseline({ db, actor, fixture }) {
  const where = { patientHospitalRelationshipId: fixture.relationshipId };
  assert.equal(await db.patientBaseline.count({ where }), 0);
  assert.equal(await db.patientProgram.count({ where }), 0);
  const before = await db.patientBaseline.count();
  return async ({ baselineDate: serviceDate }) => {
    assert.equal(await db.patientBaseline.count(), before + 1);
    const saved = await db.patientBaseline.findFirstOrThrow({
      where: { ...where, recordedByUserId: actor.id, weight: 64, recordedOn: new Date(serviceDate + "T00:00:00Z") },
      select: { id: true },
    });
    assert.equal(await db.auditEvent.count({ where: {
      resourceId: saved.id, actorUserId: actor.id, action: "patient_baseline.created", resourceType: "PatientBaseline",
    } }), 1);
    assert.equal(await db.patientProgram.count({ where }), 0);
  };
}

async function prepareCancellation({ db, actor, fixture }) {
  const appointments = db.patientAppointment;
  const id = fixture.appointmentId;
  assert(id);
  const scope = { id, patientHospitalRelationshipId: fixture.relationshipId };
  const original = await appointments.findUniqueOrThrow({
    where: { ...scope, status: "SCHEDULED", type: "FOLLOW_UP", scheduledAt: { gt: new Date() } },
    select: { scheduledAt: true, createdByUserId: true, assignedOsmUserId: true, responsibleUserId: true },
  });
  assert(original.assignedOsmUserId && !original.responsibleUserId);
  const where = { appointmentId: id };
  const audit = { action: "appointment.cancelled", actorUserId: actor.id, resourceType: "PatientAppointment", resourceId: id };
  assert.equal(await db.patientAppointmentCancellationRequest.count({ where }), 0);
  assert.equal(await db.patientAppointmentRescheduleRequest.count({ where }), 0);
  assert.equal(await db.auditEvent.count({ where: audit }), 0);
  const before = await appointments.count();
  return async () => {
    assert.equal(await appointments.count(), before);
    assert.equal(await appointments.count({ where: { ...scope, ...original, status: "CANCELLED", type: "FOLLOW_UP" } }), 1);
    assert.equal(await db.auditEvent.count({ where: audit }), 1);
    const intents = await db.appointmentLineNotification.findMany({ where, select: { eventKind: true, state: true } });
    assert(intents.some(row => row.eventKind === "CANCELLED"));
    assert(intents.every(row => row.state === "SUPPRESSED"));
  };
}
