// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { PatientAssignedDirectoryPage } from "@/modules/patient-directory/services/patient-directory-query-service";

import { AssignedPatientDirectoryView } from "./assigned-patient-directory-view";
import { personNameMarkup } from "../../../../tests/support/person-name-markup";

const result: PatientAssignedDirectoryPage = {
  items: [{
    patientProfileId: "patient-1",
    patientHospitalRelationshipId: "relationship-1",
    displayName: "สมชาย ผู้ป่วย",
    hospital: { id: "hospital-1", name: "โรงพยาบาล ก" },
    hospitalNumber: "HN-001",
    classification: null,
    selfRegisteredAt: null,
    activeProgramId: null,
  }],
  lookupType: "NAME",
  value: "",
  classificationFilter: "ALL",
  page: 1,
  pageSize: 25,
  total: 51,
  totalPages: 3,
  hasPreviousPage: false,
  hasNextPage: true,
  hospitalFilter: null,
};

function render(
  page: PatientAssignedDirectoryPage | null = result,
  errorMessage: string | null = null,
): string {
  return renderToStaticMarkup(<AssignedPatientDirectoryView
    lookupType={page?.lookupType ?? "NAME"}
    value={page?.value ?? ""}
    classificationFilter={page?.classificationFilter ?? "ALL"}
    result={page}
    errorMessage={errorMessage}
  />);
}

