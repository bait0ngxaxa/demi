// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PatientTodaySection } from "./patient-today-section";

const relationshipId = "44444444-4444-4444-8444-444444444444";
const appointmentHref = `/app/personal/appointments/${relationshipId}/appointment-1`;
// 3 Dec 2026, 09:30 in Bangkok.
const scheduledAt = new Date("2026-12-03T02:30:00.000Z");

function rows(markup: string): Array<{ text: string; href: string | null }> {
  const document = new DOMParser().parseFromString(markup, "text/html");
  return [...document.querySelectorAll("#personal-home-today-heading + ul > li")].map((row) => ({
    text: row.textContent ?? "",
    href: row.querySelector("a")?.getAttribute("href") ?? null,
  }));
}

describe("PatientTodaySection", () => {
  it("lists only acknowledgement and medication rows in that order with their destinations", () => {
    const markup = renderToStaticMarkup(
      <PatientTodaySection
        nextAppointment={{ href: appointmentHref, scheduledAt, needsAcknowledgement: true }}
        nextMedicationDose={{ localTime: "12:00", count: 2 }}
      />,
    );

    expect(markup).toContain("สิ่งที่ต้องทำวันนี้");
    expect(rows(markup)).toEqual([
      { text: "รับทราบนัดหมาย 3 ธ.ค. ยังไม่ได้รับทราบ", href: appointmentHref },
      { text: "ยามื้อถัดไป 12:00 2 รายการ", href: "/app/personal/medications" },
    ]);
  });

  it("leaves out rows that do not apply", () => {
    const markup = renderToStaticMarkup(
      <PatientTodaySection
        nextAppointment={{ href: appointmentHref, scheduledAt, needsAcknowledgement: false }}
        nextMedicationDose={{ localTime: "18:00", count: 1 }}
      />,
    );

    expect(rows(markup)).toEqual([{ text: "ยามื้อถัดไป 18:00 1 รายการ", href: "/app/personal/medications" }]);
  });

  it("is hidden when every source loaded and nothing applies", () => {
    expect(renderToStaticMarkup(
      <PatientTodaySection
        nextAppointment={{ href: appointmentHref, scheduledAt, needsAcknowledgement: false }}
        nextMedicationDose={null}
      />,
    )).toBe("");
  });

  it.each([
    ["appointment", { nextAppointment: "UNAVAILABLE" as const }],
    ["medication", { nextMedicationDose: "UNAVAILABLE" as const }],
  ])("keeps the loaded rows and adds one muted line when the %s source failed", (_label, failure) => {
    const markup = renderToStaticMarkup(
      <PatientTodaySection
        nextAppointment={{ href: appointmentHref, scheduledAt, needsAcknowledgement: true }}
        nextMedicationDose={{ localTime: "12:00", count: 1 }}
        {...failure}
      />,
    );
    const listed = rows(markup);

    expect(listed.at(-1)).toEqual({ text: "บางรายการยังโหลดไม่ได้", href: null });
    expect(listed.slice(0, -1).map(({ href }) => href)).toEqual([
      failure.nextAppointment ? "/app/personal/medications" : appointmentHref,
    ]);
  });

  it("still says so when the only rows that could apply failed", () => {
    const markup = renderToStaticMarkup(
      <PatientTodaySection nextAppointment="UNAVAILABLE" nextMedicationDose="UNAVAILABLE" />,
    );

    expect(rows(markup)).toEqual([{ text: "บางรายการยังโหลดไม่ได้", href: null }]);
  });
});
