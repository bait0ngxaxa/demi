// @vitest-environment jsdom
// Form ↔ server contract: every round tool form, and the evidence association the attachment control
// builds, post exactly what the round tool allow-lists, build*Input parsers and request schemas accept.
import { act } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import {
  patientProgramRoundToolArtifactAssociationRequestSchema,
  patientProgramRoundToolConfidenceRequestSchema,
  patientProgramRoundToolDreamCardRequestSchema,
  patientProgramRoundToolFloatingChartRequestSchema,
  patientProgramRoundToolHealthChoiceRequestSchema,
  patientProgramRoundToolMicroHabitRequestSchema,
  patientProgramRoundToolMyChangeRequestSchema,
  patientProgramRoundToolPlanReviewRequestSchema,
  patientProgramRoundToolRoutineRequestSchema,
} from "@/modules/patient-program/schemas/patient-program-round-tool-schemas";
import type { PatientProgramRoundToolProjection } from "@/modules/patient-program/services/patient-program-round-tool-query-service";
import {
  buildArtifactAssociationInput,
  buildConfidenceInput,
  buildDreamCardInput,
  buildFloatingChartInput,
  buildHealthChoiceInput,
  buildMicroHabitInput,
  buildMyChangeInput,
  buildPlanReviewInput,
  buildRoutineInput,
  ROUND_TOOL_ARTIFACT_ASSOCIATION_FORM_FIELDS,
  ROUND_TOOL_CONFIDENCE_FORM_FIELDS,
  ROUND_TOOL_DREAM_CARD_FORM_FIELDS,
  ROUND_TOOL_FLOATING_CHART_FORM_FIELDS,
  ROUND_TOOL_HEALTH_CHOICE_FORM_FIELDS,
  ROUND_TOOL_MICRO_HABIT_FORM_FIELDS,
  ROUND_TOOL_MY_CHANGE_FORM_FIELDS,
  ROUND_TOOL_PLAN_REVIEW_FORM_FIELDS,
  ROUND_TOOL_ROUTINE_FORM_FIELDS,
} from "@/modules/patient-program/transport/round-tool-form-input";

import {
  captureSubmittedFormData,
  clickElement,
  expectFormContract,
  installFormContractEnvironment,
  interactWithForm,
  setFieldValue,
  settleForm,
  submitForm,
} from "../../../../../../tests/support/form-contract";
import { emptyBookletProjection } from "../../../../../../tests/support/round-tool-booklet";

const actions = vi.hoisted(() => ({
  associate: vi.fn(),
  confidence: vi.fn(),
  dream: vi.fn(),
  floating: vi.fn(),
  healthChoice: vi.fn(),
  microHabit: vi.fn(),
  myChange: vi.fn(),
  planReview: vi.fn(),
  routine: vi.fn(),
  router: { push: vi.fn(), refresh: vi.fn() },
}));

vi.mock("next/navigation", () => ({ useRouter: () => actions.router, unstable_rethrow: vi.fn() }));
vi.mock("@/modules/patient-program/transport/patient-program-round-tool-server-actions", () => ({
  associatePatientProgramRoundToolArtifactAction: actions.associate,
  recordPatientProgramRoundToolConfidenceAction: actions.confidence,
  recordPatientProgramRoundToolDreamCardAction: actions.dream,
  recordPatientProgramRoundToolFloatingChartAction: actions.floating,
  recordPatientProgramRoundToolHealthChoiceAction: actions.healthChoice,
  recordPatientProgramRoundToolMicroHabitAction: actions.microHabit,
  recordPatientProgramRoundToolMyChangeAction: actions.myChange,
  recordPatientProgramRoundToolPlanReviewAction: actions.planReview,
  recordPatientProgramRoundToolRoutineAction: actions.routine,
}));
// The image optimizer needs a real canvas; the association payload does not depend on it.
vi.mock("@/modules/patient-evidence/client/patient-evidence-upload-payload", () => ({ replacePatientEvidenceFile: vi.fn() }));

import { EvidenceAttachmentControl, RoundToolStep, type RoundToolKey } from "./round-tool-workspace";

