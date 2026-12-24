// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PatientProgramStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";

import type { HospitalReportProgramRow, HospitalReportingPageProjection } from "@/modules/reporting/projections/hospital-report-projection";
import type { HospitalReportingHospital } from "@/modules/reporting/services/hospital-report-access-service";
import type { HospitalHierarchyContext } from "@/modules/hospital-hierarchy/services/hospital-hierarchy-service";
import type { RoundReport } from "@/modules/reporting/projections/round-report-projection";

import { HospitalReportWorkspace } from "./hospital-report-workspace";
import { personNameMarkup } from "../../../../tests/support/person-name-markup";

const hospitalId = "11111111-1111-4111-8111-111111111111";
const relationshipId = "22222222-2222-4222-8222-222222222222";
const hospitals: readonly HospitalReportingHospital[] = [{
  id: hospitalId,
  hospitalCode: "DEMO-01",
  name: "โรงพยาบาลทดสอบ",
  status: "ACTIVE" as HospitalReportingHospital["status"],
}];
const hierarchy: HospitalHierarchyContext = {
  hospital: {
    id: hospitalId,
    hospitalCode: "DEMO-01",
    name: "โรงพยาบาลทดสอบ",
    status: "ACTIVE" as HospitalReportingHospital["status"],
  },
  classification: "MAIN",
  parentHospital: null,
  directChildCount: 3,
  directChildren: [
    { id: "child-active", hospitalCode: "DEMO-C1", name: "โรงพยาบาลลูกข่ายที่ใช้งาน", status: "ACTIVE" },
    { id: "child-pending", hospitalCode: "DEMO-C2", name: "โรงพยาบาลลูกข่ายรอยืนยัน", status: "PENDING_VERIFICATION" },
    { id: "child-suspended", hospitalCode: "DEMO-C3", name: "โรงพยาบาลลูกข่ายที่ถูกระงับ", status: "SUSPENDED" },
  ],
};

function program(id: string, status: PatientProgramStatus): HospitalReportProgramRow {
  return {
    rounds: [], extraRoundsCompleted: 0,
    patientProgramId: id,
    patientHospitalRelationshipId: relationshipId,
    patient: {
      displayName: "สมชาย ใจดี",
      givenName: "สมชาย",
      familyName: "ใจดี",
      hospitalNumber: { state: "RECORDED", value: "LOCAL-01" },
    },
    currentRelationshipOsmAssignment: { state: "MISSING" },
    lifecycle: {
      status,
      startedAt: "2026-08-17T05:00:00.000Z",
      completedAt: status === PatientProgramStatus.COMPLETED
        ? { state: "RECORDED", value: "2026-09-01T05:00:00.000Z" }
        : { state: "NOT_RECORDED" },
      careEndedAt: null,
    },
    baseline: {
      state: "PRESENT",
      value: {
        recordedOn: "2026-08-16T00:00:00.000Z",
        measurements: {
          bloodSugar: { state: "NOT_RECORDED" },
          weight: { state: "RECORDED", value: 0 },
          waistCircumference: { state: "NOT_RECORDED" },
          systolicBloodPressure: { state: "RECORDED", value: 120 },
          diastolicBloodPressure: { state: "NOT_RECORDED" },
        },
        heightCm: { state: "NOT_RECORDED" },
        hba1c: { state: "NOT_RECORDED" },
        confidenceScore: { state: "RECORDED", value: 6 },
        cvdRiskScore: { state: "RECORDED", value: 12.5 },
      },
    },
    serviceOne: {
      routine: { state: "PRESENT", value: { recordedAt: "2026-08-18T05:00:00.000Z" } },
      floatingChart: { state: "MISSING" },
      dreamCard: { state: "MISSING" },
      confidence: { state: "MISSING" },
    },
    booklet: {
      healthChoice: { round1: { state: "MISSING" }, round4: { state: "MISSING" } },
      microHabit: { state: "MISSING" },
      planReview: { state: "MISSING" },
    },
    goalPlans: {
      totalCount: 1,
      hasMore: false,
      items: [{
        id: `${id.slice(0, 8)}-5555-4555-8555-555555555555`,
        roundNumber: 1,
        primaryGoalCode: "weight",
        primaryGoalLabel: "น้ำหนัก",
        items: [{
          activityCode: "walk",
          activityLabel: "เดินออกกำลังกาย",
          category: "EXERCISE",
          targetDays: 3,
          targetValue: { state: "RECORDED", value: 0 },
          targetUnit: { state: "RECORDED", value: "นาที" },
        }],
      }],
    },
    followups: {
      totalCount: 7,
      hasMore: true,
      items: [{
        id: `${id.slice(0, 8)}-6666-4666-8666-666666666666`,
        roundNumber: 1,
        recordedAt: "2026-08-18T05:00:00.000Z",
        serviceDate: "2026-08-18",
        planAdjusted: false,
        hasObstacle: true,
        planReviewed: true,
        achievement: { achievedDays: 2, targetDays: 3, ratePercent: 67, aboveThreshold: false },
        achievedDaysByCategory: { food: null, exercise: 2 },
        measurements: {
          bloodSugar: { state: "RECORDED", value: 98 },
          weight: { state: "NOT_RECORDED" },
          waistCircumference: { state: "NOT_RECORDED" },
          systolicBloodPressure: { state: "NOT_RECORDED" },
          diastolicBloodPressure: { state: "NOT_RECORDED" },
        },
        activityProgress: [{ activityCode: "walk", activityLabel: "เดินออกกำลังกาย", status: "PARTIAL", achievedDays: 2 }],
      }],
    },
    finalAssessment: { state: "MISSING" },
    roundVitals: { round1: { state: "MISSING" }, round2: { state: "MISSING" } },
    latestHeightCm: { state: "NOT_RECORDED" },
    bmi: { baseline: { state: "NOT_RECORDED" }, after: { state: "NOT_RECORDED" } },
    screening: { pam: { state: "MISSING" }, proms: { state: "MISSING" } },
    illnessDuration: { state: "NOT_RECORDED" },
    weeklyExercise: { before: { state: "RECORDED", value: 37.5 }, after: { state: "NOT_RECORDED" } },
  };
}

