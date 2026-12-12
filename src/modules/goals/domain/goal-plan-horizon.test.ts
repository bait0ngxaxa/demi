import { describe, expect, it } from "vitest";

import { goalPlanHorizonForProgramRound, goalPlanTitle } from "./goal-plan-horizon";
import { getCurrentGoalTemplate, getGoalTemplate, GOAL_TEMPLATE_KEY, LEGACY_GOAL_TEMPLATE_VERSION } from "./goal-templates";

describe("G-D10 plan horizon", () => {
  it.each([
    [2, "ONE_MONTH"],
    [3, "ONE_MONTH"],
    [4, "THREE_MONTH"],
    [5, "THREE_MONTH"],
    [6, "THREE_MONTH"],
    [12, "THREE_MONTH"],
  ] as const)("Program round %i gives %s", (round, horizon) => {
    expect(goalPlanHorizonForProgramRound(round)).toBe(horizon);
  });

  it("keeps the 3-month form for a plan outside a Program", () => {
    expect(goalPlanHorizonForProgramRound(null)).toBe("THREE_MONTH");
  });

  it("titles a 1-month booklet plan with the p.15 heading only", () => {
    const booklet = getCurrentGoalTemplate();
    const legacy = getGoalTemplate(GOAL_TEMPLATE_KEY, LEGACY_GOAL_TEMPLATE_VERSION);

    expect(goalPlanTitle(booklet, "แผน “สุขภาพดี” ของฉัน", "ONE_MONTH")).toBe("แผน “ดูแลตนเอง” ของฉัน ใน 1 เดือน");
    expect(goalPlanTitle(booklet, "แผน “สุขภาพดี” ของฉัน", "THREE_MONTH")).toBe("แผน “สุขภาพดี” ของฉัน");
    expect(legacy && goalPlanTitle(legacy, "ลดน้ำหนัก", "ONE_MONTH")).toBe("ลดน้ำหนัก");
  });
});
