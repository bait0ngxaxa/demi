import { it, expect } from "vitest";
import { fixtures, verifyFixture } from "./fixtures.mjs";
import { createdAppointment, matchesQuery, nextWeek } from "./recorder.mjs";
import { registry } from "./registry.mjs";
import { schema } from "./scenario-schema.mjs";

const scenarios = registry();
const staff = suffix => scenarios.get("hospital-staff-" + suffix);

it("only accepts a single new appointment identifier within the expected patient", () => {
  const id = "f99204d8-108d-498b-a344-119cc0fba775";
  const path = "/app/patients/example/appointments";
  expect(createdAppointment(path + "/" + id, path)).toBe(id);
  for (const suffix of ["/new", "/../" + id, "/" + id + "/edit", "/" + id + "%2f", "2/" + id]) {
    expect(createdAppointment(path + suffix, path)).toBeUndefined();
  }
  expect(createdAppointment(path + "/" + id, path.replace("example", "other"))).toBeUndefined();
});

it("uses the Bangkok date boundary and handles the year change", () => {
  expect(nextWeek(Date.parse("2026-12-24T16:59:59Z"))).toBe("2026-12-31T10:30");
  expect(nextWeek(Date.parse("2026-12-24T17:00:00Z"))).toBe("2027-01-01T10:30");
});

it("requires the exact current program and assessment instrument", () => {
  const state = { query: { instrument: "PAM" } };
  const match = query => matchesQuery(new URL("http://localhost/?" + query), state, "one");
  expect(match("programId=one&instrument=PAM")).toBe(true);
  for (const query of ["programId=two&instrument=PAM", "instrument=PAM", "programId=one",
    "programId=one&instrument=PROMS", "programId=one&instrument=PAM&instrument=PAM",
    "programId=one&programId=two&instrument=PAM"]) expect(match(query)).toBe(false);
});

it("restricts staff profiles and shared audit paths to intended contexts", () => {
  for (const scenario of scenarios.values()) {
    if (scenario.role !== "MEMBER") continue;
    expect(schema.safeParse({ ...scenario, role: "OSM" }).success).toBe(scenario.fixture === "round-vitals-ready");
    expect(schema.safeParse({ ...scenario, initial: { ...scenario.initial, path: "/app/admin" } }).success).toBe(false);
  }
  expect(fixtures[staff("round-pam").fixture].verify).not.toBe(fixtures[staff("round-vitals-save").fixture].verify);
});

function intake() {
  const fixture = { accounts: [{ role: "MEMBER", authSubject: "subject" }],
    hospitalId: "h", relationshipId: "r", initialPlan: ["VITALS", "PAM"] };
  let programs = 0;
  const db = {
    user: { findUniqueOrThrow: async () => ({ id: "staff" }) },
    patientHospitalRelationship: { findUniqueOrThrow: async () => ({ patientProfileId: "p" }) },
    hospitalMembership: { count: async () => 1 },
    patientBaseline: { findUniqueOrThrow: async () => ({ id: "baseline" }) },
    patientProgram: {
      count: async () => programs,
      findFirstOrThrow: async ({ where }) => {
        expect(where).toEqual({ patientHospitalRelationshipId: "r", createdByUserId: "staff",
          initialBaselineId: "baseline", status: "ACTIVE" });
        return { id: "created" };
      },
    },
    patientProgramRound: { count: async ({ where }) => Number(where.patientProgramId === "created") },
    patientProgramRoundPlanItem: { findMany: async () => fixture.initialPlan.map(stepCode => ({ stepCode })) },
    auditEvent: { count: async ({ where }) => Number(where.resourceId === "created" && where.actorUserId === "staff") },
  };
  return { db, set: count => { programs = count; }, prepare: () => verifyFixture(db, fixture, staff("program-open")) };
}

it("rejects unavailable membership and a pre-existing program", async () => {
  const denied = intake();
  denied.db.hospitalMembership.count = async () => 0;
  await expect(denied.prepare()).rejects.toThrow();
  const existing = intake();
  existing.set(1);
  await expect(existing.prepare()).rejects.toThrow();
});

