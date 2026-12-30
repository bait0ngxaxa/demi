// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { PatientCareNextStep } from "@/modules/care-tracking/domain/care-next-step";
import { CARE_SIGNALS, CARE_STAGES, type CareSignal } from "@/modules/care-tracking/domain/care-stage";
import type {
  CareTrackingItem,
  CareTrackingPage,
  CareTrackingScopeOption,
} from "@/modules/care-tracking/services/care-tracking-query-service";
import { roundGuideline, type RoundStepState } from "@/modules/patient-program-rounds/domain/round-steps";

import { withOverflowingScrollRegions } from "../../../tests/support/mock-scroll-region-layout";
import { careNextStepAction, CareTrackingWorkspaceView } from "./care-tracking-workspace-view";
import { servicesHref, type ServicesUrlState } from "./services-url";

const hospitalId = "11111111-1111-4111-8111-111111111111";
const relationshipId = "22222222-2222-4222-8222-222222222222";
const programId = "33333333-3333-4333-8333-333333333333";
const patientPath = `/app/patients/${relationshipId}`;
const programPath = `${patientPath}/programs/${programId}`;
const scope: CareTrackingScopeOption = { hospitalId, hospitalName: "โรงพยาบาล ก", access: "DIRECT" };
const childHospitalId = "55555555-5555-4555-8555-555555555555";
const networkScope: CareTrackingScopeOption = {
  access: "NETWORK",
  hospitalId,
  parentHospitalName: "โรงพยาบาล ก",
  childHospitalId,
  hospitalName: "รพ.สต. ลูกข่าย",
};

const steps: RoundStepState[] = roundGuideline(2).slice(0, 3).map((definition, index) => ({
  ...definition,
  planItemId: `plan-${index}`,
  status: index === 0 ? "DONE" : "TODO",
  evidence: index === 0 ? { at: new Date("2026-10-01T03:00:00Z"), byDisplayName: null } : null,
  skip: null,
  missingMeasurements: [],
}));

function counts<K extends string>(keys: readonly K[], values: Partial<Record<K, number>> = {}): Record<K, number> {
  return Object.fromEntries(keys.map((key) => [key, values[key] ?? 0])) as Record<K, number>;
}

function item(overrides: Partial<CareTrackingItem> = {}): CareTrackingItem {
  return {
    relationshipId,
    displayName: "สมชาย ใจดี",
    hospitalNumber: "HN-001",
    assignedOsmDisplayName: "สมศรี อาสา",
    stage: "IN_ROUND",
    stageLabel: "อยู่ระหว่างครั้งบริการ",
    signals: { overdueAppointment: true, noUpcomingAppointment: false, stale: true },
    lastActivityAt: new Date("2026-09-01T03:00:00Z"),
    nextAppointment: { scheduledAt: new Date("2026-11-05T03:00:00Z"), type: "FOLLOW_UP" },
    nextStep: { type: "ROUND", programId, roundNumber: 2, state: "IN_PROGRESS" },
    currentRound: { roundNumber: 2, title: "ครั้งที่ 2", doneItems: 1, plannedItems: 3, steps },
    roundStrip: [{ roundNumber: 1, state: "COMPLETED" }, { roundNumber: 2, state: "IN_PROGRESS" }],
    ...overrides,
  };
}

function page(overrides: Partial<CareTrackingPage> = {}): CareTrackingPage {
  return {
    hospital: { id: hospitalId, name: scope.hospitalName, access: "DIRECT" },
    summary: {
      total: 42,
      stages: counts(CARE_STAGES, { NOT_STARTED: 5, READY_FOR_PROGRAM: 7, IN_ROUND: 20, IN_EXTRA_ROUND: 3, AWAITING_AFTER: 4, AWAITING_PROGRAM_END: 3 }),
      signals: counts(CARE_SIGNALS, { overdueAppointment: 6, noUpcomingAppointment: 11, stale: 9 }),
    },
    items: [item()],
    page: 2,
    pageSize: 20,
    total: 41,
    totalPages: 3,
    ...overrides,
  };
}

const baseState: ServicesUrlState = {
  hospitalId,
  childHospitalId: null,
  stages: ["IN_ROUND"],
  signals: ["stale"],
  search: "สมชาย",
  includeEnded: false,
  page: 2,
};

