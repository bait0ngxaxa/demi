// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { roundGuideline, type RoundStepState } from "../domain/round-steps";
import { formatRoundDate, roundStepStatusLabel } from "./round-labels";
import { RoundStepTimeline } from "./round-step-timeline";

const at = new Date("2026-10-01T03:00:00Z");
const steps: RoundStepState[] = roundGuideline(1).slice(0, 4).map((definition, index) => ({
  ...definition,
  planItemId: null,
  status: (["DONE", "SKIPPED", "LOCKED", "TODO"] as const)[index],
  evidence: index === 0 ? { at, byDisplayName: "สมศรี ผู้บันทึก" } : null,
  skip: index === 1 ? { planItemId: `item-${index}`, stepCode: definition.code, reasonCode: "OTHER", note: "ผู้ป่วยเหนื่อย", at, byDisplayName: null } : null,
  missingMeasurements: [],
}));

function render(overrides: Partial<Parameters<typeof RoundStepTimeline>[0]> = {}): HTMLDivElement {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(createElement(RoundStepTimeline, {
    steps, roundNumber: 1, completion: null, locked: false, ...overrides,
  }));
  return container;
}

describe("RoundStepTimeline", () => {
  it("keeps every number, visible label, status and state icon; summary is last", () => {
    const document = render({ roundNumber: 3 });
    const nodes = document.querySelectorAll("li");
    expect(nodes).toHaveLength(5);
    steps.forEach((step, index) => {
      expect(nodes[index].textContent).toContain(String(index + 1));
      expect(nodes[index].textContent).toContain(step.label);
      expect(nodes[index].textContent).toContain(roundStepStatusLabel(step));
      expect(nodes[index].querySelector("svg")).not.toBeNull();
    });
    expect(nodes[4].textContent).toContain("5สรุปและจบบริการครั้งที่ 3");
    expect(nodes[2].textContent).toContain("ต้องจบครั้งที่ 2 ก่อน");
    expect(nodes[3].textContent).toContain("ยังไม่ได้บันทึก");
    for (const node of [...nodes].slice(0, 4)) expect(node.querySelector("li > span")?.getAttribute("aria-hidden")).toBe("true");
    // The connectors of the two resolved steps match each other and differ from those of the two open steps.
    const connector = (index: number): string | undefined => nodes[index]?.querySelector("li > span")?.getAttribute("class") ?? undefined;
    expect(connector(0)).toBeDefined();
    expect(connector(2)).toBeDefined();
    expect(connector(1)).toBe(connector(0));
    expect(connector(3)).toBe(connector(2));
    expect(connector(0)).not.toBe(connector(2));
    expect(nodes[4].querySelector("li > span")).toBeNull();
  });

  it("shows DONE date and only a supplied recorder; SKIPPED reason and date", () => {
    const document = render();
    const nodes = document.querySelectorAll("li");
    expect(nodes[0].textContent).toContain(`${formatRoundDate(at)} · สมศรี ผู้บันทึก`);
    expect(nodes[1].textContent).toContain(`เหตุผลที่ข้าม: อื่น ๆ: ผู้ป่วยเหนื่อย · ${formatRoundDate(at)}`);
    const anonymous = render({ steps: [{ ...steps[0], evidence: { at, byDisplayName: null } }] });
    expect(anonymous.textContent).toContain(formatRoundDate(at));
    expect(anonymous.textContent).not.toContain("สมศรี");
    expect(render({ steps: [{ ...steps[0], evidence: { at: null, byDisplayName: null } }] }).textContent).toContain("ไม่ระบุวันที่");
  });

  it("links every node and marks only the current step, including summary", () => {
    const hrefForStep = (code: string): string => `/round?step=${code}`;
    const document = render({ currentStep: steps[1].code, hrefForStep });
    expect(document.querySelectorAll("a")).toHaveLength(5);
    expect(document.querySelectorAll('[aria-current="step"]')).toHaveLength(1);
    expect(document.querySelector('[aria-current="step"]')?.getAttribute("href")).toBe(`/round?step=${steps[1].code}`);
    expect(render({ currentStep: "SUMMARY", hrefForStep }).querySelector('[aria-current="step"]')?.getAttribute("href")).toBe("/round?step=SUMMARY");
  });

  it("shows the origin, by-patient label and meta line at 14px", () => {
    const first = { ...steps[0], origin: "GUIDELINE" as const, evidence: { at, byDisplayName: "สมศรี ผู้บันทึก", byPatient: true } };
    const node = render({ steps: [first], audience: "PATIENT" }).querySelector("li");
    for (const text of ["ตามแนวทาง", "คุณบันทึกแล้ว", `${formatRoundDate(at)} · สมศรี ผู้บันทึก`]) {
      const line = [...node?.querySelectorAll("span") ?? []].find((element) => element.textContent === text);
      expect(line?.classList.contains("text-sm"), text).toBe(true);
      expect(line?.classList.contains("leading-5"), text).toBe(true);
    }
  });

  it("renders static mode without links and shows completed/locked summary metadata", () => {
    expect(render().querySelector("a")).toBeNull();
    const completion = { completedAt: at, completedByDisplayName: "สมศรี ผู้บันทึก" };
    expect(render({ completion }).querySelector("li:last-child")?.textContent).toContain(`${formatRoundDate(at)} · สมศรี ผู้บันทึก`);
    const anonymous = render({ completion: { ...completion, completedByDisplayName: null } });
    expect(anonymous.querySelector("li:last-child")?.textContent).not.toContain("สมศรี");
    expect(render({ locked: true, roundNumber: 3 }).querySelector("li:last-child")?.textContent).toContain("ต้องจบครั้งที่ 2 ก่อน");
  });

  it("renders a step action below the meta line in static mode only, leaving the staff markup unchanged", () => {
    const staff = render().innerHTML;
    const renderStepAction = (step: RoundStepState) => createElement("button", { type: "button" }, `บันทึก ${step.label}`);
    const withAction = render({ renderStepAction });
    const nodes = withAction.querySelectorAll("li");
    steps.forEach((step, index) => {
      const button = nodes[index].querySelector("button");
      expect(button?.textContent).toBe(`บันทึก ${step.label}`);
      expect(button?.previousElementSibling?.textContent).toBe(nodes[index].querySelector("span.text-text-subtle")?.textContent);
    });
    expect(nodes[4].querySelector("button")).toBeNull();
    expect(render({ renderStepAction, hrefForStep: (code) => `/round?step=${code}` }).querySelector("button")).toBeNull();
    expect(render().innerHTML).toBe(staff);
    expect(staff).not.toContain("<div class=\"min-w-0 flex-1");
  });

  it("names who closes an open round for the patient and caregiver, and who recorded for each audience", () => {
    const patientSteps = [{ ...steps[0], evidence: { at, byDisplayName: null, byPatient: true } }];
    const summary = (audience: "STAFF" | "PATIENT" | "CAREGIVER"): string | null | undefined =>
      render({ audience, steps: patientSteps }).querySelector("li:last-child")?.textContent;
    expect(summary("STAFF")).not.toContain("เจ้าหน้าที่/อสม. จะสรุปให้");
    expect(summary("PATIENT")).toContain("เจ้าหน้าที่/อสม. จะสรุปให้");
    expect(summary("CAREGIVER")).toContain("เจ้าหน้าที่/อสม. จะสรุปให้");
    expect(render({ audience: "PATIENT", locked: true, roundNumber: 3 }).querySelector("li:last-child")?.textContent).toContain("ต้องจบครั้งที่ 2 ก่อน");
    expect(render({ audience: "PATIENT", steps: patientSteps }).textContent).toContain("คุณบันทึกแล้ว");
    expect(render({ audience: "CAREGIVER", steps: patientSteps }).textContent).toContain("ผู้ป่วยบันทึกเอง");
    expect(render({ audience: "CAREGIVER", steps: patientSteps }).textContent).not.toContain("คุณบันทึก");
    // A TODO step says "ยังไม่ได้บันทึก" once for patients and caregivers (status only), twice for staff (status and meta).
    const todoText = (audience: "STAFF" | "PATIENT" | "CAREGIVER"): number => render({ audience }).querySelectorAll("li")[3]?.textContent?.split("ยังไม่ได้บันทึก").length ?? 0;
    expect(todoText("STAFF")).toBe(3);
    expect(todoText("PATIENT")).toBe(2);
    expect(todoText("CAREGIVER")).toBe(2);
  });
});
