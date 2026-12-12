import { describe, expect, it } from "vitest";

import {
  FLOATING_CHART_SCORE_FIELDS,
  patientProgramServiceOneConfidenceRequestSchema,
  patientProgramServiceOneDreamCardRequestSchema,
  patientProgramServiceOneFloatingChartRequestSchema,
  patientProgramServiceOneHealthChoiceRequestSchema,
  patientProgramServiceOneMicroHabitRequestSchema,
  patientProgramServiceOneMyChangeRequestSchema,
  patientProgramServiceOnePlanReviewRequestSchema,
  patientProgramServiceOneRoutineRequestSchema,
} from "./patient-program-service-one-schemas";

const patientProgramId = "11111111-1111-4111-8111-111111111111";
const floatingChartScores = {
  familyScore: -5,
  eatingScore: -4,
  workScore: -3,
  healthScore: -2,
  financeScore: -1,
  travelScore: 0,
  exerciseScore: 5,
  wellbeingScore: 4,
};

describe("Patient Program Service 1 schemas", () => {
  it("normalizes optional reflection text and accepts a routine record", () => {
    expect(
      patientProgramServiceOneRoutineRequestSchema.safeParse({ patientProgramId, roundNumber: 1, routineDate: "2026-10-22", entries: [] })
        .success,
    ).toBe(true);
    expect(
      patientProgramServiceOneFloatingChartRequestSchema.parse({
        patientProgramId,
        roundNumber: 4,
        ...floatingChartScores,
        summary: "  สรุปจากกราฟ  ",
      }),
    ).toEqual({ patientProgramId, roundNumber: 4, ...floatingChartScores, summary: "สรุปจากกราฟ" });
    expect(
      patientProgramServiceOneDreamCardRequestSchema.parse({
        patientProgramId,
        roundNumber: 3,
        dream: "  อยากไปเที่ยวทะเล  ",
        obstacle: "   ",
        weeklyGoal: " เดินวันละ 10 นาที ",
      }),
    ).toEqual({ patientProgramId, roundNumber: 3, dream: "อยากไปเที่ยวทะเล", obstacle: null, weeklyGoal: "เดินวันละ 10 นาที" });
  });

  it.each(FLOATING_CHART_SCORE_FIELDS)("requires an integer from −5 to 5 for %s", (field) => {
    const input = { patientProgramId, roundNumber: 1, ...floatingChartScores };
    const missing = { ...input };
    delete missing[field];

    expect(patientProgramServiceOneFloatingChartRequestSchema.safeParse(missing).success).toBe(false);
    for (const value of [1.5, -6, 6]) {
      expect(
        patientProgramServiceOneFloatingChartRequestSchema.safeParse({ ...input, [field]: value }).success,
      ).toBe(false);
    }
  });

  it("accepts the minimum, water line and maximum scores with no summary", () => {
    const parsed = patientProgramServiceOneFloatingChartRequestSchema.parse({
      patientProgramId,
      roundNumber: 1,
      familyScore: -5,
      eatingScore: 0,
      workScore: 5,
      healthScore: -5,
      financeScore: 0,
      travelScore: 5,
      exerciseScore: -5,
      wellbeingScore: 0,
    });

    expect(parsed).toMatchObject({ patientProgramId, roundNumber: 1, summary: null });
    expect(parsed.wellbeingScore).toBe(0);
  });

  it("requires the dream and this week's small goal (R2-G)", () => {
    const card = { patientProgramId, roundNumber: 3, dream: "อยากไปเที่ยวทะเล", weeklyGoal: "เดินวันละ 10 นาที" };

    expect(patientProgramServiceOneDreamCardRequestSchema.safeParse(card).success).toBe(true);
    expect(patientProgramServiceOneDreamCardRequestSchema.safeParse({ ...card, dream: "  " }).success).toBe(false);
    expect(patientProgramServiceOneDreamCardRequestSchema.safeParse({ ...card, weeklyGoal: undefined }).success).toBe(false);
    expect(patientProgramServiceOneDreamCardRequestSchema.safeParse({ ...card, description: "เดิม" }).success).toBe(false);
  });

  it("takes a dated life table of up to 24 rows, each with กิจวัตรประจำวัน (R2-G)", () => {
    const table = { patientProgramId, roundNumber: 1, routineDate: "2026-10-22" };
    const row = { timeText: " 06:00 ", activity: " ตื่นนอน ", adjustment: "" };

    expect(patientProgramServiceOneRoutineRequestSchema.parse({ ...table, entries: [row] }).entries).toEqual([
      { timeText: "06:00", activity: "ตื่นนอน", adjustment: null },
    ]);
    expect(
      patientProgramServiceOneRoutineRequestSchema.safeParse({ ...table, entries: Array.from({ length: 24 }, () => row) }).success,
    ).toBe(true);
    expect(
      patientProgramServiceOneRoutineRequestSchema.safeParse({ ...table, entries: Array.from({ length: 25 }, () => row) }).success,
    ).toBe(false);
    expect(patientProgramServiceOneRoutineRequestSchema.safeParse({ ...table, entries: [{ ...row, activity: " " }] }).success).toBe(
      false,
    );
    expect(patientProgramServiceOneRoutineRequestSchema.safeParse({ patientProgramId, roundNumber: 1, entries: [] }).success).toBe(
      false,
    );
  });

  it("requires a round number 1-6 (SR-D8)", () => {
    expect(patientProgramServiceOneRoutineRequestSchema.safeParse({ patientProgramId }).success).toBe(false);
    expect(patientProgramServiceOneRoutineRequestSchema.safeParse({ patientProgramId, roundNumber: 7 }).success).toBe(false);
  });

  it("rejects unknown fields and text longer than the explicit bound", () => {
    expect(
      patientProgramServiceOneRoutineRequestSchema.safeParse({
        patientProgramId,
        roundNumber: 1,
        routineDate: "2026-10-22",
        entries: [],
        recordedByUserId: "22222222-2222-4222-8222-222222222222",
      }).success,
    ).toBe(false);
    expect(
      patientProgramServiceOneFloatingChartRequestSchema.safeParse({
        patientProgramId,
        roundNumber: 1,
        ...floatingChartScores,
        summary: "x".repeat(2_001),
      }).success,
    ).toBe(false);
    expect(
      patientProgramServiceOneDreamCardRequestSchema.safeParse({
        patientProgramId,
        roundNumber: 3,
        dream: "x".repeat(1_001),
        weeklyGoal: "เดินวันละ 10 นาที",
      }).success,
    ).toBe(false);
  });

  it.each([0, 10])("accepts confidence score %s", (score) => {
    expect(
      patientProgramServiceOneConfidenceRequestSchema.parse({ patientProgramId, roundNumber: 1, score }),
    ).toMatchObject({ patientProgramId, score, improvementPlan: null });
  });

  it.each([-1, 11, 1.5])("rejects confidence score %s", (score) => {
    expect(
      patientProgramServiceOneConfidenceRequestSchema.safeParse({ patientProgramId, roundNumber: 1, score })
        .success,
    ).toBe(false);
  });

  it("normalizes an empty confidence plan to null", () => {
    expect(
      patientProgramServiceOneConfidenceRequestSchema.parse({
        patientProgramId,
        roundNumber: 1,
        score: 5,
        improvementPlan: "  ",
      }),
    ).toEqual({ patientProgramId, roundNumber: 1, score: 5, improvementPlan: null });
  });
});