describe("care tracking numeric pagination", () => {
  it("retains network scope, stages, signals, ended and search on page 5", () => {
    const state = { ...baseState, childHospitalId, includeEnded: true };
    const container = render({ state, scopes: [networkScope], selectedScope: networkScope, result: page({ totalPages: 20 }) });
    const link = container.querySelector('nav[aria-label="หน้ารายการจัดบริการ"] a[aria-label="ไปหน้าที่ 5"]');
    expect(link?.getAttribute("href")).toBe(servicesHref({ ...state, page: 5 }));
  });
});

function render(options: {
  state?: Partial<ServicesUrlState>;
  result?: CareTrackingPage | null;
  scopes?: CareTrackingScopeOption[];
  selectedScope?: CareTrackingScopeOption;
} = {}): HTMLDivElement {
  const container = document.createElement("div");
  container.innerHTML = renderToStaticMarkup(createElement(CareTrackingWorkspaceView, {
    scopes: options.scopes ?? [scope],
    selectedScope: options.selectedScope ?? scope,
    state: { ...baseState, ...options.state },
    result: options.result === undefined ? page() : options.result,
    errorMessage: null,
  }));
  return container;
}

/** The URL a chip's GET form submits: its action plus its hidden inputs. */
function chipTarget(chip: HTMLButtonElement): URLSearchParams {
  const form = chip.closest("form");
  expect(form).not.toBeNull();
  return new URLSearchParams([...(form as HTMLFormElement).querySelectorAll<HTMLInputElement>("input[type=hidden]")].map((input) => [input.name, input.value]));
}

function chip(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find((button) => button.textContent?.startsWith(label));
  expect(found, label).toBeDefined();
  return found as HTMLButtonElement;
}

function hrefParams(href: string | null): URLSearchParams {
  return new URL(href ?? "", "https://demi.test").searchParams;
}