describe("assigned patient operational directory", () => {
  it("preserves Hospital and filters when jumping to page 5", () => {
    const html = render({ ...result, value: "HN-001", lookupType: "HOSPITAL_NUMBER", classificationFilter: "RISK", totalPages: 20, hospitalFilter: { hospitalId: "hospital-1", hospitalName: "โรงพยาบาล ก" } });
    expect(html).toContain('aria-label="ไปหน้าที่ 5"');
    expect(html).toContain('href="/app/patients/assigned?lookupType=HOSPITAL_NUMBER&amp;hospitalId=hospital-1&amp;value=HN-001&amp;page=5&amp;classification=RISK"');
  });
  it("identifies the current assigned scope and offers one care entry per relationship", () => {
    const html = render();
    expect(html).toContain("ผู้ป่วยที่คุณดูแล");
    expect(html).not.toContain("แสดงเฉพาะผู้ป่วยที่คุณรับผิดชอบ");
    expect(html).toContain('href="/app"');
    expect(html.match(/href="\/app\/patients\/relationship-1"/gu)).toHaveLength(1);
    expect(html).toContain("เปิดผู้ป่วยเพื่อดูแลต่อ");
    expect(html).toContain(personNameMarkup("สมชาย ผู้ป่วย"));
    expect(html).toContain("โรงพยาบาล: โรงพยาบาล ก");
    expect(html).toContain("HN-001");
    expect(html).toContain("focus-visible:ring-inset");
    expect(html).not.toContain('href="/app/patients?');
    for (const invented of ["งานค้าง", "เกินกำหนด", "ตอบรับการมอบหมาย", "ความคืบหน้า", "ครั้งที่ 6"]) {
      expect(html).not.toContain(invented);
    }
  });

  it("shows the authoritative scoped total rather than the loaded row count", () => {
    const html = render();
    expect(html).toContain("พบ 51 รายการผู้ป่วยที่รับผิดชอบ");
    expect(html).not.toContain("พบ 1 รายการผู้ป่วย");
    expect(html).toContain("หน้า 1 จาก 3");
  });

  it("keeps two Hospital relationships for the same person distinct", () => {
    const first = result.items[0];
    if (!first) throw new Error("Missing fixture");
    const html = render({ ...result, items: [first, {
      ...first,
      patientHospitalRelationshipId: "relationship-2",
      hospital: { id: "hospital-2", name: "โรงพยาบาล ข" },
      hospitalNumber: "HN-002",
    }] });
    expect(html).toContain("โรงพยาบาล: โรงพยาบาล ก");
    expect(html).toContain("โรงพยาบาล: โรงพยาบาล ข");
    expect(html).toContain("HN-002");
    expect(html).toContain('href="/app/patients/relationship-2"');
  });

  it("preserves exact HN, classification and lookup mode in pagination", () => {
    const html = render({ ...result, lookupType: "HOSPITAL_NUMBER", value: "HN-001", classificationFilter: "RISK", page: 2, hasPreviousPage: true });
    expect(html).toContain('action="/app/patients/assigned"');
    // next/form submits as a GET navigation; HTML forms without a method default to GET.
    expect(html).not.toMatch(/method="post"/iu);
    expect(html).toContain('name="classification"');
    expect(html).toContain('href="/app/patients/assigned?lookupType=HOSPITAL_NUMBER&amp;value=HN-001&amp;classification=RISK"');
    expect(html).toContain('href="/app/patients/assigned?lookupType=HOSPITAL_NUMBER&amp;value=HN-001&amp;page=3&amp;classification=RISK"');
    expect(html).toContain("พบ 51 รายการผู้ป่วยตามการค้นหาและตัวกรอง");
    expect(html).toContain("HN ต้องตรงทั้งหมด");
  });

  it("preserves a Thai partial-name search in pagination", () => {
    const html = render({ ...result, value: "สมชาย" });
    expect(html).toContain(`value=${encodeURIComponent("สมชาย")}&amp;page=2`);
    expect(html).toContain('aria-label="ล้างคำค้นหา"');
  });

  it("distinguishes no current assignments from no filtered results", () => {
    const empty = { ...result, items: [], total: 0, totalPages: 1, hasNextPage: false };
    const html = render(empty);
    expect(html).toContain("ยังไม่มีผู้ป่วยที่ได้รับมอบหมายในขอบเขตที่ใช้งานได้");
    expect(html).toContain("ติดต่อแอดมินโรงพยาบาล");
    expect(html).not.toContain('aria-label="ล้างคำค้นหา"');
    expect(html).not.toContain('aria-label="หน้าผู้ป่วยที่รับผิดชอบ"');
    const byName = render({ ...empty, value: "ไม่พบ" });
    expect(byName).toContain("ไม่พบผู้ป่วยตามคำค้นหา");
    expect(byName).toContain('aria-label="ล้างคำค้นหา"');

    const byFilter = render({ ...empty, classificationFilter: "DIABETES" });
    expect(byFilter).toContain("ไม่พบผู้ป่วยตามตัวกรอง");
    expect(byFilter).toContain("ล้างตัวกรอง");

    for (const filtered of [byName, byFilter]) {
      expect(filtered).not.toContain("ยังไม่มีผู้ป่วยที่ได้รับมอบหมาย");
      expect(filtered).toContain("ลองเปลี่ยนคำค้นหา");
    }
  });

  it("offers safe recovery after invalid search without showing a roster or count", () => {
    const html = render(null, "กรุณาตรวจสอบคำค้นหา");
    expect(html).toContain("ไม่สามารถค้นหาได้");
    expect(html).toContain("กรุณาตรวจสอบคำค้นหา");
    expect(html).toContain(">ล้างทั้งหมด</a>");
    expect(html).not.toContain("พบ 51");
    expect(html).not.toContain("relationship-1");
  });

  it("has no follow-up or screening task mode any more (CT-3, OSM-SCREENING-IN-ROUND1: the จัดบริการ workspace)", () => {
    const first = result.items[0];
    if (!first) throw new Error("Missing fixture");
    const html = render({ ...result, hasPreviousPage: true, items: [{ ...first, activeProgramId: "program-1" }] });

    expect(html).not.toContain("task=followup");
    expect(html).not.toContain("followups/new");
    expect(html).not.toContain("บันทึกติดตาม");
    expect(html).toContain('href="/app/patients/relationship-1"');
    expect(html).not.toContain("task=screening");
    expect(html).not.toContain("screenings/new");
    expect(html).not.toContain("คัดกรองผู้ป่วย");
    expect(html).not.toContain('name="task"');
  });

  it("names the selected Hospital, keeps it through search and paging, and offers a way back to every Hospital", () => {
    const hospitalId = "44444444-4444-4444-8444-444444444444";
    const html = render({
      ...result,
      value: "สมชาย",
      classificationFilter: "RISK",
      hospitalFilter: { hospitalId, hospitalName: "โรงพยาบาล ก" },
    });

    expect(html).toContain("แสดงเฉพาะผู้ป่วยของ<span class=\"font-semibold\">โรงพยาบาล ก</span>");
    expect(html).toContain(`name="hospitalId" value="${hospitalId}"`);
    expect(html).toContain(`page=2&amp;classification=RISK`);
    expect(html).toContain(`hospitalId=${hospitalId}&amp;value=`);
    // Clearing the search keeps the Hospital; clearing the Hospital keeps the search.
    expect(html).toContain(`href="/app/patients/assigned?hospitalId=${hospitalId}"`);
    expect(html).toContain(`href="/app/patients/assigned?lookupType=NAME&amp;value=${encodeURIComponent("สมชาย")}&amp;classification=RISK"`);
    expect(html).toContain("ดูผู้ป่วยจากทุกโรงพยาบาล");
  });

  it("states that a Hospital outside the assigned scope shows no patients", () => {
    const html = render({
      ...result,
      items: [],
      total: 0,
      totalPages: 1,
      hasNextPage: false,
      hospitalFilter: { hospitalId: "99999999-9999-4999-8999-999999999999", hospitalName: null },
    });

    expect(html).toContain("ไม่พบโรงพยาบาลที่เลือก");
    expect(html).toContain('href="/app/patients/assigned?lookupType=NAME"');
    expect(html).not.toContain("relationship-1");
  });
});