describe("booklet record schemas (G-D2..G-D4)", () => {
  const base = { patientProgramId, roundNumber: 1 };

  it("ทางเลือกสุขภาพ requires only the choice, accepts UNDECIDED and orders the channels", () => {
    expect(patientProgramServiceOneHealthChoiceRequestSchema.parse({ ...base, choice: "UNDECIDED", contactChannels: [] })).toEqual({
      ...base, choice: "UNDECIDED", importantNow: null, concerns: null, helperName: null, nextTalkDate: null, contactChannels: [],
    });
    expect(patientProgramServiceOneHealthChoiceRequestSchema.parse({
      ...base, choice: "A", importantNow: "  ครอบครัว  ", concerns: "", helperName: "ลูกสาว", nextTalkDate: "2026-12-25", contactChannels: ["OSM", "UNIT"],
    })).toMatchObject({ importantNow: "ครอบครัว", concerns: null, nextTalkDate: "2026-12-25", contactChannels: ["UNIT", "OSM"] });
    for (const invalid of [
      { ...base, contactChannels: [] },
      { ...base, choice: "D", contactChannels: [] },
      { ...base, choice: "A", contactChannels: ["LINE", "LINE"] },
      { ...base, choice: "A", contactChannels: ["EMAIL"] },
      { ...base, choice: "A", contactChannels: [], importantNow: "ก".repeat(1001) },
      { ...base, choice: "A", contactChannels: [], helperName: "ก".repeat(121) },
      { ...base, choice: "A", contactChannels: [], nextTalkDate: "2026-02-30" },
      { ...base, choice: "A", contactChannels: [], extra: true },
    ]) {
      expect(patientProgramServiceOneHealthChoiceRequestSchema.safeParse(invalid).success, JSON.stringify(invalid).slice(0, 80)).toBe(false);
    }
  });

  it("เป้าหมายพฤติกรรมเล็กๆ requires the goal and the date; ทำสัญญาใจ defaults to not made", () => {
    expect(patientProgramServiceOneMicroHabitRequestSchema.parse({ ...base, goal: " ดื่มกาแฟดำ ", targetDate: "2027-01-10" })).toEqual({
      ...base, goal: "ดื่มกาแฟดำ", targetDate: "2027-01-10", contractMade: false, companionName: null,
    });
    for (const invalid of [
      { ...base, goal: " ", targetDate: "2027-01-10" },
      { ...base, goal: "ก".repeat(501), targetDate: "2027-01-10" },
      { ...base, goal: "เดิน" },
      { ...base, goal: "เดิน", targetDate: "2027-01-10", contractMade: "true" },
      { ...base, goal: "เดิน", targetDate: "2027-01-10", companionName: "ก".repeat(121) },
    ]) {
      expect(patientProgramServiceOneMicroHabitRequestSchema.safeParse(invalid).success).toBe(false);
    }
  });

  it("round-2 ทบทวนแผนสุขภาพ requires both answers and เกิดอะไรขึ้นบ้าง?", () => {
    const review = { ...base, roundNumber: 2, followedPlan: true, whatHappened: "ทำได้บ้างบางวัน", planAdjusted: false };
    expect(patientProgramServiceOnePlanReviewRequestSchema.parse(review)).toEqual({ ...review, adjustmentNote: null });
    for (const invalid of [
      { ...review, followedPlan: undefined },
      { ...review, planAdjusted: "false" },
      { ...review, whatHappened: "  " },
      { ...review, whatHappened: "ก".repeat(1001) },
      { ...review, adjustmentNote: "ก".repeat(1001) },
    ]) {
      expect(patientProgramServiceOnePlanReviewRequestSchema.safeParse(invalid).success).toBe(false);
    }
  });
});

