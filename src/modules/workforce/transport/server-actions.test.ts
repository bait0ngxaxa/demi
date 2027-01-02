import { MembershipStatus, MembershipType, UserStatus } from "@prisma/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { legalAcceptanceFixture, setLegalAcceptanceFields } from "../../../../tests/support/legal-fixtures";

import { getProtectedApplicationActor } from "@/modules/auth/services/application-access-service";
import { signOutCurrentSession } from "@/modules/auth/services/authentication-service";
import { WorkforceRelationshipConflictError, WORKFORCE_COMPATIBILITY_UNAVAILABLE_MESSAGE } from "@/modules/identity/services/workforce-relationship-compatibility";
import { ForbiddenError, ConflictError, InfrastructureError } from "@/shared/errors/application-error";

import { WorkforceAlreadyInHospitalError } from "../domain/workforce-already-in-hospital-error";
import {
  completeWorkforceActivation,
  completeWorkforcePasswordReset,
  demoteHospitalOwner,
  findExistingWorkforcePerson,
  issueWorkforcePasswordReset,
  previewWorkforceActivation,
  promoteHospitalOwner,
  provisionHospitalMember,
  provisionOsm,
  provisionWorkforceBulk,
  regenerateWorkforceActivation,
  restoreHospitalMembership,
  restoreOsmRelationship,
  revokeIssuedWorkforceActivation,
  suspendHospitalMembership,
  suspendOsmRelationship,
  updateHospitalMembershipProfession,
  updateWorkforceContactPhone,
  WorkforceBulkDuplicateError,
} from "../services/workforce-service";
import {
  initialWorkforceCompletionActionState,
  initialWorkforceActivationActionState,
  initialWorkforceMembershipMutationActionState,
  initialWorkforceOwnerGovernanceMutationActionState,
  initialWorkforceProvisionActionState,
} from "./action-state";
import {
  checkExistingWorkforcePersonAction,
  completeWorkforceActivationAction,
  demoteHospitalOwnerAction,
  issueWorkforcePasswordResetAction,
  previewWorkforceActivationAction,
  provisionHospitalMemberAction,
  provisionOsmAction,
  provisionWorkforceBulkAction,
  regenerateWorkforceActivationAction,
  startAssistedWorkforceActivationAction,
  promoteHospitalOwnerAction,
  restoreHospitalMembershipAction,
  restoreOsmRelationshipAction,
  suspendHospitalMembershipAction,
  suspendOsmRelationshipAction,
  updateHospitalMembershipProfessionAction,
  updateWorkforceContactPhoneAction,
} from "./server-actions";

const mockedRevalidatePath = vi.hoisted(() => vi.fn());

