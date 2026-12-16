import assert from "node:assert/strict";

export const reason = "ผู้ป่วยแจ้งว่าไม่สะดวกตามเวลาเดิม";

/** @returns {Promise<Function | undefined>} */
export async function prepareVisit({ db, actor, fixture }, visiting, operation) {
  const { appointmentId, relationshipId: patientHospitalRelationshipId, hospitalId } = fixture;
  assert(appointmentId && hospitalId && patientHospitalRelationshipId);
  const regular = await db.osmHospitalRelationship.findUniqueOrThrow({
    where: { id: fixture.osmRelationshipId, hospitalId, status: "ACTIVE" }, select: { userId: true },
  });
  assert.equal(regular.userId !== actor.id, visiting);
  const assignments = () => db.patientOsmAssignment.findMany({
    where: { patientHospitalRelationshipId, endedAt: null }, select: { id: true, osmUserId: true },
  });
  const initial = await assignments();
  assert.equal(initial.length, 1);
  assert.equal(initial[0].osmUserId, regular.userId);
  const appointment = () => db.patientAppointment.findUniqueOrThrow({
    where: { id: appointmentId, patientHospitalRelationshipId, assignedOsmUserId: actor.id,
      osmAssignmentIdAtCreation: initial[0].id, responsibleUserId: null, type: "FOLLOW_UP",
      locationType: "HOME_VISIT", locationDetail: null, status: "SCHEDULED" },
  });
  const original = await appointment();
  assert(original.scheduledAt > new Date());
  async function suppressed() {
    const rows = await db.appointmentLineNotification.findMany({
      where: { appointmentId }, select: { eventKind: true, state: true },
    });
    for (const event of ["CREATED", "OSM_APPOINTMENT_ASSIGNED"]) assert(rows.some(row => row.eventKind === event));
    assert(rows.every(row => row.state === "SUPPRESSED"));
  }
  await suppressed();
  if (!operation) return;
  const version = { sourceAppointmentUpdatedAt: original.updatedAt };
  if (operation === "request") {
    const requests = db.patientAppointmentRescheduleRequest;
    assert.equal(await requests.count({ where: { appointmentId } }), 0);
    const before = await requests.count();
    return async ({ schedule }) => {
      assert.deepEqual(await appointment(), original);
      assert.deepEqual(await assignments(), initial);
      assert.equal(await requests.count(), before + 1);
      const request = await requests.findFirstOrThrow({
        where: { appointmentId, ...version, submittedByUserId: actor.id, status: "PENDING", source: "OSM_PROXY", reason },
        select: { id: true, preferredDatetimes: true },
      });
      assert.deepEqual(request.preferredDatetimes, [new Date(schedule + ":00+07:00")]);
      assert.equal(await db.auditEvent.count({ where: { resourceId: request.id, actorUserId: actor.id,
        resourceType: "PatientAppointmentRescheduleRequest", action: "appointment.reschedule_requested" } }), 1);
      assert.equal(await db.appointmentLineNotification.count({ where: { appointmentId, rescheduleRequestId: request.id,
        eventKind: "OSM_RESCHEDULE_REQUESTED", state: "SUPPRESSED" } }), 1);
      await suppressed();
    };
  }
  const [table, action, fields] = {
    accept: [db.patientAppointmentAssigneeAcceptance, "appointment.assignment_accepted", { ...version, acceptedByUserId: actor.id }],
    acknowledge: [db.patientAppointmentAcknowledgement, "appointment.acknowledged",
      { ...version, recordedByUserId: actor.id, source: "OSM_PROXY" }],
    coordinate: [db.patientAppointmentCoordinationEvent, "appointment.coordination_recorded", { recordedByUserId: actor.id }],
  }[operation];
  const audit = { resourceId: appointmentId, resourceType: "PatientAppointment", actorUserId: actor.id, action };
  assert.equal(await table.count({ where: { appointmentId } }), 0);
  assert.equal(await db.auditEvent.count({ where: audit }), 0);
  const before = await table.count();
  return async () => {
    assert.deepEqual(await appointment(), original);
    assert.deepEqual(await assignments(), initial);
    assert.equal(await table.count(), before + 1);
    assert.equal(await table.count({ where: { appointmentId, ...fields } }), 1);
    assert.equal(await db.auditEvent.count({ where: audit }), 1);
    await suppressed();
  };
}
