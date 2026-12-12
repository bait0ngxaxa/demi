// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { buildServiceProgress, type OwnServiceProgress } from "@/modules/patient-self/services/patient-service-progress-query-service";
import { ServiceProgressCard } from "@/modules/patient-self/presentation/service-progress-card";
import { withOverflowingScrollRegions } from "../../../tests/support/mock-scroll-region-layout";
import { progressRelationship, progressPatient } from "../../../tests/support/service-progress";

vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(), useActionState: (_action: unknown, initial: unknown) => [initial, vi.fn(), false] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), unstable_rethrow: vi.fn() }));
vi.mock("@/modules/patient-program-rounds/transport/server-actions", () => ({ completePatientProgramRoundAction: vi.fn(), recordPatientProgramRoundProfileAction: vi.fn(), recordPatientProgramRoundReviewAction: vi.fn(), recordPatientProgramRoundVitalsAction: vi.fn(), skipPatientProgramRoundStepAction: vi.fn(), unskipPatientProgramRoundStepAction: vi.fn(), addRoundPlanItemAction: vi.fn(), removeRoundPlanItemAction: vi.fn(), markCustomItemDoneAction: vi.fn(), unmarkCustomItemDoneAction: vi.fn(), addProgramRoundAction: vi.fn() }));
vi.mock("@/modules/patient-program/transport/patient-program-service-one-server-actions", () => ({ associatePatientProgramServiceOneArtifactAction: vi.fn(), recordPatientProgramServiceOneConfidenceAction: vi.fn(), recordPatientProgramServiceOneDreamCardAction: vi.fn(),
 recordPatientProgramServiceOneHealthChoiceAction: vi.fn(),
 recordPatientProgramServiceOneMicroHabitAction: vi.fn(),
 recordPatientProgramServiceOneMyChangeAction: vi.fn(),
 recordPatientProgramServiceOnePlanReviewAction: vi.fn(), recordPatientProgramServiceOneFloatingChartAction: vi.fn(), recordPatientProgramServiceOneRoutineAction: vi.fn() }));
vi.mock("@/modules/screening/transport/server-actions", () => ({ submitScreeningAction: vi.fn() }));

import { PatientServiceProgress } from "./patient-service-progress";

function ownService(): OwnServiceProgress {
  const record = progressRelationship();
  record.programs[0].serviceOneConfidences = [{ roundNumber: 1, recordedAt: new Date(), recordedByUser: progressPatient, score: 8, improvementPlan: null }];
  const { progress, recordingRound } = buildServiceProgress(record, null, { readOnly: false });
  return { ...progress, recordingRound, relationship: { relationshipId: record.id, hospitalName: record.hospital.name, hospitalCode: "T", hospitalNumber: null, hospitalStatus: "ACTIVE", careEndedAt: null } };
}

const STRIP = 'ol[aria-label="ความคืบหน้าแต่ละครั้ง"]';
const STEPS = 'ol[aria-label="ขั้นตอนของครั้งนี้"]';

function render(service: OwnServiceProgress | null): HTMLDivElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(<PatientServiceProgress service={service} />);
  return root;
}

