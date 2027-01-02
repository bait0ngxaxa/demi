import { ConflictError } from "@/shared/errors/application-error";
import { WORKFORCE_COMPATIBILITY_UNAVAILABLE_MESSAGE, WorkforceRelationshipConflictError } from "@/modules/identity/services/workforce-relationship-compatibility";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  issueChildOwnerLink: vi.fn(),
  attach: vi.fn(),
  end: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/modules/auth/services/application-access-service", () => ({
  getProtectedApplicationActor: mocks.actor,
}));
vi.mock("../services/child-facility-service", () => ({
  acceptChildOwnerInvitation: vi.fn(),
  cancelPendingChildFacility: vi.fn(),
  changeChildOwnerInvitee: vi.fn(),
  createChildFacility: vi.fn(),
  declineChildOwnerInvitation: vi.fn(),
  inviteReplacementChildOwner: vi.fn(),
  issueChildOwnerLink: mocks.issueChildOwnerLink,
  renameChildFacility: vi.fn(),
  revokeChildOwnerLink: vi.fn(),
}));

vi.mock("../services/hospital-service-area-service", () => ({
  attachHospitalServiceArea: mocks.attach,
  endHospitalServiceArea: mocks.end,
}));

import { MALFORMED_FORM_MESSAGE } from "@/shared/forms/field-errors";

import {
  changeChildOwnerInviteeAction, createChildFacilityAction, inviteReplacementChildOwnerAction,
} from "./server-actions";
import { changeChildOwnerInvitee, createChildFacility, inviteReplacementChildOwner } from "../services/child-facility-service";
import { attachServiceAreaAction, endServiceAreaAction, issueChildOwnerLinkAction, renameChildFacilityAction } from "./server-actions";

describe("a refused Child OWNER invitee", () => {
  const parentHospitalId = "11111111-1111-4111-8111-111111111111";
  const form = (change: Record<string, string>): FormData => {
    const data = new FormData();
    for (const [name, value] of Object.entries({
      parentHospitalId, childHospitalId: parentHospitalId, submissionNonce: parentHospitalId, mode: "REMOTE",
      name: "รพ.สต.", nationalId: "1101700203450", givenName: "ก", familyName: "ข", ...change,
    })) data.set(name, value);
    return data;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("DEMI_ALLOW_TEST_NATIONAL_IDS", "false");
  });

  it.each([
    ["create", createChildFacilityAction, createChildFacility],
    ["change", changeChildOwnerInviteeAction, changeChildOwnerInvitee],
    ["replace", inviteReplacementChildOwnerAction, inviteReplacementChildOwner],
  ] as const)("names each wrong field before the service runs: %s", async (_name, action, service) => {
    await expect(action({ status: "IDLE" }, form({ nationalId: "1101700203451", familyName: " " }))).resolves.toMatchObject({
      status: "ERROR",
      code: "INVALID_INPUT",
      fieldErrors: { nationalId: "เลขบัตรประชาชนไม่ถูกต้อง กรุณาตรวจทานทีละหลัก", familyName: "กรุณากรอกนามสกุล" },
    });
    expect(service).not.toHaveBeenCalled();
  });

  it("names the facility name, and blames the system for a broken hidden field without logging a value", async () => {
    await expect(createChildFacilityAction({ status: "IDLE" }, form({ name: "ก".repeat(201) }))).resolves.toMatchObject({
      fieldErrors: { name: "ชื่อหน่วยบริการต้องไม่เกิน 200 ตัวอักษร" },
    });
    const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(createChildFacilityAction({ status: "IDLE" }, form({ parentHospitalId: "ความลับ" })))
      .resolves.toEqual({ status: "ERROR", code: "INVALID_INPUT", message: MALFORMED_FORM_MESSAGE });
    expect(logged).toHaveBeenCalledOnce();
    expect(JSON.stringify(logged.mock.calls)).not.toMatch(/ความลับ|1101700203450/u);
    logged.mockRestore();
  });
});

