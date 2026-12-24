-- ADR-0023 (H-06): a former visiting อสม. hears that the visit is no longer theirs. A new enum value cannot be used
-- in the transaction that adds it, so the source column and CHECK follow in the next migration.
ALTER TYPE "AppointmentLineNotificationEventKind" ADD VALUE 'OSM_APPOINTMENT_UNASSIGNED';
