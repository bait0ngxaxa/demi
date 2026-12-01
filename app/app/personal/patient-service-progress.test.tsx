// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { buildServiceProgress, type OwnServiceProgress } from "@/modules/patient-self/services/patient-service-progress-query-service";
import { progressRelationship, progressPatient } from "../../../tests/support/service-progress";

vi.mock("react", async (original) => ({ ...await original<typeof import("react")>(), useActionState: (_action: unknown, initial: unknown) => [initial, vi.fn(), false] }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), unstable_rethrow: vi.fn() }));
vi.mock("@/modules/patient-program-rounds/transport/server-actions", () => ({ completePatientProgramRoundAction: vi.fn(), recordPatientProgramRoundProfileAction: vi.fn(), recordPatientProgramRoundReviewAction: vi.fn(), recordPatientProgramRoundVitalsAction: vi.fn(), skipPatientProgramRoundStepAction: vi.fn(), unskipPatientProgramRoundStepAction: vi.fn(), addRoundPlanItemAction: vi.fn(), removeRoundPlanItemAction: vi.fn(), markCustomItemDoneAction: vi.fn(), unmarkCustomItemDoneAction: vi.fn(), addProgramRoundAction: vi.fn() }));
vi.mock("@/modules/patient-program/transport/patient-program-service-one-server-actions", () => ({ associatePatientProgramServiceOneArtifactAction: vi.fn(), recordPatientProgramServiceOneConfidenceAction: vi.fn(), recordPatientProgramServiceOneDreamCardAction: vi.fn(), recordPatientProgramServiceOneFloatingChartAction: vi.fn(), recordPatientProgramServiceOneRoutineAction: vi.fn() }));
vi.mock("@/modules/screening/transport/server-actions", () => ({ submitScreeningAction: vi.fn() }));

import { PatientServiceProgress } from "./patient-service-progress";
import { PatientPersonalHome } from "./patient-personal-home";

function ownService(): OwnServiceProgress {
  const record = progressRelationship();
  record.programs[0].serviceOneConfidences = [{ roundNumber: 1, recordedAt: new Date(), recordedByUser: progressPatient, score: 8, improvementPlan: null }];
  const { progress, recordingRound } = buildServiceProgress(record, null, { readOnly: false });
  return { ...progress, recordingRound, relationship: { relationshipId: record.id, hospitalName: record.hospital.name, hospitalCode: "T", hospitalNumber: null, hospitalStatus: "ACTIVE", careEndedAt: null } };
}