function firstItem(): PatientAssignedDirectoryPage["items"][number] {
  const first = result.items[0];
  if (!first) throw new Error("Missing fixture");
  return first;
}

describe("M5-1 assigned patient rows (below lg)", () => {
  it("keeps each row one link to the Patient whose text names the Patient, Hospital, HN and status", () => {
    const host = document.createElement("div");
    host.innerHTML = render({ ...result, items: [{ ...firstItem(), classification: "DIABETES" }] });
    const links = [...host.querySelectorAll<HTMLAnchorElement>('ul[aria-label="รายชื่อผู้ป่วยที่รับผิดชอบ"] > li a')];

    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/app/patients/relationship-1"]);
    expect(links[0].querySelector("[data-assigned-patient-meta]")?.textContent).toBe("โรงพยาบาล ก · HN HN-001 · เบาหวาน");
    expect(links[0].textContent).toContain("สมชาย ผู้ป่วย");
    const unknown = document.createElement("div");
    unknown.innerHTML = render({ ...result, items: [{ ...firstItem(), hospitalNumber: null }] });
    expect(unknown.querySelector("[data-assigned-patient-meta]")?.textContent).toContain("HN ไม่ระบุ");
  });
});

describe("layout contract — M5-1 assigned patients (below lg only)", () => {
  it("shows a 64px row with a chevron and one meta line, hiding the desktop details and the header badge", () => {
    const host = document.createElement("div");
    host.innerHTML = render();
    const link = host.querySelector('ul[aria-label="รายชื่อผู้ป่วยที่รับผิดชอบ"] a') as HTMLAnchorElement;

    expect(link.className).toContain("min-h-16");
    expect(link.querySelector("[data-assigned-patient-meta]")?.classList.contains("lg:hidden")).toBe(true);
    expect(link.querySelector('span[aria-hidden="true"].lg\\:hidden svg')).not.toBeNull();
    const desktopOnly = [...link.querySelectorAll(".max-lg\\:hidden")].map((element) => element.textContent ?? "");
    expect(desktopOnly.some((text) => text.includes("เปิดผู้ป่วยเพื่อดูแลต่อ") && text.includes("สถานะผู้ป่วย"))).toBe(true);
    const badge = [...host.querySelectorAll("header span")].find((element) => element.textContent === "ผู้ป่วยที่คุณดูแล");
    expect(badge?.closest(".max-lg\\:hidden")).not.toBeNull();
  });

  it("keeps NAME and the search field available while the secondary filter is collapsed", () => {
    const host = document.createElement("div");
    host.innerHTML = render();
    const search = host.querySelector<HTMLFormElement>('form[aria-label="ค้นหาผู้ป่วย"]');
    const filters = host.querySelector<HTMLFormElement>('form[aria-label="ตัวกรองผู้ป่วยที่รับผิดชอบ"]');
    expect(search?.closest("[hidden]")).toBeNull();
    expect(search?.querySelector<HTMLInputElement>('input[type="radio"]:checked')?.value).toBe("NAME");
    expect(search?.querySelector('input[type="search"]')).not.toBeNull();
    expect(search?.querySelector('select[name="classification"]')).toBeNull();
    expect(filters?.closest("[hidden]")).not.toBeNull();
    expect(search?.closest("section")?.className).toContain("sm:max-lg:p-4");
  });
});