const ids = {
  relationship: "11111111-1111-4111-8111-111111111111",
  program: "22222222-2222-4222-8222-222222222222",
  nonce: "33333333-3333-4333-8333-333333333333",
  artifact: "44444444-4444-4444-8444-444444444444",
};
const unrecorded = { recorded: false, recordedAt: null, recordedBy: null };
const roundTools: PatientProgramRoundToolProjection = {
  routine: { ...unrecorded, routineDate: null, entries: [], evidence: null },
  floatingChart: { ...unrecorded, summary: null, scores: null, roundOneScores: null, evidence: null },
  dreamCard: { ...unrecorded, description: null, dream: null, obstacle: null, weeklyGoal: null, evidence: null },
  confidence: { ...unrecorded, score: null, improvementPlan: null },
  ...emptyBookletProjection(),
};

beforeAll(() => {
  installFormContractEnvironment();
});

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of [actions.confidence, actions.dream, actions.floating, actions.routine, actions.healthChoice, actions.microHabit, actions.myChange, actions.planReview]) {
    action.mockResolvedValue({ status: "IDLE" });
  }
});

function renderTool(tool: RoundToolKey, submissionNonce: string | null = ids.nonce, roundNumber = 1) {
  return (
    <RoundToolStep
      canManage
      nextHref={null}
      programId={ids.program}
      relationshipId={ids.relationship}
      roundNumber={roundNumber}
      roundTools={roundTools}
      submissionNonce={submissionNonce ?? undefined}
      tool={tool}
    />
  );
}

function submit(container: HTMLElement): void {
  const form = container.querySelector("form");
  submitForm(form, form?.querySelector<HTMLButtonElement>('button[type="submit"]'));
}

function fillRoutine(container: HTMLElement): void {
  setFieldValue(container.querySelector('[name="routineDate"]'), "2026-10-20");
  const rowInputs = [...container.querySelectorAll<HTMLInputElement>('input[type="text"]')];
  setFieldValue(rowInputs[0] ?? null, "06:00");
  setFieldValue(rowInputs[1] ?? null, "เดินรอบหมู่บ้าน");
  setFieldValue(rowInputs[2] ?? null, "เพิ่มเป็น 30 นาที");
  submit(container);
}

function fillHealthChoice(container: HTMLElement): void {
  setFieldValue(container.querySelector('[name="importantNow"]'), "อยากเล่นกับหลานได้");
  clickElement(container.querySelector('input[name="choice"][value="B"]'));
  setFieldValue(container.querySelector('[name="helperName"]'), "ลูกสาว");
  setFieldValue(container.querySelector('[name="nextTalkDate"]'), "2026-12-25");
  clickElement(container.querySelector('input[name="contactChannels"][value="LINE"]'));
  clickElement(container.querySelector('input[name="contactChannels"][value="OSM"]'));
  submit(container);
}

function fillMicroHabit(container: HTMLElement): void {
  setFieldValue(container.querySelector('[name="goal"]'), "ตื่นมาแกว่งแขน 15 นาที");
  setFieldValue(container.querySelector('[name="targetDate"]'), "2027-01-10");
  clickElement(container.querySelector('input[name="contractMade"]'));
  submit(container);
}

function fillMyChangeRoundOne(container: HTMLElement): void {
  setFieldValue(container.querySelector('[name="currentText"]'), "เหนื่อยง่าย ปวดเข่า");
  setFieldValue(container.querySelector('[name="futureText"]'), "เดินแล้วไม่เจ็บเข่า");
  submit(container);
}

function fillPlanReview(container: HTMLElement): void {
  setFieldValue(container.querySelector('[name="whatHappened"]'), "ทำได้บ้างบางวัน");
  clickElement(container.querySelector('input[name="followedPlan"][value="true"]'));
  clickElement(container.querySelector('input[name="planAdjusted"][value="false"]'));
  submit(container);
}

