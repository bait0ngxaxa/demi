import { roundGuideline } from "@/modules/patient-program-rounds/domain/round-steps";
import { describe, expect, it } from "vitest";

import { emptyBookletProjection } from "../../../../tests/support/service-one-booklet";

import {
  earliestConfidenceRound,
  toPatientProgramServiceOneProjection,
  toPatientProgramServiceOneReportProjection,
  toPatientProgramServiceOneRounds,
  withoutPatientProgramServiceOneRecorders,
  type PatientProgramServiceOneRecord,
} from "./patient-program-service-one-query-service";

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

function record(overrides: Partial<PatientProgramServiceOneRecord> = {}): PatientProgramServiceOneRecord {
  return {
    serviceOneRoutines: [],
    serviceOneFloatingCharts: [],
    serviceOneDreamCards: [],
    serviceOneConfidences: [],
    serviceOneHealthChoices: [],
    serviceOneMicroHabits: [],
    serviceOneMyChanges: [],
    serviceOnePlanReviews: [],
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

describe("Patient Program Service 1 read projection (SR-D8)", () => {
  it("returns empty structural progress before any activity is recorded", () => {
    expect(toPatientProgramServiceOneProjection(record(), 1)).toEqual({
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
      serviceOneRoutines: [
        {
          roundNumber: 1,
          recordedAt,
          recordedByUser,
          routineDate: new Date("2026-08-16T00:00:00.000Z"),
          entries: [{ timeText: "06:00", activity: "ตื่นนอน", adjustment: null }],
          serviceOneArtifactAssociation: null,
        },
      ],
      serviceOneConfidences: [confidence(1, 3), confidence(2, 8)],
    });

    expect(toPatientProgramServiceOneProjection(source, 1)).toMatchObject({
      routine: {
        recorded: true,
        recordedBy: { displayName: "สมชาย ผู้บันทึก" },
        entries: [{ timeText: "06:00", activity: "ตื่นนอน", adjustment: null }],
      },
      confidence: { recorded: true, score: 3 },
    });
    expect(toPatientProgramServiceOneProjection(source, 2)).toMatchObject({
      routine: { recorded: false },
      confidence: { recorded: true, score: 8 },
    });
  });

  it("uses each opened active plan, including round 7 and removed guideline tools", () => {
    const rounds = toPatientProgramServiceOneRounds(record(), [{ roundNumber: 1, planItems: [{ stepCode: "ROUTINE" }] }, { roundNumber: 7, planItems: [{ stepCode: "FLOATING_CHART" }, { stepCode: "CONFIDENCE_RULER" }] }]);
    expect(rounds.map((round) => [round.roundNumber, round.listedTools])).toEqual([[1, ["routine"]], [7, ["floatingChart", "confidence"]]]);
    expect(toPatientProgramServiceOneRounds(record(), [{ roundNumber: 8, planItems: [] }])).toEqual([]);
  });

  it("lists only the tools each round's checklist names", () => {
    const rounds = toPatientProgramServiceOneRounds(record(), Array.from({ length: 6 }, (_, index) => ({ roundNumber: index + 1, planItems: roundGuideline(index + 1).map((step) => ({ stepCode: step.code })) })));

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
      serviceOneArtifactAssociation: null,
    };
    const microHabit = {
      roundNumber: 1,
      recordedAt,
      recordedByUser,
      goal: "ดื่มกาแฟดำ",
      targetDate: new Date("2026-09-01T00:00:00.000Z"),
      contractMade: true,
      companionName: "ลูกสาว",
      serviceOneArtifactAssociation: null,
    };
    const source = record({
      serviceOneRoutines: [routine],
      serviceOneMicroHabits: [microHabit],
      serviceOneHealthChoices: [{
        roundNumber: 4, recordedAt, recordedByUser, choice: "C", importantNow: null, concerns: "กลัวน้ำตาลต่ำ", helperName: null,
        nextTalkDate: null, contactChannels: ["LINE", "OSM"], serviceOneArtifactAssociation: null,
      }],
    });

    expect(toPatientProgramServiceOneProjection(source, 1)).toMatchObject({
      microHabit: { recorded: true, goal: "ดื่มกาแฟดำ", contractMade: true, companionName: "ลูกสาว" },
      healthChoice: { recorded: false },
      planReview: { recorded: false, roundOnePlan: null },
    });
    expect(toPatientProgramServiceOneProjection(source, 4).healthChoice).toMatchObject({ recorded: true, choice: "C", contactChannels: ["LINE", "OSM"] });
    expect(toPatientProgramServiceOneProjection(source, 2).planReview.roundOnePlan).toEqual({
      microHabitGoal: "ดื่มกาแฟดำ",
      microHabitTargetDate: new Date("2026-09-01T00:00:00.000Z"),
      routineAdjustments: [{ timeText: "06:00", activity: "ตื่นนอน", adjustment: "แกว่งแขน 15 นาที" }],
    });
  });

  it("finds the earliest ruler round, the one the report's Before uses (G-D7)", () => {
    expect(earliestConfidenceRound(record())).toBeNull();
    expect(earliestConfidenceRound(record({ serviceOneConfidences: [confidence(3, 4), confidence(2, 7)] }))).toBe(2);
    expect(earliestConfidenceRound(record({ serviceOneConfidences: [confidence(1, 5), confidence(2, 7)] }))).toBe(1);
  });

  it("projects a round 4 chart beside round 1 scores without merging the wellbeing ruler", () => {
    const source = record({
      serviceOneFloatingCharts: [
        {
          roundNumber: 1,
          summary: null,
          recordedAt,
          recordedByUser,
          ...roundOneScores,
          serviceOneArtifactAssociation: null,
        },
        {
          roundNumber: 4,
          summary: "บันทึกรอบสี่",
          recordedAt,
          recordedByUser,
          ...roundFourScores,
          serviceOneArtifactAssociation: null,
        },
      ],
    });

    expect(toPatientProgramServiceOneProjection(source, 4).floatingChart).toMatchObject({
      recorded: true,
      scores: roundFourScores,
      roundOneScores,
    });
    expect(toPatientProgramServiceOneProjection(source, 1).floatingChart.roundOneScores).toBeNull();
  });

  it("keeps a legacy summary-only chart recorded with no score data", () => {
    const projection = toPatientProgramServiceOneProjection(
      record({
        serviceOneFloatingCharts: [{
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
          serviceOneArtifactAssociation: null,
        }],
      }),
      1,
    );

    expect(projection.floatingChart).toMatchObject({ recorded: true, summary: "สรุปเดิม", scores: null });
  });

  it("hides Service 1 recorder names while preserving the patient-readable scores", () => {
    const projection = toPatientProgramServiceOneProjection(
      record({
        serviceOneFloatingCharts: [{
          roundNumber: 1,
          summary: null,
          recordedAt,
          recordedByUser,
          ...roundOneScores,
          serviceOneArtifactAssociation: null,
        }],
      }),
      1,
    );

    expect(withoutPatientProgramServiceOneRecorders(projection).floatingChart).toMatchObject({
      recordedBy: null,
      scores: roundOneScores,
    });
  });

  it("reports round 1 for the Before columns, the earliest ruler (G-D7) and round 3 for the dream card (R1-E)", () => {
    const projection = toPatientProgramServiceOneReportProjection(
      record({
        serviceOneConfidences: [confidence(1, 0), confidence(3, 9)],
        serviceOneDreamCards: [
          {
            roundNumber: 3,
            recordedAt,
            recordedByUser,
            description: null,
            dream: "ความฝัน",
            obstacle: null,
            weeklyGoal: "เดินวันละ 10 นาที",
            serviceOneArtifactAssociation: null,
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
    const projection = toPatientProgramServiceOneProjection(
      record({
        serviceOneRoutines: [
          {
            roundNumber: 2,
            recordedAt,
            recordedByUser,
            routineDate: null,
            entries: [],
            serviceOneArtifactAssociation: {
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
    expect(toPatientProgramServiceOneReportProjection(record({ serviceOneConfidences: [confidence(2, 7), confidence(3, 9)] })).confidence).toMatchObject({ recorded: true, score: 7 });
    expect(toPatientProgramServiceOneReportProjection(record({ serviceOneConfidences: [confidence(1, 2), confidence(2, 7)] })).confidence).toMatchObject({ recorded: true, score: 2 });
    expect(toPatientProgramServiceOneReportProjection(record()).confidence.recorded).toBe(false);
  });
});
