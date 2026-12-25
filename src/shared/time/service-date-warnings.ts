import type { ServiceDateWarning } from "../save-warnings/save-warning";
import { serviceDateToUtcDate } from "./service-date";

export const SERVICE_DATE_WARNING_AGE_DAYS = 30;

const DAY_MILLISECONDS = 24 * 60 * 60 * 1000;

/** The latest service date among the rounds before the one being recorded. */
export type PreviousServiceDate = { serviceDate: string; roundNumber: number };

/**
 * Dates that are allowed but unlikely. All dates are YYYY-MM-DD on the Asia/Bangkok calendar; `today` comes from the
 * server clock. A future date is refused by its own rule before this one.
 */
export function serviceDateWarnings(
  serviceDate: string,
  today: string,
  previous: PreviousServiceDate | null,
): readonly ServiceDateWarning[] {
  const daysAgo = Math.round(
    (serviceDateToUtcDate(today).getTime() - serviceDateToUtcDate(serviceDate).getTime()) / DAY_MILLISECONDS,
  );

  return [
    ...(previous !== null && serviceDate < previous.serviceDate
      ? [{
          code: "BEFORE_PREVIOUS_ROUND" as const,
          serviceDate,
          previousServiceDate: previous.serviceDate,
          previousRoundNumber: previous.roundNumber,
        }]
      : []),
    ...(daysAgo > SERVICE_DATE_WARNING_AGE_DAYS ? [{ code: "OLDER_THAN_30_DAYS" as const, daysAgo }] : []),
  ];
}
