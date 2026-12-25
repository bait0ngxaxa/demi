import type { AppointmentOverlapWarning } from "@/shared/save-warnings/save-warning";

import { APPOINTMENT_DEFAULT_DURATION_MINUTES } from "./appointment-definitions";

export const APPOINTMENT_OVERLAP_LINE_LIMIT = 3;

const MINUTE_MILLISECONDS = 60 * 1000;

/** A duration is an estimate; without one, an appointment counts as the default length. */
export function effectiveDurationMinutes(durationMinutes: number | null): number {
  return durationMinutes ?? APPOINTMENT_DEFAULT_DURATION_MINUTES;
}

export function appointmentEnd(scheduledAt: Date, durationMinutes: number | null): Date {
  return new Date(scheduledAt.getTime() + effectiveDurationMinutes(durationMinutes) * MINUTE_MILLISECONDS);
}

export type BookedAppointment = {
  scheduledAt: Date;
  durationMinutes: number | null;
  assigneeBusy: boolean;
  patientBusy: boolean;
};

/**
 * The booked appointments that share time with the new one, soonest first: at most three lines, then the number of the
 * others. One that ends when the other starts does not overlap. Who is busy and when, never a name.
 */
export function appointmentOverlapWarnings(
  planned: { scheduledAt: Date; durationMinutes: number | null },
  booked: readonly BookedAppointment[],
): readonly AppointmentOverlapWarning[] {
  const plannedEnd = appointmentEnd(planned.scheduledAt, planned.durationMinutes);
  const overlaps = booked
    .map((appointment) => ({ ...appointment, end: appointmentEnd(appointment.scheduledAt, appointment.durationMinutes) }))
    .filter(({ scheduledAt, end }) => scheduledAt < plannedEnd && planned.scheduledAt < end)
    .sort((left, right) => left.scheduledAt.getTime() - right.scheduledAt.getTime());
  const others = overlaps.length - APPOINTMENT_OVERLAP_LINE_LIMIT;

  return [
    ...overlaps.slice(0, APPOINTMENT_OVERLAP_LINE_LIMIT).map(({ scheduledAt, end, assigneeBusy, patientBusy }) => ({
      code: "APPOINTMENT_OVERLAP" as const,
      startsAt: scheduledAt.toISOString(),
      endsAt: end.toISOString(),
      assigneeBusy,
      patientBusy,
    })),
    ...(others > 0 ? [{ code: "MORE_APPOINTMENT_OVERLAPS" as const, count: others }] : []),
  ];
}
