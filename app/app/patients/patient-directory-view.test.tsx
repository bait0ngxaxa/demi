import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { PatientDirectoryPage, PatientDirectoryScope } from "@/modules/patient-directory/services/patient-directory-query-service";

import { PatientDirectoryView } from "./patient-directory-view";
import { personNameMarkup } from "../../../tests/support/person-name-markup";

const hospitalId = "11111111-1111-4111-8111-111111111111";
const patientId = "22222222-2222-4222-8222-222222222222";
const directScope: PatientDirectoryScope = {
  hospitalId,
  hospitalName: "โรงพยาบาล ก",
  access: "DIRECT",
};

const result: PatientDirectoryPage = {
  hospital: directScope,
  items: [{
    patientProfileId: "33333333-3333-4333-8333-333333333333",
    patientHospitalRelationshipId: patientId,
    displayName: "สมชาย ผู้ป่วย",
    hospital: { id: hospitalId, name: directScope.hospitalName },
    hospitalNumber: "HN-001",
    classification: null,
    selfRegisteredAt: null,
  }],
  lookupType: "HOSPITAL_NUMBER",
  value: "HN-001",
  page: 1,
  pageSize: 25,
  total: 26,
  totalPages: 2,
  hasPreviousPage: false,
  hasNextPage: true,
  classificationFilter: "RISK",
  selfRegistrationFilter: "SELF_REGISTERED",
};

function render(pageResult: PatientDirectoryPage = result): string {
  return renderToStaticMarkup(<PatientDirectoryView
    scopes={[directScope, { ...directScope, hospitalId: "44444444-4444-4444-8444-444444444444", hospitalName: "โรงพยาบาล ข" }]}
    selectedScope={directScope}
    lookupType={pageResult.lookupType}
    value={pageResult.value}
    result={pageResult}
    errorMessage={null}
    classificationFilter={pageResult.classificationFilter}
    selfRegistrationFilter={pageResult.selfRegistrationFilter}
    classificationCounts={{ total: 26, risk: 8, diabetes: 3, unclassified: 15 }}
  />);
}