vi.mock("next/cache", () => ({ revalidatePath: mockedRevalidatePath }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": "Mozilla/5.0" }) }));
vi.mock("@/modules/auth/services/application-access-service", () => ({
  getProtectedApplicationActor: vi.fn(),
}));
vi.mock("@/modules/auth/services/authentication-service", () => ({
  signOutCurrentSession: vi.fn(),
}));
vi.mock("../services/workforce-service", () => ({
  completeWorkforceActivation: vi.fn(),
  completeWorkforcePasswordReset: vi.fn(),
  demoteHospitalOwner: vi.fn(),
  findExistingWorkforcePerson: vi.fn(),
  issueWorkforcePasswordReset: vi.fn(),
  previewWorkforceActivation: vi.fn(),
  promoteHospitalOwner: vi.fn(),
  provisionHospitalMember: vi.fn(),
  provisionOsm: vi.fn(),
  provisionWorkforceBulk: vi.fn(),
  regenerateWorkforceActivation: vi.fn(),
  revokeIssuedWorkforceActivation: vi.fn(),
  WorkforceBulkDuplicateError: class extends Error {
    constructor(readonly rowNumbers: number[]) {
      super("duplicate");
    }
  },
  restoreHospitalMembership: vi.fn(),
  restoreOsmRelationship: vi.fn(),
  suspendHospitalMembership: vi.fn(),
  suspendOsmRelationship: vi.fn(),
  updateHospitalMembershipProfession: vi.fn(),
  updateWorkforceContactPhone: vi.fn(),
}));

const mockedGetProtectedApplicationActor = vi.mocked(getProtectedApplicationActor);
const mockedSignOutCurrentSession = vi.mocked(signOutCurrentSession);
const mockedCompleteWorkforceActivation = vi.mocked(completeWorkforceActivation);
const mockedCompleteWorkforcePasswordReset = vi.mocked(completeWorkforcePasswordReset);
const mockedIssueWorkforcePasswordReset = vi.mocked(issueWorkforcePasswordReset);
const mockedPreviewWorkforceActivation = vi.mocked(previewWorkforceActivation);
const mockedProvisionWorkforceBulk = vi.mocked(provisionWorkforceBulk);
const mockedRegenerateWorkforceActivation = vi.mocked(regenerateWorkforceActivation);
const mockedRevokeIssuedWorkforceActivation = vi.mocked(revokeIssuedWorkforceActivation);
const mockedDemoteHospitalOwner = vi.mocked(demoteHospitalOwner);
const mockedPromoteHospitalOwner = vi.mocked(promoteHospitalOwner);
const mockedProvisionHospitalMember = vi.mocked(provisionHospitalMember);
const mockedRestoreHospitalMembership = vi.mocked(restoreHospitalMembership);
const mockedRestoreOsmRelationship = vi.mocked(restoreOsmRelationship);
const mockedSuspendHospitalMembership = vi.mocked(suspendHospitalMembership);
const mockedSuspendOsmRelationship = vi.mocked(suspendOsmRelationship);
const mockedUpdateHospitalMembershipProfession = vi.mocked(updateHospitalMembershipProfession);

function createStaffFormData(): FormData {
  const formData = new FormData();
  formData.set("nationalId", "1000000000009");
  formData.set("givenName", "สมชาย");
  formData.set("contactPhone", "081-234-5678");
  formData.set("familyName", "บุคลากร");
  formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
  formData.set("profession", "NURSE");
  formData.set("role", "ADMIN");
  formData.set("status", "ACTIVE");
  formData.set("scope", "GLOBAL");
  return formData;
}

function createOwnerGovernanceFormData(): FormData {
  const formData = new FormData();
  formData.set("relationshipId", "22222222-2222-4222-8222-222222222222");
  formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
  formData.set("expectedUpdatedAt", "2026-08-18T05:00:00.000Z");
  formData.set("role", "ADMIN");
  formData.set("membershipType", MembershipType.OWNER);
  formData.set("admin", "true");
  formData.set("status", MembershipStatus.SUSPENDED);
  return formData;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("workforce Server Actions", () => {
  it("rejects malformed staff transport input before resolving the actor", async () => {
    const result = await provisionHospitalMemberAction(
      initialWorkforceProvisionActionState,
      new FormData(),
    );

    expect(result).toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    expect(mockedGetProtectedApplicationActor).not.toHaveBeenCalled();
    expect(mockedProvisionHospitalMember).not.toHaveBeenCalled();
  });

  it("does not forward client role/status/scope as trusted workforce input", async () => {
    mockedGetProtectedApplicationActor.mockResolvedValue({
      userId: "owner-1",
      personId: "person-1",
      roles: [],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    });
    mockedProvisionHospitalMember.mockResolvedValue({
      kind: "HOSPITAL_MEMBER",
      userId: "user-1",
      personId: "person-1",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      relationshipId: "22222222-2222-4222-8222-222222222222",
      accountStatus: UserStatus.PROVISIONED,
      relationshipStatus: MembershipStatus.PROVISIONED,
      activationRequired: true,
      activationToken: "one-time-token",
      activationExpiresAt: new Date("2026-08-14T12:00:00.000Z"),
      activationMode: "REMOTE",
      reusedExistingUser: false,
      idempotent: false,
    });

    const result = await provisionHospitalMemberAction(
      initialWorkforceProvisionActionState,
      createStaffFormData(),
    );

    expect(mockedProvisionHospitalMember).toHaveBeenCalledWith(
      expect.anything(),
      {
        nationalId: "1000000000009",
        givenName: "สมชาย",
        contactPhone: "0812345678",
        familyName: "บุคลากร",
        targetHospitalId: "11111111-1111-4111-8111-111111111111",
        profession: "NURSE",
      },
    );
    expect(result).toMatchObject({
      status: "SUCCESS",
      result: {
        activationToken: "one-time-token",
        activationUrl: "https://demi.example/activate/workforce#one-time-token",
        accountStatus: UserStatus.PROVISIONED,
      },
    });
    expect(JSON.stringify(result)).not.toContain("ADMIN");
    expect(JSON.stringify(result)).not.toContain("GLOBAL");
  });

  it("fails closed with the configured-origin error before issuing an initial link", async () => {
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "");
    mockedGetProtectedApplicationActor.mockResolvedValue({ userId: "owner-1" } as never);
    mockedProvisionHospitalMember.mockResolvedValue({
      kind: "HOSPITAL_MEMBER",
      userId: "user-1",
      personId: "person-1",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      relationshipId: "22222222-2222-4222-8222-222222222222",
      accountStatus: UserStatus.PROVISIONED,
      relationshipStatus: MembershipStatus.PROVISIONED,
      activationRequired: true,
      activationToken: "one-time-token",
      activationExpiresAt: new Date("2026-08-14T12:00:00.000Z"),
      activationMode: "REMOTE",
      reusedExistingUser: false,
      idempotent: false,
    });

    const result = await provisionHospitalMemberAction(initialWorkforceProvisionActionState, createStaffFormData());

    expect(result).toMatchObject({
      status: "ERROR",
      code: "CONFIGURATION",
      message: "ไม่สามารถสร้างลิงก์เปิดใช้งานได้ในขณะนี้ กรุณาติดต่อผู้ดูแลระบบ DEMI",
    });
    expect(mockedProvisionHospitalMember).not.toHaveBeenCalled();
  });

  it("can provision a relationship without issuing activation for the separate delivery step", async () => {
    const actor = { userId: "owner-1" } as never;
    mockedGetProtectedApplicationActor.mockResolvedValue(actor);
    mockedProvisionHospitalMember.mockResolvedValue({
      kind: "HOSPITAL_MEMBER",
      userId: "user-1",
      personId: "person-1",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      relationshipId: "22222222-2222-4222-8222-222222222222",
      accountStatus: UserStatus.PROVISIONED,
      relationshipStatus: MembershipStatus.PROVISIONED,
      activationRequired: true,
      activationToken: null,
      activationExpiresAt: null,
      activationMode: null,
      reusedExistingUser: false,
      idempotent: false,
    });
    const formData = createStaffFormData();
    formData.set("deferActivation", "true");

    const result = await provisionHospitalMemberAction(initialWorkforceProvisionActionState, formData);

    expect(mockedProvisionHospitalMember).toHaveBeenCalledWith(actor, {
      nationalId: "1000000000009",
      givenName: "สมชาย",
        contactPhone: "0812345678",
      familyName: "บุคลากร",
      targetHospitalId: "11111111-1111-4111-8111-111111111111",
      profession: "NURSE",
    }, undefined, { issueInitialActivation: false });
    expect(result).toMatchObject({ status: "SUCCESS", result: { activationToken: null, activationUrl: null } });
  });

  it("returns confirmed activation success after the service completes", async () => {
    mockedCompleteWorkforceActivation.mockResolvedValue({ userId: "user-1" });
    const formData = setLegalAcceptanceFields(new FormData());
    formData.set("nationalId", "1000000000009");
    formData.set("password", "target-owned-workforce-password");
    formData.set("passwordConfirmation", "target-owned-workforce-password");

    const result = await completeWorkforceActivationAction(
      "one-time-token",
      "ACTIVATION",
      initialWorkforceCompletionActionState,
      formData,
    );

    expect(mockedCompleteWorkforceActivation).toHaveBeenCalledWith("one-time-token", {
      nationalId: "1000000000009",
      password: "target-owned-workforce-password",
      passwordConfirmation: "target-owned-workforce-password",
      acceptLegal: legalAcceptanceFixture,
      channel: "WEB",
    });
    expect(mockedCompleteWorkforcePasswordReset).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "SUCCESS" });
    expect(mockedSignOutCurrentSession).not.toHaveBeenCalled();
  });

  it("requires the Terms + Privacy checkbox for an activation (LG-D4)", async () => {
    const formData = new FormData();
    formData.set("nationalId", "1000000000009");
    formData.set("password", "target-owned-workforce-password");
    formData.set("passwordConfirmation", "target-owned-workforce-password");

    const result = await completeWorkforceActivationAction("one-time-token", "ACTIVATION", initialWorkforceCompletionActionState, formData);

    expect(result).toMatchObject({ status: "ERROR", code: "INVALID_INPUT", fieldErrors: { acceptLegal: expect.stringContaining("ยอมรับ") } });
    expect(mockedCompleteWorkforceActivation).not.toHaveBeenCalled();
  });

  it("returns RESET success only after the reset service completes", async () => {
    mockedCompleteWorkforcePasswordReset.mockResolvedValue({ userId: "user-1" });
    const formData = setLegalAcceptanceFields(new FormData());
    formData.set("nationalId", "1000000000009");
    formData.set("password", "target-owned-workforce-password");
    formData.set("passwordConfirmation", "target-owned-workforce-password");

    const result = await completeWorkforceActivationAction(
      "one-time-token",
      "RESET",
      initialWorkforceCompletionActionState,
      formData,
    );

    expect(mockedCompleteWorkforcePasswordReset).toHaveBeenCalledTimes(1);
    expect(mockedCompleteWorkforceActivation).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "SUCCESS" });
  });

  it("keeps child-owner onboarding on the activation completion service", async () => {
    mockedCompleteWorkforceActivation.mockResolvedValue({ userId: "user-1" });
    const formData = setLegalAcceptanceFields(new FormData());
    formData.set("nationalId", "1000000000009");
    formData.set("password", "target-owned-workforce-password");
    formData.set("passwordConfirmation", "target-owned-workforce-password");

    const result = await completeWorkforceActivationAction(
      "one-time-token",
      "CHILD_OWNER_ONBOARDING",
      initialWorkforceCompletionActionState,
      formData,
    );

    expect(mockedCompleteWorkforceActivation).toHaveBeenCalledWith("one-time-token", {
      nationalId: "1000000000009",
      password: "target-owned-workforce-password",
      passwordConfirmation: "target-owned-workforce-password",
      acceptLegal: legalAcceptanceFixture,
      channel: "WEB",
    });
    expect(mockedCompleteWorkforcePasswordReset).not.toHaveBeenCalled();
    expect(result).toEqual({ status: "SUCCESS" });
  });

  it("requires a valid national ID before any service call", async () => {
    const formData = new FormData();
    formData.set("nationalId", "123");
    formData.set("password", "target-owned-workforce-password");
    formData.set("passwordConfirmation", "target-owned-workforce-password");

    const result = await completeWorkforceActivationAction(
      "one-time-token",
      "ACTIVATION",
      initialWorkforceCompletionActionState,
      formData,
    );

    expect(result).toMatchObject({
      status: "ERROR",
      fieldErrors: { nationalId: expect.any(String) },
    });
    expect(mockedCompleteWorkforceActivation).not.toHaveBeenCalled();
  });

  it("returns the same generic message for every completion conflict and preview failure", async () => {
    mockedCompleteWorkforceActivation.mockRejectedValue(new ConflictError("anything specific"));
    mockedPreviewWorkforceActivation.mockRejectedValue(new ConflictError("missing"));
    const formData = setLegalAcceptanceFields(new FormData());
    formData.set("nationalId", "1000000000009");
    formData.set("password", "target-owned-workforce-password");
    formData.set("passwordConfirmation", "target-owned-workforce-password");

    const result = await completeWorkforceActivationAction(
      "one-time-token",
      "ACTIVATION",
      initialWorkforceCompletionActionState,
      formData,
    );
    const preview = await previewWorkforceActivationAction("one-time-token");

    expect(result).toMatchObject({ status: "ERROR", code: "CONFLICT" });
    expect(JSON.stringify(result)).not.toContain("anything specific");
    expect(preview).toMatchObject({
      status: "ERROR",
      message: (result as { message: string }).message,
    });
  });

  it("does not call the link invalid when the system could not check it", async () => {
    mockedPreviewWorkforceActivation.mockRejectedValue(new InfrastructureError());

    await expect(previewWorkforceActivationAction("one-time-token")).resolves.toEqual({ status: "UNAVAILABLE" });
  });

  it("exposes only the masked name, purpose and invited Hospital name from a preview", async () => {
    mockedPreviewWorkforceActivation.mockResolvedValue({
      maskedName: "สมชาย ใจ***",
      purpose: "RESET",
      hospitalName: null,
    });

    await expect(previewWorkforceActivationAction("one-time-token")).resolves.toEqual({
      status: "SUCCESS",
      maskedName: "สมชาย ใจ***",
      purpose: "RESET",
      hospitalName: null,
    });
  });

  it("rejects unsupported recovery without signing out or exposing issuer credentials", async () => {
    mockedGetProtectedApplicationActor.mockResolvedValue({ userId: "owner-1" } as never);
    mockedIssueWorkforcePasswordReset.mockRejectedValue(new ForbiddenError());
    const formData = new FormData();
    formData.set("userId", "33333333-3333-4333-8333-333333333333");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("kind", "HOSPITAL_OWNER");
    const result = await issueWorkforcePasswordResetAction({ status: "IDLE" }, formData);
    expect(result).toMatchObject({ status: "ERROR", code: "FORBIDDEN" });
    expect(JSON.stringify(result)).toContain("เป็นอิสระจากผู้ดูแล");
    expect(mockedSignOutCurrentSession).not.toHaveBeenCalled();
    expect(mockedRevokeIssuedWorkforceActivation).not.toHaveBeenCalled();
  });

  it("issues a replacement link only after the protected activation action resolves its actor", async () => {
    const actor = { userId: "owner-1" } as never;
    mockedGetProtectedApplicationActor.mockResolvedValue(actor);
    mockedRegenerateWorkforceActivation.mockResolvedValue({
      activationId: "activation-2",
      userId: "33333333-3333-4333-8333-333333333333",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      kind: "OSM",
      activationToken: "new-one-time-token",
      activationExpiresAt: new Date("2026-10-17T00:00:00.000Z"),
      activationMode: "REMOTE",
    });
    const formData = new FormData();
    formData.set("userId", "33333333-3333-4333-8333-333333333333");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("kind", "OSM");

    const result = await regenerateWorkforceActivationAction(
      initialWorkforceActivationActionState,
      formData,
    );

    expect(mockedGetProtectedApplicationActor).toHaveBeenCalledOnce();
    expect(mockedRegenerateWorkforceActivation).toHaveBeenCalledWith(actor, {
      userId: "33333333-3333-4333-8333-333333333333",
      targetHospitalId: "11111111-1111-4111-8111-111111111111",
      kind: "OSM",
      mode: "REMOTE",
    });
    expect(result).toMatchObject({
      status: "SUCCESS",
      result: {
        activationToken: "new-one-time-token",
        activationUrl: "https://demi.example/activate/workforce#new-one-time-token",
        activationMode: "REMOTE",
      },
    });
  });

  it("returns a configuration error before regenerating when the public origin is missing", async () => {
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "");
    mockedGetProtectedApplicationActor.mockResolvedValue({ userId: "owner-1" } as never);
    const formData = new FormData();
    formData.set("userId", "33333333-3333-4333-8333-333333333333");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("kind", "OSM");

    const result = await regenerateWorkforceActivationAction(initialWorkforceActivationActionState, formData);

    expect(result).toMatchObject({ status: "ERROR", code: "CONFIGURATION", message: "ไม่สามารถสร้างลิงก์เปิดใช้งานได้ในขณะนี้ กรุณาติดต่อผู้ดูแลระบบ DEMI" });
    expect(mockedRegenerateWorkforceActivation).not.toHaveBeenCalled();
  });

  it("starts assisted activation through the protected action and signs out only after issuing", async () => {
    const actor = { userId: "owner-1" } as never;
    mockedGetProtectedApplicationActor.mockResolvedValue(actor);
    mockedRegenerateWorkforceActivation.mockResolvedValue({
      activationId: "activation-assisted",
      userId: "33333333-3333-4333-8333-333333333333",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      kind: "OSM",
      activationToken: "assisted-one-time-token",
      activationExpiresAt: new Date("2026-10-17T00:00:00.000Z"),
      activationMode: "ASSISTED",
    });
    mockedSignOutCurrentSession.mockResolvedValue(undefined);
    const formData = new FormData();
    formData.set("userId", "33333333-3333-4333-8333-333333333333");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("kind", "OSM");

    const result = await startAssistedWorkforceActivationAction(
      initialWorkforceActivationActionState,
      formData,
    );

    expect(mockedGetProtectedApplicationActor).toHaveBeenCalledOnce();
    expect(mockedRegenerateWorkforceActivation).toHaveBeenCalledWith(actor, {
      userId: "33333333-3333-4333-8333-333333333333",
      targetHospitalId: "11111111-1111-4111-8111-111111111111",
      kind: "OSM",
      mode: "ASSISTED",
    });
    expect(mockedSignOutCurrentSession).toHaveBeenCalledOnce();
    expect(result).toMatchObject({
      status: "SUCCESS",
      result: {
        activationToken: "assisted-one-time-token",
        activationUrl: "https://demi.example/activate/workforce#assisted-one-time-token",
        activationMode: "ASSISTED",
      },
    });
  });

  it("compensates a failed assisted activation handoff with the internal revoke of its own token", async () => {
    mockedGetProtectedApplicationActor.mockResolvedValue({ userId: "member-1" } as never);
    mockedRegenerateWorkforceActivation.mockResolvedValue({
      activationId: "activation-2",
      userId: "33333333-3333-4333-8333-333333333333",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      kind: "OSM",
      activationToken: "activation-token",
      activationExpiresAt: new Date("2026-10-14T00:15:00.000Z"),
      activationMode: "ASSISTED",
    });
    mockedSignOutCurrentSession.mockRejectedValue(new Error("sign out failed"));
    mockedRevokeIssuedWorkforceActivation.mockResolvedValue(undefined);
    const formData = new FormData();
    formData.set("userId", "33333333-3333-4333-8333-333333333333");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("kind", "OSM");

    const result = await startAssistedWorkforceActivationAction({ status: "IDLE" }, formData);

    expect(mockedRevokeIssuedWorkforceActivation).toHaveBeenCalledWith(
      { userId: "member-1" },
      { activationId: "activation-2" },
    );
    expect(result.status).toBe("ERROR");
  });

  it("warns against handing off a device when assisted activation revocation is unconfirmed", async () => {
    mockedGetProtectedApplicationActor.mockResolvedValue({ userId: "member-1" } as never);
    mockedRegenerateWorkforceActivation.mockResolvedValue({
      activationId: "activation-2",
      userId: "33333333-3333-4333-8333-333333333333",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      kind: "OSM",
      activationToken: "activation-token",
      activationExpiresAt: new Date("2026-10-14T00:15:00.000Z"),
      activationMode: "ASSISTED",
    });
    mockedSignOutCurrentSession.mockRejectedValue(new Error("sign out failed"));
    mockedRevokeIssuedWorkforceActivation.mockRejectedValue(new Error("activation revoke failed"));
    const formData = new FormData();
    formData.set("userId", "33333333-3333-4333-8333-333333333333");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("kind", "OSM");

    const result = await startAssistedWorkforceActivationAction({ status: "IDLE" }, formData);

    expect(result).toMatchObject({
      status: "ERROR",
      code: "UNAVAILABLE",
      message: "ยังยืนยันการออกจากบัญชีผู้ดูแลและการยกเลิกลิงก์เปิดใช้งานไม่ได้ กรุณาอย่าส่งมอบอุปกรณ์และติดต่อผู้ดูแล DEMI",
    });
  });

  it.each(["INVALID_ROW", "ROLE_INCOMPATIBLE"] as const)("maps %s back to visible row numbers and never returns tokens", async (reason) => {
    mockedGetProtectedApplicationActor.mockResolvedValue({ userId: "owner-1" } as never);
    mockedProvisionWorkforceBulk.mockResolvedValue({
      kind: "OSM",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      rows: [
        {
          rowNumber: 1,
          status: "created",
          userId: "u1",
          relationshipId: "r1",
          activationRequired: true,
        },
        { rowNumber: 2, status: "invalid", reason },
      ],
    });
    const formData = new FormData();
    formData.set("kind", "OSM");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    for (const [nationalId, givenName, familyName] of [
      ["1000000000009", "ก", "ข"],
      ["", "", ""],
      ["12", "ค", "ง"],
    ]) {
      formData.append("nationalId", nationalId);
      formData.append("givenName", givenName);
      formData.append("familyName", familyName);
      formData.append("contactPhone", nationalId ? "0812345678" : "");
    }

    const result = await provisionWorkforceBulkAction({ status: "IDLE" }, formData);

    expect(mockedProvisionWorkforceBulk).toHaveBeenCalledWith(
      { userId: "owner-1" },
      {
        submissionId: "",
        kind: "OSM",
        targetHospitalId: "11111111-1111-4111-8111-111111111111",
        rowNumbers: [1, 3],
        rows: [
          { nationalId: "1000000000009", givenName: "ก", familyName: "ข", contactPhone: "0812345678" },
          { nationalId: "12", givenName: "ค", familyName: "ง", contactPhone: "0812345678" },
        ],
      },
    );
    expect(result).toMatchObject({
      status: "SUCCESS",
      result: {
        rows: [
          { rowNumber: 1, status: "created" },
          { rowNumber: 3, status: "invalid", reason },
        ],
      },
    });
    expect(JSON.stringify(result)).not.toMatch(/token|userId|relationshipId/i);
  });

  it("names the wrong fields of a refused row from the submitted row, and again for a replay", async () => {
    vi.stubEnv("DEMI_ALLOW_TEST_NATIONAL_IDS", "false");
    mockedGetProtectedApplicationActor.mockResolvedValue({ userId: "owner-1" } as never);
    // The service answers a replay from its receipts, so both answers are the same.
    mockedProvisionWorkforceBulk.mockResolvedValue({
      kind: "OSM",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      rows: [
        { rowNumber: 1, status: "created", userId: "u1", relationshipId: "r1", activationRequired: true },
        { rowNumber: 2, status: "invalid", reason: "INVALID_ROW" },
        { rowNumber: 3, status: "invalid", reason: "INVALID_ROW" },
      ],
    });
    const formData = new FormData();
    formData.set("kind", "OSM");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    for (const [nationalId, familyName] of [["1000000000009", "ข"], ["1101700203451", " "], ["1101700203450", "ง"]]) {
      formData.append("nationalId", nationalId);
      formData.append("givenName", "ก");
      formData.append("familyName", familyName);
      formData.append("contactPhone", "0812345678");
    }

    const first = await provisionWorkforceBulkAction({ status: "IDLE" }, formData);
    expect(first).toMatchObject({ result: { rows: [
      { rowNumber: 1, status: "created" },
      { rowNumber: 2, fieldReasons: ["เลขบัตรประชาชนไม่ถูกต้อง กรุณาตรวจทานทีละหลัก", "กรุณากรอกนามสกุล"] },
      { rowNumber: 3, fieldReasons: [] },
    ] } });
    expect(JSON.stringify(first)).not.toContain("1101700203451");
    expect(await provisionWorkforceBulkAction({ status: "IDLE" }, formData)).toEqual(first);
    vi.unstubAllEnvs();
  });

  it("reports in-batch duplicate national IDs against the visible rows without saving", async () => {
    mockedGetProtectedApplicationActor.mockResolvedValue({ userId: "owner-1" } as never);
    mockedProvisionWorkforceBulk.mockRejectedValue(new WorkforceBulkDuplicateError([1, 2]));
    const formData = new FormData();
    formData.set("kind", "OSM");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    for (const nationalId of ["1000000000009", "1000000000009"]) {
      formData.append("nationalId", nationalId);
      formData.append("givenName", "ก");
      formData.append("familyName", "ข");
    }

    const result = await provisionWorkforceBulkAction({ status: "IDLE" }, formData);

    expect(result).toMatchObject({ status: "ERROR", duplicateRowNumbers: [1, 2] });
  });

  it("validates and forwards only the bounded profession mutation input", async () => {
    const expectedUpdatedAt = "2026-08-18T05:00:00.000Z";
    const formData = new FormData();
    formData.set("relationshipId", "22222222-2222-4222-8222-222222222222");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("expectedUpdatedAt", expectedUpdatedAt);
    formData.set("profession", "NURSE");
    formData.set("role", "ADMIN");
    formData.set("status", "SUSPENDED");
    formData.set("userId", "untrusted-user");
    mockedGetProtectedApplicationActor.mockResolvedValue({
      userId: "owner-1",
      personId: "person-1",
      roles: [],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    });
    mockedUpdateHospitalMembershipProfession.mockResolvedValue({
      relationshipId: "22222222-2222-4222-8222-222222222222",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      membershipStatus: MembershipStatus.ACTIVE,
      profession: "NURSE",
      updatedAt: new Date(expectedUpdatedAt),
    });

    const result = await updateHospitalMembershipProfessionAction(
      initialWorkforceMembershipMutationActionState,
      formData,
    );

    expect(mockedUpdateHospitalMembershipProfession).toHaveBeenCalledWith(
      expect.anything(),
      {
        relationshipId: "22222222-2222-4222-8222-222222222222",
        targetHospitalId: "11111111-1111-4111-8111-111111111111",
        expectedUpdatedAt,
        profession: "NURSE",
      },
    );
    expect(result).toMatchObject({
      status: "SUCCESS",
      result: { membershipStatus: MembershipStatus.ACTIVE, profession: "NURSE" },
    });
    expect(JSON.stringify(result)).not.toContain("ADMIN");
    expect(JSON.stringify(result)).not.toContain("untrusted-user");
  });

  it("rejects lifecycle transport input before resolving the actor", async () => {
    const result = await suspendHospitalMembershipAction(
      initialWorkforceMembershipMutationActionState,
      new FormData(),
    );

    expect(result).toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    expect(mockedGetProtectedApplicationActor).not.toHaveBeenCalled();
    expect(mockedSuspendHospitalMembership).not.toHaveBeenCalled();
  });

  it("uses the server action boundary for restore without accepting client status", async () => {
    const formData = new FormData();
    formData.set("relationshipId", "22222222-2222-4222-8222-222222222222");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("expectedUpdatedAt", "2026-08-18T05:00:00.000Z");
    formData.set("status", "ACTIVE");
    mockedGetProtectedApplicationActor.mockResolvedValue({
      userId: "owner-1",
      personId: "person-1",
      roles: [],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    });
    mockedRestoreHospitalMembership.mockResolvedValue({
      relationshipId: "22222222-2222-4222-8222-222222222222",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      membershipStatus: MembershipStatus.ACTIVE,
      profession: "NURSE",
      updatedAt: new Date("2026-08-18T05:00:01.000Z"),
    });

    const result = await restoreHospitalMembershipAction(
      initialWorkforceMembershipMutationActionState,
      formData,
    );

    expect(mockedRestoreHospitalMembership).toHaveBeenCalledWith(
      expect.anything(),
      {
        relationshipId: "22222222-2222-4222-8222-222222222222",
        targetHospitalId: "11111111-1111-4111-8111-111111111111",
        expectedUpdatedAt: "2026-08-18T05:00:00.000Z",
      },
    );
    expect(result).toMatchObject({ status: "SUCCESS" });
  });

  it("validates and forwards bounded OSM lifecycle input without trusting client state", async () => {
    const formData = new FormData();
    formData.set("relationshipId", "22222222-2222-4222-8222-222222222222");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("expectedUpdatedAt", "2026-08-18T05:00:00.000Z");
    formData.set("status", "ACTIVE");
    formData.set("osmUserId", "untrusted-user");
    mockedGetProtectedApplicationActor.mockResolvedValue({
      userId: "owner-1",
      personId: "person-1",
      roles: [],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    });
    mockedSuspendOsmRelationship.mockResolvedValue({
      relationshipId: "22222222-2222-4222-8222-222222222222",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      relationshipStatus: MembershipStatus.SUSPENDED,
      updatedAt: new Date("2026-08-18T05:00:01.000Z"),
    });

    const result = await suspendOsmRelationshipAction(
      { status: "IDLE" },
      formData,
    );

    expect(mockedSuspendOsmRelationship).toHaveBeenCalledWith(
      expect.anything(),
      {
        relationshipId: "22222222-2222-4222-8222-222222222222",
        targetHospitalId: "11111111-1111-4111-8111-111111111111",
        expectedUpdatedAt: "2026-08-18T05:00:00.000Z",
      },
    );
    expect(result).toMatchObject({
      status: "SUCCESS",
      result: { relationshipStatus: MembershipStatus.SUSPENDED },
    });
    expect(JSON.stringify(result)).not.toContain("untrusted-user");
  });

  it("uses the OSM restore server action and keeps client status out of service input", async () => {
    const formData = new FormData();
    formData.set("relationshipId", "22222222-2222-4222-8222-222222222222");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("expectedUpdatedAt", "2026-08-18T05:00:00.000Z");
    formData.set("status", "SUSPENDED");
    mockedGetProtectedApplicationActor.mockResolvedValue({
      userId: "owner-1",
      personId: "person-1",
      roles: [],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    });
    mockedRestoreOsmRelationship.mockResolvedValue({
      relationshipId: "22222222-2222-4222-8222-222222222222",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      relationshipStatus: MembershipStatus.ACTIVE,
      updatedAt: new Date("2026-08-18T05:00:01.000Z"),
    });

    const result = await restoreOsmRelationshipAction({ status: "IDLE" }, formData);

    expect(mockedRestoreOsmRelationship).toHaveBeenCalledWith(
      expect.anything(),
      {
        relationshipId: "22222222-2222-4222-8222-222222222222",
        targetHospitalId: "11111111-1111-4111-8111-111111111111",
        expectedUpdatedAt: "2026-08-18T05:00:00.000Z",
      },
    );
    expect(result).toMatchObject({
      status: "SUCCESS",
      result: { relationshipStatus: MembershipStatus.ACTIVE },
    });
  });

  it("keeps promotion transport bounded and ignores browser authority fields", async () => {
    const formData = createOwnerGovernanceFormData();
    const expectedUpdatedAt = "2026-08-18T05:00:00.000Z";

    mockedGetProtectedApplicationActor.mockResolvedValue({
      userId: "owner-1",
      personId: "person-1",
      roles: [],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    });
    mockedPromoteHospitalOwner.mockResolvedValue({
      relationshipId: "22222222-2222-4222-8222-222222222222",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      membershipType: MembershipType.OWNER,
      updatedAt: new Date("2026-08-18T05:00:01.000Z"),
    });

    const result = await promoteHospitalOwnerAction(
      initialWorkforceOwnerGovernanceMutationActionState,
      formData,
    );

    expect(mockedPromoteHospitalOwner).toHaveBeenCalledWith(
      expect.anything(),
      {
        relationshipId: "22222222-2222-4222-8222-222222222222",
        targetHospitalId: "11111111-1111-4111-8111-111111111111",
        expectedUpdatedAt,
      },
    );
    expect(result).toMatchObject({
      status: "SUCCESS",
      result: { membershipType: MembershipType.OWNER },
    });
    expect(JSON.stringify(result)).not.toContain("ADMIN");
    expect(JSON.stringify(result)).not.toContain(MembershipStatus.SUSPENDED);
    expect(mockedRevalidatePath).toHaveBeenCalledWith("/app/workforce");
    expect(mockedRevalidatePath).toHaveBeenCalledWith(
      "/app/workforce/staff/22222222-2222-4222-8222-222222222222",
    );
  });

  it("uses a separate bounded demotion action", async () => {
    const formData = createOwnerGovernanceFormData();

    mockedGetProtectedApplicationActor.mockResolvedValue({
      userId: "owner-1",
      personId: "person-1",
      roles: [],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    });
    mockedDemoteHospitalOwner.mockResolvedValue({
      relationshipId: "22222222-2222-4222-8222-222222222222",
      hospitalId: "11111111-1111-4111-8111-111111111111",
      membershipType: MembershipType.MEMBER,
      updatedAt: new Date("2026-08-18T05:00:01.000Z"),
    });

    const result = await demoteHospitalOwnerAction(
      initialWorkforceOwnerGovernanceMutationActionState,
      formData,
    );

    expect(mockedDemoteHospitalOwner).toHaveBeenCalledWith(
      expect.anything(),
      {
        relationshipId: "22222222-2222-4222-8222-222222222222",
        targetHospitalId: "11111111-1111-4111-8111-111111111111",
        expectedUpdatedAt: "2026-08-18T05:00:00.000Z",
      },
    );
    expect(result).toMatchObject({
      status: "SUCCESS",
      result: { membershipType: MembershipType.MEMBER },
    });
  });

  it("rejects malformed Owner governance input before resolving the actor", async () => {
    const result = await promoteHospitalOwnerAction(
      initialWorkforceOwnerGovernanceMutationActionState,
      new FormData(),
    );

    expect(result).toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    expect(mockedGetProtectedApplicationActor).not.toHaveBeenCalled();
    expect(mockedPromoteHospitalOwner).not.toHaveBeenCalled();
  });
});

