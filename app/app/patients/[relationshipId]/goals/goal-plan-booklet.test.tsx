import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { getCurrentGoalTemplate } from "@/modules/goals/domain/goal-templates";
import type { GoalPlanDetail } from "@/modules/goals/services/goal-query-service";

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/modules/goals/transport/server-actions", () => ({
  submitGoalPlanAction: vi.fn(),
  submitGoalPlanForProgramAction: vi.fn(),
}));

const { GoalPlanForm } = await import("./new/goal-plan-form");
const { GoalPlanBookletView } = await import("./goal-plan-booklet-view");

const relationshipId = "22222222-2222-4222-8222-222222222222";
const patient = {
  patientHospitalRelationshipId: relationshipId,
  displayName: "ทดสอบ ผู้ป่วย",
  hospitalNumber: null,
  hospital: { id: "11111111-1111-4111-8111-111111111111", name: "โรงพยาบาลทดสอบ" },
};

/** R2-E: booklet texts, verbatim. */
const BOOKLET_TEXTS = [
  "เป้าหมาย “สุขภาพดี” ของฉัน คือ (เลือกอย่างน้อย 1 ข้อ)",
  "ฉันจะลดน้ำหนัก",
  "กก. ใน 3 เดือน",
  "ฉันจะลดรอบเอว ให้เหลือ",
  "ซม. ใน 3 เดือน",
  "ฉันจะลดน้ำตาล ให้ไม่เกิน",
  "มก/ดล.",
  "ฉันจะลดน้ำตาลสะสม ให้เหลือ",
  "แผน “สุขภาพดี” ของฉัน ใน 3 เดือนนี้ คือ:",
  "ฉันจะคุมอาหาร",
  "ฉันจะออกกำลังกาย / เพิ่มกิจกรรมทางกาย",
  "โดย ฉันจะ",
  "เริ่มตั้งแต่",
  "ไม่ได้ตั้งเป้า",
  "หลังลองทำไปแล้ว 1 เดือน ฉันพบปัญหา",
  "(ฉัน)",
  "(พยาน)",
];

describe("แผน “สุขภาพดี” ของฉัน (R2-E)", () => {
  it("shows the booklet form texts verbatim", () => {
    const markup = renderToStaticMarkup(
      createElement(GoalPlanForm, {
        latestScreening: null,
        patient,
        scope: { kind: "program", patientProgramId: "33333333-3333-4333-8333-333333333333", relationshipId },
        submissionNonce: "44444444-4444-4444-8444-444444444444",
        template: getCurrentGoalTemplate(),
        planHorizon: "THREE_MONTH",
      }),
    );

    for (const text of BOOKLET_TEXTS) {
      expect(markup).toContain(text);
    }
    expect(markup).toContain("แผน “สุขภาพดี” ของฉัน");
  });

  it("renders a saved plan with its sections, HbA1c in % and the witness name", () => {
    const booklet: NonNullable<GoalPlanDetail["booklet"]> = {
      horizon: "THREE_MONTH",
      other: null,
      goals: { weightLossKg: 3, waistCm: null, bloodSugarMgDl: null, hba1cPercent: 7, customText: "เดินเล่นกับหลาน" },
      food: { notSet: false, planText: "งดน้ำหวาน", startDate: "2026-10-22" },
      exercise: { notSet: true, planText: null, startDate: null },
      problemsAfterOneMonth: null,
      patientSignatureName: "สมชาย ผู้ป่วย",
      witnessSignatureName: "สมหญิง พยาน",
    };
    const markup = renderToStaticMarkup(
      createElement(GoalPlanBookletView, {
        booklet,
        items: [
          {
            goalPlanItemId: "i1",
            activityCode: "stop_sweet",
            activityLabel: "ลดหวาน",
            activityCategory: "FOOD",
            targetDays: 4,
            targetValue: null,
            targetUnit: null,
            sortOrder: 0,
          },
        ],
      }),
    );

    expect(markup).toContain("ฉันจะลดน้ำหนัก 3 กก. ใน 3 เดือน");
    expect(markup).toContain("ฉันจะลดน้ำตาลสะสม ให้เหลือ 7 %");
    expect(markup).toContain("ฉันจะ เดินเล่นกับหลาน");
    expect(markup).toContain("โดย ฉันจะ งดน้ำหวาน");
    expect(markup).toContain("ลดหวาน");
    expect(markup).toContain("ไม่ได้ตั้งเป้า");
    expect(markup).toContain("สมหญิง พยาน");
  });
});

