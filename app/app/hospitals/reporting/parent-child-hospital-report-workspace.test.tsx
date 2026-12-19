// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { ParentChildHospitalReportPageProjection } from "@/modules/reporting/projections/hospital-report-projection";
import type { HospitalReportingHospital } from "@/modules/reporting/services/hospital-report-access-service";
import type { ParentChildHospitalReportTargetGroup } from "@/modules/reporting/services/parent-child-hospital-report-access-service";

import { ParentChildHospitalReportWorkspace } from "./parent-child-hospital-report-workspace";

const parentHospitalId = "11111111-1111-4111-8111-111111111111";
const childHospitalId = "22222222-2222-4222-8222-222222222222";
const hospitals: readonly HospitalReportingHospital[] = [{
  id: parentHospitalId,
  hospitalCode: "PARENT-01",
  name: "โรงพยาบาลแม่ข่ายสังเคราะห์",
  status: "ACTIVE",
}];
const parentGroups: readonly ParentChildHospitalReportTargetGroup[] = [{
  parent: { id: parentHospitalId, name: "โรงพยาบาลแม่ข่ายสังเคราะห์" },
  children: [{ id: childHospitalId, name: "โรงพยาบาลลูกข่ายสังเคราะห์" }],
}];
const report: ParentChildHospitalReportPageProjection = {
  operation: "PARENT_CHILD_REPORT",
  access: "PARENT_OWNER",
  parent: { id: parentHospitalId, name: "โรงพยาบาลแม่ข่ายสังเคราะห์" },
  hospital: { id: childHospitalId, name: "โรงพยาบาลลูกข่ายสังเคราะห์" },
  content: {
    state: "AVAILABLE",
    dashboard: {
      state: "AVAILABLE",
      value: {
        patientHospitalRelationships: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: 3 },
        relationshipsWithoutProgram: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: 1 },
        programs: { grain: "PATIENT_PROGRAM", total: 2, active: 1, completed: 1 },
      },
    },
    serviceProcess: {
      state: "AVAILABLE",
      value: {
        programsWithRoutineRecord: { grain: "PATIENT_PROGRAM", value: 2 },
        programsWithFloatingChartRecord: { grain: "PATIENT_PROGRAM", value: 1 },
        programsWithDreamCardRecord: { grain: "PATIENT_PROGRAM", value: 0 },
        programsWithConfidenceRecord: { grain: "PATIENT_PROGRAM", value: 0 },
      },
    },
  },
};

describe("Parent-to-Child Hospital report workspace", () => {
  it("shows exact-Child summary values and the RPT-32 summary export without exposing patient details", () => {
    const markup = renderToStaticMarkup(createElement(ParentChildHospitalReportWorkspace, {
      hospitals,
      parentGroups,
      selection: { kind: "PARENT_CHILD", parentHospitalId, hospitalId: childHospitalId },
      report,
    }));

    expect(markup).toContain("โรงพยาบาลลูกข่ายสังเคราะห์");
    expect(markup).toContain("โรงพยาบาลแม่ข่ายสังเคราะห์");
    expect(markup).toContain("ลูกข่าย · ดูอย่างเดียว");
    expect(markup).not.toContain("Child Hospital");
    expect(markup).toContain("ภาพรวมรายงาน");
    expect(markup).toContain("ขั้นตอนบริการ");
    expect(markup).toContain("รายการผู้ป่วยในโรงพยาบาล");
    expect(markup).toContain("ผู้ป่วยคนเดียวกันอาจมีมากกว่าหนึ่งรายการ");
    expect(markup).toContain("ไม่ได้ยืนยันว่าบริการเสร็จสิ้นหรือเกิดผลสำเร็จ");
    expect(markup).toContain("โปรแกรมที่มีบันทึกกราฟวัดลอยจม (Floating Chart)");
    expect(markup).toContain(">3</dd>");
    expect(markup).toContain(">2</dd>");
    expect(markup).toContain(">1</dd>");
    expect(markup).toContain(">0</dd>");
    expect(markup).not.toContain("ยังไม่อนุมัติการเปิดเผยตัวเลข");
    expect(markup).toContain("โรงพยาบาลของฉัน");
    expect(markup).toContain("ลูกข่าย (1)");
    expect(markup).toContain('href="/app/hospitals/reporting?scope=network"');
    expect(markup).toContain("กลับไปรายชื่อลูกข่าย");
    expect(markup).not.toContain('<select');
    expect(markup).not.toContain("สมชาย");
    expect(markup).not.toContain("HOSPITAL-NUMBER");
    expect(markup).not.toContain("bloodSugar");
    expect(markup).not.toContain("/app/patients/");
    // ADR-0013 RPT-32: the nine-value summary export only; never the direct OWNER patient-row workbook endpoint.
    expect(markup).not.toContain("/api/v1/hospital/reporting/export");
    expect(markup).toContain("ส่งออก Excel");
    expect(markup).toContain("ไฟล์ Excel มีเฉพาะตัวเลขสรุป 9 ค่านี้");
    expect(markup).toContain(`href="/app?hospitalId=${parentHospitalId}"`);
    expect(markup).not.toContain(`href="/app?hospitalId=${childHospitalId}"`);
  });

  it("puts the scope switch under the header with ลูกข่าย as the current scope", () => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(createElement(ParentChildHospitalReportWorkspace, {
      hospitals,
      parentGroups,
      selection: { kind: "PARENT_CHILD", parentHospitalId, hospitalId: childHospitalId },
      report,
    }));
    const nav = root.querySelector('nav[aria-label="ขอบเขตรายงาน"]');
    const [own, network] = nav?.querySelectorAll("a") ?? [];

    expect(root.querySelector("header")?.nextElementSibling?.contains(nav)).toBe(true);
    expect(network?.getAttribute("aria-current")).toBe("page");
    expect(network?.classList).toContain("shadow-surface");
    expect(own?.hasAttribute("aria-current")).toBe(false);
    expect(own?.classList).not.toContain("shadow-surface");
  });

  it("charts only the nine allowlisted values without filter links or Program drill-down", () => {
    const markup = renderToStaticMarkup(createElement(ParentChildHospitalReportWorkspace, {
      hospitals,
      parentGroups,
      selection: { kind: "PARENT_CHILD", parentHospitalId, hospitalId: childHospitalId },
      report,
    }));

    expect(markup).toContain('id="parent-child-report-status-chart"');
    expect(markup).toContain('id="parent-child-report-service-process-chart"');
    expect(markup).toContain("จำนวนโปรแกรมที่มีบันทึกกิจกรรม ไม่ได้ยืนยันว่าจัดบริการเสร็จสิ้นหรือเกิดผลสำเร็จทางการรักษา");
    expect(markup).toContain("ผู้ป่วยคนเดียวกันอาจมีมากกว่าหนึ่งรายการ");
    // No round progress (not in the nine values) and no report filter or Program links from the charts.
    expect(markup).not.toContain("ความคืบหน้ารอบบริการ");
    expect(markup).not.toMatch(/href="[^"]*(status|progress|cursor|search)=/u);
    expect(markup).not.toContain("patientProgramId");
    expect(markup).not.toMatch(/>[^<]*%[^<]*</u);
  });
});
