// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { ProgramRoundsOverview, RoundSummary } from "@/modules/patient-program-rounds/services/round-query-service";
import type { PatientProgramPageContext, PatientProgramProjection } from "@/modules/patient-program/services/patient-program-query-service";

import { CompletedPatientPrograms, PatientProgramView } from "./patient-program-view";

const relationshipId = "22222222-2222-4222-8222-222222222222";
const programId = "33333333-3333-4333-8333-333333333333";
const programPath = `/app/patients/${relationshipId}/programs/${programId}`;

const active: PatientProgramProjection = {
  programId,
  patientHospitalRelationshipId: relationshipId,
  status: "ACTIVE",
  startedAt: new Date("2026-08-01T00:00:00.000Z"),
  completedAt: null,
  createdAt: new Date("2026-08-01T00:00:00.000Z"),
  createdBy: { id: "user", displayName: "ผู้บันทึก" },
  initialBaseline: null,
};

const context: PatientProgramPageContext = {
  patient: { patientHospitalRelationshipId: relationshipId, displayName: "สมชาย ผู้ป่วย", hospitalNumber: "HN-001", hospital: { id: "h", name: "โรงพยาบาล ก" } },
  active,
  latest: active,
  history: [],
  canOpen: false,
  canManage: true,
};

function overview(states: readonly RoundSummary["state"][]): ProgramRoundsOverview {
  return {
    patientHospitalRelationshipId: relationshipId,
    patientProgramId: programId,
    programStatus: "ACTIVE",
    rounds: states.map((state, index) => ({
      roundNumber: index + 1,
      title: `ครั้งที่ ${index + 1} · หัวข้อ ${index + 1}`,
      state,
      resolvedItems: state === "COMPLETED" ? 3 : state === "IN_PROGRESS" ? 1 : 0,
      totalItems: 3,
      completedAt: null,
      completedByDisplayName: null,
    })),
    after: { state: "LOCKED", date: null, recordedByDisplayName: null },
  };
}

function render(states: readonly RoundSummary["state"][] = ["COMPLETED", "IN_PROGRESS", "LOCKED", "LOCKED", "LOCKED", "LOCKED"]): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(
    <PatientProgramView baseline={{ baseline: null, canCreate: false }} context={context} overview={overview(states)} roundsError={false} />,
  );
  return host;
}

describe("M5-2 rounds (P3: one list, vertical below lg)", () => {
  it("renders the rounds once, with the original links and an explanation on locked rounds", () => {
    const host = render();
    const lists = host.querySelectorAll('ol[aria-label="การจัดบริการตามลำดับ"]');
    expect(lists).toHaveLength(1);
    const items = [...lists[0].querySelectorAll(":scope > li")];
    expect(items).toHaveLength(6);

    expect([...lists[0].querySelectorAll("a")].map((link) => [link.getAttribute("aria-label"), link.getAttribute("href")])).toEqual([
      ["ครั้งที่ 1: เสร็จแล้ว", `${programPath}/rounds/1`],
      ["ครั้งที่ 2: กำลังทำ", `${programPath}/rounds/2`],
    ]);
    for (const item of items.slice(2)) {
      expect(item.querySelector("a")).toBeNull();
      const locked = item.firstElementChild as HTMLElement;
      expect(locked.tagName).toBe("SPAN");
      expect(locked.hasAttribute("aria-disabled")).toBe(false);
      expect(locked.hasAttribute("aria-label")).toBe(false);
      expect(locked.textContent).toContain("จบครั้งก่อนหน้าเพื่อเปิดครั้งนี้");
      expect(locked.textContent).not.toContain("ยังเปิดไม่ได้");
    }
  });

  it("provides screen-reader text for a later not-started round", () => {
    const host = render(["IN_PROGRESS", "NOT_STARTED"]);
    const round = host.querySelector('ol[aria-label="การจัดบริการตามลำดับ"] > li:nth-child(2) > span');
    expect(round?.hasAttribute("aria-disabled")).toBe(false);
    expect(round?.hasAttribute("aria-label")).toBe(false);
    expect(round?.querySelector(":scope > .sr-only")?.textContent).toBe("ยังเปิดไม่ได้");
  });

  it("shows the round title and, for the round in progress, its item count; the chevron is decoration", () => {
    const host = render();
    const inProgress = host.querySelector(`a[href="${programPath}/rounds/2"]`) as HTMLAnchorElement;

    expect(inProgress.textContent).toContain("ครั้งที่ 2 · หัวข้อ 2");
    expect(inProgress.textContent).toContain("ทำแล้ว 1/3 รายการ");
    expect(host.querySelector(`a[href="${programPath}/rounds/1"]`)?.textContent).not.toContain("ทำแล้ว");
    expect(inProgress.querySelector('span[aria-hidden="true"] svg')).not.toBeNull();
  });

  it("keeps the After block and the program links, in the same order", () => {
    const host = render();
    const nav = host.querySelector('nav[aria-label="หน้าที่เกี่ยวกับโปรแกรมปัจจุบัน"]');

    expect([...(nav?.querySelectorAll("a") ?? [])].map((link) => [link.textContent, link.getAttribute("href")])).toEqual([
      ["ดูการจัดบริการรายครั้ง", `${programPath}/rounds`],
      ["รายละเอียดโปรแกรม", programPath],
      ["รายงานโปรแกรม", `${programPath}/report`],
    ]);
    expect(host.textContent).toContain("After · การประเมินสุดท้าย");
  });
});

describe("layout contract — M5-2 program view (below lg only)", () => {
  it("lists rounds vertically below lg and scrolls the horizontal cards only from lg", () => {
    const host = render();
    const list = host.querySelector('ol[aria-label="การจัดบริการตามลำดับ"]') as HTMLOListElement;

    expect(list.className).toContain("max-lg:flex-col");
    expect(list.className).toContain("lg:min-w-max");
    expect(list.className).not.toMatch(/(^| )min-w-max/u);
    expect(list.parentElement?.className).toContain("lg:overflow-x-auto");
    expect(list.parentElement?.className).not.toMatch(/(^| )overflow-x-auto/u);
    const row = list.querySelector("a") as HTMLAnchorElement;
    expect(row.className).toContain("max-lg:min-h-14");
    // The title is the full round title below lg and "ครั้งที่ n" from lg.
    expect(row.querySelector(".lg\\:hidden")?.textContent).toBe("ครั้งที่ 1 · หัวข้อ 1");
    expect(row.querySelector(".max-lg\\:hidden")?.textContent).toBe("ครั้งที่ 1");
    expect(host.querySelector("section")?.firstElementChild?.className).toContain("sm:max-lg:p-4");
  });

  it("turns the program links into full-width rows below lg", () => {
    const host = render();
    for (const link of host.querySelectorAll('nav[aria-label="หน้าที่เกี่ยวกับโปรแกรมปัจจุบัน"] a')) {
      expect(link.className).toContain("max-lg:w-full");
      expect(link.className).toContain("min-h-11");
    }
  });

  it("tightens completed program rows and keeps their links", () => {
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(
      <CompletedPatientPrograms programs={[{ ...active, programId: "done", status: "COMPLETED", completedAt: new Date("2026-09-01T00:00:00.000Z") }]} relationshipId={relationshipId} />,
    );

    expect(host.querySelector("li")?.className).toContain("max-lg:py-3");
    expect(host.querySelector("a")?.getAttribute("href")).toBe(`/app/patients/${relationshipId}/programs/done`);
  });
});
