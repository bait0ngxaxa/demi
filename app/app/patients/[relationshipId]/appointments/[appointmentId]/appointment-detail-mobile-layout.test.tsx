// @vitest-environment jsdom
// M5-4 (A3): the staff appointment detail is a stack screen that only gets compact Panels below lg. The forms keep
// their place and fields (appointment-controls-contract.test.tsx); nothing is moved into a sticky bar.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { PANEL_COMPACT_BELOW_LG_CLASS_NAME } from "@/components/ui/panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), unstable_rethrow: vi.fn() }));
vi.mock("@/modules/appointments/transport/server-actions", () => ({
  acceptAppointmentAssignmentAction: vi.fn(),
  acknowledgeAppointmentOnBehalfOfPatientAction: vi.fn(),
  approveAppointmentCancellationRequestAction: vi.fn(),
  cancelAppointmentAction: vi.fn(),
  completeAppointmentAction: vi.fn(),
  markAppointmentNoShowAction: vi.fn(),
  recordAppointmentCoordinationAction: vi.fn(),
  rejectAppointmentCancellationRequestAction: vi.fn(),
  requestAppointmentCancellationOnBehalfOfPatientAction: vi.fn(),
}));

import { AppointmentAssignmentControls } from "./appointment-assignment-controls";
import { AppointmentInteractionControls } from "./appointment-interaction-controls";

const ids = {
  relationship: "11111111-1111-4111-8111-111111111111",
  appointment: "22222222-2222-4222-8222-222222222222",
  nonce: "33333333-3333-4333-8333-333333333333",
};

function host(markup: string): HTMLElement {
  const element = document.createElement("div");
  element.innerHTML = markup;
  return element;
}

describe("M5-4 appointment detail (A3: compact only)", () => {
  it("keeps the acceptance form a plain form, outside any sticky action bar", () => {
    const root = host(renderToStaticMarkup(
      <AppointmentAssignmentControls acceptedAt={null} appointmentId={ids.appointment} assignedOsmDisplayName="อสม. สมศรี" canAcceptAssignment expectedUpdatedAt="2026-11-10T03:00:00.000Z" relationshipId={ids.relationship} submissionNonce={ids.nonce} />,
    ));

    expect(root.querySelectorAll("form")).toHaveLength(1);
    expect(root.querySelector(".app-sticky-action-bar")).toBeNull();
  });

  describe("layout contract — M5-4 appointment detail Panels (below lg only)", () => {
    const compact = PANEL_COMPACT_BELOW_LG_CLASS_NAME.split(" ");

    it("pads the assignment and interaction Panels 16px below lg", () => {
      const assignment = host(renderToStaticMarkup(
        <AppointmentAssignmentControls acceptedAt={null} appointmentId={ids.appointment} assignedOsmDisplayName="อสม. สมศรี" canAcceptAssignment expectedUpdatedAt="2026-11-10T03:00:00.000Z" relationshipId={ids.relationship} submissionNonce={ids.nonce} />,
      ));
      const interaction = host(renderToStaticMarkup(
        <AppointmentInteractionControls acknowledgement={null} appointmentId={ids.appointment} canManage canProxyPatientActions canRequestCancellationOnBehalf canRecordCoordination cancellationRequestNonce={ids.nonce} cancellationRequests={[]} coordinationEvents={[]} coordinationSubmissionNonce={ids.nonce} expectedUpdatedAt="2026-11-10T03:00:00.000Z" relationshipId={ids.relationship} status="SCHEDULED" />,
      ));

      for (const root of [assignment, interaction]) {
        const panel = root.firstElementChild;
        expect(panel?.tagName).toBe("SECTION");
        for (const token of compact) expect(panel?.classList.contains(token)).toBe(true);
      }
    });

    it("gives the page's own Panels (summary, ข้อมูลนัดหมาย, จัดการนัดหมาย) the compact class and keeps the lg-and-up layout", () => {
      // The page is an async server component with many services; its source is the stable contract here.
      const source = readFileSync(join(import.meta.dirname, "page.tsx"), "utf8");

      expect(source.match(/<Panel>/g)).toBeNull();
      expect(source.match(/<Panel className=\{PANEL_COMPACT_BELOW_LG_CLASS_NAME\}>/g)).toHaveLength(3);
      expect(source).toContain('className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between"');
      expect(source).toContain('className="mt-6 grid gap-4 border-y border-border py-5 sm:grid-cols-2"');
    });
  });
});
