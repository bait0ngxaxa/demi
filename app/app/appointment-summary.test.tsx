// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AppointmentListRow } from "./appointment-summary";

const scheduledAt = new Date("2026-11-30T17:30:00.000Z"); // 1 Dec 00:30 in Bangkok

function row(leadingDate?: boolean): HTMLElement {
  const host = document.createElement("ul");
  host.innerHTML = renderToStaticMarkup(
    <AppointmentListRow
      href="/app/appointments/a"
      leadingDate={leadingDate}
      place="คลินิก"
      scheduledAt={scheduledAt}
      service="ติดตาม"
      status="SCHEDULED"
    />,
  );
  return host;
}

describe("AppointmentListRow date tile", () => {
  it("renders no tile unless a caller opts in", () => {
    expect(row().querySelector("[data-appointment-date-tile]")).toBeNull();
  });

  it("shows the Bangkok day and short month, hidden from assistive technology, beside the full time", () => {
    const host = row(true);
    const tile = host.querySelector("[data-appointment-date-tile]");
    expect(tile?.getAttribute("aria-hidden")).toBe("true");
    expect(tile?.textContent).toBe("1ธ.ค.");
    expect(host.querySelector("a time")?.getAttribute("datetime")).toBe(scheduledAt.toISOString());
  });
});
