import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  authenticateWithPassword,
  signOutCurrentDevice,
} from "../services/authentication-service";
import { AuthProviderRateLimitedError } from "../services/supabase-auth-rate-limit";
import { initialLoginActionState, initialLogoutActionState } from "./action-state";
import { loginAction, logoutAction, switchDemiAccountForLineAction } from "./server-actions";

const mockedRedirect = vi.hoisted(() => vi.fn());
const mockedRevalidatePath = vi.hoisted(() => vi.fn());

vi.mock("next/navigation", () => ({ redirect: mockedRedirect }));
vi.mock("next/cache", () => ({ revalidatePath: mockedRevalidatePath }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-real-ip": "192.0.2.1" }) }));
vi.mock("../services/authentication-service", () => ({
  authenticateWithPassword: vi.fn(),
  signOutCurrentDevice: vi.fn(),
}));

const mockedAuthenticateWithPassword = vi.mocked(authenticateWithPassword);
const mockedSignOutCurrentDevice = vi.mocked(signOutCurrentDevice);

function createLoginFormData(nationalId: string, password: string): FormData {
  const formData = new FormData();
  formData.set("nationalId", nationalId);
  formData.set("password", password);
  return formData;
}

describe("authentication Server Actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects malformed transport input before authentication", async () => {
    const result = await loginAction(
      initialLoginActionState,
      createLoginFormData("", "password"),
    );

    expect(result).toEqual({
      status: "ERROR",
      code: "INVALID_INPUT",
      message: "กรุณาตรวจสอบเลขบัตรประชาชนหรือรหัสผู้ดูแลระบบ DEMI และรหัสผ่าน",
    });
    expect(mockedAuthenticateWithPassword).not.toHaveBeenCalled();
  });

  it("accepts a custom first-admin identifier at the login transport boundary", async () => {
    mockedAuthenticateWithPassword.mockResolvedValue({
      status: "AUTHORIZED",
      actor: {
        userId: "user-1",
        personId: "person-1",
        roles: [],
        hospitalMemberships: [],
        osmHospitalRelationships: [],
      },
    });

    await loginAction(
      initialLoginActionState,
      createLoginFormData("DEMI-ADMIN-ROOT", "valid-password"),
    );

    expect(mockedAuthenticateWithPassword).toHaveBeenCalledWith({
      nationalId: "DEMI-ADMIN-ROOT",
      password: "valid-password",
    }, { clientIpAddress: "192.0.2.1" });
    expect(mockedRedirect).toHaveBeenCalledWith("/app");
  });

  it("returns an invitation-fragment link to the authenticated recipient after login", async () => {
    mockedAuthenticateWithPassword.mockResolvedValue({
      status: "AUTHORIZED",
      actor: {
        userId: "user-1",
        personId: "person-1",
        roles: [],
        hospitalMemberships: [],
        osmHospitalRelationships: [],
      },
    });
    const formData = createLoginFormData("DEMI-ADMIN-ROOT", "valid-password");
    formData.set("returnTo", `/app/family/invitations#${"a".repeat(43)}`);

    await loginAction(initialLoginActionState, formData);

    expect(mockedRedirect).toHaveBeenCalledWith(`/app/family/invitations#${"a".repeat(43)}`);
  });

  it("returns the authorized user to LINE account management after login", async () => {
    mockedAuthenticateWithPassword.mockResolvedValue({
      status: "AUTHORIZED",
      actor: {
        userId: "user-1",
        personId: "person-1",
        roles: [],
        hospitalMemberships: [],
        osmHospitalRelationships: [],
      },
    });
    const formData = createLoginFormData("DEMI-ADMIN-ROOT", "valid-password");
    formData.set("returnTo", "/line/account");

    await loginAction(initialLoginActionState, formData);

    expect(mockedRedirect).toHaveBeenCalledWith("/line/account");
  });

  it("returns the authorized user to an exact quick-action destination after login", async () => {
    mockedAuthenticateWithPassword.mockResolvedValue({
      status: "AUTHORIZED",
      actor: {
        userId: "user-1",
        personId: "person-1",
        roles: [],
        hospitalMemberships: [],
        osmHospitalRelationships: [],
      },
    });
    const formData = createLoginFormData("DEMI-ADMIN-ROOT", "valid-password");
    formData.set("returnTo", "/app/patients/assigned?task=screening");

    await loginAction(initialLoginActionState, formData);

    expect(mockedRedirect).toHaveBeenCalledWith("/app/patients/assigned?task=screening");
  });

  it.each([
    "/app/settings", "https://attacker.example/", "/line/account/settings",
  ]) ("does not allow a caller to redirect login to %s", async (returnTo) => {
    mockedAuthenticateWithPassword.mockResolvedValue({
      status: "AUTHORIZED",
      actor: {
        userId: "user-1",
        personId: "person-1",
        roles: [],
        hospitalMemberships: [],
        osmHospitalRelationships: [],
      },
    });
    const formData = createLoginFormData("DEMI-ADMIN-ROOT", "valid-password");
    formData.set("returnTo", returnTo);

    await loginAction(initialLoginActionState, formData);

    expect(mockedRedirect).toHaveBeenCalledWith("/app");
  });

  it("tells a blocked person to wait, without the key, the count or the exact time", async () => {
    mockedAuthenticateWithPassword.mockResolvedValue({ status: "THROTTLED" });
    await expect(loginAction(initialLoginActionState, createLoginFormData("1000000000009", "right-password"))).resolves.toEqual({
      status: "ERROR",
      code: "ATTEMPT_LIMIT",
      message: "เข้าสู่ระบบไม่สำเร็จหลายครั้ง กรุณารอ 15 นาทีแล้วลองใหม่ หากจำรหัสผ่านไม่ได้ ให้กด “ลืมรหัสผ่าน”",
    });
  });

  it("maps invalid credentials to a generic Thai response", async () => {
    mockedAuthenticateWithPassword.mockResolvedValue({ status: "INVALID_CREDENTIALS" });

    const result = await loginAction(
      initialLoginActionState,
      createLoginFormData("1000000000009", "wrong-password"),
    );
    const unknownIdentityResult = await loginAction(
      initialLoginActionState,
      createLoginFormData("1234567890121", "wrong-password"),
    );

    expect(result).toEqual({
      status: "ERROR",
      code: "INVALID_CREDENTIALS",
      message: "ข้อมูลเข้าสู่ระบบไม่ถูกต้อง กรุณาตรวจสอบแล้วลองอีกครั้ง",
    });
    expect(unknownIdentityResult).toEqual(result);
    expect(JSON.stringify(result)).not.toContain("1000000000009");
    expect(JSON.stringify(result)).not.toContain("wrong-password");

    mockedAuthenticateWithPassword.mockResolvedValue({ status: "APPLICATION_ACCESS_DENIED", reason: "ACCOUNT_NOT_ACTIVE" });
    const unavailableAccountResult = await loginAction(
      initialLoginActionState,
      createLoginFormData("1000000000009", "correct-password"),
    );
    expect(unavailableAccountResult).toEqual(result);
  });

  it("sanitizes authentication infrastructure failures", async () => {
    mockedAuthenticateWithPassword.mockRejectedValue(
      new Error("raw provider response must not reach the client"),
    );

    const result = await loginAction(
      initialLoginActionState,
      createLoginFormData("1000000000009", "valid-password"),
    );

    expect(result).toEqual({
      status: "ERROR",
      code: "AUTH_INFRASTRUCTURE_FAILURE",
      message: "ขณะนี้เข้าสู่ระบบไม่ได้ กรุณาลองอีกครั้ง",
    });
    expect(JSON.stringify(result)).not.toContain("raw provider response");
  });

  it("maps a provider-wide rate limit to a retry-later Thai response", async () => {
    mockedAuthenticateWithPassword.mockRejectedValue(new AuthProviderRateLimitedError());

    const result = await loginAction(
      initialLoginActionState,
      createLoginFormData("1000000000009", "valid-password"),
    );

    expect(result).toEqual({
      status: "ERROR",
      code: "RATE_LIMIT",
      message: "ระบบมีผู้ใช้งานจำนวนมากในขณะนี้ กรุณาลองใหม่ในอีกสักครู่",
    });
    expect(mockedRedirect).not.toHaveBeenCalled();
  });

  it("redirects to login only after sign-out succeeds", async () => {
    mockedSignOutCurrentDevice.mockResolvedValue({ registry: "REVOKED" });

    await logoutAction(initialLogoutActionState, new FormData());

    expect(mockedRevalidatePath).toHaveBeenCalledWith("/", "layout");
    expect(mockedRedirect).toHaveBeenCalledWith("/login");
  });

  it("keeps the user on the page with a safe error when sign-out fails", async () => {
    mockedSignOutCurrentDevice.mockRejectedValue(new Error("raw provider failure"));

    const result = await logoutAction(initialLogoutActionState, new FormData());

    expect(result).toEqual({
      status: "ERROR",
      message: "ไม่สามารถออกจากระบบได้ กรุณาลองใหม่อีกครั้ง",
    });
    expect(mockedRedirect).not.toHaveBeenCalled();
  });

  it("ends only the DEMI session and returns to the LINE account screen after login", async () => {
    mockedSignOutCurrentDevice.mockResolvedValue({ registry: "REVOKED" });

    await switchDemiAccountForLineAction(initialLogoutActionState, new FormData());

    expect(mockedSignOutCurrentDevice).toHaveBeenCalledOnce();
    expect(mockedRedirect).toHaveBeenCalledWith("/login?returnTo=%2Fline%2Faccount");
  });

  it("does not leave the LINE screen when the DEMI sign-out fails", async () => {
    mockedSignOutCurrentDevice.mockRejectedValue(new Error("raw provider failure"));

    const result = await switchDemiAccountForLineAction(initialLogoutActionState, new FormData());

    expect(result).toEqual({ status: "ERROR", message: "ไม่สามารถออกจากระบบได้ กรุณาลองใหม่อีกครั้ง" });
    expect(mockedRedirect).not.toHaveBeenCalled();
  });
});
