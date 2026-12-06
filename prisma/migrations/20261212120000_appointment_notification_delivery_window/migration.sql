-- An appointment-bound LINE notification held back (for example by an exhausted monthly quota) is suppressed
-- once the appointment has started. Additive enum value only; no CHECK constraint lists outcome values.
ALTER TYPE "AppointmentLineNotificationOutcome" ADD VALUE 'DELIVERY_WINDOW_EXPIRED';
