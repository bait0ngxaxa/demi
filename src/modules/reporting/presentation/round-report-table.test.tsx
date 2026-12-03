// @vitest-environment jsdom

import { expect, it } from "vitest";

import { withOverflowingScrollRegions } from "../../../../tests/support/mock-scroll-region-layout";
import { RoundReportTable } from "./round-report-table";

it("labels the overflowing round report table as a keyboard-reachable region", () => {
  withOverflowingScrollRegions(<RoundReportTable fixedColumns rounds={[]} extraRoundsCompleted={0} />, (host) => {
    const region = host.querySelector('[role="region"][aria-label="ตารางผลการจัดบริการรายครั้ง"]');
    expect(region?.getAttribute("tabindex")).toBe("0");
    expect(region?.querySelector("table")).not.toBeNull();
  });
});
