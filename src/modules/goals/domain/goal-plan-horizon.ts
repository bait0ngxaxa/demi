import { BOOKLET_ONE_MONTH_PLAN_TEXT } from "./goal-templates/booklet-v1";
import type { GoalTemplate } from "./goal-templates/types";

/**
 * G-D10: the booklet form a Goal Plan was made with. ONE_MONTH = booklet p.15 "แผน “ดูแลตนเอง” ของฉัน ใน 1 เดือน";
 * THREE_MONTH = booklet p.33 "แผน “สุขภาพดี” ของฉัน". Mirrors the Prisma enum PatientGoalPlanHorizon.
 */
export const GOAL_PLAN_HORIZONS = ["ONE_MONTH", "THREE_MONTH"] as const;

export type GoalPlanHorizon = (typeof GOAL_PLAN_HORIZONS)[number];

/** G-D10: Program rounds 2-3 use the 1-month plan; a round-3 adjustment revises it. */
export const ONE_MONTH_PLAN_LAST_PROGRAM_ROUND = 3;

/**
 * G-D10: the horizon of a plan from its Program round (2 for the first plan, else the source Follow-up's Program
 * round). Plans outside a Program (null) keep the 3-month form. Always derived on the server.
 */
export function goalPlanHorizonForProgramRound(programRoundNumber: number | null): GoalPlanHorizon {
  return programRoundNumber !== null && programRoundNumber <= ONE_MONTH_PLAN_LAST_PROGRAM_ROUND
    ? "ONE_MONTH"
    : "THREE_MONTH";
}

/** G-D12: the heading of a plan: the 1-month booklet heading for a 1-month booklet plan, else the primary goal. */
export function goalPlanTitle(template: GoalTemplate, primaryGoalLabel: string, horizon: GoalPlanHorizon): string {
  return template.booklet && horizon === "ONE_MONTH" ? BOOKLET_ONE_MONTH_PLAN_TEXT.heading : primaryGoalLabel;
}