describe("Child OWNER invitation activation URL", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example");
    mocks.actor.mockResolvedValue({ userId: "parent-owner" });
    mocks.issueChildOwnerLink.mockResolvedValue({
      status: "ACTIVATION_LINK",
      activationToken: "child-owner-token",
      activationExpiresAt: new Date("2026-10-23T00:00:00.000Z"),
      activationMode: "REMOTE",
    });
  });

  it("returns a canonical server-built URL with the token in the fragment", async () => {
    const formData = new FormData();
    formData.set("parentHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("childHospitalId", "22222222-2222-4222-8222-222222222222");
    formData.set("mode", "REMOTE");

    const result = await issueChildOwnerLinkAction({ status: "IDLE" }, formData);

    expect(result).toMatchObject({
      status: "SUCCESS",
      invitation: {
        kind: "ACTIVATION_LINK",
        activationToken: "child-owner-token",
        activationUrl: "https://demi.example/activate/workforce#child-owner-token",
      },
    });
  });

  it("returns the configured-origin error without issuing when the public origin is missing", async () => {
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "");
    const formData = new FormData();
    formData.set("parentHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("childHospitalId", "22222222-2222-4222-8222-222222222222");
    formData.set("mode", "REMOTE");

    const result = await issueChildOwnerLinkAction({ status: "IDLE" }, formData);

    expect(result).toMatchObject({
      status: "ERROR",
      code: "UNAVAILABLE",
      message: "ยังสร้างลิงก์เปิดใช้งานไม่ได้ กรุณาลองใหม่ภายหลัง",
    });
    expect(mocks.issueChildOwnerLink).not.toHaveBeenCalled();
  });
});

describe("network report cache invalidation", () => {
  it.each([attachServiceAreaAction, endServiceAreaAction, renameChildFacilityAction])("refreshes reporting instead of the retired areas destination", async (action) => {
    vi.clearAllMocks();
    mocks.actor.mockResolvedValue({ userId: "parent-owner" });
    const result = await action({ status: "IDLE" }, new FormData());
    expect(result.status).toBe("SUCCESS");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/app/hospitals/reporting", "page");
    expect(mocks.revalidatePath).not.toHaveBeenCalledWith("/app/hospitals/areas", "page");
  });

  it("keeps Child OWNER feedback generic even for a category-specific domain error", async () => {
    vi.clearAllMocks();
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example");
    mocks.actor.mockResolvedValue({ userId: "parent-owner" });
    const error = new WorkforceRelationshipConflictError("HOSPITAL");
    mocks.issueChildOwnerLink.mockRejectedValue(error);
    const formData = new FormData();
    formData.set("parentHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("childHospitalId", "22222222-2222-4222-8222-222222222222");
    formData.set("mode", "REMOTE");
    const result = await issueChildOwnerLinkAction({ status: "IDLE" }, formData);
    expect(result).toMatchObject({ status: "ERROR", code: "CONFLICT" });
    expect(JSON.stringify(result)).not.toMatch(/อสม\.|บุคลากรโรงพยาบาล/u);
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it("keeps Child OWNER cross-Hospital conflicts generic", async () => {
    vi.clearAllMocks();
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example");
    mocks.actor.mockResolvedValue({ userId: "parent-owner" });
    mocks.issueChildOwnerLink.mockRejectedValue(new ConflictError(WORKFORCE_COMPATIBILITY_UNAVAILABLE_MESSAGE));
    const formData = new FormData();
    formData.set("parentHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("childHospitalId", "22222222-2222-4222-8222-222222222222");
    formData.set("mode", "REMOTE");
    const result = await issueChildOwnerLinkAction({ status: "IDLE" }, formData);
    expect(result).toMatchObject({ status: "ERROR", code: "CONFLICT" });
    expect(JSON.stringify(result)).not.toMatch(/อสม\.|บุคลากรโรงพยาบาล/u);
  });

});