describe("Hospital patient directory", () => {
  it("targets page 5 with the complete search and Hospital context", () => {
    const html = render({ ...result, totalPages: 20, total: 500 });
    expect(html).toContain('aria-label="ไปหน้าที่ 5"');
    expect(html).toContain('href="/app/patients?hospitalId=11111111-1111-4111-8111-111111111111&amp;lookupType=HOSPITAL_NUMBER&amp;value=HN-001&amp;page=5&amp;classification=RISK&amp;selfRegistration=SELF_REGISTERED"');
    const forms = html.match(/<form[^>]*>[\s\S]*?<\/form>/gu) ?? [];
    for (const form of forms) expect(form).not.toContain('name="page"');
  });
  it("links each Patient to the Patient page", () => {
    const html = render();

    expect(html).toContain("รายชื่อผู้ป่วย");
    expect(html).toContain(`href="/app/patients/${patientId}"`);
    expect(html).toContain(personNameMarkup("สมชาย ผู้ป่วย"));
  });

  it("preserves Hospital, search, filters and pagination in directory navigation", () => {
    const html = render();

    expect(html).toContain('name="hospitalId" value="11111111-1111-4111-8111-111111111111"');
    expect(html).toContain('name="value" value="HN-001"');
    expect(html).toContain('<option value="RISK" selected="">');
    expect(html).toContain('<option value="SELF_REGISTERED" selected="">');
    expect(html).toContain(
      'href="/app/patients?hospitalId=11111111-1111-4111-8111-111111111111&amp;lookupType=HOSPITAL_NUMBER&amp;value=HN-001&amp;page=2&amp;classification=RISK&amp;selfRegistration=SELF_REGISTERED"',
    );
    expect(html).toContain(
      'href="/app/patients?hospitalId=11111111-1111-4111-8111-111111111111&amp;lookupType=NAME"',
    );
  });

  it("clears or removes filters independently of the applied HN and returns to page one", () => {
    const html = render({ ...result, page: 2 });
    const scopeQuery = `hospitalId=${hospitalId}&amp;lookupType=HOSPITAL_NUMBER`;
    expect(html).toContain(`href="/app/patients?${scopeQuery}&amp;value=HN-001">ล้างตัวกรอง</a>`);
    expect(html).toContain(`href="/app/patients?hospitalId=${hospitalId}&amp;lookupType=NAME">ล้างทั้งหมด</a>`);
    expect(html).toMatch(new RegExp(`aria-label="เอาตัวกรอง กลุ่มเสี่ยง ออก"[^>]*href="/app/patients\\?${scopeQuery}&amp;value=HN-001&amp;selfRegistration=SELF_REGISTERED"`, "u"));
    expect(html).toMatch(new RegExp(`aria-label="เอาตัวกรอง ลงทะเบียนเองแล้ว ออก"[^>]*href="/app/patients\\?${scopeQuery}&amp;value=HN-001&amp;classification=RISK"`, "u"));
  });

  it("resets search and filters when switching Hospital", () => {
    const html = render();
    const switchForm = html.match(/<form[^>]*>[\s\S]*?<\/form>/u)?.[0] ?? "";
    expect(switchForm).toContain('name="hospitalId"');
    for (const name of ["task", "lookupType", "value", "classification", "selfRegistration", "page"]) {
      expect(switchForm).not.toContain(`name="${name}"`);
    }
  });

  describe("layout contract — patient directory row columns", () => {
    const baseItem = result.items[0];
    if (!baseItem) throw new Error("fixture requires one directory item");
    const longHospitalNumber = "H".repeat(64);
    const rowsResult: PatientDirectoryPage = {
      ...result,
      items: [
        { ...baseItem, patientHospitalRelationshipId: "row-unclassified", hospitalNumber: null, classification: null, selfRegisteredAt: null },
        { ...baseItem, patientHospitalRelationshipId: "row-self-registered", hospitalNumber: longHospitalNumber, classification: "DIABETES", selfRegisteredAt: new Date("2026-11-01T00:00:00.000Z") },
      ],
    };

    function rows(): string[] {
      const list = render(rowsResult).match(/<ul[^>]*aria-label="รายชื่อผู้ป่วย"[^>]*>([\s\S]*?)<\/ul>/u)?.[1] ?? "";
      return list.match(/<li>[\s\S]*?<\/li>/gu) ?? [];
    }

    function columnStructure(row: string): string {
      return row
        .replace(/<h3[\s\S]*?<\/h3>|<p[\s\S]*?<\/p>|<span[\s\S]*?<\/span>|<a [^>]*>/gu, "")
        .replace(/>[^<]+</gu, "><");
    }

    it("lays each row out on fixed grid tracks from the workspace container breakpoint", () => {
      const [row] = rows();
      expect(row).toContain("grid min-w-0 flex-1 gap-4 @2xl/workspace:grid-cols-[minmax(0,1fr)_12rem_9rem] @2xl/workspace:items-start @2xl/workspace:gap-x-8");
      expect(row).toContain("grid grid-cols-2 gap-4 @2xl/workspace:contents");
      expect(row).not.toMatch(/grid-cols-\[[^\]]*auto/u);
    });

    it("renders HN and status as the same dl structure with the same label style", () => {
      for (const row of rows()) {
        const lists = row.match(/<dl[\s\S]*?<\/dl>/gu) ?? [];
        expect(lists).toHaveLength(2);
        expect(lists[0]).toContain('<dt class="text-xs text-text-muted">HN ของโรงพยาบาลนี้</dt>');
        expect(lists[1]).toContain('<dt class="text-xs text-text-muted">สถานะผู้ป่วย</dt>');
        for (const list of lists) expect(list).toMatch(/^<dl class="min-w-0"><dt class="text-xs text-text-muted">[^<]+<\/dt><dd class="mt-1 min-w-0">/u);
      }
    });

    it("wraps a 64-character HN inside its track and shows ไม่ระบุ for a missing HN", () => {
      const [unclassified, selfRegistered] = rows();
      expect(unclassified).toContain(">ไม่ระบุ</span>");
      expect(selfRegistered).toMatch(new RegExp(`<span class="[^"]*break-words[^"]*\\[overflow-wrap:anywhere\\][^"]*">${longHospitalNumber}</span>`, "u"));
    });

    it("gives rows with and without self-registration the same column structure", () => {
      const [unclassified, selfRegistered] = rows();
      expect(selfRegistered).toContain("ลงทะเบียนเองเมื่อ");
      expect(unclassified).not.toContain("ลงทะเบียนเองเมื่อ");
      expect(columnStructure(selfRegistered ?? "")).toBe(columnStructure(unclassified ?? ""));
    });
  });

  it.each([
    ["", "ALL", "ยังไม่มีผู้ป่วยในโรงพยาบาลนี้"],
    ["สมชาย", "ALL", "ไม่พบผู้ป่วยตามคำค้นหา"],
    ["", "DIABETES", "ไม่พบผู้ป่วยตามตัวกรอง"],
    ["สมชาย", "DIABETES", "ไม่พบผู้ป่วยตามเงื่อนไขที่เลือก"],
  ] as const)("describes empty results for %j with %s and keeps the hospital summary", (value, classificationFilter, message) => {
    const html = render({ ...result, items: [], lookupType: "NAME", value, classificationFilter, selfRegistrationFilter: "ALL", total: 0, totalPages: 1 });
    expect(html).toContain(message);
    expect(html).toContain("ภาพรวมผู้ป่วยของโรงพยาบาล");
    expect(html).toContain("ผลการค้นหา");
    expect(html).toContain('role="status">พบ 0 รายการ');
    expect(html).toContain(">26</dd>");
  });

  it("no longer carries the former service task mode (CT-2: /app/services)", () => {
    const html = render();

    expect(html).not.toContain("task=service");
    expect(html).not.toContain("จัดบริการผู้ป่วย");
    expect(html).not.toContain("ดูขั้นตอนบริการถัดไป");
  });
});
