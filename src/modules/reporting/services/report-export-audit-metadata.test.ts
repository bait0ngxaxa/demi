import { beforeEach, describe, expect, it, vi } from "vitest";

const recordAuditEvent = vi.hoisted(() => vi.fn());
vi.mock("@/modules/audit/services/audit-service", () => ({ recordAuditEvent }));

import { auditEventInputSchema } from "@/modules/audit/schemas/audit-schemas";

import { GLOBAL_REPORTING_CAPABILITIES } from "../policies/global-reporting-policy";
import { recordGlobalReportingAudit } from "./global-reporting-access-service";

const actorUserId = "11111111-1111-4111-8111-111111111111";
const hospitalId = "22222222-2222-4222-8222-222222222222";

describe("report export audit metadata (ADR-0037 NID-D7)", () => {
  beforeEach(() => recordAuditEvent.mockReset().mockResolvedValue(undefined));

  it("records that a prepared ADMIN export carries national IDs, as a count only", async () => {
    await recordGlobalReportingAudit({
      actorUserId,
      capability: GLOBAL_REPORTING_CAPABILITIES.export,
      hospitalId,
      outcome: "prepared",
      identityNumberCount: 3,
    });

    const [event] = recordAuditEvent.mock.calls[0] as [{ action: string; metadata: Record<string, unknown> }];
    // The real audit write refuses sensitive-looking keys (national.?id, …); the event must pass it.
    expect(auditEventInputSchema.safeParse(event).success).toBe(true);
    expect(event.action).toBe("global_reporting.export.prepared");
    expect(event.metadata).toEqual({
      capability: GLOBAL_REPORTING_CAPABILITIES.export,
      outcome: "prepared",
      includesIdentityNumber: true,
      identityNumberCount: 3,
    });
    for (const value of Object.values(event.metadata)) {
      expect(typeof value === "string" && /\d{13}/u.test(value)).toBe(false);
    }
  });

  it("adds nothing to a denied export or a read", async () => {
    await recordGlobalReportingAudit({
      actorUserId,
      capability: GLOBAL_REPORTING_CAPABILITIES.export,
      outcome: "denied",
      reason: "NOT_AUTHORIZED",
      identityNumberCount: 3,
    });
    await recordGlobalReportingAudit({
      actorUserId,
      capability: GLOBAL_REPORTING_CAPABILITIES.hospitalRead,
      hospitalId,
      outcome: "read",
      identityNumberCount: 3,
    });

    for (const [event] of recordAuditEvent.mock.calls as [{ metadata: Record<string, unknown> }][]) {
      expect(event.metadata).not.toHaveProperty("includesIdentityNumber");
      expect(event.metadata).not.toHaveProperty("identityNumberCount");
    }
  });
});