function page(items: HospitalReportProgramRow[], total = items.length): HospitalReportingPageProjection {
  return {
    hospital: { id: hospitalId, hospitalCode: "DEMO-01", name: "โรงพยาบาลทดสอบ" },
    cohort: "ACTIVE",
    counts: {
      patientHospitalRelationships: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: 2 },
      relationshipsWithoutProgram: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: 1 },
      programs: {
        grain: "PATIENT_PROGRAM",
        total,
        active: items.filter(({ lifecycle }) => lifecycle.status === PatientProgramStatus.ACTIVE).length,
        completed: items.filter(({ lifecycle }) => lifecycle.status === PatientProgramStatus.COMPLETED).length,
        careEnded: items.filter(({ lifecycle }) => lifecycle.status === "CARE_ENDED").length,
      },
      classifications: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", diabetes: 1, risk: 0 },
    },
    serviceProcess: {
      programsWithRoutineRecord: { grain: "PATIENT_PROGRAM", value: 0 },
      programsWithFloatingChartRecord: { grain: "PATIENT_PROGRAM", value: 0 },
      programsWithDreamCardRecord: { grain: "PATIENT_PROGRAM", value: 0 },
      programsWithConfidenceRecord: { grain: "PATIENT_PROGRAM", value: 0 },
    },
    filters: { search: "", progress: "", status: "" },
    roundProgress: { rounds: [total, 0, 0, 0, 0, 0, 0], afterRecorded: 0, completed: 0, careEnded: 0 },
    page: { items: items.map((item) => ({ ...item, completedRounds: 0, latestServiceDate: null })), total, number: 1, previousCursor: null, pageSize: 20, nextCursor: null },
  };
}

function render(view: string, items: HospitalReportProgramRow[] = [
  program("33333333-3333-4333-8333-333333333333", PatientProgramStatus.ACTIVE),
  program("44444444-4444-4444-8444-444444444444", PatientProgramStatus.COMPLETED),
], total = items.length, hierarchyContext: HospitalHierarchyContext = hierarchy): string {
  return renderToStaticMarkup(createElement(HospitalReportWorkspace, {
    hospitals,
    hierarchy: hierarchyContext,
    initialView: view,
    page: page(items, total),
    selectedHospitalId: hospitalId,
  }));
}

