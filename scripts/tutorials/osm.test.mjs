import { expect, it } from "vitest";
import { fixtures, verifyFixture } from "./fixtures.mjs";
import { registry } from "./registry.mjs";
import { osm } from "./composition.mjs";
import { manual } from "./manual.mjs";

const scenarios = registry();

it("keeps assigned instructions and appointment-only boundaries in both OSM guides", () => {
  for (const id of osm.chapters.flatMap(chapter => chapter.scenarios)) {
    const scene = scenarios.get(id);
    expect(scene.devices).toEqual(["desktop", "mobile"]);
    expect(fixtures[scene.fixture].roles).toContain("OSM");
    expect(scene.fixture.startsWith("staff-")).toBe(false);
    expect(JSON.stringify(scene)).not.toMatch(/เจ้าหน้าที่โรงพยาบาล|(?:ดู|รายชื่อ)ผู้ป่วยของโรงพยาบาล|\uFFFD/u);
    if (id.startsWith("osm-one-off-")) {
      expect(fixtures[scene.fixture].stage).toBe("visit");
      expect(manual(scene, "a".repeat(40))).toContain("การได้รับมอบหมายเฉพาะนัด ไม่ได้หมายความว่าได้รับมอบหมายให้ดูแลผู้ป่วยรายนี้เป็นประจำ");
    }
  }
});

it.each(["PAM", "PROMS"])("checks the OSM author, answers and linked first-round %s record", async instrument => {
  const lower = instrument.toLowerCase();
  const round = { patientHospitalRelationshipId: "patient", patientProgramId: "program", roundNumber: 1 };
  const fixture = { hospitalId: "hospital", relationshipId: "patient", programId: "program",
    accounts: [{ role: "OSM", authSubject: "authenticated" }] };
  const record = { id: "screening", submittedAt: new Date(), conductedByUserId: "osm", instrument,
    questionSetKey: "demi-" + lower, questionSetVersion: "booklet-v1", patientProgramId: "program",
    patientHospitalRelationshipId: "patient", responses: { answers: Object.fromEntries(
      Array.from({ length: instrument === "PAM" ? 5 : 4 }, (_, i) => [lower + "-" + (i + 1), 3])) } };
  const activity = { ...round, toolCode: instrument, recordedByUserId: "osm", mode: "RECORDED",
    linkedRecordId: record.id, performedAt: record.submittedAt };
  let count = 0;
  const one = { count: async () => 1 };
  const db = {
    user: { findUniqueOrThrow: async () => ({ id: "osm" }) },
    patientHospitalRelationship: { findUniqueOrThrow: async () => ({ patientProfileId: "profile" }) },
    osmHospitalRelationship: one, patientOsmAssignment: one, patientProgramRound: one,
    patientProgramRoundCompletion: { count: async () => 0 }, patientProgramRoundPlanItem: one,
    screeningAssessment: { count: async () => count, findFirstOrThrow: async ({ where }) => {
      expect(record).toMatchObject(where);
      return record;
    } },
    patientProgramRoundActivity: { count: async ({ where }) => {
      if (count) expect(activity).toMatchObject(where);
      return count;
    } },
    auditEvent: one,
  };
  const verify = await verifyFixture(db, fixture, scenarios.get("osm-round-" + lower));
  await expect(verify()).rejects.toThrow();
  count = 1;
  await verify();
  for (const [target, key, wrong] of [
    [record, "conductedByUserId", "staff"], [record, "patientProgramId", "other"],
    [record, "patientHospitalRelationshipId", "other"], [record, "instrument", "wrong"],
    [record, "questionSetVersion", "other"], [record, "responses", { answers: {} }],
    [activity, "linkedRecordId", "other"], [activity, "roundNumber", 2], [activity, "recordedByUserId", "staff"],
  ]) {
    const correct = target[key];
    target[key] = wrong;
    await expect(verify()).rejects.toThrow();
    target[key] = correct;
  }
  count = 2;
  await expect(verify()).rejects.toThrow();
});
