// @vitest-environment jsdom
// Form ↔ server contract: the goal plan form posts exactly what GOAL_PLAN_FORM_FIELDS /
// GOAL_PLAN_PROGRAM_FORM_FIELDS, the build*Input parsers and the request schemas accept.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { BOOKLET_ONE_MONTH_PLAN_TEXT, BOOKLET_PLAN_TEXT, bookletV1GoalTemplate } from "@/modules/goals/domain/goal-templates/booklet-v1";
import { goalPlanProgramSubmitRequestSchema, goalPlanSubmitRequestSchema } from "@/modules/goals/schemas/goal-schemas";
import {
  buildProgramSubmissionInput,
  buildSubmissionInput,
  GOAL_PLAN_FORM_FIELDS,
  GOAL_PLAN_PROGRAM_FORM_FIELDS,
} from "@/modules/goals/transport/goal-plan-form-input";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";

import {
  captureSubmittedFormData,
  clickElement,
  expectFormContract,
  findButton,
  installFormContractEnvironment,
  interactWithForm,
  setFieldValue,
  settleForm,
  submitForm,
} from "../../../../../../tests/support/form-contract";

const actions = vi.hoisted(() => ({
  relationship: vi.fn(),
  program: vi.fn(),
  router: { push: vi.fn(), refresh: vi.fn() },
}));

vi.mock("next/navigation", () => ({ usePathname: () => null, useRouter: () => actions.router, unstable_rethrow: vi.fn() }));
vi.mock("@/modules/goals/transport/server-actions", () => ({
  submitGoalPlanAction: actions.relationship,
  submitGoalPlanForProgramAction: actions.program,
}));

import { GoalPlanForm, type GoalPlanFormScope } from "./goal-plan-form";

const ids = {
  relationship: "11111111-1111-4111-8111-111111111111",
  program: "22222222-2222-4222-8222-222222222222",
  followup: "33333333-3333-4333-8333-333333333333",
  screening: "44444444-4444-4444-8444-444444444444",
  nonce: "55555555-5555-4555-8555-555555555555",
};
const patient = {
  patientHospitalRelationshipId: ids.relationship,
  displayName: "สมชาย ผู้ป่วย",
  hospitalNumber: "HN-001",
  hospital: { id: "66666666-6666-4666-8666-666666666666", name: "โรงพยาบาล ก" },
};
/** Legacy-template fields the booklet form never posts; the server still accepts them. */
const legacyOnlyFields = ["primaryGoalCode", "primaryGoalNote", "weeklyNote"];

beforeAll(() => {
  installFormContractEnvironment();
});

function section(container: HTMLElement, legend: string): HTMLFieldSetElement {
  const fieldset = [...container.querySelectorAll("fieldset")].find((node) => node.querySelector("legend")?.textContent === legend);
  if (!fieldset) throw new Error(`Missing section ${legend}`);
  return fieldset;
}

function chooseActivity(scope: HTMLElement, label: string): void {
  const option = [...scope.querySelectorAll("label")].find((node) => node.textContent?.trim() === label);
  clickElement(option?.querySelector('input[type="checkbox"]') ?? null);
}

function fillBookletPlan(container: HTMLElement): void {
  setFieldValue(container.querySelector('input[aria-label^="ฉันจะลดน้ำหนัก"]'), "3");
  const food = section(container, BOOKLET_PLAN_TEXT.food);
  setFieldValue(food.querySelector("textarea"), "ลดน้ำหวานและข้าวเย็น");
  chooseActivity(food, "ลดหวาน");
  const exercise = section(container, BOOKLET_PLAN_TEXT.exercise);
  setFieldValue(exercise.querySelector("textarea"), "เดินหลังอาหารเย็น");
  chooseActivity(exercise, "เดินออกกำลังกาย");
  const form = container.querySelector("form");
  submitForm(form, findButton(container, /บันทึก/u));
}

/** G-D11: only "อื่นๆ"; food and exercise are marked "ไม่ได้ตั้งเป้า". */
function fillOneMonthOtherOnly(container: HTMLElement): void {
  for (const label of [BOOKLET_PLAN_TEXT.food, BOOKLET_PLAN_TEXT.exercise]) {
    const checkbox = [...section(container, label).querySelectorAll("label")]
      .find((node) => node.textContent?.trim() === BOOKLET_PLAN_TEXT.sectionNotSet)
      ?.querySelector('input[type="checkbox"]') ?? null;
    clickElement(checkbox);
  }
  expect(container.textContent).toContain(BOOKLET_ONE_MONTH_PLAN_TEXT.noAchievementRateNote);
  const other = section(container, BOOKLET_ONE_MONTH_PLAN_TEXT.other);
  setFieldValue(other.querySelector("textarea"), "นอนก่อนสี่ทุ่ม");
  setFieldValue(other.querySelector('input[type="date"]'), "2026-12-20");
  submitForm(container.querySelector("form"), findButton(container, /บันทึก/u));
}

