-- ADR-0023 (H-06): the edit that gives a visit to someone else may also move it, and the former อสม. knows it by its
-- old time. Only OSM_APPOINTMENT_UNASSIGNED carries that time.
ALTER TABLE "AppointmentLineNotification"
  ADD COLUMN "previousScheduledAt" TIMESTAMPTZ(3);

ALTER TABLE "AppointmentLineNotification"
  DROP CONSTRAINT "AppointmentLineNotification_source_event_check",
  ADD CONSTRAINT "AppointmentLineNotification_source_event_check"
    CHECK (
      ("eventKind" IN ('CREATED', 'RESCHEDULED', 'CANCELLED')
        AND "appointmentId" IS NOT NULL AND "patientOsmAssignmentId" IS NULL AND "rescheduleRequestId" IS NULL
        AND "patientServiceRequestId" IS NULL AND "previousScheduledAt" IS NULL)
      OR ("eventKind" = 'OSM_PATIENT_ASSIGNED'
        AND "appointmentId" IS NULL AND "patientOsmAssignmentId" IS NOT NULL AND "rescheduleRequestId" IS NULL
        AND "patientServiceRequestId" IS NULL AND "previousScheduledAt" IS NULL)
      OR ("eventKind" = 'OSM_APPOINTMENT_ASSIGNED'
        AND "appointmentId" IS NOT NULL AND "patientOsmAssignmentId" IS NULL AND "rescheduleRequestId" IS NULL
        AND "patientServiceRequestId" IS NULL AND "previousScheduledAt" IS NULL)
      OR ("eventKind" = 'OSM_APPOINTMENT_UNASSIGNED'
        AND "appointmentId" IS NOT NULL AND "patientOsmAssignmentId" IS NULL AND "rescheduleRequestId" IS NULL
        AND "patientServiceRequestId" IS NULL AND "previousScheduledAt" IS NOT NULL)
      OR ("eventKind" = 'OSM_RESCHEDULE_REQUESTED'
        AND "appointmentId" IS NOT NULL AND "patientOsmAssignmentId" IS NULL AND "rescheduleRequestId" IS NOT NULL
        AND "patientServiceRequestId" IS NULL AND "previousScheduledAt" IS NULL)
      OR ("eventKind" = 'OSM_SERVICE_REQUESTED'
        AND "appointmentId" IS NULL AND "patientOsmAssignmentId" IS NULL AND "rescheduleRequestId" IS NULL
        AND "patientServiceRequestId" IS NOT NULL AND "previousScheduledAt" IS NULL)
    );
