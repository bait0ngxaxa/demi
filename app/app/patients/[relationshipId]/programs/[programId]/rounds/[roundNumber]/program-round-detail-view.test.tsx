// @vitest-environment jsdom

import { PatientProgramStatus } from "@prisma/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ usePathname: () => null, useSearchParams: () => new URLSearchParams(), useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
// Client children with Server Actions are out of this view test's scope.
vi.mock("./round-plan-editor", () => ({ RoundPlanEditor: () => null, PlanItemControl: () => null }));
vi.mock("./round-step-controls", () => ({
  CompleteRoundControl: () => null,
  RoundProfileForm: () => null,
  SkipStepControl: () => null,
  UnskipStepControl: () => null,
}));
vi.mock("./round-vitals-form", () => ({ RoundVitalsForm: () => null }));
vi.mock("./round-review-button", () => ({ RoundReviewButton: () => null }));
vi.mock("./round-achieve-score-form", () => ({ RoundAchieveScoreForm: () => null }));
vi.mock("../../service-one-workspace", () => ({ ServiceOneToolStep: ({ surface }: { surface?: string }) => <div data-tool-surface={surface} /> }));
// The bar needs the shell's screen context; exposing the fallback PageHeader hands it is enough to check Close.
vi.mock("@/components/ui/mobile-top-bar", () => ({
  MobileTopBar: ({ back }: { back?: { fallbackHref: string } }) => <span data-close-target={back?.fallbackHref ?? ""} />,
}));

import { resolveMobileScreenKind } from "@/components/app-shell/mobile-screen-kind";
import { toFollowupRoundNumber } from "@/modules/patient-program-rounds/domain/round-catalog";
import { roundGuideline, roundStepKey } from "@/modules/patient-program-rounds/domain/round-steps";
import { parseRoundReturnPath, sameRoundStepPath } from "@/modules/patient-program-rounds/presentation/round-return-path";
import {
  buildProgramRoundDetail,
  type ProgramRoundRecord,
} from "@/modules/patient-program-rounds/services/round-query-service";

import { ProgramRoundDetailView, type RoundCurrentStep } from "./program-round-detail-view";

const relationshipId = "22222222-2222-4222-8222-222222222222";
const programId = "33333333-3333-4333-8333-333333333333";
const planId = "eeeeeeee-eeee-4eee-8eee-000000000001";
const followupId = "dddddddd-dddd-4ddd-8ddd-000000000001";
const recorder = { person: { givenName: "สมศรี", familyName: "อสม." } };
const at = new Date("2026-10-01T03:00:00.000Z");
const nonces = { vitals: "n1", completion: "n2", achieveScore: "n3", review: { PAM: "n4", PROMS: "n5", HEALTH_PATH: "n6" } };

function program(completedRounds: readonly number[], overrides: Record<string, unknown> = {}, removed: readonly string[] = []): ProgramRoundRecord {
  const opened = new Set([1, ...completedRounds.map((round) => round + 1)]);

  return {
    id: programId,
    patientHospitalRelationshipId: relationshipId,
    status: PatientProgramStatus.ACTIVE,
    patientHospitalRelationship: { hospitalProfile: { occupation: null, preferredName: null, version: 1 } },
    initialBaseline: { heightCm: 160 },
    rounds: [...opened].map((roundNumber) => ({
      roundNumber,
      planItems: roundGuideline(roundNumber).map((definition, index) => ({
        id: `plan-${roundNumber}-${definition.code}`,
        stepCode: definition.code,
        customTitle: null,
        origin: "GUIDELINE",
        doneNote: null,
        position: index + 1,
        removedAt: removed.includes(definition.code) ? at : null,
        doneAt: null,
        doneByUser: null,
      })),
    })),
    roundVitals: [],
    roundActivities: [],
    roundCompletions: completedRounds.map((roundNumber) => ({ roundNumber, completedAt: at, completedByUser: recorder })),
    roundStepSkips: [],
    screeningAssessments: [],
    serviceOneRoutines: [],
    serviceOneFloatingCharts: [],
    serviceOneDreamCards: [],
    serviceOneConfidences: [],
    serviceOneHealthChoices: [],
    serviceOneMicroHabits: [],
    serviceOneMyChanges: [],
    serviceOnePlanReviews: [],
    goalPlans: [{
      id: planId,
      roundNumber: 1,
      createdAt: at,
      templateKey: "demi-goals",
      templateVersion: "legacy-prototype-v1",
      sourceFollowupId: null,
      createdByUser: recorder,
      items: [
        { activityCode: "stop_sweet", targetDays: 4, targetValue: null, targetUnit: null },
        { activityCode: "exercise_walk", targetDays: 3, targetValue: 15, targetUnit: "minutes" },
      ],
    }],
    followups: [],
    finalAssessment: null,
    ...overrides,
  } as unknown as ProgramRoundRecord;
}

