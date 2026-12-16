import { expect, it } from "vitest";
import { prepareVisit } from "./fixtures/visits.mjs";
import { registry } from "./registry.mjs";
import { schema } from "./scenario-schema.mjs";

function visit() {
  const actor = { id: "visitor" };
  const fixture = { hospitalId: "hospital", appointmentId: "visit", relationshipId: "patient", osmRelationshipId: "regular" };
  const initial = { id: "assignment", osmUserId: "regular" };
  const record = { id: "visit", patientHospitalRelationshipId: "patient", assignedOsmUserId: actor.id,
    osmAssignmentIdAtCreation: initial.id, responsibleUserId: null, type: "FOLLOW_UP", status: "SCHEDULED",
    scheduledAt: new Date(Date.now() + 86400000), updatedAt: new Date(), locationType: "HOME_VISIT", locationDetail: null };
  const intents = ["CREATED", "OSM_APPOINTMENT_ASSIGNED"].map(eventKind => ({ eventKind, state: "SUPPRESSED" }));
  let saved = false;
  const db = {
    osmHospitalRelationship: { findUniqueOrThrow: async () => ({ userId: "regular" }) },
    patientOsmAssignment: { findMany: async () => [{ ...initial }] },
    patientAppointment: { findUniqueOrThrow: async ({ where }) => {
      expect(record).toMatchObject(where);
      return { ...record };
    } },
    appointmentLineNotification: { findMany: async () => intents },
    patientAppointmentAssigneeAcceptance: { count: async ({ where } = {}) => {
      if (saved && where) expect(where).toEqual({ appointmentId: "visit", acceptedByUserId: "visitor", sourceAppointmentUpdatedAt: record.updatedAt });
      return Number(saved);
    } },
    auditEvent: { count: async () => Number(saved) },
  };
  return { actor, fixture, db, record, initial, intents, save: () => { saved = true; } };
}

it("rejects a revoked visit and clinical routes in an appointment-only profile", async () => {
  for (const patch of [{ assignedOsmUserId: "another" }, { status: "CANCELLED" }, { scheduledAt: new Date(0) }]) {
    const context = visit();
    Object.assign(context.record, patch);
    await expect(prepareVisit(context, true)).rejects.toThrow();
  }
  await expect(prepareVisit(visit(), false)).rejects.toThrow();
  const scenario = registry().get("osm-one-off-visit");
  expect(schema.safeParse({ ...scenario, role: "MEMBER" }).success).toBe(false);
  const clinical = registry().get("osm-round-pam");
  expect(schema.safeParse({ ...clinical, fixture: scenario.fixture }).success).toBe(false);
  expect(schema.safeParse({ ...scenario, warmup: [clinical.completion] }).success).toBe(false);
});

it("requires acceptance, stable assignment and appointment fields and suppressed intents", async () => {
  const context = visit();
  const verify = await prepareVisit(context, true, "accept");
  await expect(verify()).rejects.toThrow();
  context.save();
  await verify();
  for (const [target, key, value] of [
    [context.initial, "osmUserId", "visitor"], [context.record, "scheduledAt", new Date(0)],
    [context.record, "locationDetail", "different"], [context.record, "note", "unexpected"],
    [context.intents[0], "state", "QUEUED"],
  ]) {
    const old = { ...target };
    target[key] = value;
    await expect(verify()).rejects.toThrow();
    delete target[key];
    Object.assign(target, old);
  }
  await verify();
});
