import { expect, it } from "vitest";
import { verifyFixture, measurements } from "./fixtures.mjs";
import { matchesQuery } from "./recorder.mjs";
import { registry } from "./registry.mjs";
import { schema } from "./scenario-schema.mjs";

const pilot = registry().get("osm-round-vitals-save");
const osm = registry().get("osm-services");

it("allows both OSM profiles but rejects unknown, incompatible and unreachable preparation", () => {
  expect(pilot.fixture).not.toBe(osm.fixture);
  expect(pilot.warmup).toEqual(osm.warmup);
  expect(pilot.warmup).not.toContainEqual(pilot.completion);
  expect(schema.parse({ ...pilot, warmup: undefined }).warmup).toBeUndefined();
  for (const patch of [{ fixture: "invalid" }, { fixture: "personal-medication" },
    { warmup: [{ ...pilot.initial, path: "/outside" }] }, { warmup: [pilot.completion] }]) {
    expect(schema.safeParse({ ...pilot, ...patch }).success).toBe(false);
  }
});

it("verifies the directory value and exact round step without accepting ambiguous parameters", () => {
  const url = query => new URL("http://localhost/?" + query);
  expect(matchesQuery(url("value=สมชาย"), { search: "สมชาย" })).toBe(true);
  expect(matchesQuery(url("value=อื่น"), { search: "สมชาย" })).toBe(false);
  expect(matchesQuery(url("step=KNOW_SELF"), pilot.completion)).toBe(true);
  expect(matchesQuery(url("step=KNOW_SELF&step=PAM"), pilot.completion)).toBe(false);
  expect(matchesQuery(url(""), pilot.completion)).toBe(true);
  expect(matchesQuery(url("step=PAM"), pilot.completion)).toBe(false);
});

function baseline() {
  const rows = [];
  const events = [];
  const count = n => ({ count: async () => n });
  const match = (row, where) => Object.entries(where).every(([k, v]) => row[k] === v);
  const db = {
    user: { findUniqueOrThrow: async () => ({ id: "actor" }) },
    patientHospitalRelationship: { findUniqueOrThrow: async () => ({ patientProfileId: "profile" }) },
    osmHospitalRelationship: count(1), patientOsmAssignment: count(1), patientProgramRound: count(1),
    patientProgramRoundCompletion: count(0), patientProgramRoundPlanItem: count(1), patientProgramRoundStepSkip: count(0),
    patientProgramRoundVitals: {
      count: async ({ where } = {}) => rows.filter(row => match(row, where ?? {})).length,
      findFirstOrThrow: async ({ where }) => {
        const row = rows.find(r => match(r, where));
        if (!row) throw Error("missing");
        return row;
      },
    },
    auditEvent: { count: async ({ where }) => events.filter(e => match(e, where)).length },
  };
  const fixture = { accounts: [{ role: "OSM", authSubject: "subject" }],
    relationshipId: "patient", hospitalId: "hospital", programId: "program" };
  function save(change) {
    rows.push({ id: "record", patientHospitalRelationshipId: "patient", patientProgramId: "program",
      serviceDate: new Date("2026-12-14"), roundNumber: 1, recordedByUserId: "actor",
      ...Object.fromEntries(Object.entries(measurements).map(([k, [, v]]) => [k, Number(v)])), ...change });
    events.push({ action: "patient_program_round.vitals_recorded", resourceType: "PatientProgramRoundVitals",
      resourceId: "record", actorUserId: "actor" });
  }
  return { db, prepare: async () => {
    const post = await verifyFixture(db, fixture, pilot);
    return () => post({ serviceDate: "2026-12-14" });
  }, save, events };
}

it("rejects missing assignment and existing measurements before recording", async () => {
  const missing = baseline();
  missing.db.patientOsmAssignment.count = async () => 0;
  await expect(missing.prepare()).rejects.toThrow();
  const existing = baseline();
  existing.save();
  await expect(existing.prepare()).rejects.toThrow();
});

it("rejects navigation alone, duplicate submissions and incorrect persisted associations or values", async () => {
  for (const change of [{ serviceDate: new Date("2026-12-13") }, { weight: 1 }, { patientProgramId: "other" }, { roundNumber: 2 },
    { recordedByUserId: "other" }, { patientHospitalRelationshipId: "other" }]) {
    const { prepare, save } = baseline();
    const verify = await prepare();
    save(change);
    await expect(verify()).rejects.toThrow();
  }
  const { prepare, save, events } = baseline();
  const verify = await prepare();
  await expect(verify()).rejects.toThrow();
  save();
  await verify();
  events.push(events[0]);
  await expect(verify()).rejects.toThrow();
  save();
  await expect(verify()).rejects.toThrow();
});

it("requires an active hospital relationship for OSM recording", async () => {
  const inactive = baseline();
  inactive.db.osmHospitalRelationship.count = async () => 0;
  await expect(inactive.prepare()).rejects.toThrow();
});

it.each(["know-self", "pam", "proms"])("uses assigned OSM navigation and rejects staff fixtures for %s", suffix => {
  const scenarios = registry();
  const activity = scenarios.get("osm-round-" + suffix);
  expect(activity.role).toBe("OSM");
  expect(activity.steps.slice(0, 3)).toEqual(osm.steps.slice(0, 3));
  const staff = scenarios.get("hospital-staff-round-" + suffix);
  expect(schema.safeParse({ ...activity, fixture: staff.fixture }).success).toBe(false);
  expect(schema.safeParse({ ...staff, fixture: activity.fixture }).success).toBe(false);
});