const recordedFollowup = {
  id: followupId,
  roundNumber: 1,
  serviceDate: new Date("2026-10-20T00:00:00.000Z"),
  recordedAt: at,
  sourceGoalPlanId: planId,
  planAdjusted: false,
  hasObstacle: true,
  followedPlan: true,
  reflectionNote: "เดินได้",
  expertAdvice: null,
  weight: 62,
  heightCm: null,
  waistCircumference: null,
  systolicBloodPressure: null,
  diastolicBloodPressure: null,
  bloodSugar: null,
  createdByUser: recorder,
  activityProgress: [
    { goalActivityCode: "stop_sweet", status: "DONE", achievedDays: 4 },
    { goalActivityCode: "exercise_walk", status: "PARTIAL", achievedDays: 2 },
  ],
};

function render(record: ProgramRoundRecord, roundNumber: number, canManage = true): string {
  const detail = buildProgramRoundDetail(record, roundNumber, { displayName: "สมชาย ผู้ป่วย" }, { canManage });

  return renderToStaticMarkup(
    <ProgramRoundDetailView currentStep="SUMMARY" detail={detail} nonces={nonces} todayServiceDate="2026-10-21" />,
  );
}

const CARD_HEADING = ">การติดตาม</h2>";
const START_LABEL = "บันทึกการติดตามผลของครั้งนี้";

describe("round page follow-up card (rounds 3+)", () => {
  it("explains the round's follow-up and offers the existing start button before one is recorded", () => {
    const html = render(program([1, 2]), 3);

    expect(html).toContain(CARD_HEADING);
    expect(html.indexOf(CARD_HEADING)).toBeLessThan(html.indexOf("รายการในแผน"));
    expect(html).toContain("ครั้งนี้บันทึกการติดตามการฝึกซ้อมพฤติกรรม");
    expect(html).toContain(START_LABEL);
    expect(html).toContain(
      `/app/patients/${relationshipId}/programs/${programId}/followups/new?sourceGoalPlanId=${planId}&amp;returnTo=${encodeURIComponent(`/app/patients/${relationshipId}/programs/${programId}/rounds/3?step=SUMMARY`)}`,
    );
  });

  it("keeps the start button gated by canStartFollowup and by write access", () => {
    const withoutSteps = render(program([1, 2], {}, ["VITALS", "HEALTH_PLAN_REVIEW"]), 3);
    expect(withoutSteps).toContain(CARD_HEADING);
    expect(withoutSteps).toContain("ครั้งนี้ต้องมีรายการสัญญาณชีพหรือทบทวนแผนสุขภาพในแผนที่เปิดอยู่");
    expect(withoutSteps).not.toContain("/followups/new");

    const readOnly = render(program([1, 2]), 3, false);
    expect(readOnly).toContain("ยังไม่มีการบันทึกการติดตามผลของครั้งนี้");
    expect(readOnly).not.toContain("/followups/new");
  });

  it("shows the five recorded values and a link to the Follow-up", () => {
    const html = render(program([1, 2], { followups: [recordedFollowup] }), 3);

    expect(html).toContain("วันที่ติดตาม");
    expect(html).toContain("20 ต.ค. 2569");
    // (4 + 2) / (4 + 3) = 86%.
    expect(html).toContain("6 จาก 7 วัน");
    expect(html).toContain("86%");
    expect(html).toContain("เกิน 70%");
    // V2-D2: 6/7 is at least 0.8.
    expect(html).toContain("ผลลัพธ์ ดีมาก");
    expect(html).toContain("ไม่ปรับแผน");
    expect(html).toContain("มีอุปสรรค");
    expect(html).toContain(`href="/app/patients/${relationshipId}/programs/${programId}/followups/${followupId}"`);
    expect(html).toContain("ดูแบบบันทึกการติดตามผล");
  });

  it("leaves rounds 1 and 2 without the card", () => {
    expect(render(program([]), 1)).not.toContain(CARD_HEADING);
    expect(render(program([1]), 2)).not.toContain(CARD_HEADING);
  });
});

function renderStep(record: ProgramRoundRecord, roundNumber: number, stepIndex: number): HTMLElement {
  const detail = buildProgramRoundDetail(record, roundNumber, { displayName: "สมชาย ผู้ป่วย" }, { canManage: true });
  const step = detail.status.steps[stepIndex];
  if (!step) throw new Error("Missing step fixture");
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <ProgramRoundDetailView currentStep={roundStepKey(step)} detail={detail} nonces={nonces} todayServiceDate="2026-10-21" />,
  );
  return host;
}

