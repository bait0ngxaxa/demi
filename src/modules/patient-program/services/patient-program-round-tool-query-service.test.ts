import { roundGuideline } from "@/modules/patient-program-rounds/domain/round-steps";
import { describe, expect, it } from "vitest";

import { emptyBookletProjection } from "../../../../tests/support/round-tool-booklet";

import {
  earliestConfidenceRound,
  toPatientProgramRoundToolProjection,
  toPatientProgramRoundToolReportProjection,
  toPatientProgramRoundToolRounds,
  withoutPatientProgramRoundToolRecorders,
  type PatientProgramRoundToolRecord,
} from "./patient-program-round-tool-query-service";

const recordedAt = new Date("2026-08-20T05:00:00.000Z");
const artifactUploadedAt = new Date("2026-08-21T01:00:00.000Z");
const evidenceAssociatedAt = new Date("2026-08-21T05:00:00.000Z");

const recordedByUser = {
  id: "staff-user",
  person: {
    givenName: "สมชาย",
    familyName: "ผู้บันทึก",
  },
};
const roundOneScores = {
  familyScore: -5,
  eatingScore: -4,
  workScore: -3,
  healthScore: -2,
  financeScore: -1,
  travelScore: 0,
  exerciseScore: 1,
  wellbeingScore: 5,
};
const roundFourScores = {
  familyScore: 5,
  eatingScore: 4,
  workScore: 3,
  healthScore: 2,
  financeScore: 1,
  travelScore: 0,
  exerciseScore: -1,
  wellbeingScore: -5,
};

function record(overrides: Partial<PatientProgramRoundToolRecord> = {}): PatientProgramRoundToolRecord {
  return {
    roundRoutines: [],
    roundFloatingCharts: [],
    roundDreamCards: [],
    roundConfidences: [],
    roundHealthChoices: [],
    roundMicroHabits: [],
    roundMyChanges: [],
    roundPlanReviews: [],
    ...overrides,
  };
}

const confidence = (roundNumber: number, score: number) => ({
  roundNumber,
  recordedAt,
  recordedByUser,
  score,
  improvementPlan: "แผนสะท้อนผล",
});