describe("patient current service", () => {
  it("shows the stage badge, progress, ต่อไป, plan-order steps and recording forms, without staff controls or recorder names", () => {
    const service = ownService();
    const root = render(service);
    const markup = root.innerHTML;
    expect(root.querySelector("span.type-status")?.textContent).toBe("กำลังรับบริการ");
    for (const text of ["ครั้งที่ 1 · ทำแล้ว", "ต่อไป: คุณบันทึกได้ 6 รายการ", "คุณบันทึกแล้ว", "คุณบันทึกได้", "เจ้าหน้าที่/อสม. จะทำให้", "เจ้าหน้าที่/อสม. จะสรุปให้", "ยังไม่มีนัด"]) expect(root.textContent).toContain(text);
    for (const text of ["บันทึกด้วยตนเอง", "ผู้ป่วยบันทึกเองได้", "ยังไม่มีรายการที่ทำแล้วในครั้งนี้", "data-service-done-disclosure", "กำลังรับบริการครั้งที่"]) expect(markup).not.toContain(text);
    const steps = [...root.querySelectorAll(`${STEPS} > li`)];
    service.currentRound?.steps.forEach((step, index) => expect(steps[index]?.textContent).toContain(step.label));
    expect(root.querySelector(STRIP)?.querySelector('[aria-current="step"] svg[aria-hidden="true"] circle')).not.toBeNull();
    expect(root.querySelector(STRIP)?.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(root.querySelector('input[name="submissionNonce"]')?.getAttribute("value")).toMatch(/^[a-f0-9-]{36}$/);
    expect(root.querySelector('input[name="weight"]')).not.toBeNull();
    for (const text of ["ชื่อเจ้าหน้าที่ลับ", "ชื่อผู้ป่วย", "ตัดออก", "ข้ามรายการนี้", "เพิ่มครั้งบริการ", "คำแนะนำสำหรับผู้ประเมิน"]) expect(markup).not.toContain(text);
    // The timeline names the close ("สรุปและจบบริการครั้งที่ 1") as text; the staff close control never renders.
    expect(markup).not.toMatch(/จบบริการ[^<]*<\/button>/u);
  });

  it("links opened unlocked rounds, lists past rounds and points round 3+ Follow-ups to their tab", () => {
    const service = ownService();
    if (!service.currentRound) throw new Error("Missing current round");
    const root = render({
      ...service,
      rounds: [
        { number: 1, state: "COMPLETED", completedAt: new Date("2026-11-03T03:00:00.000Z") },
        { number: 2, state: "COMPLETED", completedAt: new Date("2026-11-10T03:00:00.000Z") },
        { number: 3, state: "IN_PROGRESS", completedAt: null },
      ],
      currentRound: { ...service.currentRound, number: 3, followupRecorded: true },
    });
    const roundsHref = `/app/personal/care/${service.relationshipId}/programs/${service.programId}/rounds`;
    const links = [...root.querySelector(STRIP)?.querySelectorAll("a") ?? []];
    expect(links.map((link) => link.getAttribute("href"))).toEqual([1, 2, 3].map((n) => `${roundsHref}#round-${n}`));
    expect(links.map((link) => link.getAttribute("aria-label"))).toEqual(["ครั้งที่ 1 จบแล้ว", "ครั้งที่ 2 จบแล้ว", "ครั้งที่ 3 กำลังทำ"]);
    expect(links[2]?.getAttribute("aria-current")).toBe("step");
    expect(root.querySelectorAll(`${STRIP} li`)).toHaveLength(3);
    expect(root.textContent).toContain("ครั้งที่ 1 · เสร็จ 3 พ.ย.");
    expect(root.textContent).toContain("ครั้งที่ 2 · เสร็จ 10 พ.ย.");
    expect(root.textContent).toContain("ครั้งนี้บันทึกการติดตามแล้ว");
    expect(root.innerHTML).toContain(`href="/app/personal/care?tab=followups&amp;relationshipId=${service.relationshipId}"`);
    const noFollowup = render({ ...service, currentRound: { ...service.currentRound, number: 3, followupRecorded: false } });
    expect(noFollowup.textContent).not.toContain("ครั้งนี้บันทึกการติดตามแล้ว");
  });

  it("shows only opened rounds: future rounds are not drawn", () => {
    const root = render(ownService());
    expect([...root.querySelectorAll(`${STRIP} li`)].map((item) => item.getAttribute("data-round-state"))).toEqual(["IN_PROGRESS"]);
  });

  it("says what staff/อสม. still do, then the round's close, when nothing is left for the patient", () => {
    const service = ownService();
    if (!service.currentRound) throw new Error("Missing current round");
    const waiting = render({ ...service, currentRound: { ...service.currentRound, selfRecordableStepKeys: [] }, recordingRound: null });
    const todo = service.currentRound.steps.filter(({ status }) => status === "TODO").length;
    expect(waiting.querySelector("[data-service-next]")?.textContent).toBe(`ต่อไป: รอเจ้าหน้าที่/อสม. ทำ ${todo} รายการ`);
    expect(waiting.querySelector("summary")).toBeNull();
    const done = service.currentRound.steps.map((step) => ({ ...step, status: "DONE" as const, evidence: { at: new Date(), byDisplayName: null, byPatient: true } }));
    const closing = render({ ...service, currentRound: { ...service.currentRound, steps: done, selfRecordableStepKeys: [] } });
    expect(closing.querySelector("[data-service-next]")?.textContent).toBe("ต่อไป: รอเจ้าหน้าที่/อสม. สรุปและจบครั้งที่ 1");
    expect(closing.querySelector("[data-step-responsibility]")).toBeNull();
  });

  it("keeps no-program and no-relationship states explicit", () => {
    expect(renderToStaticMarkup(<PatientServiceProgress service={null} />)).toContain("ยังไม่มีหน่วยบริการที่ดูแลอยู่");
    const service = ownService();
    const markup = renderToStaticMarkup(<PatientServiceProgress service={{ ...service, programId: null, currentRound: null, rounds: [], recordingRound: null }} />);
    expect(markup).toContain("ยังไม่เริ่มโปรแกรม เจ้าหน้าที่/อสม. จะนัดหมายครั้งแรก");
    expect(markup).not.toContain("<form");
  });
});

describe("M4b-1 mobile services hub", () => {
  it("offers บันทึก only on steps the patient can record now, inside that step's timeline row", () => {
    const service = ownService();
    const root = render(service);
    const recordable = new Set(service.currentRound?.selfRecordableStepKeys);
    const rows = [...root.querySelectorAll(`${STEPS} > li`)];
    service.currentRound?.steps.forEach((step, index) => {
      const summary = rows[index]?.querySelector("summary");
      const key = step.code === "CUSTOM" && step.planItemId ? step.planItemId : step.code;
      expect(summary !== null && summary !== undefined).toBe(recordable.has(key));
      if (!summary) return;
      const label = summary.querySelector("span")?.textContent;
      expect(summary.textContent).toBe(`บันทึก${label}`);
      expect(label).toBe(` · ${step.label}`);
      expect(summary.parentElement?.tagName).toBe("DETAILS");
      expect(summary.className).toContain("min-h-11");
      // Never nested in a link (static timeline).
      expect(summary.closest("a")).toBeNull();
    });
    expect(rows.at(-1)?.querySelector("summary")).toBeNull();
  });
});

describe("round strip keyboard access", () => {
  it("exposes a named focusable region only while the patient strip overflows", () => {
    const service = ownService();
    expect(render(service).querySelector(STRIP)?.parentElement?.hasAttribute("tabindex")).toBe(false);

    withOverflowingScrollRegions(<PatientServiceProgress service={service} />, (host) => {
      const wrapper = host.querySelector(STRIP)?.parentElement;
      expect(wrapper?.getAttribute("role")).toBe("region");
      expect(wrapper?.getAttribute("aria-label")).toBe(`ความคืบหน้าแต่ละครั้งที่ ${service.hospitalName}`);
      expect(wrapper?.getAttribute("tabindex")).toBe("0");
    });
  });

  it("renders the caregiver strip without links in the same panel as its heading", () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<ServiceProgressCard progress={ownService()} />);
    expect(root.querySelector(STRIP)?.closest("section")).toBe(root.querySelector("h3")?.parentElement);
    expect(root.querySelector(`${STRIP} a`)).toBeNull();
  });
});

describe("layout contract — services hub (patient view)", () => {
  it("keeps round pills as 44px links on one scrollable row like the staff strip", () => {
    const root = render(ownService());
    const rounds = root.querySelector(STRIP);
    expect(rounds?.classList.contains("max-lg:flex-nowrap")).toBe(true);
    expect(rounds?.classList.contains("max-lg:overflow-x-auto")).toBe(false);
    expect(rounds?.parentElement?.classList.contains("max-lg:overflow-x-auto")).toBe(true);
    expect(rounds?.parentElement?.classList.contains("relative")).toBe(true);
    // The hit areas reach into the panel padding instead of being clipped by it.
    expect(rounds?.parentElement?.parentElement?.classList.contains("-mx-2")).toBe(true);
    for (const link of rounds?.querySelectorAll("a") ?? []) {
      expect(link.classList.contains("min-h-11")).toBe(true);
      expect(link.classList.contains("min-w-11")).toBe(true);
    }
    for (const summary of root.querySelectorAll("li details > summary")) {
      expect(summary.className).toContain("min-h-11");
      // In the timeline row the compact บันทึก flows under the meta line instead of overlapping the step label.
      expect(summary.className).not.toContain("max-lg:absolute");
    }
  });
});
