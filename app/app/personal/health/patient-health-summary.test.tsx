// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PatientHealthSummary } from "./patient-health-summary";

describe("PatientHealthSummary", () => {
  it("renders a PageHeader with the health description and hospital context", () => {
    const selected = { relationshipId: "rel-1", hospitalName: "โรงพยาบาลเดมิ", hospitalPhone: null };
    const html = renderToStaticMarkup(<PatientHealthSummary hospitals={[selected]} selected={selected} summary={null} />);
    const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/u)?.[0];
    expect(header).toContain("ข้อมูลสุขภาพ");
    expect(header).not.toContain("สรุปข้อมูลสุขภาพของคุณจากโรงพยาบาลที่เลือก");
    expect(header).toContain("โรงพยาบาลเดมิ");
    expect(html).not.toContain('aria-labelledby="health-heading"');
  });
});

describe("layout contract — M4b-2 health summary (below lg only, DOM order 1→13 unchanged)", () => {
  it("styles items by breakpoint without reordering, hides the desktop-only shortcut and caps the medication list by CSS", () => {
    const date = new Date("2026-10-20T00:00:00Z");
    const selected = { relationshipId: "rel-1", hospitalName: "โรงพยาบาลเดมิ", hospitalPhone: "021234567" };
    const fact = { value: 70, date, source: "ติดตามผล" };
    const medication = (id: string) => ({ id, medicationName: `ยา ${id}`, instructionText: null, status: "ACTIVE" as const, stoppedAt: null,
      createdAt: date.toISOString(), updatedAt: date.toISOString(), schedules: [] });
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<PatientHealthSummary hospitals={[selected]} selected={selected} summary={{
      person: { givenName: "สมชาย", familyName: "ใจดี" }, dateOfBirth: null, history: null, emergencyContactName: null, emergencyContactPhone: null,
      measurements: { weight: fact, heightCm: fact, waistCircumference: null, bmi: null }, selfMeasurement: null,
      medications: { items: ["1", "2", "3", "4"].map(medication), hasMore: false },
      appointment: null, osm: { displayName: "สมศรี อสม.", contactPhone: "0812345678" }, plan: null,
      readFailures: { profile: false, health: false, measurements: false, selfMeasurement: false, medications: false, appointment: false, osm: false, plan: false },
    }} />);

    expect([...host.querySelectorAll("[data-health-item]")].map((item) => item.getAttribute("data-health-item"))).toEqual(Array.from({ length: 13 }, (_, index) => String(index + 1)));
    // No CSS `order` utility: visual order equals DOM order (WCAG 1.3.2 / 2.4.3).
    expect([...host.querySelectorAll("[class]")].some((element) => [...element.classList].some((token) => /(^|:)order-/u.test(token)))).toBe(false);
    for (const number of ["3", "4", "5", "6"]) expect(host.querySelector(`[data-health-item="${number}"]`)?.className).toContain("max-lg:rounded-panel");
    // All four medications stay in the DOM; only the fourth on is hidden below lg.
    const medications = host.querySelector('ul[aria-label="รายการยาที่กำลังติดตาม"]');
    expect(medications?.querySelectorAll(":scope > li")).toHaveLength(4);
    expect(medications?.className).toContain("max-lg:[&>li:nth-child(n+4)]:hidden");
    const measurementLinks = [...host.querySelectorAll('a[href="/app/personal/measurements"]')];
    expect(measurementLinks).toHaveLength(2);
    expect(measurementLinks[1].parentElement?.classList.contains("max-lg:hidden")).toBe(true);
    expect(host.querySelector('a[href="tel:0812345678"]')?.className).toContain("min-h-11");
    expect(host.querySelector("#health-general")?.classList.contains("max-lg:sr-only")).toBe(true);
  });

  const medicationSummary = (count: number, hasMore = false) => {
    const date = new Date("2026-10-20T00:00:00Z");
    const selected = { relationshipId: "rel-1", hospitalName: "โรงพยาบาลเดมิ", hospitalPhone: null };
    const host = document.createElement("div");
    host.innerHTML = renderToStaticMarkup(<PatientHealthSummary hospitals={[selected]} selected={selected} summary={{
      person: null, dateOfBirth: null, history: null, emergencyContactName: null, emergencyContactPhone: null,
      measurements: { weight: null, heightCm: null, waistCircumference: null, bmi: null }, selfMeasurement: null,
      medications: { items: Array.from({ length: count }, (_, index) => ({ id: String(index + 1), medicationName: `ยา ${index + 1}`, instructionText: null,
        status: "ACTIVE" as const, stoppedAt: null, createdAt: date.toISOString(), updatedAt: date.toISOString(), schedules: [] })), hasMore },
      appointment: null, osm: null, plan: null,
      readFailures: { profile: false, health: false, measurements: false, selfMeasurement: false, medications: false, appointment: false, osm: false, plan: false },
    }} />);
    const item = host.querySelector('[data-health-item="10"]');
    const link = item?.querySelector('a[href="/app/personal/medications"]');
    const textAt = (hiddenClass: string) => [...(link?.childNodes ?? [])]
      .filter((node) => !(node instanceof Element) || (!node.classList.contains(hiddenClass) && node.getAttribute("aria-hidden") !== "true"))
      .map((node) => node.textContent).join("");
    return { item, link, mobileLabel: textAt("max-lg:hidden"), desktopLabel: textAt("lg:hidden") };
  };

  it("says how many medications the three-row cap hides below lg and labels the link for all of them", () => {
    const { item, mobileLabel, desktopLabel } = medicationSummary(5);
    const remaining = [...(item?.querySelectorAll("p") ?? [])].find((element) => element.textContent === "และอีก 2 รายการ");
    expect(remaining?.classList.contains("lg:hidden")).toBe(true);
    expect(mobileLabel).toBe("ดูยาทั้งหมด");
    expect(desktopLabel).toBe("ไปที่ยา");
  });

  it("keeps one label when nothing is capped, and when the query has more pages", () => {
    const three = medicationSummary(3);
    expect(three.item?.textContent).not.toContain("และอีก");
    expect(three.mobileLabel).toBe("ไปที่ยา");
    expect(three.desktopLabel).toBe("ไปที่ยา");
    const more = medicationSummary(5, true);
    expect(more.mobileLabel).toBe("ดูยาทั้งหมด");
    expect(more.desktopLabel).toBe("ดูยาทั้งหมด");
  });
});