describe("Round tool forms ↔ round tool server actions", () => {
  describe("layout contract — DESIGN.md Responsive Layout / Mobile", () => {
    it("gives the fourth-round Floating Chart and comparison a shrinkable column on narrow screens", () => {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(renderTool("floatingChart", ids.nonce, 4));
      const form = root.querySelector('form:has([name="wellbeingScore"])');
      const layout = form?.parentElement;

      expect(layout?.classList).toContain("grid-cols-1");
      expect(layout?.querySelector('[aria-labelledby="floating-chart-comparison-heading"]')).not.toBeNull();
    });
  });

  it("routine posts the date and the serialized entries", async () => {
    const payload = await captureSubmittedFormData({ render: () => renderTool("routine"), action: actions.routine, interact: fillRoutine });

    expect(expectFormContract(payload, {
      fields: ROUND_TOOL_ROUTINE_FORM_FIELDS,
      parse: buildRoutineInput,
      schema: patientProgramRoundToolRoutineRequestSchema,
    })).toMatchObject({ routineDate: "2026-10-20", entries: [{ timeText: "06:00", activity: "เดินรอบหมู่บ้าน" }] });
  });

  it("routine without a submission nonce posts no nonce key", async () => {
    const payload = await captureSubmittedFormData({ render: () => renderTool("routine", null), action: actions.routine, interact: fillRoutine });

    expect(expectFormContract(payload, {
      fields: ROUND_TOOL_ROUTINE_FORM_FIELDS,
      notPosted: ["submissionNonce"],
      parse: buildRoutineInput,
      schema: patientProgramRoundToolRoutineRequestSchema,
    })).toMatchObject({ roundNumber: 1 });
  });

  it.each([
    ["a patient", true, ["กรุณาเลือกวัน เดือน ปี", "กรอกกิจวัตรประจำวันอย่างน้อย 1 แถว"]],
    ["staff", false, ["กรุณาเลือกวัน เดือน ปี"]],
  ])("routine tells %s what is missing and sends nothing", async (_who, patientMode, reasons) => {
    await interactWithForm({
      render: () => (
        <RoundToolStep
          canManage
          nextHref={null}
          patientMode={patientMode}
          programId={ids.program}
          relationshipId={ids.relationship}
          roundNumber={1}
          roundTools={roundTools}
          submissionNonce={ids.nonce}
          tool="routine"
        />
      ),
      interact: async (container) => {
        const save = container.querySelector('form button[type="submit"]');
        const shown = () => [...container.querySelectorAll("form .text-danger")].map((error) => error.textContent);
        clickElement(save);
        await settleForm();
        expect(shown()).toEqual(reasons);
        const date = container.querySelector('[name="routineDate"]');
        expect(document.activeElement).toBe(date);

        // Staff may save the date alone and attach a photo; a patient still needs one row.
        setFieldValue(date, "2026-10-20");
        clickElement(save);
        await settleForm();
        expect(actions.routine).toHaveBeenCalledTimes(patientMode ? 0 : 1);
      },
    });
  });

  it("floating chart posts every score and the summary", async () => {
    const payload = await captureSubmittedFormData({
      render: () => renderTool("floatingChart"),
      action: actions.floating,
      interact: (container) => {
        for (const range of container.querySelectorAll<HTMLInputElement>('input[type="range"]')) {
          setFieldValue(range, "4");
        }
        setFieldValue(container.querySelector('[name="summary"]'), "ครอบครัวสนับสนุนดี");
        submit(container);
      },
    });

    expect(expectFormContract(payload, {
      fields: ROUND_TOOL_FLOATING_CHART_FORM_FIELDS,
      parse: buildFloatingChartInput,
      schema: patientProgramRoundToolFloatingChartRequestSchema,
    })).toMatchObject({ familyScore: 4, wellbeingScore: 4, summary: "ครอบครัวสนับสนุนดี" });
  });

  it("dream card posts the dream, obstacle and weekly goal", async () => {
    const payload = await captureSubmittedFormData({
      render: () => renderTool("dreamCard"),
      action: actions.dream,
      interact: (container) => {
        setFieldValue(container.querySelector('[name="dream"]'), "อยากไปเที่ยวกับหลาน");
        setFieldValue(container.querySelector('[name="obstacle"]'), "เหนื่อยง่าย");
        setFieldValue(container.querySelector('[name="weeklyGoal"]'), "เดินวันละ 20 นาที");
        submit(container);
      },
    });

    expect(expectFormContract(payload, {
      fields: ROUND_TOOL_DREAM_CARD_FORM_FIELDS,
      parse: buildDreamCardInput,
      schema: patientProgramRoundToolDreamCardRequestSchema,
    })).toMatchObject({ dream: "อยากไปเที่ยวกับหลาน", weeklyGoal: "เดินวันละ 20 นาที" });
  });

  it("confidence posts the score and the improvement plan", async () => {
    const payload = await captureSubmittedFormData({
      render: () => renderTool("confidence"),
      action: actions.confidence,
      interact: (container) => {
        clickElement(container.querySelector('input[name="score"][value="7"]'));
        setFieldValue(container.querySelector('[name="improvementPlan"]'), "ลองเดินเพิ่มวันเสาร์");
        submit(container);
      },
    });

    expect(expectFormContract(payload, {
      fields: ROUND_TOOL_CONFIDENCE_FORM_FIELDS,
      parse: buildConfidenceInput,
      schema: patientProgramRoundToolConfidenceRequestSchema,
    })).toMatchObject({ score: 7, improvementPlan: "ลองเดินเพิ่มวันเสาร์" });
  });

  it("ทางเลือกสุขภาพ posts the choice, the texts and every checked channel (G-D2)", async () => {
    const payload = await captureSubmittedFormData({ render: () => renderTool("healthChoice"), action: actions.healthChoice, interact: fillHealthChoice });

    expect(expectFormContract(payload, {
      fields: ROUND_TOOL_HEALTH_CHOICE_FORM_FIELDS,
      repeatable: ["contactChannels"],
      parse: buildHealthChoiceInput,
      schema: patientProgramRoundToolHealthChoiceRequestSchema,
    })).toMatchObject({ choice: "B", importantNow: "อยากเล่นกับหลานได้", helperName: "ลูกสาว", concerns: null, nextTalkDate: "2026-12-25", contactChannels: ["LINE", "OSM"] });
  });

  it("ทางเลือกสุขภาพ shows the booklet comparison read only above the choice", () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(renderTool("healthChoice"));

    expect(root.textContent).toContain("เบาหวานดูแลได้หลายทาง — มาเลือกทางที่เหมาะกับชีวิตคุณด้วยกัน");
    expect([...root.querySelectorAll("table thead th")].map((cell) => cell.textContent)).toEqual([
      "ทาง A · ยาเป็นหลัก",
      "ทาง B · ยา + ปรับการกินอยู่",
      "ทาง C · ปรับการกินอยู่อย่างจริงจัง เพื่อมีโอกาสหยุดยา",
    ]);
    expect([...root.querySelectorAll('input[name="choice"]')].map((input) => input.getAttribute("value"))).toEqual(["A", "B", "C", "UNDECIDED"]);
  });

  it("เป้าหมายพฤติกรรมเล็กๆ posts the goal, the date and ทำสัญญาใจ (G-D3)", async () => {
    const payload = await captureSubmittedFormData({ render: () => renderTool("microHabit"), action: actions.microHabit, interact: fillMicroHabit });

    expect(expectFormContract(payload, {
      fields: ROUND_TOOL_MICRO_HABIT_FORM_FIELDS,
      parse: buildMicroHabitInput,
      schema: patientProgramRoundToolMicroHabitRequestSchema,
    })).toMatchObject({ goal: "ตื่นมาแกว่งแขน 15 นาที", targetDate: "2027-01-10", contractMade: true, companionName: null });
  });

  it("การเปลี่ยนแปลงของฉัน posts ปัจจุบัน and อนาคต in round 1 (G-D13)", async () => {
    const payload = await captureSubmittedFormData({ render: () => renderTool("myChange"), action: actions.myChange, interact: fillMyChangeRoundOne });

    expect(expectFormContract(payload, {
      fields: ROUND_TOOL_MY_CHANGE_FORM_FIELDS,
      notPosted: ["threeMonthsLaterText"],
      parse: buildMyChangeInput,
      schema: patientProgramRoundToolMyChangeRequestSchema,
    })).toMatchObject({ roundNumber: 1, currentText: "เหนื่อยง่าย ปวดเข่า", futureText: "เดินแล้วไม่เจ็บเข่า", threeMonthsLaterText: null });
  });

  it("การเปลี่ยนแปลงของฉัน in round 5 shows round 1 read only and posts 3 เดือนต่อมา only (G-D13)", async () => {
    const roundFive: PatientProgramRoundToolProjection = {
      ...roundTools,
      myChange: { ...roundTools.myChange, roundOne: { currentText: "เหนื่อยง่าย ปวดเข่า", futureText: "เดินแล้วไม่เจ็บเข่า" } },
    };
    const render = () => (
      <RoundToolStep canManage nextHref={null} programId={ids.program} relationshipId={ids.relationship} roundNumber={5} roundTools={roundFive} submissionNonce={ids.nonce} tool="myChange" />
    );
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(render());
    const context = root.querySelector('section[aria-label="การเปลี่ยนแปลงของฉันจากครั้งที่ 1"]');

    expect(context?.textContent).toContain("เหนื่อยง่าย ปวดเข่า");
    expect(context?.textContent).toContain("เดินแล้วไม่เจ็บเข่า");
    expect(root.querySelector('textarea[name="currentText"]')).toBeNull();
    expect(root.querySelector('textarea[name="threeMonthsLaterText"]')?.getAttribute("placeholder")).toBe("เช่น รอบเอวลดลง น้ำหนักลดลง มีแต่คนชมว่าสวยขึ้น");

    const payload = await captureSubmittedFormData({
      render,
      action: actions.myChange,
      interact: (container) => {
        setFieldValue(container.querySelector('[name="threeMonthsLaterText"]'), "รอบเอวลดลง");
        submit(container);
      },
    });

    expect(expectFormContract(payload, {
      fields: ROUND_TOOL_MY_CHANGE_FORM_FIELDS,
      notPosted: ["currentText", "futureText"],
      parse: buildMyChangeInput,
      schema: patientProgramRoundToolMyChangeRequestSchema,
    })).toMatchObject({ roundNumber: 5, currentText: null, futureText: null, threeMonthsLaterText: "รอบเอวลดลง" });
  });

  it("round-2 ทบทวนแผนสุขภาพ posts both answers and เกิดอะไรขึ้นบ้าง? (G-D4)", async () => {
    const payload = await captureSubmittedFormData({ render: () => renderTool("planReview", ids.nonce, 2), action: actions.planReview, interact: fillPlanReview });

    expect(expectFormContract(payload, {
      fields: ROUND_TOOL_PLAN_REVIEW_FORM_FIELDS,
      parse: buildPlanReviewInput,
      schema: patientProgramRoundToolPlanReviewRequestSchema,
    })).toMatchObject({ roundNumber: 2, followedPlan: true, whatHappened: "ทำได้บ้างบางวัน", planAdjusted: false, adjustmentNote: null });
  });

  it("evidence attachment posts the association the server accepts after the upload", async () => {
    actions.associate.mockResolvedValue({ status: "SUCCESS", result: { operation: "ASSOCIATED" } });
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ artifactId: ids.artifact }), { status: 201 }));
    vi.stubGlobal("fetch", fetcher);

    try {
      const payload = await captureSubmittedFormData({
        render: () => (
          <EvidenceAttachmentControl
            activityKey="ROUTINE"
            canManage
            evidence={null}
            label="รูปตารางชีวิต"
            programId={ids.program}
            recorded
            relationshipId={ids.relationship}
            roundNumber={1}
          />
        ),
        action: actions.associate,
        interact: async (container) => {
          const fileInput = container.querySelector<HTMLInputElement>('input[name="file"]');
          if (!fileInput) throw new Error("Missing file input");
          const file = new File(["image"], "routine.jpg", { type: "image/jpeg" });
          Object.defineProperty(fileInput, "files", { configurable: true, value: [file] });
          const form = fileInput.form;
          await act(async () => {
            form?.dispatchEvent(new SubmitEvent("submit", { bubbles: true, cancelable: true }));
          });
          await settleForm();
        },
      });

      expect(fetcher).toHaveBeenCalledTimes(1);
      expect(expectFormContract(payload, {
        fields: ROUND_TOOL_ARTIFACT_ASSOCIATION_FORM_FIELDS,
        parse: buildArtifactAssociationInput,
        schema: patientProgramRoundToolArtifactAssociationRequestSchema,
      })).toEqual({ patientProgramId: ids.program, roundNumber: 1, activity: "ROUTINE", patientEvidenceArtifactId: ids.artifact });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

/** The submit row of a rendered form: its sticky bar (when pinned) and every submit button in the form. */
function submitRow(form: HTMLFormElement): { bar: Element | null; submits: HTMLButtonElement[] } {
  return {
    bar: form.querySelector("[data-sticky-action-bar-actions]")?.closest(".app-sticky-action-bar") ?? null,
    submits: [...form.querySelectorAll<HTMLButtonElement>('button[type="submit"]')],
  };
}

function renderStatic(element: React.JSX.Element): HTMLFormElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(element);
  const form = root.querySelector("form");
  expect(form).not.toBeNull();
  return form as HTMLFormElement;
}

