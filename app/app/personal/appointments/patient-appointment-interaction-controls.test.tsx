// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { AppointmentInteractionActionState } from "@/modules/appointments/transport/action-state";
import type { PatientSelfAppointmentItem } from "@/modules/patient-self/services/patient-self-care-query-service";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }), unstable_rethrow: vi.fn() }));
vi.mock("@/modules/appointments/transport/server-actions", () => ({
  acknowledgeOwnPatientAppointmentAction: vi.fn(),
  requestOwnPatientAppointmentCancellationAction: vi.fn(),
}));
vi.mock("@/modules/appointments/transport/reschedule-request-actions", () => ({
  submitRescheduleRequestAction: vi.fn(),
  rejectRescheduleRequestAction: vi.fn(),
}));

import { PatientAppointmentActionError, PatientAppointmentInteractionControls } from "./patient-appointment-interaction-controls";

const updatedAt = new Date("2026-11-10T03:00:00.000Z");

function renderControls({
  acknowledgement = null,
  cancellationRequests = [],
  reschedule = { nonce: "44444444-4444-4444-8444-444444444444", expectedUpdatedAt: updatedAt.toISOString() },
}: {
  acknowledgement?: PatientSelfAppointmentItem["acknowledgement"];
  cancellationRequests?: PatientSelfAppointmentItem["cancellationRequests"];
  reschedule?: { nonce: string; expectedUpdatedAt: string } | null;
} = {}): Document {
  const markup = renderToStaticMarkup(
    <PatientAppointmentInteractionControls
      appointment={{ appointmentId: "22222222-2222-4222-8222-222222222222", updatedAt, acknowledgement, cancellationRequests }}
      appointmentSummary="โรงพยาบาล ก · 20 พฤศจิกายน 2569 09:30"
      cancellationRequestNonce="33333333-3333-4333-8333-333333333333"
      relationshipId="11111111-1111-4111-8111-111111111111"
      reschedule={reschedule}
    />,
  );
  return new DOMParser().parseFromString(markup, "text/html");
}

const renderAcknowledged = () => renderControls({ acknowledgement: { source: "PATIENT_SELF", acknowledgedAt: new Date("2026-11-11T02:00:00.000Z") } });
const barOf = (document: Document) => document.querySelector(".app-sticky-action-bar");
const buttonTexts = (root: Element | null | undefined) => [...(root?.querySelectorAll("button") ?? [])].map((button) => button.textContent?.trim());