describe("WF-PHONE action", () => {
  it("rejects missing phones before invoking a mutation", async () => {
    const result = await updateWorkforceContactPhoneAction({ status: "IDLE" }, new FormData());
    expect(result).toMatchObject({ status: "ERROR", code: "INVALID_INPUT" });
    expect(vi.mocked(updateWorkforceContactPhone)).not.toHaveBeenCalled();
  });
  it("sends normalized phones to the service and returns only the version receipt", async () => {
    const formData = new FormData();
    formData.set("relationshipId", "22222222-2222-4222-8222-222222222222");
    formData.set("targetHospitalId", "11111111-1111-4111-8111-111111111111");
    formData.set("expectedUpdatedAt", "2026-10-24T00:00:00.000Z");
    formData.set("kind", "osm");
    formData.set("contactPhone", "081-234-5678");
    mockedGetProtectedApplicationActor.mockResolvedValue({ userId: "owner-1" } as Awaited<ReturnType<typeof getProtectedApplicationActor>>);
    vi.mocked(updateWorkforceContactPhone).mockResolvedValue({ relationshipId: "22222222-2222-4222-8222-222222222222", hospitalId: "11111111-1111-4111-8111-111111111111", updatedAt: new Date("2026-10-24T00:01:00.000Z") });
    const result = await updateWorkforceContactPhoneAction({ status: "IDLE" }, formData);
    expect(vi.mocked(updateWorkforceContactPhone)).toHaveBeenCalledWith({ userId: "owner-1" }, expect.objectContaining({ kind: "osm", contactPhone: "0812345678" }));
    expect(result.status).toBe("SUCCESS");
    expect(JSON.stringify(result)).not.toContain("0812345678");
  });

  it.each(["HOSPITAL", "OSM"] as const)("presents the safe Thai %s compatibility conflict without identity details", async (kind) => {
    mockedRevalidatePath.mockClear();
    mockedGetProtectedApplicationActor.mockResolvedValue({ userId: "owner", personId: "person", roles: [], hospitalMemberships: [], osmHospitalRelationships: [] });
    const error = new WorkforceRelationshipConflictError(kind);
    const service = kind === "OSM" ? vi.mocked(provisionOsm) : mockedProvisionHospitalMember;
    service.mockRejectedValue(error);
    const action = kind === "OSM" ? provisionOsmAction : provisionHospitalMemberAction;
    const result = await action(initialWorkforceProvisionActionState, createStaffFormData());
    expect(result).toMatchObject({ status: "ERROR", code: "CONFLICT", message: error.message });
    expect(JSON.stringify(result)).not.toContain("1000000000009");
    expect(mockedRevalidatePath).not.toHaveBeenCalled();
  });

  it("keeps activation feedback generic even for a category-specific domain error", async () => {
    const error = new WorkforceRelationshipConflictError("OSM");
    mockedCompleteWorkforceActivation.mockRejectedValue(error);
    const formData = setLegalAcceptanceFields(new FormData());
    formData.set("nationalId", "1000000000009");
    formData.set("password", "target-owned-workforce-password");
    formData.set("passwordConfirmation", "target-owned-workforce-password");
    const result = await completeWorkforceActivationAction("one-time-token", "ACTIVATION", initialWorkforceCompletionActionState, formData);
    expect(result).toMatchObject({ status: "ERROR", code: "CONFLICT" });
    expect(JSON.stringify(result)).not.toMatch(/อสม\.|บุคลากรโรงพยาบาล/u);
  });

  it("returns generic feedback for a cross-Hospital conflict without identity details", async () => {
    mockedGetProtectedApplicationActor.mockResolvedValue({ userId: "owner", personId: "person", roles: [], hospitalMemberships: [], osmHospitalRelationships: [] });
    mockedProvisionHospitalMember.mockRejectedValue(new ConflictError(WORKFORCE_COMPATIBILITY_UNAVAILABLE_MESSAGE));
    const result = await provisionHospitalMemberAction(initialWorkforceProvisionActionState, createStaffFormData());
    expect(result).toMatchObject({ status: "ERROR", code: "CONFLICT" });
    const serialized = JSON.stringify(result);
    for (const value of ["อสม.", "บุคลากรโรงพยาบาล", "1000000000009", "DOCTOR"]) expect(serialized).not.toContain(value);
  });

  it.each(["OWNER", "INVITED", "SUSPENDED", "PROFESSION", "CONTACT_PHONE"] as const)("shows why the person of this Hospital cannot be reused at the national ID (%s)", async (cause) => {
    const error = new WorkforceAlreadyInHospitalError(cause);
    mockedProvisionHospitalMember.mockRejectedValue(error);
    vi.mocked(provisionOsm).mockRejectedValue(error);
    for (const action of [provisionHospitalMemberAction, provisionOsmAction]) {
      expect(await action(initialWorkforceProvisionActionState, createStaffFormData())).toEqual({
        status: "ERROR", code: "CONFLICT", message: error.message, fieldErrors: { nationalId: error.message },
      });
    }
    expect(error.message).toContain("หน้ารายละเอียด");
  });

  it("never passes another conflict message through when a person is added", async () => {
    mockedProvisionHospitalMember.mockRejectedValue(new ConflictError("บัญชีผู้ป่วยนี้ยังไม่เปิดใช้งาน"));
    expect(await provisionHospitalMemberAction(initialWorkforceProvisionActionState, createStaffFormData())).toEqual({
      status: "ERROR", code: "CONFLICT", message: WORKFORCE_COMPATIBILITY_UNAVAILABLE_MESSAGE,
    });
  });

  describe("the check before the delivery step", () => {
    const input = { kind: "OSM" as const, nationalId: "1101700203450", targetHospitalId: "11111111-1111-4111-8111-111111111111" };

    it("refuses a wrong check digit at the ID without asking the service", async () => {
      vi.stubEnv("DEMI_ALLOW_TEST_NATIONAL_IDS", "false");
      vi.mocked(findExistingWorkforcePerson).mockClear();
      expect(await checkExistingWorkforcePersonAction({ ...input, nationalId: "1101700203451" })).toMatchObject({
        status: "ERROR", code: "INVALID_INPUT", fieldErrors: { nationalId: "เลขบัตรประชาชนไม่ถูกต้อง กรุณาตรวจทานทีละหลัก" },
      });
      expect(findExistingWorkforcePerson).not.toHaveBeenCalled();
      vi.unstubAllEnvs();
    });

    it("passes the answer on, and never the ID when it fails", async () => {
      vi.mocked(findExistingWorkforcePerson).mockResolvedValueOnce({ status: "CLEAR" });
      expect(await checkExistingWorkforcePersonAction(input)).toEqual({ status: "CLEAR" });

      vi.mocked(findExistingWorkforcePerson).mockRejectedValueOnce(new ForbiddenError());
      expect(await checkExistingWorkforcePersonAction(input)).toMatchObject({ status: "ERROR", code: "FORBIDDEN" });
      vi.mocked(findExistingWorkforcePerson).mockRejectedValueOnce(new InfrastructureError("secret"));
      const failed = await checkExistingWorkforcePersonAction(input);
      expect(failed).toMatchObject({ status: "ERROR", code: "UNAVAILABLE" });
      expect(JSON.stringify(failed)).not.toMatch(/secret|1101700203450/u);
    });
  });
});