function renderForm(scope: GoalPlanFormScope, planHorizon: "ONE_MONTH" | "THREE_MONTH" = "THREE_MONTH") {
  return (
    <GoalPlanForm
      planHorizon={planHorizon}
      latestScreening={{ screeningAssessmentId: ids.screening, submittedAt: "2026-10-01T03:00:00.000Z", outcome: { kind: "PROMS", hasProblem: false, problemItemKeys: [], itemScores: {} } }}
      patient={patient}
      scope={scope}
      submissionNonce={ids.nonce}
      template={bookletV1GoalTemplate}
    />
  );
}

describe("Goal plan form ↔ goal plan server actions", () => {
  it("relationship plan posts the booklet through submitGoalPlanAction", async () => {
    actions.relationship.mockResolvedValue({ status: "IDLE" });
    const payload = await captureSubmittedFormData({
      render: () => renderForm({ kind: "relationship", relationshipId: ids.relationship }),
      action: actions.relationship,
      interact: fillBookletPlan,
    });

    expect(expectFormContract(payload, {
      fields: GOAL_PLAN_FORM_FIELDS,
      notPosted: legacyOnlyFields,
      parse: buildSubmissionInput,
      schema: goalPlanSubmitRequestSchema,
    })).toMatchObject({
      patientHospitalRelationshipId: ids.relationship,
      sourceScreeningAssessmentId: ids.screening,
      items: [{ activityCode: "stop_sweet" }, { activityCode: "exercise_walk" }],
      booklet: { goals: { weightLossKg: 3 } },
    });
  });

  it("Program plan posts the Program and source Follow-up through submitGoalPlanForProgramAction", async () => {
    actions.program.mockResolvedValue({ status: "IDLE" });
    const payload = await captureSubmittedFormData({
      render: () => renderForm({ kind: "program", relationshipId: ids.relationship, patientProgramId: ids.program, sourceFollowupId: ids.followup }),
      action: actions.program,
      interact: fillBookletPlan,
    });

    expect(expectFormContract(payload, {
      fields: GOAL_PLAN_PROGRAM_FORM_FIELDS,
      notPosted: legacyOnlyFields,
      parse: buildProgramSubmissionInput,
      schema: goalPlanProgramSubmitRequestSchema,
    })).toMatchObject({ patientProgramId: ids.program, sourceFollowupId: ids.followup });
  });

  it("Program plan without a source Follow-up still posts the empty field the parser reads as null", async () => {
    actions.program.mockResolvedValue({ status: "IDLE" });
    const payload = await captureSubmittedFormData({
      render: () => renderForm({ kind: "program", relationshipId: ids.relationship, patientProgramId: ids.program }),
      action: actions.program,
      interact: fillBookletPlan,
    });

    expect(expectFormContract(payload, {
      fields: GOAL_PLAN_PROGRAM_FORM_FIELDS,
      notPosted: legacyOnlyFields,
      parse: buildProgramSubmissionInput,
      schema: goalPlanProgramSubmitRequestSchema,
    })).toMatchObject({ patientProgramId: ids.program, sourceFollowupId: null });
  });

  it("1-month plan posts only อื่นๆ, no goals and no items (G-D11)", async () => {
    actions.program.mockResolvedValue({ status: "IDLE" });
    const payload = await captureSubmittedFormData({
      render: () => renderForm({ kind: "program", relationshipId: ids.relationship, patientProgramId: ids.program }, "ONE_MONTH"),
      action: actions.program,
      interact: fillOneMonthOtherOnly,
    });

    expect(expectFormContract(payload, {
      fields: GOAL_PLAN_PROGRAM_FORM_FIELDS,
      notPosted: legacyOnlyFields,
      parse: buildProgramSubmissionInput,
      schema: goalPlanProgramSubmitRequestSchema,
    })).toMatchObject({
      items: [],
      booklet: {
        goals: { weightLossKg: null, waistCm: null, bloodSugarMgDl: null, hba1cPercent: null, customText: null },
        food: { notSet: true },
        exercise: { notSet: true },
        other: { planText: "นอนก่อนสี่ทุ่ม", startDate: "2026-12-20" },
        problemsAfterOneMonth: null,
      },
    });
  });
});

