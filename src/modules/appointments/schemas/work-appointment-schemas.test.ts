import { describe, expect, it } from "vitest";

import { workAppointmentFiltersSchema, workAppointmentQuerySchema } from "./work-appointment-schemas";

const hospitalId = "11111111-1111-4111-8111-111111111111";

describe("work appointment query schema: unassigned filter", () => {
  it("accepts unassigned=true on the query and the filters, alone or with unassignedOsm", () => {
    expect(workAppointmentQuerySchema.parse({ hospitalId, tab: "UPCOMING", unassigned: "true" }))
      .toEqual({ hospitalId, tab: "UPCOMING", unassigned: "true" });
    expect(workAppointmentQuerySchema.parse({ hospitalId, tab: "UPCOMING", unassigned: "true", unassignedOsm: "true" }))
      .toMatchObject({ unassigned: "true", unassignedOsm: "true" });
    expect(workAppointmentFiltersSchema.parse({ unassigned: "true" })).toEqual({ unassigned: "true" });
  });

  it("leaves the filter absent when it is not sent", () => {
    expect(workAppointmentQuerySchema.parse({ hospitalId }).unassigned).toBeUndefined();
  });

  it.each(["false", "1", "", "TRUE"])("rejects unassigned=%j", (value) => {
    expect(workAppointmentQuerySchema.safeParse({ hospitalId, unassigned: value }).success).toBe(false);
    expect(workAppointmentFiltersSchema.safeParse({ unassigned: value }).success).toBe(false);
  });
});

describe("work appointment query schema: request-kind filter (APPT-REQ-TYPE)", () => {
  it.each(["RESCHEDULE", "CANCELLATION"] as const)("keeps requestType=%s on the pending-request tab", (requestType) => {
    expect(workAppointmentQuerySchema.parse({ hospitalId, tab: "PENDING_REQUESTS", requestType }))
      .toEqual({ hospitalId, tab: "PENDING_REQUESTS", requestType });
  });

  it.each(["UPCOMING", "HISTORY", "AWAITING_MY_ACCEPTANCE"] as const)("drops it on the %s tab", (tab) => {
    expect(workAppointmentQuerySchema.parse({ hospitalId, tab, requestType: "CANCELLATION" })).toEqual({ hospitalId, tab });
  });

  it.each(["BOTH", "", "reschedule"])("ignores the invalid value %j instead of failing the query", (requestType) => {
    expect(workAppointmentQuerySchema.parse({ hospitalId, tab: "PENDING_REQUESTS", requestType }))
      .toEqual({ hospitalId, tab: "PENDING_REQUESTS" });
  });
});

describe("work appointment query schema: นัดที่ฉันต้องไป", () => {
  it("keeps assignedToMe=1 and ignores any other value instead of failing the query", () => {
    expect(workAppointmentQuerySchema.parse({ hospitalId, assignedToMe: "1" })).toEqual({ hospitalId, tab: "UPCOMING", assignedToMe: "1" });
    for (const assignedToMe of ["true", "0", ""]) {
      expect(workAppointmentQuerySchema.parse({ hospitalId, assignedToMe })).toEqual({ hospitalId, tab: "UPCOMING" });
    }
  });
});
