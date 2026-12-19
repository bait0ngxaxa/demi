// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const { getContext, redirect } = vi.hoisted(() => ({ getContext: vi.fn(), redirect: vi.fn() }));
vi.mock("@/modules/reporting/transport/parent-area-overview-context", () => ({ getParentAreaOverviewContext: getContext }));
vi.mock("next/navigation", () => ({ redirect, usePathname: () => null }));

import { NetworkReportWorkspace } from "./network-report-workspace";
import AreasPage from "../areas/page";
import { HospitalReportTargetSelector } from "./hospital-report-target-selector";

function content() {
  const count = { grain: "PATIENT_PROGRAM", value: 1 };
  return { state: "AVAILABLE", dashboard: { state: "AVAILABLE", value: {
    patientHospitalRelationships: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: 2 },
    relationshipsWithoutProgram: { grain: "PATIENT_HOSPITAL_RELATIONSHIP", value: 0 },
    programs: { grain: "PATIENT_PROGRAM", total: 2, active: 1, completed: 1 },
  } }, serviceProcess: { state: "AVAILABLE", value: {
    programsWithRoutineRecord: count, programsWithFloatingChartRecord: count,
    programsWithDreamCardRecord: count, programsWithConfidenceRecord: count,
  } } };
}

describe("unified network reporting", () => {
  it("renders each authorized Child as a nine-value row linked to its summary", async () => {
    getContext.mockResolvedValue([{ parent: { id: "parent", name: "แม่ข่าย" }, children: [{ id: "child", name: "ลูกข่าย" }, { id: "revoked", name: "เปลี่ยนแปลงระหว่างอ่าน" }], areas: [
      { hospital: { id: "child", name: "ลูกข่ายชื่อยาวสำหรับจอมือถือ" }, content: content() },
    ] }]);
    const html = renderToStaticMarkup(await NetworkReportWorkspace());
    expect(html).toContain("ลูกข่าย (2)");
    const switcher = renderToStaticMarkup(<HospitalReportTargetSelector hospitals={[]} routeBase="/app/hospitals/reporting"
      selection={{ kind: "DIRECT_OWNER", hospitalId: "parent" }}
      parentGroups={[{ parent: { id: "parent", name: "แม่ข่าย" }, children: [{ id: "child", name: "ลูกข่าย" }, { id: "revoked", name: "เปลี่ยนแปลงระหว่างอ่าน" }] }]} />);
    expect(switcher).toContain("ลูกข่าย (2)");
    expect(html).toContain("PARENT_CHILD%3Aparent%3Achild");
    expect(html.match(/<td /gu)).toHaveLength(9);
    expect(html).toContain("จำนวนรายการผู้ป่วยในโรงพยาบาล");
    expect(html).toContain("โปรแกรมทั้งหมด");
    expect(html).toContain("โปรแกรมที่กำลังดำเนินอยู่");
    expect(html).toContain("รายการผู้ป่วยที่ยังไม่มีโปรแกรม");
    expect(html).not.toContain("/app/patients/");
    expect(html).not.toContain("<details");
  });

  describe("layout contract — DESIGN.md HEADER-A scope switch is navigation under the header", () => {
    it("shows the shared switch with ลูกข่าย current and keeps the export in the header", async () => {
      getContext.mockResolvedValue([{ parent: { id: "parent", name: "แม่ข่าย" }, children: [{ id: "child", name: "ลูกข่าย" }], areas: [] }]);
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(await NetworkReportWorkspace());
      const header = root.querySelector("header");
      const nav = root.querySelector('nav[aria-label="ขอบเขตรายงาน"]');
      const links = [...nav?.querySelectorAll("a") ?? []];

      expect(header?.querySelector("h1")).not.toBeNull();
      expect(header?.nextElementSibling?.contains(nav)).toBe(true);
      expect(links.map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
        ["โรงพยาบาลของฉัน", "/app/hospitals/reporting", null],
        ["ลูกข่าย (1)", "/app/hospitals/reporting?scope=network", "page"],
      ]);
      expect(links.map((link) => link.classList.contains("shadow-surface"))).toEqual([false, true]);
      for (const link of links) {
        expect(link.classList).toContain("max-lg:flex-1");
        expect(link.className).not.toMatch(/bg-action|border-border/u);
      }
      expect(root.querySelectorAll('a[href="/app/hospitals/reporting/export"]')).toHaveLength(1);
      expect(header?.querySelector('a[href="/app/hospitals/reporting/export"]')?.textContent).toBe("ส่งออกรายงานเครือข่าย");
    });
  });

  it("explains an empty active network", async () => {
    getContext.mockResolvedValue([{ parent: { id: "parent", name: "แม่ข่าย" }, children: [{ id: "child", name: "ลูกข่าย" }, { id: "revoked", name: "เปลี่ยนแปลงระหว่างอ่าน" }], areas: [] }]);
    expect(renderToStaticMarkup(await NetworkReportWorkspace())).toContain("ยังไม่มีลูกข่ายที่พร้อมแสดงรายงาน");
  });

  it("redirects the retained areas route to the unified network scope", () => {
    redirect.mockImplementation((href: string) => { throw new Error(href); });
    expect(() => AreasPage()).toThrow("/app/hospitals/reporting?scope=network");
  });
});