describe("Patient appointment actions in the StickyActionBar (MOB-M4A)", () => {
  it("keeps the acknowledge submit inside its form within the bar, before the request buttons", () => {
    const document = renderControls();
    const bar = barOf(document);
    const submit = bar?.querySelector<HTMLButtonElement>("form button[type=submit]");

    expect(submit?.textContent).toBe("รับทราบนัดหมาย");
    expect(submit?.closest("form")?.querySelector("input[name=expectedUpdatedAt]")?.getAttribute("value")).toBe(updatedAt.toISOString());
    expect(document.querySelectorAll("form")).toHaveLength(1);
    expect(buttonTexts(bar?.querySelector("[data-sticky-action-bar-actions]"))).toEqual(["รับทราบนัดหมาย", "ขอเลื่อนนัด", "ขอยกเลิกนัด"]);
    expect(bar?.querySelector("[data-sticky-action-bar-summary]")).toBeNull();
  });

  it("shows the acknowledged status as the bar's first row, before the request buttons, without a summary", () => {
    const bar = barOf(renderAcknowledged());
    const actions = bar?.querySelector("[data-sticky-action-bar-actions]");
    const rows = [...(actions?.firstElementChild?.children ?? [])];
    const statusRow = rows.find((row) => row.querySelector("[role=status]") !== null);
    const buttons = [...(actions?.querySelectorAll("button") ?? [])];

    expect(bar?.querySelector("[data-sticky-action-bar-summary]")).toBeNull();
    expect(rows[0]).toBe(statusRow);
    expect(statusRow?.textContent).toContain("รับทราบแล้ว · ");
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(["ขอเลื่อนนัด", "ขอยกเลิกนัด"]);
    for (const button of buttons) {
      expect(statusRow?.compareDocumentPosition(button) ?? 0).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    }
    expect(bar?.querySelector("form")).toBeNull();
  });

  it("hides the request a pending cancellation or reschedule already covers", () => {
    const pendingCancellation = renderControls({
      cancellationRequests: [{ source: "PATIENT_SELF", status: "PENDING", submittedAt: updatedAt, sourceAppointmentUpdatedAt: updatedAt }],
      reschedule: null,
    });

    expect(buttonTexts(barOf(pendingCancellation))).toEqual(["รับทราบนัดหมาย"]);
  });

  it("drops the bar when an acknowledged appointment leaves nothing to request", () => {
    const document = renderControls({
      acknowledgement: { source: "PATIENT_SELF", acknowledgedAt: updatedAt },
      cancellationRequests: [{ source: "PATIENT_SELF", status: "PENDING", submittedAt: updatedAt, sourceAppointmentUpdatedAt: updatedAt }],
      reschedule: null,
    });

    expect(barOf(document)).toBeNull();
    expect(document.querySelector("[role=status]")?.textContent).toContain("รับทราบแล้ว · ");
  });

  it("keeps the heading outside the bar as the focus return target", () => {
    const document = renderControls();
    const heading = document.querySelector("h2");

    expect(heading?.textContent).toBe("สิ่งที่ทำได้");
    expect(heading?.getAttribute("tabindex")).toBe("-1");
    expect(heading?.closest("section")?.getAttribute("aria-labelledby")).toBe(heading?.id);
    expect(barOf(document)?.contains(heading ?? null)).toBe(false);
  });

  describe("layout contract — DESIGN.md PATIENT-APPT-DISTILL (MOB-M4A)", () => {
    it("joins the detail column below lg and keeps the desktop row from lg", () => {
      const document = renderControls();
      const section = document.querySelector("section[aria-labelledby]");

      expect(section?.parentElement?.className.split(" ")).toContain("max-lg:contents");
      expect(section?.className.split(" ")).toContain("max-lg:contents");
      expect(barOf(document)?.className.split(" ")).toEqual(expect.arrayContaining(["lg:flex", "lg:flex-row", "lg:flex-wrap", "lg:items-start", "lg:gap-3"]));
      expect(document.querySelector("form")?.className.split(" ")).toEqual(expect.arrayContaining(["col-span-2", "lg:contents"]));
    });

    it("spans the acknowledged status across the bar below lg and adds no box from lg", () => {
      const statusWrapper = barOf(renderAcknowledged())?.querySelector("[role=status]")?.parentElement;

      expect(statusWrapper?.className.split(" ")).toEqual(expect.arrayContaining(["col-span-2", "lg:contents"]));
    });
  });
});

describe("Patient appointment interaction errors", () => {
  it("shows the sign-in prompt for an expired session and keeps the existing forbidden copy", () => {
    const expired: AppointmentInteractionActionState = {
      status: "ERROR",
      code: "UNAUTHENTICATED",
      message: "หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบอีกครั้ง",
      loginHref: "/login?returnTo=%2Fapp%2Fpersonal%2Fappointments",
    };
    const forbidden: AppointmentInteractionActionState = {
      status: "ERROR",
      code: "FORBIDDEN",
      message: "บัญชีนี้ไม่มีสิทธิ์จัดการนัดหมายสำหรับผู้ป่วยรายนี้",
    };

    const expiredHtml = renderToStaticMarkup(<PatientAppointmentActionError state={expired} />);
    expect(expiredHtml).toContain("หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบอีกครั้ง");
    expect(expiredHtml).toContain('href="/login?returnTo=%2Fapp%2Fpersonal%2Fappointments"');

    const forbiddenHtml = renderToStaticMarkup(<PatientAppointmentActionError state={forbidden} />);
    expect(forbiddenHtml).toContain("บัญชีนี้ไม่มีสิทธิ์จัดการนัดหมายสำหรับผู้ป่วยรายนี้");
    expect(forbiddenHtml).not.toContain("เข้าสู่ระบบ DEMI");
  });
});