const foodItem = {
  goalPlanItemId: "i1",
  activityCode: "stop_sweet",
  activityLabel: "ลดหวาน",
  activityCategory: "FOOD" as const,
  targetDays: 4,
  targetValue: null,
  targetUnit: null,
  sortOrder: 0,
};

describe("แผน “ดูแลตนเอง” ของฉัน ใน 1 เดือน (G-D11/G-D12)", () => {
  function renderOneMonthForm(): string {
    return renderToStaticMarkup(
      createElement(GoalPlanForm, {
        latestScreening: null,
        patient,
        scope: { kind: "program", patientProgramId: "33333333-3333-4333-8333-333333333333", relationshipId },
        submissionNonce: "44444444-4444-4444-8444-444444444444",
        template: getCurrentGoalTemplate(),
        planHorizon: "ONE_MONTH",
      }),
    );
  }

  it("shows the booklet p.15 texts and none of the 3-month goals or problems", () => {
    const markup = renderOneMonthForm();

    for (const text of [
      "แผน “ดูแลตนเอง” ของฉัน ใน 1 เดือน",
      "(เลือกอย่างน้อย 1 ข้อ)",
      "ฉันจะคุมอาหาร",
      "ฉันจะออกกำลังกาย / เพิ่มกิจกรรมทางกาย",
      "อื่นๆ (ไม่จำเป็นต้องเกี่ยวกับโรคเบาหวาน)",
      "โดย ฉันจะ",
      "เริ่มตั้งแต่",
      "(ฉัน)",
      "(พยาน)",
    ]) {
      expect(markup).toContain(text);
    }
    expect(markup).not.toContain("เป้าหมาย “สุขภาพดี” ของฉัน คือ");
    expect(markup).not.toContain("หลังลองทำไปแล้ว 1 เดือน ฉันพบปัญหา");
    expect(markup).not.toContain("แผน “สุขภาพดี” ของฉัน ใน 3 เดือนนี้ คือ:");
    // Food and exercise are both chosen by default, so the no-rate note is not shown yet.
    expect(markup).not.toContain("ระบบจะคำนวณอัตราความสำเร็จในการติดตามไม่ได้");
  });

  it("renders a saved 1-month plan with อื่นๆ and without goals or problems", () => {
    const markup = renderToStaticMarkup(
      createElement(GoalPlanBookletView, {
        booklet: {
          horizon: "ONE_MONTH",
          goals: { weightLossKg: null, waistCm: null, bloodSugarMgDl: null, hba1cPercent: null, customText: null },
          food: { notSet: false, planText: "งดน้ำหวาน", startDate: "2026-10-22" },
          exercise: { notSet: true, planText: null, startDate: null },
          other: { planText: "นอนก่อนสี่ทุ่ม", startDate: null },
          problemsAfterOneMonth: null,
          patientSignatureName: "สมชาย ผู้ป่วย",
          witnessSignatureName: null,
        },
        items: [foodItem],
      }),
    );

    expect(markup).toContain("แผน “ดูแลตนเอง” ของฉัน ใน 1 เดือน");
    expect(markup).toContain("อื่นๆ (ไม่จำเป็นต้องเกี่ยวกับโรคเบาหวาน)");
    expect(markup).toContain("โดย ฉันจะ นอนก่อนสี่ทุ่ม");
    expect(markup).toContain("โดย ฉันจะ งดน้ำหวาน");
    expect(markup).not.toContain("เป้าหมาย “สุขภาพดี” ของฉัน คือ");
    expect(markup).not.toContain("หลังลองทำไปแล้ว 1 เดือน ฉันพบปัญหา");
  });

  it("a 3-month plan view has no อื่นๆ section", () => {
    const markup = renderToStaticMarkup(
      createElement(GoalPlanBookletView, {
        booklet: {
          horizon: "THREE_MONTH",
          goals: { weightLossKg: 3, waistCm: null, bloodSugarMgDl: null, hba1cPercent: null, customText: null },
          food: { notSet: false, planText: "งดน้ำหวาน", startDate: null },
          exercise: { notSet: true, planText: null, startDate: null },
          other: null,
          problemsAfterOneMonth: null,
          patientSignatureName: null,
          witnessSignatureName: null,
        },
        items: [foodItem],
      }),
    );

    expect(markup).toContain("แผน “สุขภาพดี” ของฉัน ใน 3 เดือนนี้ คือ:");
    expect(markup).not.toContain("อื่นๆ (ไม่จำเป็นต้องเกี่ยวกับโรคเบาหวาน)");
  });
});
