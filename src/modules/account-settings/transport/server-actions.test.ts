import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConflictError, ForbiddenError, InfrastructureError, UnauthenticatedError } from "@/shared/errors/application-error";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";
import { UNCONFIRMED_SAVE_MESSAGE } from "@/shared/errors/unconfirmed-outcome";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

const { getActor, readEmail, saveEmail, setAppointmentPreference, setMedicationPreference } = vi.hoisted(() => ({
  getActor: vi.fn(),
  readEmail: vi.fn(),
  saveEmail: vi.fn(),
  setAppointmentPreference: vi.fn(),
  setMedicationPreference: vi.fn(),
}));

vi.mock("@/modules/auth/services/application-access-service", () => ({ getProtectedApplicationActor: getActor }));
vi.mock("@/modules/appointments/services/appointment-line-notification-preference-service", () => ({
  setOwnAppointmentLineNotificationPreference: setAppointmentPreference,
}));
vi.mock("@/modules/medications/services/medication-line-reminder-preference-service", () => ({
  setOwnMedicationLineReminderPreference: setMedicationPreference,
}));
vi.mock("../services/contact-setting-service", () => ({ getOwnContactSetting: readEmail, updateOwnContactEmail: saveEmail }));

import { readOwnContactEmailAction, saveOwnContactEmailAction, setAppointmentLineNotificationsAction, setMedicationLineRemindersAction } from "./server-actions";

const actor = { userId: "synthetic-user" };
const refusedMessage = "บันทึกการตั้งค่าไม่สำเร็จ กรุณาลองใหม่";
// The preference may have been saved: the answer never says that it was not.
const unconfirmed = { status: "ERROR", code: "UNAVAILABLE", message: UNCONFIRMED_SAVE_MESSAGE };

const actions = [
  {
    action: setAppointmentLineNotificationsAction,
    service: setAppointmentPreference,
    scope: "account-settings.setAppointmentLineNotificationsAction",
    lineMessage: "บันทึกการแจ้งเตือนนัดหมายไม่สำเร็จ กรุณาตรวจสอบการเชื่อม LINE",
  },
  {
    action: setMedicationLineRemindersAction,
    service: setMedicationPreference,
    scope: "account-settings.setMedicationLineRemindersAction",
    lineMessage: "บันทึกการแจ้งเตือนยาไม่สำเร็จ กรุณาตรวจสอบการเชื่อม LINE",
  },
];