const TOOL_INTERACTIONS: Record<RoundToolKey, { action: ReturnType<typeof vi.fn>; interact: (container: HTMLElement) => void }> = {
  routine: { action: actions.routine, interact: fillRoutine },
  floatingChart: { action: actions.floating, interact: submit },
  dreamCard: {
    action: actions.dream,
    interact: (container) => {
      setFieldValue(container.querySelector('[name="dream"]'), "อยากไปเที่ยวกับหลาน");
      setFieldValue(container.querySelector('[name="weeklyGoal"]'), "เดินวันละ 20 นาที");
      submit(container);
    },
  },
  confidence: {
    action: actions.confidence,
    interact: (container) => {
      clickElement(container.querySelector('input[name="score"][value="7"]'));
      submit(container);
    },
  },
  healthChoice: { action: actions.healthChoice, interact: fillHealthChoice },
  microHabit: { action: actions.microHabit, interact: fillMicroHabit },
  myChange: { action: actions.myChange, interact: fillMyChangeRoundOne },
  planReview: { action: actions.planReview, interact: fillPlanReview },
};

describe("M5-3 sticky submit on the round step page (R3/R4)", () => {
  const tools: RoundToolKey[] = ["routine", "floatingChart", "dreamCard", "confidence", "healthChoice", "microHabit", "myChange"];
  const withSticky = (tool: RoundToolKey): React.JSX.Element => (
    <RoundToolStep
      canManage
      nextHref={null}
      programId={ids.program}
      relationshipId={ids.relationship}
      roundNumber={1}
      roundTools={roundTools}
      stickySubmit
      submissionNonce={ids.nonce}
      tool={tool}
    />
  );

  it.each(tools)("%s: pins its only submit button as the form's last child", (tool) => {
    const { bar, submits } = submitRow(renderStatic(withSticky(tool)));

    expect(submits).toHaveLength(1);
    expect(bar).not.toBeNull();
    expect(bar?.parentElement?.lastElementChild).toBe(bar);
    expect(bar?.parentElement?.tagName).toBe("FORM");
    expect(bar?.contains(submits[0] ?? null)).toBe(true);
  });

  it.each(tools)("%s: without the prop (and in patientMode) renders no bar and the same markup as before", (tool) => {
    for (const element of [renderTool(tool), (
      <RoundToolStep canManage key="patient" nextHref="/next" patientMode programId={ids.program} relationshipId={ids.relationship} roundNumber={1} roundTools={roundTools} submissionNonce={ids.nonce} tool={tool} />
    )]) {
      const form = renderStatic(element);
      const { bar, submits } = submitRow(form);
      expect(bar).toBeNull();
      expect(submits).toHaveLength(1);
      // The button stays a direct child of the form, as before M5-3.
      expect(submits[0]?.parentElement).toBe(form);
    }
    expect(renderToStaticMarkup(renderTool(tool))).toBe(renderToStaticMarkup(
      <RoundToolStep canManage nextHref={null} programId={ids.program} relationshipId={ids.relationship} roundNumber={1} roundTools={roundTools} stickySubmit={false} submissionNonce={ids.nonce} tool={tool} />,
    ));
  });

  it.each(tools)("%s: posts the same FormData with the pinned submit", async (tool) => {
    const { action, interact } = TOOL_INTERACTIONS[tool];
    const plain = await captureSubmittedFormData({ render: () => renderTool(tool), action, interact });
    const pinned = await captureSubmittedFormData({ render: () => withSticky(tool), action, interact });

    expect([...pinned.entries()]).toEqual([...plain.entries()]);
  });
});

