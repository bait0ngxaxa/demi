import { describe, expect, it } from "vitest";
import type { ProgramRoundFacts, RoundPlanItemFact } from "@/modules/patient-program-rounds/domain/round-steps";
import { completedExtraRounds, projectRoundReports, roundAchieveScore, roundEndedWithoutFollowup, type RoundReport } from "./round-report-projection";

const now = new Date("2026-10-28T00:00:00Z");
function facts(count: number): ProgramRoundFacts {
  const result: ProgramRoundFacts = { programActive: true, preferredName: null, screenings: { PAM: null, PROMS: null }, roundVitals: {}, followups: {}, tools: { CONFIDENCE_RULER: {}, ROUTINE: {}, FLOATING_CHART: {}, DREAM_CARD: {}, HEALTH_CHOICE: {}, MICRO_HABIT: {}, MY_CHANGE: {} }, firstGoalPlan: null, healthPathReviewed: null, completions: {}, skips: {}, rounds: {} };
  for (let round = 1; round <= count; round += 1) {
    const done: RoundPlanItemFact = { id: `done-${round}`, stepCode: "CUSTOM", customTitle: "ทำแล้ว", position: 1, removed: false, done: { at: now, byDisplayName: null, byPatient: true } };
    result.rounds[round] = { planItems: [done, { ...done, id: `todo-${round}`, position: 2, done: null }, { ...done, id: `removed-${round}`, position: 3, removed: true }] };
    result.completions[round] = { completedAt: now, completedByDisplayName: null };
    result.skips[round] = [{ planItemId: `todo-${round}`, stepCode: "CUSTOM", reasonCode: "NOT_DONE_AT_CLOSE", note: null, at: now, byDisplayName: null }];
  }
  return result;
}

describe("flexible round report projection", () => {
  it.each([6, 8, 12])("reports all %i opened rounds without counting removed items or hiding not-done skips", (count) => {
    const rounds = projectRoundReports(facts(count));
    expect(rounds.map((round) => round.roundNumber)).toEqual(Array.from({ length: count }, (_, index) => index + 1));
    expect(completedExtraRounds(rounds)).toBe(count - 6);
    expect(rounds.every((round) => round.doneItems === 1 && round.plannedItems === 2 && round.skippedItems === 1 && round.notDoneAtCloseItems === 1 && round.patientRecordedItems === 1)).toBe(true);
  });
  it("counts a derived health-path item as DONE without counting it as a patient recording action", () => {
    const source = facts(1);
    source.rounds[1] = { planItems: [...(source.rounds[1]?.planItems ?? []), { id: "derived", stepCode: "HEALTH_PATH", customTitle: null, position: 4, removed: false, done: null }] };
    source.roundVitals[1] = { at: now, byDisplayName: null, byPatient: true, recordedAt: now, measurements: ["weight"] };
    expect(projectRoundReports(source)[0]).toMatchObject({ doneItems: 2, patientRecordedItems: 1 });
  });

  it("counts completed extra rounds only, including an opened empty plan in detail", () => {
    const source = facts(8); delete source.completions[8]; source.rounds[8] = { planItems: [] }; source.skips[8] = [];
    const rounds = projectRoundReports(source);
    expect(completedExtraRounds(rounds)).toBe(1);
    expect(rounds[7]).toMatchObject({ completed: false, plannedItems: 0, doneItems: 0, notDoneAtCloseItems: 0 });
  });
});

describe("round Achieve score precedence (AS-1)", () => {
  const base: RoundReport = { roundNumber: 3, title: "ครั้งที่ 3", completed: true, doneItems: 1, plannedItems: 1, skippedItems: 0, notDoneAtCloseItems: 0, patientRecordedItems: 0 };

  it("prefers the staff score, then the Follow-up rate", () => {
    expect(roundAchieveScore({ ...base, achieveScore: 72.5, followup: { ratePercent: 60 } })).toEqual({ kind: "STAFF", percent: 72.5 });
    expect(roundAchieveScore({ ...base, achieveScore: null, followup: { ratePercent: 60 } })).toEqual({ kind: "FOLLOWUP", percent: 60 });
    expect(roundAchieveScore({ ...base, followup: { ratePercent: null } })).toEqual({ kind: "FOLLOWUP_NOT_SCORABLE" });
  });

  it("has no computed score in rounds 1-2 and labels a completed round without Follow-up", () => {
    expect(roundAchieveScore({ ...base, roundNumber: 2, followup: null })).toEqual({ kind: "NOT_RECORDED" });
    expect(roundAchieveScore({ ...base, followup: null })).toEqual({ kind: "NO_FOLLOWUP" });
    expect(roundAchieveScore({ ...base, completed: false, followup: null })).toEqual({ kind: "NOT_RECORDED" });
    expect(roundEndedWithoutFollowup({ ...base, followup: null })).toBe(true);
    expect(roundEndedWithoutFollowup({ ...base, completed: false, followup: null })).toBe(false);
    expect(roundEndedWithoutFollowup({ ...base, roundNumber: 2, followup: null })).toBe(false);
    expect(roundAchieveScore(undefined)).toEqual({ kind: "NOT_RECORDED" });
  });
});