describe("CT-2 จัดบริการ workspace view", () => {
  it("renders the header, the search with the current term and the includeEnded checkbox", () => {
    const view = render();

    expect(view.querySelector("h1")?.textContent).toBe("จัดบริการ");
    expect(view.textContent).not.toContain("ติดตามความคืบหน้าและเริ่มขั้นตอนถัดไป");
    // The includeEnded checkbox applies only on submit (GET form), so the hint must say so.
    expect(view.textContent).toContain("กดค้นหาเพื่อใช้ตัวกรอง");
    expect(view.querySelector<HTMLInputElement>('input[name="search"]')?.value).toBe("สมชาย");
    const checkbox = view.querySelector<HTMLInputElement>('input[name="includeEnded"]');
    expect(checkbox?.type).toBe("checkbox");
    expect(checkbox?.checked).toBe(false);
    expect(checkbox?.closest("label")?.textContent).toContain("แสดงผู้ป่วยที่จบโปรแกรม/สิ้นสุดการดูแล");
  });

  it("shows stage and signal chips with the summary counts and their pressed state", () => {
    const view = render();

    expect(chip(view, "ทั้งหมด").textContent).toContain("42");
    expect(chip(view, "ทั้งหมด").getAttribute("aria-pressed")).toBe("false");
    expect(chip(view, "อยู่ระหว่างครั้งบริการ").textContent).toContain("20");
    expect(chip(view, "อยู่ระหว่างครั้งบริการ").getAttribute("aria-pressed")).toBe("true");
    expect(chip(view, "รอเปิดโปรแกรม").textContent).toContain("7");
    expect(chip(view, "รอเปิดโปรแกรม").getAttribute("aria-pressed")).toBe("false");
    expect(chip(view, "เกินนัด").textContent).toContain("6");
    expect(chip(view, "ไม่มีนัดถัดไป").textContent).toContain("11");
    expect(chip(view, "ไม่มีความเคลื่อนไหว").getAttribute("aria-pressed")).toBe("true");
    // Ended stages are hidden until includeEnded is on.
    expect(view.textContent).not.toContain("จบโปรแกรมแล้ว");
    expect(render({ state: { includeEnded: true } }).textContent).toContain("สิ้นสุดการดูแลแล้ว");
  });

  it("toggles the stage and signal params, resets the page and keeps every other param", () => {
    const view = render();
    const addStage = chipTarget(chip(view, "รอเปิดโปรแกรม"));
    const removeStage = chipTarget(chip(view, "อยู่ระหว่างครั้งบริการ"));
    const clearStages = chipTarget(chip(view, "ทั้งหมด"));
    const addSignal = chipTarget(chip(view, "เกินนัด"));
    const removeSignal = chipTarget(chip(view, "ไม่มีความเคลื่อนไหว"));

    expect(addStage.getAll("stage")).toEqual(["READY_FOR_PROGRAM", "IN_ROUND"]);
    expect(removeStage.getAll("stage")).toEqual([]);
    expect(clearStages.getAll("stage")).toEqual([]);
    expect(addSignal.getAll("signal")).toEqual(["overdueAppointment", "stale"]);
    expect(removeSignal.getAll("signal")).toEqual([]);
    for (const target of [addStage, removeStage, clearStages]) {
      expect(target.get("hospitalId")).toBe(hospitalId);
      expect(target.getAll("signal")).toEqual(["stale"]);
      expect(target.get("search")).toBe("สมชาย");
      expect(target.has("page")).toBe(false);
    }
    expect(addSignal.getAll("stage")).toEqual(["IN_ROUND"]);
    expect(chipTarget(chip(render({ state: { includeEnded: true } }), "เกินนัด")).get("includeEnded")).toBe("1");
  });

  it("submits the search with the selected stages and signals and without the page", () => {
    const view = render({ state: { includeEnded: true } });
    const form = view.querySelector('input[name="search"]')?.closest("form") as HTMLFormElement;
    const hidden = [...form.querySelectorAll<HTMLInputElement>("input[type=hidden]")].map((input) => [input.name, input.value]);

    expect(hidden).toEqual([["hospitalId", hospitalId], ["stage", "IN_ROUND"], ["signal", "stale"]]);
    expect(form.querySelector<HTMLInputElement>('input[name="includeEnded"]')?.checked).toBe(true);
    expect(form.querySelector('input[name="page"]')).toBeNull();
  });

  it("paginates with every param preserved", () => {
    const view = render({ state: { includeEnded: true } });
    const nav = view.querySelector('nav[aria-label="หน้ารายการจัดบริการ"]');
    const previous = nav?.querySelector('a[rel="prev"]');
    const next = nav?.querySelector('a[rel="next"]');

    expect(nav?.textContent).toContain("หน้า 2 จาก 3");
    for (const [link, expectedPage] of [[previous, null], [next, "3"]] as const) {
      const params = hrefParams(link?.getAttribute("href") ?? null);
      expect(params.get("hospitalId")).toBe(hospitalId);
      expect(params.getAll("stage")).toEqual(["IN_ROUND"]);
      expect(params.getAll("signal")).toEqual(["stale"]);
      expect(params.get("search")).toBe("สมชาย");
      expect(params.get("includeEnded")).toBe("1");
      expect(params.get("page")).toBe(expectedPage);
    }
    expect(render({ result: page({ totalPages: 1, page: 1 }) }).querySelector('nav[aria-label="หน้ารายการจัดบริการ"]')).toBeNull();
  });

  it("renders a row with HN, OSM, stage, text signal badges, round line, strip, dates and appointment type", () => {
    const row = render().querySelector('ul[aria-label="รายชื่อผู้ป่วยสำหรับจัดบริการ"] > li') as HTMLLIElement;
    const text = row.textContent ?? "";

    expect(text).toContain("สมชาย ใจดี");
    expect(text).toContain("HN HN-001");
    expect(text).toContain("อสม. สมศรี อาสา");
    expect(text).toContain("อยู่ระหว่างครั้งบริการ");
    expect(text).toContain("ครั้งที่ 2 · ทำแล้ว 1/3 รายการ");
    expect(text).toContain("ครั้งที่ 1 จบแล้ว");
    expect(text).toContain("ครั้งที่ 2 กำลังทำ");
    expect(text).toContain("5 พ.ย. 2569 · ติดตาม");
    expect(text).not.toContain("ยังไม่มีนัด");
    const badges = [...row.querySelectorAll('ul[aria-label="สิ่งที่ต้องติดตาม"] li')];
    expect(badges.map((badge) => badge.textContent)).toEqual(["เกินนัด", "ไม่มีความเคลื่อนไหว"]);
    for (const badge of badges) expect(badge.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  });

  it("says when there is no next appointment, no OSM and no round yet", () => {
    const row = render({
      result: page({ items: [item({ assignedOsmDisplayName: null, nextAppointment: null, currentRound: null, roundStrip: [], lastActivityAt: null, nextStep: { type: "BASELINE" }, signals: { overdueAppointment: false, noUpcomingAppointment: true, stale: false } })] }),
    }).querySelector('ul[aria-label="รายชื่อผู้ป่วยสำหรับจัดบริการ"] > li') as HTMLLIElement;

    expect(row.textContent).toContain("ยังไม่มีนัด");
    expect(row.textContent).toContain("ยังไม่มีการบันทึก");
    expect(row.textContent).toContain("ยังไม่มีครั้งบริการ");
    expect(row.textContent).not.toContain("อสม.");
    expect(row.querySelector("details")).toBeNull();
  });

  it.each<[PatientCareNextStep, string, string]>([
    [{ type: "BASELINE" }, "บันทึก Baseline", `${patientPath}/baseline`],
    [{ type: "OPEN_PROGRAM" }, "เปิดโปรแกรม", `${patientPath}#patient-next-step-heading`],
    [{ type: "ROUND", programId, roundNumber: 3, state: "NOT_STARTED" }, "เริ่มครั้งที่ 3", `${programPath}/rounds/3`],
    [{ type: "ROUND", programId, roundNumber: 2, state: "IN_PROGRESS" }, "ทำต่อครั้งที่ 2", `${programPath}/rounds/2`],
    [{ type: "AFTER", programId }, "บันทึกการประเมินสุดท้าย", `${programPath}#program-final`],
    [{ type: "PROGRAM", programId }, "ไปจบโปรแกรม", `${programPath}#program-final`],
    [{ type: "ROUNDS_OVERVIEW", programId }, "ดูการจัดบริการรายครั้ง", `${programPath}/rounds`],
  ])("links next step %j as the primary action", (nextStep, label, href) => {
    expect(careNextStepAction(relationshipId, nextStep)).toEqual({ label, href });
    const row = render({ result: page({ items: [item({ nextStep })] }) });
    const primary = row.querySelector<HTMLAnchorElement>(`a[href="${href}"]`);

    expect(primary?.textContent).toBe(label);
    expect(primary?.getAttribute("aria-label")).toBe(`${label} สำหรับสมชาย ใจดี`);
    expect(row.querySelector<HTMLAnchorElement>(`a[href="${patientPath}"]`)?.textContent).toBe("ข้อมูลผู้ป่วย");
  });

  it.each(["READ_ONLY", "NO_ACTION", "PROGRAM_NOT_MANAGEABLE"] as const)("renders no primary action and no write control for NONE (%s)", (reason) => {
    const view = render({ result: page({ items: [item({ nextStep: { type: "NONE", reason } })] }) });
    const row = view.querySelector('ul[aria-label="รายชื่อผู้ป่วยสำหรับจัดบริการ"] > li') as HTMLLIElement;

    expect(careNextStepAction(relationshipId, { type: "NONE", reason })).toBeNull();
    expect([...row.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual([patientPath]);
    expect(row.querySelector("form, button, input, select, textarea")).toBeNull();
  });

  it("discloses the current round's steps as a static timeline", () => {
    const details = render().querySelector("details") as HTMLDetailsElement;

    expect(details.open).toBe(false);
    expect(details.querySelector("summary")?.textContent).toContain("ดูขั้นตอน");
    const timeline = details.querySelector('ol[aria-label="ขั้นตอนของครั้งนี้"]');
    expect(timeline?.querySelectorAll("li")).toHaveLength(steps.length + 1);
    expect(timeline?.textContent).toContain(steps[0].label);
    expect(timeline?.querySelector("a")).toBeNull();
  });

  it("shows the empty Hospital state without a clear link", () => {
    const empty = page({ items: [], total: 0, totalPages: 1, page: 1, summary: { total: 0, stages: counts(CARE_STAGES), signals: counts(CARE_SIGNALS) } });
    const view = render({ state: { stages: [], signals: [], search: "" }, result: empty });

    expect(view.textContent).toContain("ยังไม่มีผู้ป่วยที่ต้องจัดบริการในโรงพยาบาลนี้");
    expect([...view.querySelectorAll("a")].some((link) => link.textContent === "ล้างตัวกรอง")).toBe(false);
  });

  it("shows the no-match state with a link that clears every filter", () => {
    const view = render({ state: { includeEnded: true }, result: page({ items: [], total: 0, totalPages: 1, page: 1 }) });
    const clear = [...view.querySelectorAll("a")].find((link) => link.textContent === "ล้างตัวกรอง");

    expect(view.textContent).toContain("ไม่พบผู้ป่วยตามตัวกรองที่เลือก");
    expect(clear?.getAttribute("href")).toBe(`/app/services?hospitalId=${hospitalId}`);
  });

  it("offers the Hospital selector only for several scopes and resets the filters there", () => {
    expect(render().querySelector('select[name="scope"]')).toBeNull();
    const view = render({ scopes: [scope, { hospitalId: "44444444-4444-4444-8444-444444444444", hospitalName: "โรงพยาบาล ข", access: "DIRECT" }, networkScope] });
    const form = view.querySelector('select[name="scope"]')?.closest("form") as HTMLFormElement;

    expect([...form.querySelectorAll("option")].map((option) => [option.value, option.textContent])).toEqual([
      [hospitalId, "โรงพยาบาล ก"],
      ["44444444-4444-4444-8444-444444444444", "โรงพยาบาล ข"],
      [`${hospitalId}:${childHospitalId}`, "รพ.สต. ลูกข่าย (ลูกข่ายของโรงพยาบาล ก · ดูอย่างเดียว)"],
    ]);
    expect(form.querySelector<HTMLOptionElement>("option[selected]")?.value).toBe(hospitalId);
    expect(form.querySelectorAll("input")).toHaveLength(0);
  });

  it("uses decorative SVGs for round markers and exposes each state as readable text", () => {
    const strip = render({
      result: page({
        items: [item({
          roundStrip: [
            { roundNumber: 1, state: "COMPLETED" },
            { roundNumber: 2, state: "IN_PROGRESS" },
            { roundNumber: 3, state: "NOT_STARTED" },
            { roundNumber: 4, state: "LOCKED" },
          ],
        })],
      }),
    }).querySelector('ol[aria-label="ความคืบหน้าแต่ละครั้ง"]') as HTMLOListElement;
    const marker = (state: string): HTMLElement => strip.querySelector(`li[data-round-state="${state}"] > span[aria-hidden="true"]`) as HTMLElement;

    expect([...strip.children].map((round) => round.getAttribute("data-round-state"))).toEqual([
      "COMPLETED", "IN_PROGRESS", "NOT_STARTED", "LOCKED",
    ]);
    expect(marker("COMPLETED").textContent).toBe("1");
    expect(marker("COMPLETED").querySelector('svg[aria-hidden="true"] path')).not.toBeNull();
    expect(marker("IN_PROGRESS").textContent).toBe("2");
    expect(marker("IN_PROGRESS").querySelector('svg[aria-hidden="true"] circle')).not.toBeNull();
    expect(marker("NOT_STARTED").textContent).toBe("3");
    expect(marker("NOT_STARTED").querySelector("svg")).toBeNull();
    expect(marker("LOCKED").textContent).toBe("4");
    expect(marker("LOCKED").querySelector('svg[aria-hidden="true"] rect')).not.toBeNull();
    expect([...strip.querySelectorAll(".sr-only")].map((label) => label.textContent)).toEqual([
      "ครั้งที่ 1 จบแล้ว", "ครั้งที่ 2 กำลังทำ", "ครั้งที่ 3 ยังไม่เริ่ม", "ครั้งที่ 4 ยังเปิดไม่ได้",
    ]);
  });

  describe("CT-3 network Child (read-only)", () => {
    const networkPage = (): CareTrackingPage => page({
      hospital: { id: childHospitalId, name: networkScope.hospitalName, access: "NETWORK" },
      items: [item({ assignedOsmDisplayName: null, nextStep: { type: "NONE", reason: "READ_ONLY" } })],
    });
    const renderNetwork = (overrides: Parameters<typeof render>[0] = {}): HTMLDivElement => render({
      scopes: [scope, networkScope],
      selectedScope: networkScope,
      state: { childHospitalId },
      result: networkPage(),
      ...overrides,
    });

    it("shows the read-only banner and the Child with its Parent", () => {
      const view = renderNetwork({ scopes: [networkScope] });
      const banner = [...view.querySelectorAll("p")].find((paragraph) => paragraph.textContent?.startsWith("ดูอย่างเดียว"));

      expect(banner).toBeDefined();
      expect(banner?.textContent).toContain("ผ่านเครือข่ายของโรงพยาบาล ก · การเปิดดูถูกบันทึก");
      expect(view.textContent).not.toContain("แก้ไขหรือบันทึกข้อมูลไม่ได้");
      expect(view.textContent).toContain("รพ.สต. ลูกข่าย (ลูกข่ายของโรงพยาบาล ก · ดูอย่างเดียว)");
      expect(render().textContent).not.toContain("การเปิดดูถูกบันทึก");
    });

    it("offers no primary action and no OSM name, only the Patient page link", () => {
      // Even a next step that would link is withheld for a network read.
      const view = renderNetwork({ result: page({
        hospital: { id: childHospitalId, name: networkScope.hospitalName, access: "NETWORK" },
        items: [item({ nextStep: { type: "ROUND", programId, roundNumber: 2, state: "IN_PROGRESS" } })],
      }) });
      const row = view.querySelector('ul[aria-label="รายชื่อผู้ป่วยสำหรับจัดบริการ"] > li') as HTMLLIElement;

      expect([...row.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual([patientPath]);
      expect(row.querySelector("form, button, input, select, textarea")).toBeNull();
      expect(row.textContent).toContain("ดูอย่างเดียว");
      expect(row.textContent).not.toContain("อสม.");
    });

    it("keeps the Parent and the Child in the search, chips, pagination and clear link", () => {
      const view = renderNetwork();
      const searchForm = view.querySelector('input[name="search"]')?.closest("form") as HTMLFormElement;
      const hidden = [...searchForm.querySelectorAll<HTMLInputElement>("input[type=hidden]")].map((input) => [input.name, input.value]);
      const next = view.querySelector('nav[aria-label="หน้ารายการจัดบริการ"] a:last-of-type');

      expect(hidden.slice(0, 2)).toEqual([["hospitalId", hospitalId], ["childHospitalId", childHospitalId]]);
      expect(chipTarget(chip(view, "เกินนัด")).get("childHospitalId")).toBe(childHospitalId);
      expect(hrefParams(next?.getAttribute("href") ?? null).get("childHospitalId")).toBe(childHospitalId);
      const empty = renderNetwork({ result: page({ hospital: networkPage().hospital, items: [], total: 0, totalPages: 1, page: 1 }) });
      const clear = [...empty.querySelectorAll("a")].find((link) => link.textContent === "ล้างตัวกรอง");
      expect(clear?.getAttribute("href")).toBe(`/app/services?hospitalId=${hospitalId}&childHospitalId=${childHospitalId}`);
    });
  });

  it("labels every signal in text", () => {
    const allSignals = Object.fromEntries(CARE_SIGNALS.map((signal) => [signal, true])) as Record<CareSignal, boolean>;
    const row = render({ result: page({ items: [item({ signals: allSignals })] }) });

    expect([...row.querySelectorAll('ul[aria-label="สิ่งที่ต้องติดตาม"] li')].map((badge) => badge.textContent))
      .toEqual(["เกินนัด", "ไม่มีนัดถัดไป", "ไม่มีความเคลื่อนไหว"]);
  });
});

describe("M5-1 care tracking list (below lg)", () => {
  it("names each overflowing round strip for the patient and keeps the list label", () => {
    const items = [item(), item({ relationshipId: "second-patient", displayName: "สมหญิง ใจดี" })];
    withOverflowingScrollRegions(
      <CareTrackingWorkspaceView scopes={[scope]} selectedScope={scope} state={baseState} result={page({ items })} errorMessage={null} />,
      (host) => {
        for (const { displayName } of items) {
          const region = host.querySelector(`[role="region"][aria-label="ความคืบหน้าแต่ละครั้งของ ${displayName}"]`);
          expect(region?.querySelector('ol[aria-label="ความคืบหน้าแต่ละครั้ง"]')).not.toBeNull();
        }
      },
    );
  });

  it("says once, above the list, that Patients with something to follow are listed first", () => {
    const view = render({ result: page({ items: [item(), item({ relationshipId: "66666666-6666-4666-8666-666666666666", signals: { overdueAppointment: false, noUpcomingAppointment: false, stale: false } })] }) });
    const captions = [...view.querySelectorAll("p")].filter((paragraph) => paragraph.textContent === "ผู้ที่มีสิ่งที่ต้องติดตามอยู่ด้านบน");

    expect(captions).toHaveLength(1);
    const list = view.querySelector('ul[aria-label="รายชื่อผู้ป่วยสำหรับจัดบริการ"]') as HTMLUListElement;
    expect(captions[0].compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(render({ result: page({ items: [], total: 0, totalPages: 1, page: 1 }) }).textContent).not.toContain("ผู้ที่มีสิ่งที่ต้องติดตามอยู่ด้านบน");
  });

  it("keeps the row's links, labels and signal list, and a row without signals has no signal list", () => {
    const quiet = item({ relationshipId: "66666666-6666-4666-8666-666666666666", displayName: "สมหญิง สงบ", signals: { overdueAppointment: false, noUpcomingAppointment: false, stale: false } });
    const rows = [...render({ result: page({ items: [item(), quiet] }) }).querySelectorAll<HTMLLIElement>('ul[aria-label="รายชื่อผู้ป่วยสำหรับจัดบริการ"] > li')];

    expect(rows[0].querySelector('ul[aria-label="สิ่งที่ต้องติดตาม"]')).not.toBeNull();
    expect(rows[1].querySelector('ul[aria-label="สิ่งที่ต้องติดตาม"]')).toBeNull();
    expect([...rows[0].querySelectorAll("a")].map((link) => [link.getAttribute("href"), link.getAttribute("aria-label")])).toEqual([
      [`${programPath}/rounds/2`, "ทำต่อครั้งที่ 2 สำหรับสมชาย ใจดี"],
      [patientPath, "ข้อมูลผู้ป่วย สมชาย ใจดี"],
    ]);
    // Term and value stay a description list; the round strip and the disclosure keep their places.
    expect([...rows[0].querySelectorAll("dt")].map((term) => term.textContent)).toEqual(["ความเคลื่อนไหวล่าสุด", "นัดถัดไป"]);
    expect(rows[0].lastElementChild?.tagName).toBe("DETAILS");
  });
});

describe("layout contract — M5-1 care tracking (below lg only)", () => {
  it("tightens the row, keeps the strip on one scrollable row and widens the primary action, without CSS order", () => {
    const view = render({ scopes: [scope, networkScope] });
    const row = view.querySelector('ul[aria-label="รายชื่อผู้ป่วยสำหรับจัดบริการ"] > li') as HTMLLIElement;

    expect(row.className).toContain("px-4 py-4");
    expect(row.className).toContain("lg:px-7 lg:py-5");
    const strip = row.querySelector('ol[aria-label="ความคืบหน้าแต่ละครั้ง"]');
    expect(strip?.classList.contains("max-lg:flex-nowrap")).toBe(true);
    expect(strip?.classList.contains("max-lg:overflow-x-auto")).toBe(false);
    expect(strip?.parentElement?.classList.contains("max-lg:overflow-x-auto")).toBe(true);
    expect(row.querySelector(`a[href="${programPath}/rounds/2"]`)?.className).toContain("max-lg:w-full");
    expect(row.querySelector('ul[aria-label="สิ่งที่ต้องติดตาม"]')?.parentElement?.className).toContain("max-lg:flex-wrap");
    // No CSS `order` in the rows: visual order equals DOM order (the shared pagination is outside this change).
    expect([...(row.parentElement as HTMLUListElement).querySelectorAll("[class]")].some((element) => [...element.classList].some((token) => /(^|:)order-/u.test(token)))).toBe(false);
  });

  it("puts the search input beside its button and the Hospital select beside its button, and pads the panels 16px", () => {
    const view = render({ scopes: [scope, networkScope] });
    const searchForm = view.querySelector('input[name="search"]')?.closest("form") as HTMLFormElement;
    const scopeForm = view.querySelector('select[name="scope"]')?.closest("form") as HTMLFormElement;

    expect(searchForm.className).toContain("grid-cols-[minmax(0,1fr)_auto]");
    expect(view.querySelector('input[name="includeEnded"]')?.closest("label")?.className).toContain("col-span-full");
    expect(scopeForm.className).toContain("flex-row");
    expect(scopeForm.querySelector("label")?.className).toContain("flex-1");
    for (const form of [searchForm, scopeForm]) expect(form.closest("section")?.className).toContain("sm:max-lg:p-4");
  });
});
