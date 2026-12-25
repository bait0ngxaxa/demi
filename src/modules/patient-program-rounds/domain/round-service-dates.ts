import type { PreviousServiceDate } from "@/shared/time/service-date-warnings";

import { toProgramRoundNumber } from "./round-catalog";

type DatedRow = { roundNumber: number; serviceDate: Date | null };

/** The rows of one Program that carry a service date; a Follow-up keeps its own number (round - 2). */
export type RoundServiceDateRows = {
  roundVitals: readonly DatedRow[];
  followups: readonly DatedRow[];
};

/** Every recorded service date with its Program round, null dates left out. */
function datedRounds(rows: RoundServiceDateRows): PreviousServiceDate[] {
  // A DATE column reads back as UTC midnight of that calendar date.
  const toEntry = (serviceDate: Date | null, roundNumber: number): PreviousServiceDate[] =>
    serviceDate === null ? [] : [{ serviceDate: serviceDate.toISOString().slice(0, 10), roundNumber }];

  return [
    ...rows.roundVitals.flatMap((row) => toEntry(row.serviceDate, row.roundNumber)),
    ...rows.followups.flatMap((row) => toEntry(row.serviceDate, toProgramRoundNumber(row.roundNumber))),
  ];
}

/** The latest service date of the rounds below `beforeRoundNumber` (of all rounds without it). */
export function latestRoundServiceDate(
  rows: RoundServiceDateRows,
  beforeRoundNumber = Number.POSITIVE_INFINITY,
): PreviousServiceDate | null {
  return datedRounds(rows)
    .filter((entry) => entry.roundNumber < beforeRoundNumber)
    .reduce<PreviousServiceDate | null>(
      (latest, entry) =>
        latest === null ||
        entry.serviceDate > latest.serviceDate ||
        (entry.serviceDate === latest.serviceDate && entry.roundNumber > latest.roundNumber)
          ? entry
          : latest,
      null,
    );
}

/** The distinct service dates recorded in one round: its vitals and, from round 3, its Follow-up. */
export function serviceDatesOfRound(rows: RoundServiceDateRows, roundNumber: number): readonly string[] {
  return [
    ...new Set(
      datedRounds(rows)
        .filter((entry) => entry.roundNumber === roundNumber)
        .map((entry) => entry.serviceDate),
    ),
  ].sort();
}