describe("M5-3 routine entries (R5: cards below sm, table from sm)", () => {
  const recordedRoutine: PatientProgramRoundToolProjection = {
    ...roundTools,
    routine: {
      recorded: true,
      recordedAt: new Date("2026-10-20T03:00:00.000Z"),
      recordedBy: { displayName: "สมศรี อสม." },
      routineDate: new Date("2026-10-20T00:00:00.000Z"),
      entries: [
        { timeText: "06:00", activity: "เดินรอบหมู่บ้าน", adjustment: "เพิ่มเป็น 30 นาที" },
        { timeText: null, activity: "ทานข้าวเช้า", adjustment: null },
      ],
      evidence: null,
    },
  };
  const readOnly = (): HTMLElement => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(
      <RoundToolStep canManage={false} nextHref={null} programId={ids.program} relationshipId={ids.relationship} roundNumber={1} roundTools={recordedRoutine} tool="routine" />,
    );
    return root;
  };
  const cardRows = (root: HTMLElement): string[][] =>
    [...root.querySelectorAll('ul[aria-label="รายการตารางชีวิต"] > li')].map((card) => [...card.querySelectorAll("dd")].map((value) => value.textContent ?? ""));
  const tableRows = (root: HTMLElement): string[][] =>
    [...root.querySelectorAll("table tbody tr")].map((row) => [...row.querySelectorAll("td")].map((cell) => cell.textContent ?? ""));

  it("shows the same entries, in the same order, as cards and as the table", () => {
    const root = readOnly();

    expect(cardRows(root)).toEqual([["06:00", "เดินรอบหมู่บ้าน", "เพิ่มเป็น 30 นาที"], ["–", "ทานข้าวเช้า", "–"]]);
    expect(tableRows(root)).toEqual(cardRows(root));
    expect([...root.querySelectorAll('ul[aria-label="รายการตารางชีวิต"] dt')].slice(0, 3).map((term) => term.textContent)).toEqual(["เวลา", "กิจวัตรประจำวัน", "การปรับพฤติกรรม"]);
    expect(root.querySelectorAll("[id]")).toHaveLength([...new Set([...root.querySelectorAll("[id]")].map((element) => element.id))].length);
  });

  describe("layout contract — M5-3 routine entries (R5)", () => {
    it("hides the cards from sm and the table below sm", () => {
      const root = readOnly();

      expect(root.querySelector('ul[aria-label="รายการตารางชีวิต"]')?.classList.contains("sm:hidden")).toBe(true);
      expect(root.querySelector("table")?.parentElement?.classList.contains("max-sm:hidden")).toBe(true);
    });
  });
});