it("requires one new program, materialized guideline and audit for its creator", async () => {
  const { prepare, set, db } = intake();
  const post = await prepare();
  await expect(post()).rejects.toThrow();
  set(2);
  await expect(post()).rejects.toThrow();
  set(1);
  await post();
  db.auditEvent.count = async () => 0;
  await expect(post()).rejects.toThrow();
  db.auditEvent.count = async () => 1;
  db.patientProgramRoundPlanItem.findMany = async () => [];
  await expect(post()).rejects.toThrow();
});

it("never warms or opens a future appointment before submission", () => {
  const scenario = staff("appointment-create");
  const future = scenario.completion;
  for (const override of [{ initial: future }, { warmup: [future] }, { fixture: "staff-reschedule" }]) {
    expect(schema.safeParse({ ...scenario, ...override }).success).toBe(false);
  }
});

it("requires the selected activity when reviewing its saved skip reason", () => {
  const state = staff("round-skip").completion;
  for (const query of ["", "?after=PAM", "?after=VITALS", "?step=KNOW_SELF", "?step=VITALS&step=PAM"]) {
    expect(matchesQuery(new URL("http://localhost/" + query), state)).toBe(false);
  }
  expect(matchesQuery(new URL("http://localhost/?step=VITALS"), state)).toBe(true);
});

it.each(["staff-request", "staff-reschedule"])("rejects changed location and associations for %s", async key => {
  const create = key === "staff-request";
  const old = { id: "old", patientHospitalRelationshipId: "patient", createdByUserId: "owner",
    type: "FOLLOW_UP", scheduledAt: new Date("2026-12-01T00:00Z"), assignedOsmUserId: "osm",
    status: "SCHEDULED", responsibleUserId: null, sourceServiceRequestId: null, locationType: "HOME_VISIT",
    locationDetail: "place", note: "note", durationMinutes: 45, osmAssignmentIdAtCreation: "assignment" };
  const rows = [old];
  const db = {
    patientServiceRequest: { count: async () => 1, findFirstOrThrow: async () => ({ id: "request" }) },
    patientAppointment: {
      count: async ({ where } = {}) => rows.filter(row => Object.entries(where ?? {}).every(([field, value]) =>
        value instanceof Date ? row[field].getTime() === value.getTime() : row[field] === value)).length,
      findUniqueOrThrow: async () => old,
    },
    patientOsmAssignment: { count: async () => 1, findFirstOrThrow: async () => ({ id: "assignment" }) },
    auditEvent: { count: async () => 1 },
    appointmentLineNotification: { findMany: async () => [{ state: "SUPPRESSED", eventKind: create ? "CREATED" : "RESCHEDULED" }] },
  };
  const check = await fixtures[key].verify({
    db, actor: { id: "staff" }, fixture: { relationshipId: "patient", appointmentId: "old", hospitalId: "hospital" },
  });
  const changed = { ...old, scheduledAt: new Date("2026-12-31T03:30Z"),
    ...(create ? { id: "new", type: "ASSESSMENT", createdByUserId: "staff", serviceCode: "SCREENING", sourceServiceRequestId: "request" } : {}) };
  const observed = { schedule: "2026-12-31T10:30", appointmentId: changed.id };
  rows[Number(create)] = changed;
  await check(observed);
  for (const field of ["locationType", "assignedOsmUserId", "osmAssignmentIdAtCreation",
    ...(create ? ["sourceServiceRequestId", "serviceCode"] : ["note", "durationMinutes", "locationDetail"])]) {
    rows[Number(create)] = { ...changed, [field]: null };
    await expect(check(observed)).rejects.toThrow();
  }
});

