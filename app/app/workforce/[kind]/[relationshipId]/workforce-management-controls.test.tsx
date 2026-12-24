import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import type { WorkforceDetail } from "@/modules/workforce/services/workforce-service";

vi.mock("../../workforce-password-reset-control", () => ({ WorkforcePasswordResetControl: () => null }));
vi.mock("./osm-relationship-controls", () => ({ OsmRelationshipControls: () => null }));
vi.mock("./staff-membership-controls", () => ({ StaffMembershipControls: () => null }));
vi.mock("./workforce-release-control", () => ({ WorkforceReleaseControl: () => null }));
vi.mock("./workforce-activation-control", () => ({ WorkforceActivationControl: () => "NEW_LINK_CONTROL" }));

import { WorkforceManagementControls } from "./workforce-management-controls";

const detail: WorkforceDetail = {
  contactPhone: null, relationshipId: "relationship", userId: "user", kind: "osm",
  hospital: { id: "hospital", hospitalCode: "H-1", name: "โรงพยาบาลหนึ่ง", status: "ACTIVE" },
  displayName: "สมชาย", membershipType: null, profession: null, relationshipStatus: "PROVISIONED", accountStatus: "PROVISIONED",
  activationRequired: true, activationInProgress: false, activationReconciliationRequired: false, activationLinkUsable: false,
  activationExpiresAt: null, activationMode: null, currentAssignmentCount: 0, lifecycleBlockReason: null,
  relationshipUpdatedAt: new Date("2026-12-24T03:00:00.000Z"), ownerGovernance: { canPromote: false, canDemote: false },
  reportExportGrant: null, viewerScope: "OWNER", actions: { updateProfession: false, suspend: false, restore: false, resetPassword: false },
};
const STUCK = "ต้องให้ผู้ดูแลระบบ DEMI ตรวจสอบ";
const render = (state: Partial<WorkforceDetail>): string => renderToStaticMarkup(<WorkforceManagementControls detail={{ ...detail, ...state }} />);

describe("first activation state on the workforce detail", () => {
  it("offers a new link only when no first activation is running or stuck", () => {
    expect(render({})).toContain("NEW_LINK_CONTROL");
    const running = render({ activationInProgress: true });
    expect(running).toContain("กำลังเปิดใช้งานบัญชี");
    expect(running).not.toContain(STUCK);
    expect(running).not.toContain("NEW_LINK_CONTROL");
    const stuck = render({ activationReconciliationRequired: true });
    expect(stuck).toContain(STUCK);
    expect(stuck).not.toContain("กำลังเปิดใช้งานบัญชี");
    expect(stuck).not.toContain("NEW_LINK_CONTROL");
  });
});
