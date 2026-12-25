import { describe, expect, it } from "vitest";

import { latestRoundServiceDate, serviceDatesOfRound } from "./round-service-dates";

const date = (value: string): Date => new Date(`${value}T00:00:00.000Z`);
const rows = {
  roundVitals: [
    { roundNumber: 1, serviceDate: date("2026-12-12") },
    { roundNumber: 2, serviceDate: date("2026-12-01") },
    { roundNumber: 4, serviceDate: date("2026-12-20") },
  ],
  followups: [
    { roundNumber: 1, serviceDate: null },
    { roundNumber: 2, serviceDate: date("2026-12-21") },
  ],
};

describe("round service dates", () => {
  it("takes the latest date of all lower rounds, not only of the one just before", () => {
    expect(latestRoundServiceDate(rows, 1)).toBeNull();
    expect(latestRoundServiceDate(rows, 3)).toEqual({ serviceDate: "2026-12-12", roundNumber: 1 });
    // Follow-up 1 belongs to round 3 and has no date.
    expect(latestRoundServiceDate(rows, 4)).toEqual({ serviceDate: "2026-12-12", roundNumber: 1 });
  });

  it("maps Follow-up k to round k + 2 and names the later round on a tie", () => {
    expect(latestRoundServiceDate(rows)).toEqual({ serviceDate: "2026-12-21", roundNumber: 4 });
    expect(latestRoundServiceDate({
      roundVitals: [{ roundNumber: 1, serviceDate: date("2026-12-12") }],
      followups: [{ roundNumber: 1, serviceDate: date("2026-12-12") }],
    })).toEqual({ serviceDate: "2026-12-12", roundNumber: 3 });
  });

  it("lists the distinct dates of one round and none when it has no date", () => {
    expect(serviceDatesOfRound(rows, 4)).toEqual(["2026-12-20", "2026-12-21"]);
    expect(serviceDatesOfRound(rows, 3)).toEqual([]);
  });
});
