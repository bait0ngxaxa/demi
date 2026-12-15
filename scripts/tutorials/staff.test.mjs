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