describe("Patient Program round tool read projection (SR-D8)", () => {
  it("returns empty structural progress before any activity is recorded", () => {
    expect(toPatientProgramRoundToolProjection(record(), 1)).toEqual({
      routine: { recorded: false, recordedAt: null, recordedBy: null, routineDate: null, entries: [], evidence: null },
      floatingChart: {
        recorded: false,
        recordedAt: null,
        recordedBy: null,
        summary: null,
        scores: null,
        roundOneScores: null,
        evidence: null,
      },
      dreamCard: {
        recorded: false,
        recordedAt: null,
        recordedBy: null,
        description: null,
        dream: null,
        obstacle: null,
        weeklyGoal: null,
        evidence: null,
      },
      confidence: { recorded: false, recordedAt: null, recordedBy: null, score: null, improvementPlan: null },
      ...emptyBookletProjection(),
    });
  });

  it("projects only the requested round, so a later round never overwrites round 1", () => {
    const source = record({
      roundRoutines: [
        {
          roundNumber: 1,
          recordedAt,
          recordedByUser,
          routineDate: new Date("2026-08-16T00:00:00.000Z"),
          entries: [{ timeText: "06:00", activity: "ตื่นนอน", adjustment: null }],
          roundToolArtifact: null,
        },
      ],
      roundConfidences: [confidence(1, 3), confidence(2, 8)],
    });

    expect(toPatientProgramRoundToolProjection(source, 1)).toMatchObject({
      routine: {
        recorded: true,
        recordedBy: { displayName: "สมชาย ผู้บันทึก" },
        entries: [{ timeText: "06:00", activity: "ตื่นนอน", adjustment: null }],
      },
      confidence: { recorded: true, score: 3 },
    });
    expect(toPatientProgramRoundToolProjection(source, 2)).toMatchObject({
      routine: { recorded: false },
      confidence: { recorded: true, score: 8 },
    });
  });

  it("uses each opened active plan, including round 7 and removed guideline tools", () => {
    const rounds = toPatientProgramRoundToolRounds(record(), [{ roundNumber: 1, planItems: [{ stepCode: "ROUTINE" }] }, { roundNumber: 7, planItems: [{ stepCode: "FLOATING_CHART" }, { stepCode: "CONFIDENCE_RULER" }] }]);
    expect(rounds.map((round) => [round.roundNumber, round.listedTools])).toEqual([[1, ["routine"]], [7, ["floatingChart", "confidence"]]]);
    expect(toPatientProgramRoundToolRounds(record(), [{ roundNumber: 8, planItems: [] }])).toEqual([]);
  });

  it("lists only the tools each round's checklist names", () => {
    const rounds = toPatientProgramRoundToolRounds(record(), Array.from({ length: 6 }, (_, index) => ({ roundNumber: index + 1, planItems: roundGuideline(index + 1).map((step) => ({ stepCode: step.code })) })));

    expect(rounds.map((round) => [round.roundNumber, round.listedTools])).toEqual([
      [1, ["routine", "floatingChart", "healthChoice", "microHabit", "myChange"]],
      [2, ["confidence", "microHabit", "planReview"]],
      [3, ["dreamCard", "confidence", "microHabit"]],
      [4, ["routine", "floatingChart", "healthChoice", "microHabit"]],
      [5, ["routine", "myChange"]],
      [6, ["confidence"]],
    ]);
  });

  it("projects the booklet records of their round and the round-1 plan round 2 reviews (G-D2..G-D4)", () => {
    const routine = {
      roundNumber: 1,
      recordedAt,
      recordedByUser,
      routineDate: new Date("2026-08-16T00:00:00.000Z"),
      entries: [
        { timeText: "06:00", activity: "ตื่นนอน", adjustment: "แกว่งแขน 15 นาที" },
        { timeText: null, activity: "ทานข้าว", adjustment: null },
      ],
      roundToolArtifact: null,
    };
    const microHabit = {
      roundNumber: 1,
      recordedAt,
      recordedByUser,
      goal: "ดื่มกาแฟดำ",
      targetDate: new Date("2026-09-01T00:00:00.000Z"),
      contractMade: true,
      companionName: "ลูกสาว",
      roundToolArtifact: null,
    };
    const source = record({
      roundRoutines: [routine],
      roundMicroHabits: [microHabit],
      roundHealthChoices: [{
        roundNumber: 4, recordedAt, recordedByUser, choice: "C", importantNow: null, concerns: "กลัวน้ำตาลต่ำ", helperName: null,
        nextTalkDate: null, contactChannels: ["LINE", "OSM"], roundToolArtifact: null,
      }],
    });

    expect(toPatientProgramRoundToolProjection(source, 1)).toMatchObject({
      microHabit: { recorded: true, goal: "ดื่มกาแฟดำ", contractMade: true, companionName: "ลูกสาว" },
      healthChoice: { recorded: false },
      planReview: { recorded: false, roundOnePlan: null },
    });
    expect(toPatientProgramRoundToolProjection(source, 4).healthChoice).toMatchObject({ recorded: true, choice: "C", contactChannels: ["LINE", "OSM"] });
    expect(toPatientProgramRoundToolProjection(source, 2).planReview.roundOnePlan).toEqual({
      microHabitGoal: "ดื่มกาแฟดำ",
      microHabitTargetDate: new Date("2026-09-01T00:00:00.000Z"),
      routineAdjustments: [{ timeText: "06:00", activity: "ตื่นนอน", adjustment: "แกว่งแขน 15 นาที" }],
    });
  });

  it("finds the earliest ruler round, the one the report's Before uses (G-D7)", () => {
    expect(earliestConfidenceRound(record())).toBeNull();
    expect(earliestConfidenceRound(record({ roundConfidences: [confidence(3, 4), confidence(2, 7)] }))).toBe(2);
    expect(earliestConfidenceRound(record({ roundConfidences: [confidence(1, 5), confidence(2, 7)] }))).toBe(1);
  });

  it("projects a round 4 chart beside round 1 scores without merging the wellbeing ruler", () => {
    const source = record({
      roundFloatingCharts: [
        {
          roundNumber: 1,
          summary: null,
          recordedAt,
          recordedByUser,
          ...roundOneScores,
          roundToolArtifact: null,
        },
        {
          roundNumber: 4,
          summary: "บันทึกรอบสี่",
          recordedAt,
          recordedByUser,
          ...roundFourScores,
          roundToolArtifact: null,
        },
      ],
    });

    expect(toPatientProgramRoundToolProjection(source, 4).floatingChart).toMatchObject({
      recorded: true,
      scores: roundFourScores,
      roundOneScores,
    });
    expect(toPatientProgramRoundToolProjection(source, 1).floatingChart.roundOneScores).toBeNull();
  });

  it("keeps a legacy summary-only chart recorded with no score data", () => {
    const projection = toPatientProgramRoundToolProjection(
      record({
        roundFloatingCharts: [{
          roundNumber: 1,
          summary: "สรุปเดิม",
          recordedAt,
          recordedByUser,
          familyScore: null,
          eatingScore: null,
          workScore: null,
          healthScore: null,
          financeScore: null,
          travelScore: null,
          exerciseScore: null,
          wellbeingScore: null,
          roundToolArtifact: null,
        }],
      }),
      1,
    );

    expect(projection.floatingChart).toMatchObject({ recorded: true, summary: "สรุปเดิม", scores: null });
  });

  it("hides round tool recorder names while preserving the patient-readable scores", () => {
    const projection = toPatientProgramRoundToolProjection(
      record({
        roundFloatingCharts: [{
          roundNumber: 1,
          summary: null,
          recordedAt,
          recordedByUser,
          ...roundOneScores,
          roundToolArtifact: null,
        }],
      }),
      1,
    );

    expect(withoutPatientProgramRoundToolRecorders(projection).floatingChart).toMatchObject({
      recordedBy: null,
      scores: roundOneScores,
    });
  });

  it("reports round 1 for the Before columns, the earliest ruler (G-D7) and round 3 for the dream card (R1-E)", () => {
    const projection = toPatientProgramRoundToolReportProjection(
      record({
        roundConfidences: [confidence(1, 0), confidence(3, 9)],
        roundDreamCards: [
          {
            roundNumber: 3,
            recordedAt,
            recordedByUser,
            description: null,
            dream: "ความฝัน",
            obstacle: null,
            weeklyGoal: "เดินวันละ 10 นาที",
            roundToolArtifact: null,
          },
        ],
      }),
    );

    expect(projection).toMatchObject({
      confidence: { recorded: true, score: 0, improvementPlan: "แผนสะท้อนผล" },
      dreamCard: { recorded: true, dream: "ความฝัน", weeklyGoal: "เดินวันละ 10 นาที" },
    });
    expect(JSON.stringify(projection)).not.toContain("clinical");
  });

  it("projects an attached artifact without exposing its storage key", () => {
    const artifactId = "66666666-6666-4666-8666-666666666666";
    const projection = toPatientProgramRoundToolProjection(
      record({
        roundRoutines: [
          {
            roundNumber: 2,
            recordedAt,
            recordedByUser,
            routineDate: null,
            entries: [],
            roundToolArtifact: {
              createdAt: evidenceAssociatedAt,
              patientEvidenceArtifact: {
                id: artifactId,
                mediaType: "image/jpeg",
                byteSize: 1024,
                createdAt: artifactUploadedAt,
              },
            },
          },
        ],
      }),
      2,
    );

    expect(projection.routine.evidence).toEqual({
      artifactId,
      mediaType: "image/jpeg",
      byteSize: 1024,
      uploadedAt: artifactUploadedAt,
      associatedAt: evidenceAssociatedAt,
    });
    expect(JSON.stringify(projection)).not.toContain("storageObjectKey");
  });
});

describe("report Before ruler (G-D7)", () => {
  it("reads the round-2 ruler for a booklet-guideline Program and the round-1 ruler for an older one", () => {
    expect(toPatientProgramRoundToolReportProjection(record({ roundConfidences: [confidence(2, 7), confidence(3, 9)] })).confidence).toMatchObject({ recorded: true, score: 7 });
    expect(toPatientProgramRoundToolReportProjection(record({ roundConfidences: [confidence(1, 2), confidence(2, 7)] })).confidence).toMatchObject({ recorded: true, score: 2 });
    expect(toPatientProgramRoundToolReportProjection(record()).confidence.recorded).toBe(false);
  });
});