describe("M5-3 round step page as a mobile flow (R2)", () => {
  const patientPath = `/app/patients/${relationshipId}`;
  const roundsPath = `${patientPath}/programs/${programId}/rounds`;

  it("is a flow whose Close falls back to the patient page; the rounds list stays a stack", () => {
    const host = document.createElement("div");
    host.innerHTML = render(program([]), 1);
    const kind = resolveMobileScreenKind(`${roundsPath}/1`, []);

    expect(kind).toBe("flow");
    expect(resolveMobileScreenKind(roundsPath, [])).toBe("stack");
    expect(host.querySelector("[data-close-target]")?.getAttribute("data-close-target")).toBe(patientPath);
    expect(host.querySelector("[data-back-button]")?.getAttribute("href")).toBe(patientPath);
    expect(host.querySelector("[data-back-button]")?.textContent).toBe("กลับไปรายละเอียดผู้ป่วย");
  });

  it("opens the Follow-up from the card with a returnTo for the current step, a CUSTOM one included", () => {
    const record = program([1, 2]);
    const customId = "44444444-4444-4444-8444-444444444444";
    record.rounds.find(({ roundNumber }) => roundNumber === 3)?.planItems.push({
      id: customId, stepCode: "CUSTOM", customTitle: "ยืดเหยียด", origin: "STAFF", doneNote: null, position: 99, removedAt: null, doneAt: null, doneByUser: null,
    } as unknown as ProgramRoundRecord["rounds"][number]["planItems"][number]);
    const cardReturnPath = (stepKey: string): string | null => {
      const detail = buildProgramRoundDetail(record, 3, { displayName: "สมชาย ผู้ป่วย" }, { canManage: true });
      const host = document.createElement("div");
      host.innerHTML = renderToStaticMarkup(
        <ProgramRoundDetailView currentStep={stepKey as RoundCurrentStep} detail={detail} nonces={nonces} todayServiceDate="2026-10-21" />,
      );
      const card = [...host.querySelectorAll("a")].find((link) => link.textContent === START_LABEL);
      return parseRoundReturnPath(new URL(card?.getAttribute("href") ?? "", "http://app.invalid").searchParams.get("returnTo"));
    };

    expect(cardReturnPath("VITALS")).toBe(`${roundsPath}/3?after=VITALS`);
    expect(cardReturnPath("SUMMARY")).toBe(`${roundsPath}/3?step=SUMMARY`);
    const custom = cardReturnPath(customId);
    expect(custom).toBe(`${roundsPath}/3?after=${customId}`);
    expect(sameRoundStepPath(custom ?? "")).toBe(`${roundsPath}/3?step=${customId}`);
  });

  it("keeps the footer's next-step link and href", () => {
    const host = renderStep(program([]), 1, 0);
    const next = [...host.querySelectorAll("a")].find((link) => link.textContent === "ขั้นตอนถัดไป");

    expect(next?.getAttribute("href")).toContain(`${roundsPath}/1?after=`);
  });

  it("M6: nests a Service One tool in the step Panel, so the tool draws no second card below lg", () => {
    const tool = renderStepCode(program([]), 1, "ROUTINE").querySelector("[data-tool-surface]");
    expect(tool?.getAttribute("data-tool-surface")).toBe("nested");
    expect(tool?.closest("section")?.querySelector("#program-round-current-step-heading")).not.toBeNull();
  });

  describe("layout contract — M5-3 round step page (below lg only)", () => {
    it("stacks the footer below lg with a full-width next link, and keeps the row from lg", () => {
      const host = renderStep(program([]), 1, 0);
      const next = [...host.querySelectorAll("a")].find((link) => link.textContent === "ขั้นตอนถัดไป");
      const footer = next?.parentElement;

      expect(next?.className).toContain("max-lg:w-full");
      expect(footer?.className).toContain("flex-col");
      expect(footer?.className).toContain("lg:flex-row lg:items-center lg:justify-between");
      expect(footer?.className).not.toContain("sm:flex-row");
    });

    it("pads the step Panel 16px below lg and tightens the top gap", () => {
      const host = renderStep(program([]), 1, 0);
      const heading = host.querySelector("#program-round-current-step-heading");

      expect(heading?.closest("section")?.className).toContain("sm:max-lg:p-4");
      expect(host.querySelector(".space-y-6")?.className).toContain("max-lg:pt-4");
    });
  });
});