it("requires the new appointment at the entered Thai time and suppressed delivery", async () => {
  const old = { id: "existing", scheduledAt: new Date("2026-12-26T03:30Z"), createdByUserId: "owner",
    patientHospitalRelationshipId: "patient", type: "FOLLOW_UP", status: "SCHEDULED",
    assignedOsmUserId: "osm", responsibleUserId: null, sourceServiceRequestId: null };
  const rows = [old];
  const intents = [{ state: "SUPPRESSED", eventKind: "CREATED" }];
  const db = {
    patientAppointment: {
      findUniqueOrThrow: async () => old,
      count: async ({ where } = {}) => rows.filter(row => Object.entries(where ?? {}).every(([key, value]) =>
        value instanceof Date ? row[key].getTime() === value.getTime() : row[key] === value)).length,
    },
    patientOsmAssignment: { count: async () => 1, findFirstOrThrow: async () => ({ id: "assignment" }) },
    auditEvent: { count: async ({ where }) => Number(where.resourceId === "new" && where.actorUserId === "staff" &&
      where.action === "appointment.created") },
    appointmentLineNotification: { findMany: async () => intents },
  };
  const verify = await fixtures["staff-book"].verify({
    db, actor: { id: "staff" }, fixture: { relationshipId: "patient", appointmentId: old.id },
  });
  const observed = { schedule: "2026-12-31T10:30", appointmentId: "new" };
  await expect(verify(observed)).rejects.toThrow();
  const row = { ...old, locationType: "CLINIC", serviceCode: null, osmAssignmentIdAtCreation: "assignment", id: "new", scheduledAt: new Date("2026-12-31T03:30Z"), createdByUserId: "staff" };
  rows.push(row);
  await verify(observed);
  row.locationType = "HOME_VISIT";
  await expect(verify(observed)).rejects.toThrow();
  row.locationType = "CLINIC";
  for (const change of [{ appointmentId: "existing" }, { appointmentId: "unknown" }, { schedule: "2026-12-31T03:30" }]) {
    await expect(verify({ ...observed, ...change })).rejects.toThrow();
  }
  for (const change of [{ status: "CANCELLED" }, { assignedOsmUserId: "other" }, { responsibleUserId: "second" },
    { patientHospitalRelationshipId: "other" }, { createdByUserId: "owner" }, { sourceServiceRequestId: "other" }]) {
    rows[1] = { ...row, ...change };
    await expect(verify(observed)).rejects.toThrow();
  }
  rows[1] = row;
  intents.push({ state: "QUEUED", eventKind: "CREATED" });
  await expect(verify(observed)).rejects.toThrow();
  intents.length = 0;
  await expect(verify(observed)).rejects.toThrow();
});

it("requires all six opened rounds completed before a first final assessment", async () => {
  const scenario = staff("final-assessment");
  const fixture = { accounts: [{ role: "MEMBER", authSubject: "subject" }],
    hospitalId: "h", relationshipId: "r", programId: "p" };
  const rounds = Array.from({ length: 6 }, (_, i) => ({ roundNumber: i + 1 }));
  let count = 5;
  let assessments = 0;
  const db = {
    user: { findUniqueOrThrow: async () => ({ id: "staff" }) },
    patientHospitalRelationship: { findUniqueOrThrow: async () => ({ patientProfileId: "patient" }) },
    hospitalMembership: { count: async () => 1 },
    patientProgram: { count: async () => 1 },
    patientProgramRound: { findMany: async () => rounds },
    patientProgramRoundCompletion: { count: async () => count },
    patientFinalAssessment: {
      count: async () => assessments,
      findFirstOrThrow: async () => ({ id: "new", serviceDate: new Date("2026-12-15") }),
    },
    auditEvent: { count: async () => 1 },
  };
  const prepare = () => verifyFixture(db, fixture, scenario);
  await expect(prepare()).rejects.toThrow();
  count = 6;
  const check = await prepare();
  assessments = 1;
  await expect(prepare()).rejects.toThrow();
  await expect(check({ assessmentDate: "2026-12-14" })).rejects.toThrow();
  await check({ assessmentDate: "2026-12-15" });
  rounds.push({ roundNumber: 7 });
  assessments = 0;
  await expect(prepare()).rejects.toThrow();
});