describe("patient current service", () => {
  it("shows all three lists, touch-sized disclosures, round text and no staff controls or recorder names", () => {
    const markup = renderToStaticMarkup(<PatientServiceProgress service={ownService()} />);
    const root = document.createElement("div"); root.innerHTML = markup;
    for (const text of ["บันทึกด้วยตนเอง", "เจ้าหน้าที่/อสม. จะทำให้", "ทำแล้ว", "คุณบันทึกแล้ว", "ครั้งที่ 1 · ทำแล้ว", "ยังไม่มีนัด", "ครั้งปัจจุบัน", "ยังไม่เปิดให้บันทึก"]) expect(root.textContent).toContain(text);
    const rounds = root.querySelector('ol[aria-label="ความคืบหน้ารายครั้ง"]');
    expect(rounds?.querySelector('[aria-current="step"] svg[aria-hidden="true"] circle')).not.toBeNull();
    expect(rounds?.querySelector('svg[aria-hidden="true"] rect')).not.toBeNull();
    expect(rounds?.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
    expect(root.querySelector("summary")?.className).toContain("min-h-11");
    expect(root.querySelector('input[name="submissionNonce"]')?.getAttribute("value")).toMatch(/^[a-f0-9-]{36}$/);
    expect(root.querySelector('input[name="weight"]')).not.toBeNull();
    for (const text of ["ชื่อเจ้าหน้าที่ลับ", "ชื่อผู้ป่วย", "ตัดออก", "ข้ามรายการนี้", "เพิ่มครั้งบริการ", "จบบริการ", "คำแนะนำสำหรับผู้ประเมิน"]) expect(markup).not.toContain(text);
  });

  it("links completed and current rounds, lists past rounds and points round 3+ Follow-ups to their tab", () => {
    const service = ownService();
    if (!service.currentRound) throw new Error("Missing current round");
    const markup = renderToStaticMarkup(<PatientServiceProgress service={{
      ...service,
      rounds: [
        { number: 1, state: "COMPLETED", completedAt: new Date("2026-11-03T03:00:00.000Z") },
        { number: 2, state: "COMPLETED", completedAt: new Date("2026-11-10T03:00:00.000Z") },
        { number: 3, state: "CURRENT", completedAt: null },
        { number: 4, state: "LOCKED", completedAt: null },
      ],
      currentRound: { ...service.currentRound, number: 3, followupRecorded: true },
    }} />);
    const root = document.createElement("div"); root.innerHTML = markup;
    const roundsHref = `/app/personal/care/${service.relationshipId}/programs/${service.programId}/rounds`;
    const stepper = root.querySelector('ol[aria-label="ความคืบหน้ารายครั้ง"]');
    expect([...stepper?.querySelectorAll("a") ?? []].map((link) => link.getAttribute("href"))).toEqual([1, 2, 3].map((n) => `${roundsHref}#round-${n}`));
    expect(stepper?.querySelectorAll("li")[3]?.querySelector("a")).toBeNull();
    expect(root.textContent).toContain("ครั้งที่ 1 · เสร็จ 3 พ.ย.");
    expect(root.textContent).toContain("ครั้งที่ 2 · เสร็จ 10 พ.ย.");
    expect(root.textContent).toContain("ครั้งนี้บันทึกการติดตามแล้ว");
    expect(markup).toContain(`href="/app/personal/care?tab=followups&amp;relationshipId=${service.relationshipId}"`);
    const noFollowup = renderToStaticMarkup(<PatientServiceProgress service={{ ...service, currentRound: { ...service.currentRound, number: 3, followupRecorded: false } }} />);
    expect(noFollowup).not.toContain("ครั้งนี้บันทึกการติดตามแล้ว");
  });

  it("keeps no-program and no-relationship states explicit", () => {
    expect(renderToStaticMarkup(<PatientServiceProgress service={null} />)).toContain("ยังไม่มีหน่วยบริการที่ดูแลอยู่");
    const service = ownService();
    const markup = renderToStaticMarkup(<PatientServiceProgress service={{ ...service, programId: null, currentRound: null, rounds: [], recordingRound: null }} />);
    expect(markup).toContain("ยังไม่เริ่มโปรแกรม เจ้าหน้าที่/อสม. จะนัดหมายครั้งแรก");
    expect(markup).not.toContain("<form");
  });

  it("links the home today row to own progress, as a recording task or as the current round, and hides it without an active program", () => {
    const patient = { person: { givenName: "ผู้ป่วย", familyName: null } };
    const service = ownService();
    const round = service.currentRound;
    if (!round) throw new Error("fixture needs a current round");
    const rowOf = (markup: string) => {
      const link = new DOMParser().parseFromString(markup, "text/html").querySelector("#personal-home-today-heading + ul a");
      return link ? { href: link.getAttribute("href"), text: link.textContent } : null;
    };
    const href = `/app/personal/care?tab=rounds&relationshipId=${service.relationshipId}`;

    expect(round.selfRecordable.length).toBeGreaterThan(0);
    expect(rowOf(renderToStaticMarkup(<PatientPersonalHome patient={patient} serviceProgress={service} />))).toEqual({
      href,
      text: `บันทึกรายการของครั้งที่ ${round.number} เหลือ ${round.selfRecordable.length} รายการที่บันทึกเองได้`,
    });
    const noItems = { ...service, currentRound: { ...round, selfRecordable: [] } };
    expect(rowOf(renderToStaticMarkup(<PatientPersonalHome patient={patient} serviceProgress={noItems} />))).toEqual({
      href,
      text: `บริการครั้งที่ ${round.number} · ${round.title} ${service.stageLabel}`,
    });
    expect(renderToStaticMarkup(<PatientPersonalHome patient={patient} />)).not.toContain("สิ่งที่ต้องทำวันนี้");
    expect(renderToStaticMarkup(<PatientPersonalHome patient={patient} serviceProgress={{ ...service, programId: null }} />)).not.toContain("สิ่งที่ต้องทำวันนี้");
  });
});

describe("M4b-1 mobile services hub", () => {
  it("offers each self-recordable item through a compact บันทึก summary named with its label", () => {
    const service = ownService();
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<PatientServiceProgress service={service} />);
    const summaries = Array.from(root.querySelectorAll("summary")).filter((summary) => summary.closest("[data-service-done-disclosure]") === null);
    expect(summaries.length).toBeGreaterThan(0);
    for (const summary of summaries) {
      const label = summary.querySelector("span")?.textContent;
      expect(summary.textContent).toBe(`บันทึก${label}`);
      expect(label).toMatch(/^ · \S/u);
      // The form still opens inline under the row.
      expect(summary.parentElement?.tagName).toBe("DETAILS");
      expect(summary.closest("li")).not.toBeNull();
    }
  });

  it("collapses a non-empty ทำแล้ว list behind its count and keeps the empty text otherwise", () => {
    const service = ownService();
    const round = service.currentRound;
    if (!round) throw new Error("fixture needs a current round");
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<PatientServiceProgress service={service} />);
    const done = root.querySelector("[data-service-done-disclosure]");
    expect(round.done.length).toBeGreaterThan(0);
    expect(done?.hasAttribute("open")).toBe(false);
    expect(done?.querySelector("summary")?.textContent).toBe(`ทำแล้ว ${round.done.length} รายการ`);

    const empty = renderToStaticMarkup(<PatientServiceProgress service={{ ...service, currentRound: { ...round, done: [] } }} />);
    expect(empty).not.toContain("data-service-done-disclosure");
    expect(empty).toContain("ยังไม่มีรายการที่ทำแล้วในครั้งนี้");
  });
});

describe("layout contract — M4b-1 services hub (patient view only)", () => {
  it("keeps round chips as links on one scrollable row and the done disclosure below lg only", () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<PatientServiceProgress service={ownService()} />);
    const rounds = root.querySelector('ol[aria-label="ความคืบหน้ารายครั้ง"]');
    expect(rounds?.classList.contains("max-lg:flex-nowrap")).toBe(true);
    expect(rounds?.classList.contains("max-lg:overflow-x-auto")).toBe(true);
    expect(root.querySelector("[data-service-done-disclosure]")?.classList.contains("lg:hidden")).toBe(true);
    expect(root.querySelector("[data-service-done-disclosure]")?.previousElementSibling?.classList.contains("max-lg:hidden")).toBe(true);
    for (const summary of root.querySelectorAll("li details > summary")) {
      expect(summary.className).toContain("min-h-11");
    }
  });
});
