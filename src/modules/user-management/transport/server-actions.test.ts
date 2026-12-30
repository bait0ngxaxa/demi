import { UserTakeoverProviderState } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  redirect: vi.fn(),
  revalidatePath: vi.fn(),
  deleteRecord: vi.fn(),
  lock: vi.fn(),
  correctName: vi.fn(),
}));

vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: mocks.actor }));
vi.mock("../services/user-record-deletion-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/user-record-deletion-service")>()),
  deleteUnusedUserRecord: mocks.deleteRecord,
}));
vi.mock("../services/user-takeover-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/user-takeover-service")>()),
  lockSuspectedTakeover: mocks.lock,
}));
vi.mock("@/modules/patient-hospital-profile/services/patient-name-correction-service", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/modules/patient-hospital-profile/services/patient-name-correction-service")>()),
  correctWorkforcePersonName: mocks.correctName,
}));

import { PatientNameCorrectionRequiresAdminError } from "@/modules/patient-hospital-profile/services/patient-name-correction-service";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/shared/errors/application-error";

import { UserRecordNotDeletableError } from "../services/user-record-deletion-service";
import { UserTakeoverNotEligibleError, UserTakeoverRequiresAdminError } from "../services/user-takeover-service";
import { initialUserRecordDeletionActionState, initialUserTakeoverActionState } from "./action-state";
import { correctWorkforcePersonNameAction, deleteUserRecordAction, lockSuspectedTakeoverAction } from "./server-actions";

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.actor.mockResolvedValue({ userId: "owner" });
});

describe("deleteUserRecordAction", () => {
  it.each(["staff", "osm", "patient"] as const)("opens the same Hospital's directory on the %s tab after a deletion, from the service result", async (kind) => {
    const redirectSignal = new Error("redirected");
    mocks.redirect.mockImplementation(() => { throw redirectSignal; });
    mocks.deleteRecord.mockResolvedValue({ kind, hospitalId: "h/1" });
    const form = new FormData();
    form.set("targetHospitalId", "forged");

    await expect(deleteUserRecordAction(initialUserRecordDeletionActionState, form)).rejects.toBe(redirectSignal);
    expect(mocks.redirect).toHaveBeenCalledExactlyOnceWith(`/app/users?hospitalId=h%2F1&tab=${kind}`);
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/app/users", "layout");
  });

  it.each([
    [new UserRecordNotDeletableError(["HAS_DATA", "ACTIVATED"]), "NOT_DELETABLE", ["HAS_DATA", "ACTIVATED"]],
    [new ConflictError("changed"), "CONFLICT", []],
    [new NotFoundError(), "NOT_FOUND", []],
    [new ValidationError("bad"), "INVALID_CONFIRMATION", []],
    [new ForbiddenError(), "FORBIDDEN", []],
    [new Error("lost"), "UNAVAILABLE", []],
  ])("maps %s", async (error, outcome, blockers) => {
    mocks.deleteRecord.mockRejectedValue(error);
    await expect(deleteUserRecordAction(initialUserRecordDeletionActionState, new FormData())).resolves.toMatchObject({ outcome, blockers });
    expect(mocks.redirect).not.toHaveBeenCalled();
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });
});

describe("lockSuspectedTakeoverAction", () => {
  it("reports a quarantined provider result as locked but unconfirmed", async () => {
    mocks.lock.mockResolvedValue({ providerState: UserTakeoverProviderState.RECONCILIATION_REQUIRED, alreadyLocked: false });
    const state = await lockSuspectedTakeoverAction(initialUserTakeoverActionState, new FormData());
    expect(state).toMatchObject({ success: true, outcome: "LOCKED", providerState: "RECONCILIATION_REQUIRED" });
    expect(state.message).toContain("ระงับบัญชีใน DEMI แล้ว แต่ยังยืนยันการป้องกันการเข้าสู่ระบบใหม่กับบริการภายนอกไม่ได้");
    expect(state.message).not.toContain("ยืนยันแล้ว");
    expect(state.message).not.toContain("ออกจากระบบทุกอุปกรณ์");
    expect(state.message).not.toContain("กดซ้ำ");
  });

  it("describes a confirmed provider ban without claiming immediate sign-out on every device", async () => {
    mocks.lock.mockResolvedValue({ providerState: UserTakeoverProviderState.CONFIRMED, alreadyLocked: false });

    const state = await lockSuspectedTakeoverAction(initialUserTakeoverActionState, new FormData());

    expect(state).toMatchObject({ success: true, outcome: "LOCKED", providerState: "CONFIRMED" });
    expect(state.message).toContain("บริการภายนอกยืนยันการป้องกันการเข้าสู่ระบบใหม่แล้ว");
    expect(state.message).not.toContain("อุปกรณ์");
    expect(state.message).not.toContain("ยังไม่ยืนยัน");
    expect(state.message).not.toContain("ออกจากระบบทุกอุปกรณ์");
  });

  it.each([
    [new UserTakeoverRequiresAdminError(), "REQUIRES_ADMIN"],
    [new UserTakeoverNotEligibleError("NOT_ACTIVATED"), "NOT_ELIGIBLE"],
    [new ConflictError("changed"), "CONFLICT"],
    [new ValidationError("bad"), "INVALID_CONFIRMATION"],
    [new ForbiddenError(), "FORBIDDEN"],
    [new Error("lost"), "UNAVAILABLE"],
  ])("maps %s", async (error, outcome) => {
    mocks.lock.mockRejectedValue(error);
    await expect(lockSuspectedTakeoverAction(initialUserTakeoverActionState, new FormData())).resolves.toMatchObject({ success: false, outcome });
  });
});

describe("correctWorkforcePersonNameAction", () => {
  it.each([
    [new PatientNameCorrectionRequiresAdminError(), "FORBIDDEN"],
    [new ConflictError("changed"), "CONFLICT"],
    [new ValidationError("bad"), "INVALID_INPUT"],
    [new Error("lost"), "UNAVAILABLE"],
  ])("maps %s", async (error, code) => {
    mocks.correctName.mockRejectedValue(error);
    await expect(correctWorkforcePersonNameAction("staff", "relationship", { status: "IDLE", message: "" }, new FormData()))
      .resolves.toMatchObject({ status: "ERROR", code });
  });
});
