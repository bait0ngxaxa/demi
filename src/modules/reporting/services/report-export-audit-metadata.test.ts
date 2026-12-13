import { beforeEach, describe, expect, it, vi } from "vitest";

const recordAuditEvent = vi.hoisted(() => vi.fn());
vi.mock("@/modules/audit/services/audit-service", () => ({ recordAuditEvent }));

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
      nationalIdCount: 3,
    });

    const [event] = recordAuditEvent.mock.calls[0] as [{ action: string; metadata: Record<string, unknown> }];
    expect(event.action).toBe("global_reporting.export.prepared");
    expect(event.metadata).toEqual({
      capability: GLOBAL_REPORTING_CAPABILITIES.export,
      outcome: "prepared",
      includesNationalId: true,
      nationalIdCount: 3,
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
      nationalIdCount: 3,
    });
    await recordGlobalReportingAudit({
      actorUserId,
      capability: GLOBAL_REPORTING_CAPABILITIES.hospitalRead,
      hospitalId,
      outcome: "read",
      nationalIdCount: 3,
    });

    for (const [event] of recordAuditEvent.mock.calls as [{ metadata: Record<string, unknown> }][]) {
      expect(event.metadata).not.toHaveProperty("includesNationalId");
      expect(event.metadata).not.toHaveProperty("nationalIdCount");
    }
  });
});
