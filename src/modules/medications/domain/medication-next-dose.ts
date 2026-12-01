import { toMedicationTimeCarrier } from "./medication-local-time";
import { MEDICATION_LOCAL_TIME_PATTERN } from "./personal-medication-definitions";

export type NextMedicationDoseToday = { localTime: string; count: number };

const BANGKOK_CLOCK = new Intl.DateTimeFormat("en-US-u-ca-gregory-nu-latn", {
  timeZone: "Asia/Bangkok", hourCycle: "h23", hour: "2-digit", minute: "2-digit", second: "2-digit",
});

/** Seconds since 00:00 on today's Asia/Bangkok calendar date. */
function bangkokSecondOfDay(now: Date): number {
  const parts = new Map(BANGKOK_CLOCK.formatToParts(now).map((part) => [part.type, Number(part.value)]));
  return (parts.get("hour") ?? 0) * 3600 + (parts.get("minute") ?? 0) * 60 + (parts.get("second") ?? 0);
}

function minuteOfDay(localTime: string): number {
  const carrier = toMedicationTimeCarrier(localTime);
  return carrier.getUTCHours() * 60 + carrier.getUTCMinutes();
}

/**
 * The earliest ACTIVE medication schedule time strictly later than `now` on the same Asia/Bangkok day,
 * with how many medications are due then. Nothing rolls over past midnight: after the last dose it is null.
 */
export function nextMedicationDoseToday(
  items: readonly { schedules: readonly { localTime: string }[] }[],
  now: Date,
): NextMedicationDoseToday | null {
  if (!Number.isFinite(now.getTime())) return null;
  const nowSecond = bangkokSecondOfDay(now);
  // Each medication's own next time today; a medication counts once even if listed twice at that time.
  const upcoming = items.flatMap((item) => {
    const minutes = item.schedules
      .map(({ localTime }) => localTime)
      .filter((localTime) => MEDICATION_LOCAL_TIME_PATTERN.test(localTime))
      .map((localTime) => ({ localTime, minute: minuteOfDay(localTime) }))
      .filter(({ minute }) => minute * 60 > nowSecond)
      .sort((left, right) => left.minute - right.minute);
    return minutes.slice(0, 1);
  });
  const earliest = upcoming.reduce<{ localTime: string; minute: number } | null>(
    (best, candidate) => best === null || candidate.minute < best.minute ? candidate : best,
    null,
  );
  if (earliest === null) return null;
  return { localTime: earliest.localTime, count: upcoming.filter(({ minute }) => minute === earliest.minute).length };
}