describe("leaving the Goal Plan form without saving", () => {
  const round = `/app/patients/${ids.relationship}/programs/${ids.program}/rounds/2`;
  const program = `/app/patients/${ids.relationship}/programs/${ids.program}`;
  const programScope = { kind: "program", relationshipId: ids.relationship, patientProgramId: ids.program, sourceFollowupId: null } as const;

  it.each<[string, GoalPlanFormScope, string, string]>([
    ["the same step of the round", { ...programScope, returnTo: `${round}?after=HEALTHY_PLAN` }, `${round}?step=HEALTHY_PLAN`, "ครั้งที่ 2"],
    ["the summary", { ...programScope, returnTo: `${round}?step=SUMMARY` }, `${round}?step=SUMMARY`, "ครั้งที่ 2"],
    ["the Program page without a round", { ...programScope, returnTo: null }, program, "รายละเอียดโปรแกรม"],
    ["the history outside a Program", { kind: "relationship", relationshipId: ids.relationship }, `/app/patients/${ids.relationship}/goals`, "ประวัติแผนสุขภาพ"],
  ])("returns Cancel and Close to %s", (_name, scope, href, label) => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(renderForm(scope));
    expect([...host.querySelectorAll("a")].find((link) => link.textContent === "ยกเลิก")?.getAttribute("href")).toBe(href);
    const crumb = [...host.querySelectorAll('nav[aria-label="ลำดับหน้า"] a')].at(-1);
    expect([crumb?.getAttribute("href"), crumb?.textContent]).toEqual([href, label]);
  });
});

describe("Goal plan form says why it cannot be saved (V9)", () => {
  const scope: GoalPlanFormScope = { kind: "relationship", relationshipId: ids.relationship };
  const described = (container: HTMLElement, control: Element | null): string => (control?.getAttribute("aria-describedby") ?? "")
    .split(" ").filter(Boolean).map((id) => container.querySelector(`[id="${id}"]`)?.textContent ?? "").join(" ");
  const save = (container: HTMLElement): void => submitForm(container.querySelector("form"), findButton(container, /บันทึก/u));

  it("3 months: shows every problem at its field, focuses the first one and sends nothing", async () => {
    actions.relationship.mockReset();
    await interactWithForm({ render: () => renderForm(scope), interact: (container) => {
      const button = findButton(container, /บันทึก/u);
      expect(button.disabled).toBe(false);
      expect(container.querySelector('[aria-invalid="true"]')).toBeNull();
      save(container);

      const weight = container.querySelector<HTMLInputElement>('input[aria-label^="ฉันจะลดน้ำหนัก"]');
      expect(document.activeElement).toBe(weight);
      expect(described(container, weight)).toBe("กรุณากรอกเป้าหมายอย่างน้อย 1 ข้อ");
      for (const legend of [BOOKLET_PLAN_TEXT.food, BOOKLET_PLAN_TEXT.exercise]) {
        const part = section(container, legend);
        expect(described(container, part.querySelector("textarea"))).toContain("กรุณากรอก “โดย");
        expect(part.textContent).toContain("กรุณาเลือกกิจกรรมอย่างน้อย 1 รายการ");
      }

      setFieldValue(weight, "201");
      expect(described(container, weight)).toBe("กรุณากรอกตัวเลขมากกว่า 0 และไม่เกิน 200");
      setFieldValue(weight, "3");
      expect(weight?.getAttribute("aria-invalid")).toBeNull();

      save(container);
      expect(document.activeElement).toBe(section(container, BOOKLET_PLAN_TEXT.food).querySelector("textarea"));
    } });
    expect(actions.relationship).not.toHaveBeenCalled();
  });

  it("a target outside its range is named with its limits, and the corrected plan is sent", async () => {
    actions.relationship.mockReset().mockResolvedValue({ status: "IDLE" });
    const activity = bookletV1GoalTemplate.activities.find(({ targetRule }) => targetRule);
    if (!activity?.targetRule) throw new Error("The template has no activity with a target");
    const rule = activity.targetRule;
    await interactWithForm({ render: () => renderForm(scope), interact: (container) => {
      const legend = activity.category === "FOOD" ? BOOKLET_PLAN_TEXT.food : BOOKLET_PLAN_TEXT.exercise;
      const other = activity.category === "FOOD" ? BOOKLET_PLAN_TEXT.exercise : BOOKLET_PLAN_TEXT.food;
      setFieldValue(container.querySelector('input[aria-label^="ฉันจะลดน้ำหนัก"]'), "3");
      setFieldValue(section(container, legend).querySelector("textarea"), "ทำทุกวัน");
      chooseActivity(section(container, legend), activity.label);
      clickElement(section(container, other).querySelector('input[type="checkbox"]'));
      const target = container.querySelector<HTMLInputElement>(`input[data-problem-key="target-${activity.code}"]`);
      setFieldValue(target, String(rule.max + rule.step));
      save(container);
      expect(document.activeElement).toBe(target);
      expect(described(container, target)).toContain(`กรุณากรอกค่าระหว่าง ${rule.min}–${rule.max}`);
      expect(actions.relationship).not.toHaveBeenCalled();

      setFieldValue(target, String(rule.max));
      save(container);
    } });
    expect(actions.relationship).toHaveBeenCalledOnce();
  });

  it("text that a number field cannot read is a problem, not an empty goal", async () => {
    actions.relationship.mockReset();
    await interactWithForm({ render: () => renderForm(scope), interact: (container) => {
      setFieldValue(container.querySelector('input[aria-label^="ฉันจะลดน้ำหนัก"]'), "3");
      const waist = container.querySelector<HTMLInputElement>('input[data-problem-key="waistCm"]');
      if (!waist) throw new Error("Missing waist goal");
      Object.defineProperty(waist, "validity", { configurable: true, value: { badInput: true } });
      save(container);
      expect(waist.getAttribute("aria-invalid")).toBe("true");
      expect(described(container, waist)).toContain("ไม่เกิน 300");
    } });
    expect(actions.relationship).not.toHaveBeenCalled();
  });

  it("1 month: no section and no other plan is named at the first section", async () => {
    actions.relationship.mockReset();
    await interactWithForm({ render: () => renderForm(scope, "ONE_MONTH"), interact: (container) => {
      const notSet = [BOOKLET_PLAN_TEXT.food, BOOKLET_PLAN_TEXT.exercise].map((legend) => section(container, legend).querySelector('input[type="checkbox"]'));
      for (const checkbox of notSet) clickElement(checkbox);
      save(container);
      expect(document.activeElement).toBe(notSet[0]);
      expect(described(container, notSet[0] ?? null)).toContain("กรุณาวางแผนอย่างน้อย 1 หมวด");
    } });
    expect(actions.relationship).not.toHaveBeenCalled();
  });

  it("an unreadable date is named, and a corrected date clears the message without another submit", async () => {
    actions.relationship.mockReset();
    await interactWithForm({ render: () => renderForm(scope, "ONE_MONTH"), interact: (container) => {
      for (const key of ["food-start", "exercise-start", "other-start"]) {
        const date = container.querySelector<HTMLInputElement>(`input[data-problem-key="${key}"]`);
        if (!date) throw new Error(`Missing ${key}`);
        Object.defineProperty(date, "validity", { configurable: true, value: { badInput: true } });
        save(container);
        expect(described(container, date)).toContain("กรุณาเลือกวันที่ให้ครบ หรือล้างช่องนี้");

        Reflect.deleteProperty(date, "validity");
        setFieldValue(date, "2026-12-20");
        expect(described(container, date)).not.toContain("กรุณาเลือกวันที่ให้ครบ");
        expect(date.getAttribute("aria-invalid")).toBeNull();
      }
    } });
    expect(actions.relationship).not.toHaveBeenCalled();
  });
});