describe.each(actions)("$scope", ({ action, service, scope, lineMessage }) => {
  beforeEach(() => {
    vi.resetAllMocks();
    getActor.mockResolvedValue(actor);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  it("rejects non-boolean input before accessing authentication or preferences", async () => {
    // @ts-expect-error Exercise the untrusted server-action input boundary.
    expect(await action("true")).toEqual({ status: "ERROR", message: "ข้อมูลการแจ้งเตือนไม่ถูกต้อง" });
    expect(getActor).not.toHaveBeenCalled();
    expect(service).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each([true, false])("returns the persisted preference for %s", async (enabled) => {
    service.mockResolvedValue({ enabled, canEnable: true });
    expect(await action(enabled)).toEqual({ status: "SUCCESS", enabled });
    expect(service).toHaveBeenCalledWith(actor, enabled);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("keeps the LINE-specific message for binding or eligibility refusal", async () => {
    service.mockRejectedValue(new ForbiddenError());
    expect(await action(true)).toEqual({ status: "ERROR", message: lineMessage });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("uses the existing account-settings auth message for an unauthenticated session", async () => {
    getActor.mockRejectedValue(new UnauthenticatedError());
    expect(await action(true)).toEqual({ status: "ERROR", message: SESSION_EXPIRED_MESSAGE });
    expect(service).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("sanitizes and reports a raw database failure under the action scope", async () => {
    service.mockRejectedValue(new Error("sensitive database detail"));
    expect(await action(false)).toEqual(unconfirmed);
    expect(console.error).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ scope }));
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("sensitive database detail");
  });

  it("leaves the outcome of an infrastructure error open", async () => {
    service.mockRejectedValue(new InfrastructureError("sensitive infrastructure detail"));
    expect(await action(true)).toEqual(unconfirmed);
    expect(console.error).not.toHaveBeenCalled();
  });

  it("answers a conflict, which saved nothing, as an ordinary refusal", async () => {
    service.mockRejectedValue(new ConflictError());
    expect(await action(true)).toEqual({ status: "ERROR", message: refusedMessage });
    expect(console.error).not.toHaveBeenCalled();
  });

  it("does not report a service-converted infrastructure failure twice", async () => {
    const error = toInfrastructureError("preference-service", new Error("sensitive database detail"));
    service.mockRejectedValue(error);
    expect(await action(true)).toEqual(unconfirmed);
    expect(console.error).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ scope: "preference-service" }));
  });

  it("sanitizes and reports an unexpected authentication lookup failure", async () => {
    getActor.mockRejectedValue(new Error("sensitive auth provider detail"));
    expect(await action(true)).toEqual(unconfirmed);
    expect(service).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ scope }));
  });
});

describe("saveOwnContactEmailAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getActor.mockResolvedValue(actor);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  it("names a wrong email at its field and says nothing about reloading", async () => {
    const result = await saveOwnContactEmailAction({ email: "name@example", expectedVersion: 3 });
    expect(result).toMatchObject({ status: "ERROR", code: "VALIDATION", fieldErrors: { email: expect.stringContaining("อีเมลไม่ถูกต้อง") } });
    expect(JSON.stringify(result)).not.toContain("โหลด");
    expect(saveEmail).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("does not blame the email for a wrong version, and logs no value", async () => {
    const result = await saveOwnContactEmailAction({ email: "private@example.test", expectedVersion: -1 });
    expect(result).toMatchObject({ status: "ERROR", code: "VALIDATION", message: expect.stringContaining("เกิดจากระบบ") });
    expect(result).not.toHaveProperty("fieldErrors");
    expect(saveEmail).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private@example.test");
  });

  it("accepts an empty email, which clears it", async () => {
    saveEmail.mockResolvedValue({ email: null, version: 4 });
    expect(await saveOwnContactEmailAction({ email: "", expectedVersion: 3 })).toEqual({ status: "SUCCESS", email: null, version: 4 });
  });

  it.each([
    ["a conflict", new ConflictError(), "CONFLICT"],
    ["a missing permission", new ForbiddenError(), "FORBIDDEN"],
    ["an expired session", new UnauthenticatedError(), "FORBIDDEN"],
    ["a failure that proves nothing", new InfrastructureError(), "UNAVAILABLE"],
  ])("answers %s with its own code", async (_name, error, code) => {
    saveEmail.mockRejectedValue(error);
    expect(await saveOwnContactEmailAction({ email: "a@example.test", expectedVersion: 3 })).toMatchObject({ status: "ERROR", code });
  });

  it("does not say why a conflict happened, because two writes at the same moment answer the same", async () => {
    saveEmail.mockRejectedValue(new ConflictError());
    const result = await saveOwnContactEmailAction({ email: "a@example.test", expectedVersion: 3 });
    expect(result).toMatchObject({ message: "ยังบันทึกไม่ได้ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบก่อนบันทึกอีกครั้ง" });
  });
});

describe("readOwnContactEmailAction", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    getActor.mockResolvedValue(actor);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });

  afterEach(() => vi.restoreAllMocks());

  it("returns the saved email and version of the signed-in account, and nothing else", async () => {
    readEmail.mockResolvedValue({ email: "saved@example.test", version: 4, userId: "synthetic-user" });
    expect(await readOwnContactEmailAction()).toEqual({ status: "SUCCESS", email: "saved@example.test", version: 4 });
    expect(readEmail).toHaveBeenCalledWith(actor);
  });

  it.each([
    ["an expired session", new UnauthenticatedError(), SESSION_EXPIRED_MESSAGE, 0],
    ["a missing permission", new ForbiddenError(), "บัญชีนี้ไม่มีสิทธิ์แก้ไขการตั้งค่า", 0],
    ["a database failure", new Error("private@example.test"), "ยังโหลดข้อมูลล่าสุดไม่ได้ กรุณาลองอีกครั้ง", 1],
  ])("answers %s without a setting, and logs no value", async (_name, error, message, reports) => {
    readEmail.mockRejectedValue(error);
    expect(await readOwnContactEmailAction()).toEqual({ status: "ERROR", message });
    expect(console.error).toHaveBeenCalledTimes(reports);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("private@example.test");
  });
});