function renderStepCode(record: ProgramRoundRecord, roundNumber: number, code: string): HTMLElement {
  const detail = buildProgramRoundDetail(record, roundNumber, { displayName: "สมชาย ผู้ป่วย" }, { canManage: true });
  const index = detail.status.steps.findIndex((step) => step.code === code);
  if (index < 0) throw new Error(`Missing ${code} step in round ${roundNumber}`);
  return renderStep(record, roundNumber, index);
}

function linkTexts(host: HTMLElement): string[] {
  return [...host.querySelectorAll("a")].map((link) => link.textContent ?? "");
}

describe("แผนสุขภาพดีของฉัน step by round (G-D5)", () => {
  const programPath = `/app/patients/${relationshipId}/programs/${programId}`;
  const roundFourFollowup = (planAdjusted: boolean) => ({ ...recordedFollowup, roundNumber: toFollowupRoundNumber(4), planAdjusted });

  it("round 4 without a Follow-up offers the Follow-up entry, not the first plan", () => {
    const host = renderStepCode(program([1, 2, 3]), 4, "HEALTHY_PLAN");

    expect(host.textContent).toContain("ตอบในแบบบันทึกการติดตามผลของครั้งนี้ว่า “ปรับแผน” หรือใช้แผนเดิม");
    expect(linkTexts(host)).not.toContain("ดูแผนสุขภาพที่บันทึก");
    expect(linkTexts(host)).not.toContain("สร้างแผนสุขภาพ");
  });

  it("round 4 after “ปรับแผน” without an adjusted plan creates one from the Follow-up", () => {
    const host = renderStepCode(program([1, 2, 3], { followups: [roundFourFollowup(true)] }), 4, "HEALTHY_PLAN");
    const create = [...host.querySelectorAll("a")].find((link) => link.textContent === "สร้างแผนสุขภาพดีของฉัน");

    expect(create?.getAttribute("href")).toContain(`${programPath}/goals/new?sourceFollowupId=${followupId}&`);
    expect(linkTexts(host)).not.toContain("ดูแผนสุขภาพที่บันทึก");
  });

  it("round 4 that keeps the plan confirms ยืนยันใช้แผนเดิม", () => {
    const host = renderStepCode(program([1, 2, 3], { followups: [roundFourFollowup(false)] }), 4, "HEALTHY_PLAN");

    expect(host.textContent).toContain("ยืนยันใช้แผนเดิม");
    expect(linkTexts(host)).toContain("ดูแผนปัจจุบัน");
  });

  it("round 2 HEALTHY_PLAN still shows or creates the first Goal Plan", () => {
    const withPlan = renderStepCode(program([1]), 2, "HEALTHY_PLAN");
    expect(linkTexts(withPlan)).toContain("ดูแผนสุขภาพที่บันทึก");

    const withoutPlan = renderStepCode(program([1], { goalPlans: [] }), 2, "HEALTHY_PLAN");
    expect(linkTexts(withoutPlan)).toContain("สร้างแผนสุขภาพ");
  });

  it("a legacy round-2 HEALTH_PLAN_REVIEW (GOAL_PLAN) still shows or creates the first Goal Plan", () => {
    const legacy = (overrides: Record<string, unknown> = {}): ProgramRoundRecord => {
      const record = program([1], overrides);
      const legacyItems = ["VITALS", "ROUTINE", "HEALTH_PLAN_REVIEW"].map((stepCode, index) => ({
        id: `plan-2-legacy-${stepCode}`,
        stepCode,
        customTitle: null,
        origin: "GUIDELINE",
        doneNote: null,
        position: index + 1,
        removedAt: null,
        doneAt: null,
        doneByUser: null,
      }));
      return {
        ...record,
        rounds: record.rounds.map((round) => (round.roundNumber === 2 ? { ...round, planItems: legacyItems } : round)),
      } as unknown as ProgramRoundRecord;
    };
    const legacyStep = buildProgramRoundDetail(legacy(), 2, { displayName: "สมชาย ผู้ป่วย" }, { canManage: true })
      .status.steps.find((step) => step.code === "HEALTH_PLAN_REVIEW");
    expect(legacyStep?.kind).toBe("GOAL_PLAN");

    expect(linkTexts(renderStepCode(legacy(), 2, "HEALTH_PLAN_REVIEW"))).toContain("ดูแผนสุขภาพที่บันทึก");
    expect(linkTexts(renderStepCode(legacy({ goalPlans: [] }), 2, "HEALTH_PLAN_REVIEW"))).toContain("สร้างแผนสุขภาพ");
  });
});