describe("Goal plan after an answer that refused it", () => {
  const scope: GoalPlanFormScope = { kind: "relationship", relationshipId: ids.relationship };
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    actions.relationship.mockReset();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    act(() => root.render(renderForm(scope)));
  });
  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("an expired session keeps the form, does not refresh, and the second submit sends the same payload", async () => {
    actions.relationship.mockResolvedValue({ status: "ERROR", code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE });
    fillBookletPlan(container);
    await settleForm();
    expect(container.textContent).toContain(SESSION_EXPIRED_MESSAGE);
    expect(container.querySelector<HTMLInputElement>('input[aria-label^="ฉันจะลดน้ำหนัก"]')?.value).toBe("3");
    expect(section(container, BOOKLET_PLAN_TEXT.food).querySelector("textarea")?.value).toBe("ลดน้ำหวานและข้าวเย็น");

    submitForm(container.querySelector("form"), findButton(container, /บันทึก/u));
    await settleForm();
    const sent = actions.relationship.mock.calls.map(([, formData]) => Object.fromEntries((formData as FormData).entries()));
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
    expect(sent[1]).toMatchObject({ submissionNonce: ids.nonce });
    expect(actions.router.refresh).not.toHaveBeenCalled();
  });

  it.each(["CONFLICT", "FORBIDDEN"] as const)("a confirmed %s still refreshes", async (code) => {
    actions.relationship.mockResolvedValue({ status: "ERROR", code, message: "ข้อมูลหรือสิทธิ์เปลี่ยนแปลงแล้ว" });
    fillBookletPlan(container);
    await settleForm();
    expect(actions.router.refresh).toHaveBeenCalledOnce();
  });
});