describe("G-D13 การเปลี่ยนแปลงของฉัน request", () => {
  const program = { patientProgramId: "11111111-1111-4111-8111-111111111111" };
  const parse = (input: Record<string, unknown>) => patientProgramServiceOneMyChangeRequestSchema.safeParse({ ...program, ...input });

  it("requires ปัจจุบัน and อนาคต in round 1 and trims them", () => {
    expect(parse({ roundNumber: 1, currentText: " เหนื่อยง่าย ", futureText: "เดินไม่เจ็บเข่า" })).toMatchObject({
      success: true,
      data: { roundNumber: 1, currentText: "เหนื่อยง่าย", futureText: "เดินไม่เจ็บเข่า", threeMonthsLaterText: null },
    });
    expect(parse({ roundNumber: 1, currentText: "เหนื่อยง่าย", futureText: "  " }).success).toBe(false);
    expect(parse({ roundNumber: 1, currentText: "เหนื่อยง่าย", futureText: "เดิน", threeMonthsLaterText: "รอบเอวลดลง" }).success).toBe(false);
  });

  it("requires only 3 เดือนต่อมา in round 5", () => {
    expect(parse({ roundNumber: 5, threeMonthsLaterText: "รอบเอวลดลง" })).toMatchObject({ success: true, data: { currentText: null, futureText: null } });
    expect(parse({ roundNumber: 5 }).success).toBe(false);
    expect(parse({ roundNumber: 5, currentText: "เหนื่อยง่าย", threeMonthsLaterText: "รอบเอวลดลง" }).success).toBe(false);
  });

  it("refuses every other round and texts over 1000 characters", () => {
    for (const roundNumber of [2, 3, 4, 6, 7]) {
      expect(parse({ roundNumber, currentText: "ก", futureText: "ข" }).success).toBe(false);
      expect(parse({ roundNumber, threeMonthsLaterText: "ค" }).success).toBe(false);
    }
    expect(parse({ roundNumber: 5, threeMonthsLaterText: "ก".repeat(1001) }).success).toBe(false);
  });
});
