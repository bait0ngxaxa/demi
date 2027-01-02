import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConflictError, ForbiddenError, InfrastructureError, UnauthenticatedError } from "@/shared/errors/application-error";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";
import { UNCONFIRMED_SAVE_MESSAGE } from "@/shared/errors/unconfirmed-outcome";

const mocks = vi.hoisted(() => ({ actor: vi.fn(), setPreference: vi.fn(), revalidate: vi.fn() }));

vi.mock("@/modules/auth/services/application-access-service", () => ({
  getProtectedApplicationActor: mocks.actor,
}));
vi.mock("@/modules/appointments/services/appointment-line-notification-preference-service", () => ({
  setOwnAppointmentLineNotificationPreference: mocks.setPreference,
}));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));

import { setAppointmentLineNotificationPreferenceAction } from "./appointment-line-notification-actions";

function form(values: readonly string[]): FormData {
  const result = new FormData();
  for (const value of values) result.append("enabled", value);
  return result;
}

describe("Patient appointment LINE preference action", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.actor.mockResolvedValue({ userId: "synthetic-user" });
    mocks.setPreference.mockResolvedValue({ enabled: true, canEnable: true });
  });

  afterEach(() => vi.restoreAllMocks());

  it("requires exactly one explicit on/off value before resolving the actor", async () => {
    await expect(setAppointmentLineNotificationPreferenceAction({ status: "IDLE" }, form([])))
      .resolves.toMatchObject({ status: "ERROR" });
    await expect(setAppointmentLineNotificationPreferenceAction({ status: "IDLE" }, form(["true", "false"])))
      .resolves.toMatchObject({ status: "ERROR" });
    await expect(setAppointmentLineNotificationPreferenceAction({ status: "IDLE" }, form(["yes"])))
      .resolves.toMatchObject({ status: "ERROR" });
    expect(mocks.actor).not.toHaveBeenCalled();
    expect(mocks.setPreference).not.toHaveBeenCalled();
  });

  it("uses the authenticated application actor and purpose-specific preference service", async () => {
    const actor = { userId: "synthetic-user", personId: "synthetic-person", roles: ["PATIENT"] };
    mocks.actor.mockResolvedValue(actor);
    mocks.setPreference.mockResolvedValue({ enabled: false, canEnable: false });

    await expect(setAppointmentLineNotificationPreferenceAction({ status: "IDLE" }, form(["false"])))
      .resolves.toEqual({ status: "SUCCESS", enabled: false, canEnable: false });

    expect(mocks.setPreference).toHaveBeenCalledWith(actor, false);
  });

  it("returns safe feedback when Supabase/application authorization is unavailable", async () => {
    mocks.actor.mockRejectedValue(new Error("private authentication detail"));

    const result = await setAppointmentLineNotificationPreferenceAction({ status: "IDLE" }, form(["true"]));

    expect(result).toMatchObject({ status: "ERROR" });
    expect(JSON.stringify(result)).not.toContain("private authentication detail");
    expect(mocks.setPreference).not.toHaveBeenCalled();
  });

  it("leaves the outcome open when preference persistence fails", async () => {
    mocks.setPreference.mockRejectedValue(new Error("private database detail"));

    const result = await setAppointmentLineNotificationPreferenceAction({ status: "IDLE" }, form(["true"]));

    expect(result).toEqual({ status: "ERROR", code: "UNAVAILABLE", message: UNCONFIRMED_SAVE_MESSAGE });
    expect(JSON.stringify(result)).not.toContain("private database detail");
    expect(console.error).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private database detail");
  });

  it.each([
    ["an ended session", new UnauthenticatedError(), SESSION_EXPIRED_MESSAGE],
    ["a missing LINE link", new ForbiddenError(), "บันทึกการแจ้งเตือนนัดหมายไม่สำเร็จ กรุณาตรวจสอบการเชื่อม LINE"],
    ["a conflict", new ConflictError(), "บันทึกการตั้งค่าไม่สำเร็จ กรุณาลองใหม่อีกครั้ง"],
  ])("explains %s as a refusal, not as an open outcome", async (_name, error, message) => {
    mocks.setPreference.mockRejectedValue(error);
    await expect(setAppointmentLineNotificationPreferenceAction({ status: "IDLE" }, form(["true"]))).resolves.toEqual({ status: "ERROR", message });
  });

  it("leaves the outcome open for an infrastructure error", async () => {
    mocks.setPreference.mockRejectedValue(new InfrastructureError());
    await expect(setAppointmentLineNotificationPreferenceAction({ status: "IDLE" }, form(["true"]))).resolves.toMatchObject({ code: "UNAVAILABLE" });
  });

  it("keeps the saved preference confirmed when the refresh after it fails", async () => {
    mocks.revalidate.mockImplementation(() => { throw new Error("cache failure"); });
    await expect(setAppointmentLineNotificationPreferenceAction({ status: "IDLE" }, form(["true"])))
      .resolves.toEqual({ status: "SUCCESS", enabled: true, canEnable: true });
    expect(mocks.setPreference).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledOnce();
  });
});
