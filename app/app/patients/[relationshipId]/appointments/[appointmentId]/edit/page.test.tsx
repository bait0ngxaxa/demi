import type { ReactElement } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { ForbiddenError, NotFoundError } from "@/shared/errors/application-error";

const mocks = vi.hoisted(() => ({ context: vi.fn(), history: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: vi.fn() }));
vi.mock("next/navigation", () => ({
  notFound: () => { throw new Error("NOT_FOUND"); },
  redirect: (href: string) => { throw new Error(`REDIRECT ${href}`); },
}));
vi.mock("@/modules/auth/services/request-application-actor", () => ({ getRequestApplicationActor: vi.fn(async () => ({})) }));
vi.mock("@/modules/appointments/services/appointment-query-service", () => ({ getAppointmentRescheduleContext: mocks.context }));
vi.mock("@/modules/appointments/services/appointment-reschedule-history-service", () => ({ getAppointmentRescheduleHistory: mocks.history }));
vi.mock("../../new/appointment-form", () => ({ AppointmentForm: () => null }));

import RescheduleAppointmentPage from "./page";

const updatedAt = new Date("2026-12-30T03:00:00Z");
const detail = "/app/patients/relationship/appointments/appointment";
const request = (id: string, status: string, sourceAppointmentUpdatedAt = updatedAt) => ({
  id, status, sourceAppointmentUpdatedAt, preferredDatetimes: [new Date("2027-01-08T03:00:00Z")], reason: "ติดธุระ",
});

function open(requestId?: string): Promise<ReactElement<{ rescheduleRequestId?: string }>> {
  return RescheduleAppointmentPage({
    params: Promise.resolve({ relationshipId: "relationship", appointmentId: "appointment" }),
    searchParams: Promise.resolve({ requestId }),
  }) as Promise<ReactElement<{ rescheduleRequestId?: string }>>;
}

beforeEach(() => {
  vi.resetAllMocks();
  mocks.context.mockResolvedValue({ appointment: { appointmentId: "appointment", status: "SCHEDULED", scheduledAt: updatedAt, updatedAt } });
  mocks.history.mockResolvedValue({ canReview: true, requests: [
    request("pending", "PENDING"),
    request("approved", "APPROVED"),
    request("rejected", "REJECTED"),
    request("stale", "PENDING", new Date("2026-12-29T03:00:00Z")),
  ] });
});

describe("rescheduling for a request", () => {
  it("opens the form while the request is pending", async () => {
    expect((await open("pending")).props.rescheduleRequestId).toBe("pending");
  });

  it.each(["approved", "rejected"])("opens the appointment when the request is %s", async (id) => {
    await expect(open(id)).rejects.toThrow(`REDIRECT ${detail}`);
  });

  it("does not find a request of another appointment, or one made for an older time", async () => {
    await expect(open("foreign")).rejects.toThrow("NOT_FOUND");
    await expect(open("stale")).rejects.toThrow("NOT_FOUND");
  });

  it("refuses a person without permission before it looks at the request", async () => {
    mocks.history.mockResolvedValue({ canReview: false, requests: [request("approved", "APPROVED")] });
    for (const id of ["approved", "foreign"]) await expect(open(id)).rejects.toThrow(/^REDIRECT \/app$/u);
    mocks.context.mockRejectedValue(new ForbiddenError());
    await expect(open("approved")).rejects.toThrow(/^REDIRECT \/app$/u);
    mocks.context.mockRejectedValue(new NotFoundError());
    await expect(open("approved")).rejects.toThrow("NOT_FOUND");
  });
});
