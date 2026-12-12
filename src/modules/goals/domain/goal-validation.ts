import { ValidationError } from "@/shared/errors/application-error";
import { serviceDateToUtcDate } from "@/shared/time/service-date";

import {
  goalPlanSubmitRequestSchema,
  type GoalPlanBookletInput,
  type GoalPlanSubmitRequest,
} from "../schemas/goal-schemas";
import type { GoalPlanHorizon } from "./goal-plan-horizon";
import { BOOKLET_PRIMARY_GOAL_CODE, getGoalActivity } from "./goal-templates";
import type { GoalActivityCategory, GoalActivityDefinition, GoalTemplate } from "./goal-templates";

export type ValidatedGoalPlanItem = {
  activityCode: string;
  targetDays: number;
  targetValue: number | null;
  targetUnit: string | null;
  sortOrder: number;
};

/** R2-E / G-D10..G-D11: the booklet fields of a booklet-v1 plan, as stored on PatientGoalPlan. */
export type ValidatedGoalPlanBooklet = {
  planHorizon: GoalPlanHorizon;
  goalWeightLossKg: number | null;
  goalWaistCm: number | null;
  goalBloodSugarMgDl: number | null;
  goalHba1cPercent: number | null;
  goalCustomText: string | null;
  foodPlanText: string | null;
  foodStartDate: Date | null;
  foodNotSet: boolean;
  exercisePlanText: string | null;
  exerciseStartDate: Date | null;
  exerciseNotSet: boolean;
  otherPlanText: string | null;
  otherStartDate: Date | null;
  problemsAfterOneMonth: string | null;
  patientSignatureName: string | null;
  witnessSignatureName: string | null;
};

export type ValidatedGoalPlan = {
  patientHospitalRelationshipId: string;
  submissionNonce: string;
  sourceScreeningAssessmentId: string | null;
  primaryGoalCode: string;
  primaryGoalNote: string | null;
  weeklyNote: string | null;
  items: ValidatedGoalPlanItem[];
  /** Null for the legacy template. */
  booklet: ValidatedGoalPlanBooklet | null;
};

function normalizeOptionalText(value: string | null | undefined): string | null {
  const normalized = value?.trim() ?? "";
  return normalized || null;
}

function isStepAligned(value: number, rule: NonNullable<GoalActivityDefinition["targetRule"]>): boolean {
  const steps = (value - rule.min) / rule.step;
  return Math.abs(steps - Math.round(steps)) < Number.EPSILON * 100;
}

function validateTarget(
  activity: GoalActivityDefinition,
  targetValue: number | null | undefined,
  targetUnit: string | null | undefined,
): { targetValue: number | null; targetUnit: string | null } {
  const normalizedValue = targetValue ?? null;
  const normalizedUnit = targetUnit?.trim() || null;

  if (!activity.targetRule) {
    if (normalizedValue !== null || normalizedUnit !== null) {
      throw new ValidationError("This activity does not accept a target value");
    }

    return { targetValue: null, targetUnit: null };
  }

  const rule = activity.targetRule;

  if (normalizedValue === null || normalizedUnit === null) {
    throw new ValidationError("This activity requires a target value and unit");
  }

  if (
    normalizedUnit !== rule.unit ||
    normalizedValue < rule.min ||
    normalizedValue > rule.max ||
    !isStepAligned(normalizedValue, rule)
  ) {
    throw new ValidationError("The activity target value is invalid");
  }

  return { targetValue: normalizedValue, targetUnit: rule.unit };
}

function validatePrimaryGoal(template: GoalTemplate, code: string): void {
  if (!template.primaryGoals.some((goal) => goal.code === code)) {
    throw new ValidationError("The primary Goal is not available in this template");
  }
}

function validateActivityCode(template: GoalTemplate, code: string): GoalActivityDefinition {
  const activity = getGoalActivity(template, code);

  if (!activity) {
    throw new ValidationError("The selected activity is not available in this template");
  }

  return activity;
}

const BOOKLET_SECTIONS = [
  ["food", "FOOD"],
  ["exercise", "EXERCISE"],
] as const satisfies readonly (readonly ["food" | "exercise", GoalActivityCategory])[];

/**
 * A chosen food or exercise section has its text and at least one activity item of its category; one marked
 * "ไม่ได้ตั้งเป้า" has neither text, start date nor items (R2-E, kept by G-D11).
 */
function validateBookletSections(
  booklet: GoalPlanBookletInput,
  items: readonly { category: GoalActivityCategory }[],
): void {
  for (const [section, category] of BOOKLET_SECTIONS) {
    const value = booklet[section];
    const sectionItems = items.filter((item) => item.category === category).length;

    if (value.notSet) {
      if (value.planText !== null || value.startDate !== null || sectionItems > 0) {
        throw new ValidationError("A section marked as not set cannot have a plan");
      }
    } else if (value.planText === null || sectionItems === 0) {
      throw new ValidationError("กรอก “โดย ฉันจะ …” และเลือกกิจกรรมอย่างน้อย 1 รายการ หรือเลือก “ไม่ได้ตั้งเป้า”");
    }
  }
}

function hasBookletGoal(goals: GoalPlanBookletInput["goals"]): boolean {
  return (
    goals.weightLossKg !== null ||
    goals.waistCm !== null ||
    goals.bloodSugarMgDl !== null ||
    goals.hba1cPercent !== null ||
    goals.customText !== null
  );
}