describe("layout contract — M6 one bordered surface below lg (DESIGN.md Panel)", () => {
  const tools: RoundToolKey[] = ["routine", "floatingChart", "dreamCard", "confidence", "healthChoice", "microHabit", "myChange", "planReview"];
  const CARD = "rounded-panel border border-border bg-surface p-5 sm:p-6";
  const cardClass = (tool: RoundToolKey, surface?: "card" | "nested"): string | undefined => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <RoundToolStep canManage nextHref={null} programId={ids.program} relationshipId={ids.relationship} roundNumber={1} roundTools={roundTools} submissionNonce={ids.nonce} surface={surface} tool={tool} />,
    );
    return host.querySelector("article")?.className;
  };

  it.each(tools)("%s: keeps its card by default and drops border, fill and padding below lg when nested", (tool) => {
    expect(cardClass(tool)).toBe(CARD);
    expect(cardClass(tool, "card")).toBe(CARD);
    // From lg the same card classes still apply.
    expect(cardClass(tool, "nested")).toBe(`${CARD} max-lg:border-0 max-lg:bg-transparent max-lg:p-0 sm:max-lg:p-0`);
  });
});

describe("round tool field errors", () => {
  it("names required text that holds only spaces and sends nothing", async () => {
    await interactWithForm({
      render: () => renderTool("dreamCard"),
      interact: (container) => {
        const dream = container.querySelector<HTMLTextAreaElement>('[name="dream"]');
        setFieldValue(dream, "   ");
        setFieldValue(container.querySelector('[name="weeklyGoal"]'), "เดินทุกวัน");
        submitForm(container.querySelector("form"));

        expect(document.getElementById(dream?.getAttribute("aria-describedby") ?? "")?.textContent).toBe("กรุณากรอกความฝันของฉัน");
        expect(document.activeElement).toBe(dream);
        expect(dream?.value).toBe("   ");
      },
    });
    expect(actions.dream).not.toHaveBeenCalled();
  });
});