describe("Hospital reporting dashboard presentation", () => {
  it("expands and collapses a row using the native summary interaction", () => {
    const container = document.createElement("div");
    container.innerHTML = render("overview");
    const row = container.querySelector("details");
    const summary = row?.querySelector("summary");
    if (!row || !summary) throw new Error("Expected a compact Program row");
    expect(row.open).toBe(false);
    summary.click();
    expect(row.open).toBe(true);
    expect(row.textContent).toContain("ก่อนเริ่ม · ข้อมูลตั้งต้น");
    summary.click();
    expect(row.open).toBe(false);
  });

  it("shows summaries before collapsed rows and retains each Program detail", () => {
    const markup = render("overview");
    expect(markup).toContain(`href="/app?hospitalId=${hospitalId}"`);
    expect(markup).toContain("<h1");
    expect(markup).toContain("ภาพรวม");
    expect(markup).not.toContain("Dashboard");
    expect(markup).toContain("รายงานการจัดบริการ");
    expect(markup).toContain("รายการผู้ป่วยในโรงพยาบาล");
    expect(markup).toContain("รายการผู้ป่วยที่ยังไม่มีโปรแกรม");
    // C-D5: two metrics with one shared hint in place of the old unavailable tile.
    expect(markup).not.toContain("ยังสรุปไม่ได้");
    expect(markup).toContain("เบาหวาน (DM)");
    expect(markup).toContain("กลุ่มเสี่ยง (Pre-DM)");
    expect(markup.split("นับตามกลุ่มผู้ป่วยปัจจุบัน ผู้ป่วยที่ยังไม่ระบุกลุ่มไม่นับ")).toHaveLength(3);
    expect(markup).toContain("ก่อนเริ่ม · ข้อมูลตั้งต้น");
    expect(markup).toContain("ระหว่างโปรแกรม · การติดตามผล");
    expect(markup).toContain("หลังจบโปรแกรม · การประเมินครั้งสุดท้าย");
    expect(markup).toContain("ยังไม่บันทึก");
    expect(markup).toContain("โรงพยาบาลแม่ข่าย");
    expect(markup).toContain("ลูกข่าย 3 แห่ง");
    expect(markup.match(/<details /gu)).toHaveLength(2);
    expect(markup).not.toContain("<details open");
    expect(markup.indexOf("ความคืบหน้ารอบบริการ")).toBeLessThan(markup.indexOf("<details "));
    expect(markup).toContain("ครบอย่างน้อย 6 รอบ");
    expect(markup).toContain("บันทึก After แล้ว · รอจบโปรแกรม");
    expect(markup).toContain("progress=AFTER_RECORDED");
    expect(markup).not.toContain("progress=WAITING_AFTER");
    expect(markup).toContain("จัดบริการแล้ว 0 ครั้ง");
    expect(markup).toContain("หน้า 1 จาก 1");
    expect(markup).toContain("ใช้งานอยู่");
    expect(markup).not.toContain("โรงพยาบาลลูกข่ายรอยืนยัน");
    // D7/D8: staff-entered CVD % and HbA1c %.
    expect(markup).toContain("ความเสี่ยงโรคหัวใจและหลอดเลือด (CVD Risk %): 12.5");
    expect(markup).toContain("HbA1c (%): ยังไม่บันทึก");
    expect(markup).toContain("0 กก.");
    expect(markup.match(/รหัสผู้ป่วยในโรงพยาบาล/gu)).toHaveLength(2);
    expect(markup).not.toContain("Program ID:");
    expect(markup).not.toContain("Illness duration:");
    expect(markup).toContain("/app/patients/22222222-2222-4222-8222-222222222222/programs/33333333-3333-4333-8333-333333333333/report");
    const visibleText = markup.replace(/<[^>]*>/gu, "");
    expect(visibleText).not.toContain("33333333-3333-4333-8333-333333333333");
    expect(visibleText).not.toContain("walk");
    expect(markup).toContain("<table");
    expect(markup).toContain("overflow-x-auto");
  });

  it("presents full-cohort KPIs and charts before the Program filters and rows", () => {
    const markup = render("service");

    expect(markup).toContain("โปรแกรมที่กำลังดำเนิน");
    expect(markup).toContain("โปรแกรมที่สิ้นสุดแล้ว");
    expect(markup).toContain("นับแยกตามโรงพยาบาล ผู้ป่วยคนเดียวกันอาจมีมากกว่าหนึ่งรายการ");
    expect(markup).toContain('id="hospital-report-status-chart"');
    expect(markup).toContain('id="hospital-report-service-process-chart"');
    expect(markup).toContain('id="hospital-report-round-progress-chart"');
    expect(markup).toContain("จำนวนโปรแกรมที่มีบันทึกกิจกรรม ไม่ได้ยืนยันว่าจัดบริการเสร็จสิ้นหรือเกิดผลสำเร็จทางการรักษา");
    expect(markup).toContain("ไม่เปลี่ยนตามการค้นหา ตัวกรอง หรือหน้ารายการด้านล่าง");
    // Charts and their text equivalents reuse the existing filter query contract and keep the view.
    expect(markup).toContain(`href="/app/hospitals/reporting?hospitalId=${hospitalId}&amp;status=ACTIVE&amp;view=service"`);
    expect(markup).toContain(`href="/app/hospitals/reporting?hospitalId=${hospitalId}&amp;progress=6&amp;view=service"`);
    expect(markup).toContain(`href="/app/hospitals/reporting?hospitalId=${hospitalId}&amp;progress=AFTER_RECORDED&amp;view=service"`);
    expect(markup.indexOf('id="hospital-report-round-progress-chart"')).toBeLessThan(markup.indexOf('name="search"'));
    expect(markup.indexOf('name="search"')).toBeLessThan(markup.indexOf("<details "));
  });

  it("shows a Program closed by the end of care only when ended care is included (ADR-0045)", () => {
    const label = "สิ้นสุดการดูแลก่อนจบโปรแกรม";
    const open = program("33333333-3333-4333-8333-333333333333", PatientProgramStatus.ACTIVE);
    const closed = { ...open, lifecycle: { ...open.lifecycle, status: "CARE_ENDED" as const, careEndedAt: "2026-12-24T18:30:00.000Z" } };
    const markup = renderToStaticMarkup(createElement(HospitalReportWorkspace, {
      hospitals, hierarchy, initialView: "overview", selectedHospitalId: hospitalId,
      page: { ...page([closed]), cohort: "INCLUDE_ENDED", roundProgress: { rounds: [0, 0, 0, 0, 0, 0, 0], afterRecorded: 0, completed: 0, careEnded: 1 } },
    }));
    const cohortHref = `/app/hospitals/reporting?hospitalId=${hospitalId}&amp;cohort=INCLUDE_ENDED`;

    expect(markup).toContain(`>${label}</dt><dd class="mt-1 text-2xl font-semibold tabular-nums text-text">1</dd>`);
    expect(markup).toContain(`href="${cohortHref}&amp;status=CARE_ENDED&amp;view=overview"`);
    expect(markup).toContain(`href="${cohortHref}&amp;progress=CARE_ENDED&amp;view=overview"`);
    expect(markup.split(`<option value="CARE_ENDED">${label}</option>`)).toHaveLength(3);
    expect(markup).toContain(`<span class="text-sm">${label}</span>`);
    // 01:30 on 25 December in Bangkok.
    expect(markup).toContain(`${label} · 25 ธ.ค. 2569`);
    expect(markup).not.toContain("โปรแกรมกำลังดำเนินอยู่");

    const defaultMarkup = render("overview");
    expect(defaultMarkup).not.toContain(label);
    expect(defaultMarkup).not.toContain("CARE_ENDED");
  });

  it("shows service presence, recorded targets and all progress facts without claiming delivery or success", () => {
    const markup = render("service", [program("33333333-3333-4333-8333-333333333333", PatientProgramStatus.ACTIVE)]);

    expect(markup).toContain("บริการ 1 · รู้จักตัวเอง");
    expect(markup).toContain("บริการ 2 · ทำแผนสุขภาพ");
    expect(markup).toContain("บริการ 3 เป็นต้นไป · การติดตามผลและความคืบหน้า");
    expect(markup).toContain("มีบันทึก");
    expect(markup).toContain("ไม่มีบันทึกในโปรแกรมนี้");
    expect(markup).toContain("เดินออกกำลังกาย");
    expect(markup).toContain("เป้าหมาย 3 วัน/สัปดาห์ · 0 นาที");
    expect(markup).toContain("แบบประเมิน PAM: ไม่มีแบบประเมินที่บันทึกในครั้งที่ 1");
    expect(markup).toContain("แบบประเมิน PROMs: ไม่มีแบบประเมินที่บันทึกในครั้งที่ 1");
    // D8/D9: confidence ruler 0-10 and self-reported exercise (no Final Assessment for After).
    expect(markup).toContain("ไม้บรรทัดวัดใจ (0–10): 6");
    expect(markup).toContain("เวลาออกกำลังกายต่อสัปดาห์: 37.5 นาที (ผู้ป่วยบันทึกเอง)");
    expect(markup).toContain("เวลาออกกำลังกายต่อสัปดาห์: ไม่มีการประเมินหลังจบโปรแกรม");
    expect(markup).toContain("จำนวนครั้งที่ผลสำเร็จมากกว่า 70%: 0 จาก 1 ครั้งที่คำนวณได้");
    expect(markup).toContain("ครั้งที่ 1");
    expect(markup).toContain("วันที่ทำได้ / อัตราความสำเร็จ: 2/3 วัน · 67% · ผลลัพธ์ ปานกลาง");
    expect(markup).toContain("ปรับแผนใหม่: ไม่ปรับ · อุปสรรค: มี");
    expect(markup).toContain("บันทึกว่าทำได้บางส่วน");
    expect(markup).not.toContain("ไม่ใช่คะแนนผลสำเร็จ");
    // V2-D2: the outcome is derived per Follow-up, so the old "no source" line is gone.
    expect(markup).not.toContain("ผลลัพธ์ที่ได้: ไม่มีแหล่งข้อมูลในระบบ");
    expect(markup).toContain("ส่งออก Excel");
  });

  describe("layout contract — DESIGN.md HEADER-A header actions are one row", () => {
    it.each([
      ["a parent Hospital", true, ["ส่งออก Excel", "ส่งออกรายงานเครือข่าย"]],
      ["a Hospital that is not a parent", false, ["ส่งออก Excel"]],
    ] as const)("lays the header actions of %s out as one wrapping row", (_case, parent, labels) => {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(createElement(HospitalReportWorkspace, {
        hospitals,
        hierarchy,
        initialView: "overview",
        page: page([]),
        selectedHospitalId: hospitalId,
        parentGroups: [{ parent: { id: parent ? hospitalId : "another-parent", name: "แม่ข่าย" }, children: [] }],
      }));
      const row = root.querySelector("header button")?.parentElement?.parentElement;

      expect(Array.from(row?.querySelectorAll("button, a") ?? [], (control) => control.textContent)).toEqual(labels);
      expect(row?.children).toHaveLength(labels.length);
      for (const name of ["flex", "flex-wrap", "items-start", "sm:justify-end"]) expect(row?.classList).toContain(name);
      expect(row?.className).not.toContain("flex-col");
    });
  });

  describe("layout contract — DESIGN.md HEADER-A scope switch is navigation under the header", () => {
    function renderScope(children: readonly { id: string; name: string }[], several = false): HTMLElement {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(createElement(HospitalReportWorkspace, {
        hospitals: several ? [...hospitals, { ...hospitals[0]!, id: "second-hospital", name: "โรงพยาบาลที่สอง" }] : hospitals,
        hierarchy,
        initialView: "overview",
        page: page([]),
        selectedHospitalId: hospitalId,
        parentGroups: children.length > 0 ? [{ parent: { id: hospitalId, name: "แม่ข่าย" }, children }] : [],
      }));
      return root;
    }

    it("puts the switch of a parent Hospital directly under the header", () => {
      const root = renderScope([{ id: "child-1", name: "ลูกข่ายหนึ่ง" }, { id: "child-2", name: "ลูกข่ายสอง" }]);
      const nav = root.querySelector('nav[aria-label="ขอบเขตรายงาน"]');
      const links = [...nav?.querySelectorAll("a") ?? []];

      expect(root.querySelector("header")?.nextElementSibling?.contains(nav)).toBe(true);
      expect(links.map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
        ["โรงพยาบาลของฉัน", `/app/hospitals/reporting?hospitalId=${hospitalId}`, "page"],
        ["ลูกข่าย (2)", "/app/hospitals/reporting?scope=network", null],
      ]);
      expect(links.map((link) => link.classList.contains("shadow-surface"))).toEqual([true, false]);
      for (const link of links) expect(link.className).not.toMatch(/bg-action|border-border/u);
    });

    it("shows no switch for a Hospital without child Hospitals, but keeps the picker of several Hospitals", () => {
      const single = renderScope([]);
      expect(single.querySelector('nav[aria-label="ขอบเขตรายงาน"]')).toBeNull();
      expect(single.querySelector("#hospital-report-target")).toBeNull();

      const several = renderScope([], true);
      const select = several.querySelector("#hospital-report-target");
      expect(several.querySelector('nav[aria-label="ขอบเขตรายงาน"]')).toBeNull();
      expect(select?.querySelectorAll("option")).toHaveLength(2);
      expect(several.querySelector("header")?.nextElementSibling?.contains(select)).toBe(true);
      const form = select?.closest("form");
      expect(form?.querySelector<HTMLInputElement>('input[type="hidden"][name="view"]')?.value).toBe("overview");
      expect(form?.querySelector("button")).toBeNull();
      for (const name of ["max-w-xl", "rounded-control", "border-border-strong", "bg-surface", "px-4", "py-1.5"]) expect(form?.querySelector("select")?.parentElement?.classList).toContain(name);
    });
  });

  describe("Follow-ups and Goal Plans beyond the file (E4-D1..E4-D4)", () => {
    const base = program("33333333-3333-4333-8333-333333333333", PatientProgramStatus.ACTIVE);

    function rowText(record: HospitalReportProgramRow, view: "overview" | "service", audience: "HOSPITAL" | "GLOBAL_ADMIN"): string {
      const container = document.createElement("div");
      container.innerHTML = audience === "HOSPITAL" ? render(view, [record]) : renderToStaticMarkup(createElement(HospitalReportWorkspace, {
        hospitals, hierarchy, initialView: view, page: page([record]), selectedHospitalId: hospitalId,
        audience: "GLOBAL_ADMIN", chrome: "embedded", reportHref: `/app/admin/reporting/hospitals/${hospitalId}`,
      }));
      const row = container.querySelector("details");
      if (!row) throw new Error("Expected a Program row");
      return row.textContent ?? "";
    }

    /** Follow-ups 1–10 = rounds 3–12; the last three are above 70%. */
    function withTenFollowups(): HospitalReportProgramRow {
      const [first] = base.followups.items;
      if (!first) throw new Error("Expected a Follow-up");
      const items = Array.from({ length: 10 }, (_, index) => ({
        ...first,
        id: `followup-${index + 1}`,
        roundNumber: index + 1,
        achievement: { achievedDays: index < 7 ? 1 : 3, targetDays: 3, ratePercent: index < 7 ? 33 : 100, aboveThreshold: index >= 7 },
      }));
      return { ...base, followups: { totalCount: 10, hasMore: false, items } };
    }

    const cases = (["overview", "service"] as const).flatMap((view) => (["HOSPITAL", "GLOBAL_ADMIN"] as const).map((audience) => [view, audience] as const));

    it.each(cases)("shows all ten Follow-ups in the %s body for %s", (view, audience) => {
      const text = rowText(withTenFollowups(), view, audience);
      for (let number = 1; number <= 10; number += 1) expect(text).toContain(`ครั้งที่ ${number} · บันทึก`);
      expect(text).not.toMatch(/แสดง \d+ จาก \d+/u);
      expect(text).not.toContain("Excel");
      // FR-D6: the screen counts every round, unlike column R of the file.
      if (view === "service") expect(text).toContain("จำนวนครั้งที่ผลสำเร็จมากกว่า 70%: 3 จาก 10 ครั้งที่คำนวณได้");
    });

    it.each(cases)("never points to Excel when rows are left out of the %s body for %s", (view, audience) => {
      const text = rowText({ ...base, goalPlans: { ...base.goalPlans, totalCount: 4, hasMore: true } }, view, audience);
      expect(text).not.toContain("Excel");
      expect(text).toContain("แสดง 1 จาก 7 รายการ");
      expect(text.includes("ดูทั้งหมดในรายงานโปรแกรม")).toBe(audience === "HOSPITAL");
      if (view === "service") {
        expect(text).toContain("แสดง 1 จาก 4 แผน");
        expect(text.includes("เปิดรายละเอียดโปรแกรมเพื่อดูรายการทั้งหมด")).toBe(audience === "HOSPITAL");
      }
    });
  });

  it("embeds the Global ADMIN report without page chrome and never links ADMIN-only users to Program detail", () => {
    const reportHref = `/app/admin/reporting/hospitals/${hospitalId}`;
    const markup = renderToStaticMarkup(createElement(HospitalReportWorkspace, {
      hospitals,
      hierarchy,
      initialView: "overview",
      page: (() => {
        const projection = page([program("33333333-3333-4333-8333-333333333333", PatientProgramStatus.ACTIVE)], 25);
        return { ...projection, page: { ...projection.page, nextCursor: "next-cursor" } };
      })(),
      selectedHospitalId: hospitalId,
      audience: "GLOBAL_ADMIN",
      chrome: "embedded",
      reportHref,
    }));

    // The ADMIN page header owns the title, breadcrumbs, Hospital name, export and switching.
    expect(markup).not.toContain("<h1");
    expect(markup).not.toContain("<header");
    expect(markup).not.toContain('id="hospital-report-context-heading"');
    expect(markup).not.toContain("กลับไปภาพรวม");
    expect(markup).not.toContain("<select name=\"hospitalId\"");
    expect(markup).not.toContain('id="hospital-report-hospital"');
    expect(markup).not.toContain("ส่งออก Excel");
    expect(markup).toContain('id="overview-heading"');
    expect(markup).not.toContain("/app/patients/");
    // COPY-DISTILL R5: no Program-detail link and no permission sentence for ADMIN-only users.
    expect(markup).not.toContain("ต้องมีสิทธิ์");
    expect(markup).not.toContain("exact-Hospital");
    expect(markup).not.toContain("Platform ADMIN");
    expect(markup).toContain("ไฟล์ Excel ที่จะส่งออก");
    // Chart filters, filter form, clear link and pagination all stay on the Hospital's own ADMIN page.
    expect(markup).toContain('id="hospital-report-service-process-chart"');
    expect(markup).toContain(`href="${reportHref}?progress=COMPLETED&amp;view=overview"`);
    expect(markup).toContain(`action="${reportHref}"`);
    expect(markup).not.toContain('name="hospitalId"');
    expect(markup).toContain(`href="${reportHref}?view=overview"`);
    expect(markup).toContain(`href="${reportHref}?search=&amp;progress=&amp;status=&amp;cursor=next-cursor&amp;pageSize=`);
    expect(markup).not.toContain("/app/admin/reporting?");
    expect(markup).not.toContain('href="/app/hospitals/reporting?');
  });

  it("does not create a fake Program row when only a relationship without a Program exists", () => {
    const markup = render("overview", [], 0);
    expect(markup).toContain("ยังไม่มีโปรแกรมที่รายงานได้");
    expect(markup).toContain("พบรายการผู้ป่วยที่ยังไม่มีโปรแกรม 1 รายการ จึงไม่มีโปรแกรมให้แสดง");
    expect(markup).not.toContain("Program ID:");
    // P1 Part D: the pre-download summary explains the empty workbook and links to where a Program is opened.
    expect(markup).toContain("ไฟล์ Excel ที่จะส่งออก");
    expect(markup).toContain("โรงพยาบาล: โรงพยาบาลทดสอบ");
    expect(markup).toContain("0 โปรแกรม");
    expect(markup).toContain("ไฟล์นี้จะแสดงเฉพาะหัวรายงานและยังไม่มีแถวข้อมูล");
    expect(markup).toContain('href="/app/patients"');
  });

  it("shows the pre-download row counts without an empty-file warning when Programs exist", () => {
    const markup = render("overview");
    expect(markup).toContain("ไฟล์ Excel ที่จะส่งออก");
    expect(markup).toContain("2 โปรแกรม");
    expect(markup).toContain("ผู้ป่วยที่ยังไม่มีโปรแกรม (นับในหัวรายงาน ไม่มีแถวในไฟล์)");
    expect(markup).toContain("1 ราย");
    expect(markup).not.toContain("ไฟล์นี้จะแสดงเฉพาะหัวรายงานและยังไม่มีแถวข้อมูล");
  });

  it("distinguishes an empty continuation page from an empty Hospital report", () => {
    const markup = render("overview", [], 3);
    expect(markup).toContain("ไม่พบโปรแกรมตามเงื่อนไขนี้");
    expect(markup).toContain("กลับไปหน้าแรก");
    expect(markup).not.toContain("ยังไม่มีโปรแกรมที่รายงานได้");
  });

  it("shows a subordinate Hospital's parent identity without sibling structure", () => {
    const childHierarchy: HospitalHierarchyContext = {
      hospital: {
        id: "child-id",
        hospitalCode: "DEMO-CHILD",
        name: "รพ.สต.ทดสอบ",
        status: "ACTIVE" as HospitalReportingHospital["status"],
      },
      classification: "SUBORDINATE",
      parentHospital: {
        id: "parent-id",
        hospitalCode: "DEMO-PARENT",
        name: "โรงพยาบาลแม่ข่ายทดสอบ",
        status: "ACTIVE" as HospitalReportingHospital["status"],
      },
      directChildCount: 0,
      directChildren: [],
    };
    const markup = render("overview", [], 0, childHierarchy);

    expect(markup).toContain("โรงพยาบาลแม่ข่ายทดสอบ");
    expect(markup).not.toContain("DEMO-CHILD");
    expect(markup).not.toContain("DEMO-PARENT");
    expect(markup).not.toContain("โรงพยาบาลลูกข่ายที่ใช้งาน");
    expect(markup).not.toContain("ลูกข่ายในเครือข่าย");
    expect(markup).toContain("แม่ข่าย: โรงพยาบาลแม่ข่ายทดสอบ");
  });

  describe("expanded per-person detail", () => {
    function round(roundNumber: number, overrides: Partial<RoundReport> = {}): RoundReport {
      return {
        roundNumber,
        title: `ครั้งที่ ${roundNumber}`,
        completed: true,
        doneItems: 2,
        plannedItems: 3,
        skippedItems: 0,
        notDoneAtCloseItems: 0,
        patientRecordedItems: 0,
        ...overrides,
      };
    }

    function expandedRow(view: string, rounds: RoundReport[]): HTMLDetailsElement {
      const container = document.createElement("div");
      const row = { ...program("33333333-3333-4333-8333-333333333333", PatientProgramStatus.ACTIVE), rounds };
      container.innerHTML = render(view, [row]);
      const details = container.querySelector("details");
      if (!details) throw new Error("Expected a compact Program row");
      return details;
    }

    it("gives the Program row summary a 48px target and a decorative chevron", () => {
      const details = expandedRow("overview", []);
      const summary = details.querySelector("summary");
      if (!summary) throw new Error("Expected a summary");
      expect(summary.classList).toContain("min-h-12");
      expect(summary.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
      const grid = summary.querySelector("span");
      expect(grid?.classList).toContain("grid");
      expect(grid?.classList).not.toContain("inline-grid");
      expect(summary.textContent).not.toContain("กดเพื่อดูรายละเอียด");
    });

    describe("layout contract — DESIGN.md Content Width (reporting grids follow the workspace container)", () => {
      it("sizes the Program row columns by the workspace container, not the viewport", () => {
        const summary = expandedRow("overview", []).querySelector("summary");
        if (!summary) throw new Error("Expected a summary");
        expect(summary.outerHTML).not.toMatch(/\b(?:sm|xl):grid-cols/u);
        expect(summary.outerHTML).toContain("@5xl/workspace:grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))]");
      });
    });

    it.each(["overview", "service"])("names the patient once and orders context, rounds, then detail (%s)", (view) => {
      const details = expandedRow(view, [round(1)]);
      const html = details.outerHTML;
      expect(html.split(personNameMarkup("สมชาย ใจดี"))).toHaveLength(2);
      expect(details.querySelector("summary")?.textContent).toContain("สมชาย ใจดี");
      expect(details.querySelectorAll("h2")).toHaveLength(0);
      expect(details.querySelector("h3")?.textContent).toBe("ผลการจัดบริการรายครั้ง");
      expect(html).not.toContain("ครั้งเพิ่มเติม (จำนวน):");
      expect(html.indexOf("รหัสผู้ป่วยในโรงพยาบาล")).toBeLessThan(html.indexOf("ผลการจัดบริการรายครั้ง"));
      expect(html.indexOf("ผลการจัดบริการรายครั้ง")).toBeLessThan(html.indexOf("ก่อนเริ่ม · ข้อมูลตั้งต้น"));
    });

    it("renders only the fixed table when every round fits rounds 1-6", () => {
      const details = expandedRow("overview", [round(1, { skippedItems: 1 }), round(2)]);
      const tables = details.querySelectorAll("table");
      expect(tables).toHaveLength(1);
      expect(tables[0]?.classList).toContain("min-w-[44rem]");
      expect(details.textContent).not.toContain("ครั้งบริการสถานะ");
      expect(details.textContent).not.toContain("ยังไม่มีครั้งบริการที่เปิดไว้");
      const cells = Array.from(tables[0]?.querySelectorAll("tbody td") ?? []);
      expect(cells[0]?.textContent).toContain("ทำแล้ว 2/3");
      expect(cells[0]?.textContent).toContain("ข้าม 1");
      expect(cells[1]?.textContent).not.toContain("ข้าม");
      expect(cells[1]?.textContent).not.toContain("ผู้ป่วยบันทึกเอง");
      expect(cells[2]?.querySelector('[aria-hidden="true"]')?.textContent).toBe("—");
      expect(cells[2]?.querySelector(".sr-only")?.textContent).toBe("ยังไม่เปิดครั้งบริการ");
      const scroller = tables[0]?.parentElement;
      expect(scroller?.hasAttribute("role")).toBe(false);
      expect(scroller?.hasAttribute("tabindex")).toBe(false);
    });

    it("adds the extra-rounds table only when round 7 exists", () => {
      const details = expandedRow("overview", [1, 2, 3, 4, 5, 6, 7].map((roundNumber) => round(roundNumber)));
      const tables = details.querySelectorAll("table");
      expect(tables).toHaveLength(2);
      const extraRows = tables[1]?.querySelectorAll("tbody tr");
      expect(extraRows).toHaveLength(1);
      expect(extraRows?.[0]?.querySelector("th")?.textContent).toBe("ครั้งที่ 7");
    });
  });
});