/**
 * R2-E (THREE_MONTH, booklet p.33): at least one goal and at least one activity item; no "อื่นๆ".
 * G-D11 (ONE_MONTH, booklet p.15): no goals and no "หลังลองทำไปแล้ว 1 เดือน ฉันพบปัญหา"; at least one of food,
 * exercise or "อื่นๆ" is chosen. "อื่นๆ" is chosen by its text; its start date needs the text.
 */
function validateBooklet(
  booklet: GoalPlanBookletInput,
  items: readonly { category: GoalActivityCategory }[],
  horizon: GoalPlanHorizon,
): ValidatedGoalPlanBooklet {
  const goals = booklet.goals;
  const other = booklet.other;

  if (other && other.planText === null && other.startDate !== null) {
    throw new ValidationError("ระบุ “โดย ฉันจะ …” ของหัวข้ออื่นๆ ก่อนระบุวันเริ่ม");
  }

  const otherChosen = other !== null && other.planText !== null;

  if (horizon === "ONE_MONTH") {
    if (hasBookletGoal(goals) || booklet.problemsAfterOneMonth !== null) {
      throw new ValidationError("Goal Plan data does not match the 1-month booklet plan");
    }

    if (booklet.food.notSet && booklet.exercise.notSet && !otherChosen) {
      throw new ValidationError("เลือกแผนดูแลตนเองอย่างน้อย 1 ข้อ");
    }
  } else {
    if (other !== null && (other.planText !== null || other.startDate !== null)) {
      throw new ValidationError("Goal Plan data does not match the 3-month booklet plan");
    }

    if (!hasBookletGoal(goals)) {
      throw new ValidationError("เลือกเป้าหมาย “สุขภาพดี” อย่างน้อย 1 ข้อ");
    }

    if (items.length === 0) {
      throw new ValidationError("Goal Plan data is invalid");
    }
  }

  validateBookletSections(booklet, items);

  return {
    planHorizon: horizon,
    goalWeightLossKg: goals.weightLossKg,
    goalWaistCm: goals.waistCm,
    goalBloodSugarMgDl: goals.bloodSugarMgDl,
    goalHba1cPercent: goals.hba1cPercent,
    goalCustomText: goals.customText,
    foodPlanText: booklet.food.planText,
    foodStartDate: booklet.food.startDate ? serviceDateToUtcDate(booklet.food.startDate) : null,
    foodNotSet: booklet.food.notSet,
    exercisePlanText: booklet.exercise.planText,
    exerciseStartDate: booklet.exercise.startDate ? serviceDateToUtcDate(booklet.exercise.startDate) : null,
    exerciseNotSet: booklet.exercise.notSet,
    otherPlanText: otherChosen ? other.planText : null,
    otherStartDate: otherChosen && other.startDate ? serviceDateToUtcDate(other.startDate) : null,
    problemsAfterOneMonth: booklet.problemsAfterOneMonth,
    patientSignatureName: booklet.patientSignatureName,
    witnessSignatureName: booklet.witnessSignatureName,
  };
}

/**
 * `horizon` is the server-derived plan horizon (G-D10); it applies to booklet plans only and is never taken
 * from the client.
 */
export function validateGoalPlanInput(
  input: unknown,
  template: GoalTemplate,
  horizon: GoalPlanHorizon = "THREE_MONTH",
): ValidatedGoalPlan {
  const parsed = goalPlanSubmitRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Goal Plan data is invalid");
  }

  const data: GoalPlanSubmitRequest = parsed.data;

  if (template.booklet) {
    // A booklet plan has no primary goal or notes of the legacy template.
    if (data.primaryGoalCode !== undefined || data.primaryGoalNote?.trim() || data.weeklyNote?.trim() || !data.booklet) {
      throw new ValidationError("Goal Plan data does not match the booklet template");
    }
  } else if (data.booklet || data.primaryGoalCode === undefined || data.items.length === 0) {
    throw new ValidationError("Goal Plan data does not match the template");
  }

  const primaryGoalCode = template.booklet ? BOOKLET_PRIMARY_GOAL_CODE : (data.primaryGoalCode ?? "");
  validatePrimaryGoal(template, primaryGoalCode);

  const activityCodes = new Set<string>();
  const categories: { category: GoalActivityCategory }[] = [];
  const items = data.items.map((item, sortOrder) => {
    const activity = validateActivityCode(template, item.activityCode);
    categories.push({ category: activity.category });

    if (activityCodes.has(item.activityCode)) {
      throw new ValidationError("The same activity cannot be selected twice");
    }

    activityCodes.add(item.activityCode);
    const target = validateTarget(activity, item.targetValue, item.targetUnit);

    return {
      activityCode: item.activityCode,
      targetDays: item.targetDays,
      targetValue: target.targetValue,
      targetUnit: target.targetUnit,
      sortOrder,
    };
  });

  return {
    patientHospitalRelationshipId: data.patientHospitalRelationshipId,
    submissionNonce: data.submissionNonce,
    sourceScreeningAssessmentId: data.sourceScreeningAssessmentId ?? null,
    primaryGoalCode,
    primaryGoalNote: normalizeOptionalText(data.primaryGoalNote),
    weeklyNote: normalizeOptionalText(data.weeklyNote),
    items,
    booklet: template.booklet && data.booklet ? validateBooklet(data.booklet, categories, horizon) : null,
  };
}

export const goalValidationInternals = {
  isStepAligned,
  normalizeOptionalText,
  validateActivityCode,
  validateBooklet,
  validatePrimaryGoal,
  validateTarget,
};
