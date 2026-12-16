import assert from "node:assert/strict";

export async function prepareAssessment({ db, actor, round, open }, instrument, total) {
  const { patientProgramId, patientHospitalRelationshipId } = round;
  const assessments = db.screeningAssessment;
  const activities = db.patientProgramRoundActivity;
  const entry = { ...round, toolCode: instrument };
  assert.equal(await db.patientProgramRoundPlanItem.count({ where: {
    ...round, removedAt: null, stepCode: instrument,
  } }), 1);
  assert.equal(await assessments.count({ where: { patientProgramId } }), 0);
  assert.equal(await activities.count({ where: entry }), 0);
  const before = await assessments.count();
  const prefix = instrument.toLowerCase();
  const answers = Object.fromEntries(Array.from({ length: total }, (_, i) => [prefix + "-" + (i + 1), 3]));
  return async () => {
    await open();
    assert.equal(await assessments.count(), before + 1);
    const row = await assessments.findFirstOrThrow({
      where: { patientProgramId, patientHospitalRelationshipId, conductedByUserId: actor.id, instrument,
        questionSetKey: "demi-" + prefix, questionSetVersion: "booklet-v1" },
      select: { id: true, responses: true, submittedAt: true },
    });
    assert.deepEqual(row.responses, { answers });
    assert.equal(await activities.count({ where: { ...entry, recordedByUserId: actor.id, mode: "RECORDED",
      linkedRecordId: row.id, performedAt: row.submittedAt } }), 1);
    assert.equal(await db.auditEvent.count({ where: {
      action: "screening.submitted", resourceType: "ScreeningAssessment", actorUserId: actor.id, resourceId: row.id,
    } }), 1);
  };
}
