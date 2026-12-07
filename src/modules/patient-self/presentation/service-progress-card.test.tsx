// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { buildServiceProgress, type ServiceProgress } from "../services/patient-service-progress-query-service";
import { progressPatient, progressRelationship, progressStaff } from "../../../../tests/support/service-progress";
import { ServiceProgressCard, serviceNextLine } from "./service-progress-card";

/** A read-only progress: round 1 in progress, the ruler recorded by the patient, a next appointment. */
function readOnlyProgress(): ServiceProgress {
  const record = progressRelationship();
  record.programs[0].serviceOneConfidences = [{ roundNumber: 1, recordedAt: new Date("2026-11-01T03:00:00.000Z"), recordedByUser: progressPatient, score: 8, improvementPlan: null }];
  return buildServiceProgress(record, { scheduledAt: new Date("2026-11-20T03:00:00.000Z") }, { readOnly: true }).progress;
}

function render(progress: ServiceProgress, viewer?: "PATIENT" | "CAREGIVER"): HTMLDivElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(<ServiceProgressCard progress={progress} viewer={viewer} />);
  return root;
}

describe("ServiceProgressCard read-only (caregiver) output", () => {
  // Intentional change (2026-12-07): the card follows the staff row (badge, strip, plan-order timeline).
  it("renders the staff-pattern markup", () => {
    expect(renderToStaticMarkup(<ServiceProgressCard progress={readOnlyProgress()} />)).toMatchSnapshot();
  });

  it("follows the staff row order: Hospital, stage badge, progress line, ต่อไป, strip, steps", () => {
    const root = render(readOnlyProgress());
    const panel = root.querySelector("section");
    const order = [
      panel?.querySelector("h3"),
      panel?.querySelector("span.type-status"),
      panel?.querySelector("p.font-semibold"),
      panel?.querySelector("[data-service-next]"),
      panel?.querySelector('ol[aria-label="ความคืบหน้าแต่ละครั้ง"]'),
      panel?.querySelector('ol[aria-label="ขั้นตอนของครั้งนี้"]'),
    ];
    for (const element of order) expect(element).not.toBeNull();
    for (let index = 1; index < order.length; index += 1) {
      const previous = order[index - 1];
      const current = order[index];
      if (!previous || !current) throw new Error("missing element");
      expect(previous.compareDocumentPosition(current) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(order[1]?.textContent).toBe("กำลังรับบริการ");
    expect(order[2]?.textContent).toBe("ครั้งที่ 1 · ทำแล้ว 1/8 รายการ");
  });

  it("shows no progress line, ต่อไป or steps without a current round", () => {
    const progress = { ...readOnlyProgress(), stage: "CARE_ENDED" as const, stageLabel: "สิ้นสุดการดูแลแล้ว", currentRound: null };
    const root = render(progress);
    expect(root.querySelector("span.type-status")?.textContent).toBe("สิ้นสุดการดูแลแล้ว");
    expect(root.querySelector("[data-service-next]")).toBeNull();
    expect(root.querySelector('ol[aria-label="ขั้นตอนของครั้งนี้"]')).toBeNull();
  });

  it("draws the shared strip without links and the steps in plan order with caregiver wording", () => {
    const progress = readOnlyProgress();
    const root = render(progress);
    const strip = root.querySelector('ol[aria-label="ความคืบหน้าแต่ละครั้ง"]');
    expect([...strip?.querySelectorAll("li") ?? []].map((item) => item.getAttribute("data-round-state"))).toEqual(["IN_PROGRESS"]);
    expect(root.querySelector("a")).toBeNull();
    const steps = [...root.querySelectorAll('ol[aria-label="ขั้นตอนของครั้งนี้"] > li')];
    const planLabels = progress.currentRound?.steps.map(({ label }) => label) ?? [];
    expect(steps).toHaveLength(planLabels.length + 1);
    planLabels.forEach((label, index) => expect(steps[index]?.textContent).toContain(label));
    expect(steps.at(-1)?.textContent).toContain("สรุปและจบบริการครั้งที่ 1");
    expect(steps.at(-1)?.textContent).toContain("เจ้าหน้าที่/อสม. จะสรุปให้");
    expect(root.querySelector("[data-service-next]")?.textContent).toBe("ต่อไป: ผู้ป่วยบันทึกได้ 6 รายการ");
    const responsibility = [...root.querySelectorAll("[data-step-responsibility]")].map((line) => line.textContent);
    expect(responsibility.filter((line) => line === "ผู้ป่วยบันทึกได้")).toHaveLength(6);
    expect(responsibility.filter((line) => line === "เจ้าหน้าที่/อสม. จะทำให้")).toHaveLength(1);
    expect(root.textContent).toContain("ผู้ป่วยบันทึกเอง");
    expect(root.textContent).not.toMatch(/คุณบันทึก|ชื่อผู้ป่วย|ครั้งที่ผ่านมา/u);
    expect(root.innerHTML).not.toMatch(/<form|<button|<summary|<details/u);
  });

  it("uses the patient wording for the patient viewer", () => {
    const root = render(readOnlyProgress(), "PATIENT");
    expect(root.querySelector("[data-service-next]")?.textContent).toBe("ต่อไป: คุณบันทึกได้ 6 รายการ");
    expect(root.textContent).toContain("คุณบันทึกแล้ว");
    expect([...root.querySelectorAll("[data-step-responsibility]")].some((line) => line.textContent === "คุณบันทึกได้")).toBe(true);
  });

  it("keeps the empty plan text in place of the timeline", () => {
    const progress = readOnlyProgress();
    if (!progress.currentRound) throw new Error("fixture needs a current round");
    const root = render({ ...progress, currentRound: { ...progress.currentRound, steps: [], selfRecordableStepKeys: [], plannedItems: 0, doneItems: 0 } });
    expect(root.textContent).toContain("ยังไม่มีรายการในแผน เจ้าหน้าที่/อสม. จะเพิ่มรายการให้");
    expect(root.querySelector('ol[aria-label="ขั้นตอนของครั้งนี้"]')).toBeNull();
    expect(root.querySelector("[data-service-next]")).toBeNull();
  });
});

describe("layout contract — SERVICES-ONE-PATTERN stage badge", () => {
  it("uses the staff row's badge variants: info while in care, neutral once ended", () => {
    expect(render(readOnlyProgress()).querySelector("span.type-status")?.className).toContain("bg-info-soft");
    for (const stage of ["PROGRAM_COMPLETED", "CARE_ENDED"] as const) {
      const root = render({ ...readOnlyProgress(), stage, currentRound: null });
      expect(root.querySelector("span.type-status")?.className).toContain("bg-surface-muted");
    }
  });
});

describe("serviceNextLine", () => {
  const round = (): NonNullable<ServiceProgress["currentRound"]> => {
    const value = readOnlyProgress().currentRound;
    if (!value) throw new Error("fixture needs a current round");
    return value;
  };

  it("counts what the patient can record now first", () => {
    expect(serviceNextLine(round(), "PATIENT")).toBe("ต่อไป: คุณบันทึกได้ 6 รายการ");
    expect(serviceNextLine(round(), "CAREGIVER")).toBe("ต่อไป: ผู้ป่วยบันทึกได้ 6 รายการ");
  });

  it("then what staff/อสม. still do", () => {
    const value = round();
    const todo = value.steps.filter(({ status }) => status === "TODO").length;
    expect(serviceNextLine({ ...value, selfRecordableStepKeys: [] }, "PATIENT")).toBe(`ต่อไป: รอเจ้าหน้าที่/อสม. ทำ ${todo} รายการ`);
  });

  it("then the round's close once every step is resolved", () => {
    const value = round();
    const resolved = value.steps.map((step) => step.status === "TODO"
      ? { ...step, status: "SKIPPED" as const, skip: { planItemId: step.planItemId ?? "", stepCode: step.code, reasonCode: "OTHER" as const, note: null, at: new Date(), byDisplayName: null } }
      : step);
    expect(serviceNextLine({ ...value, steps: resolved, selfRecordableStepKeys: [] }, "CAREGIVER")).toBe("ต่อไป: รอเจ้าหน้าที่/อสม. สรุปและจบครั้งที่ 1");
  });

  it("names no staff member", () => {
    expect(JSON.stringify(round())).not.toContain(progressStaff.person.givenName);
  });
});
