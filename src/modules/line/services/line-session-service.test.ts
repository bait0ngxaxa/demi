import { beforeEach, describe, expect, it, vi } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import { getServerSupabaseClient } from "@/lib/auth/supabase-server";

import { getCurrentLineSession, hashLineSessionId, lineRecoveryHandoffScope } from "./line-session-service";

vi.mock("@/lib/db/prisma", () => ({ getPrisma: vi.fn() }));
vi.mock("@/lib/auth/supabase-server", () => ({ getServerSupabaseClient: vi.fn() }));
const authorize = vi.hoisted(() => vi.fn());
vi.mock("@/modules/auth/services/account-session-registry", () => ({ authorizeAccountSession: authorize }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("@/lib/env/server", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/env/server")>(),
  getServerEnv: () => ({ NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co", IDENTITY_HASH_SECRET: "line-test-identity-hash-secret-at-least-32" }),
}));

const authSubject = "5e0b6a1e-7c2f-4f7c-9d55-6a3c1c0e9f11";
const issuer = "https://test.supabase.co/auth/v1";
const claimsFor = (session_id: string, overrides: Record<string, unknown> = {}) => ({
  sub: authSubject, session_id, iss: issuer, aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 600, ...overrides,
});
const demiUserId = "83da3ab8-2895-4cab-bb63-19f807246288";
const sessionId = "70f59f2e-c97a-46d2-8c9f-bf35de411057";

describe("exact Supabase session binding", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    authorize.mockResolvedValue("ALLOWED");
    vi.stubEnv("DEMI_LINE_LOGIN_CHANNEL_ID", "1234567890");
    vi.stubEnv("DEMI_LINE_PUBLIC_ORIGIN", "https://demi.example.org");
    vi.stubEnv("IDENTITY_HASH_SECRET", "line-test-identity-hash-secret-at-least-32");
    vi.mocked(getPrisma).mockReturnValue({
      user: { findUnique: vi.fn().mockResolvedValue({ id: demiUserId }) },
    } as unknown as ReturnType<typeof getPrisma>);
  });

  /**
   * Faithful to the SDK shape: getClaims(jwt) and getUser(jwt) answer for the given bearer, while calls without one
   * would read whatever session storage holds at that moment (`ambient`).
   */
  function setAuth(claims: Record<string, unknown>, returnedSubject = authSubject, ambient?: Record<string, unknown>) {
    const auth = {
      getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: "bearer-a" } }, error: null }),
      getClaims: vi.fn(async (jwt?: string) => ({ data: { claims: jwt === "bearer-a" ? claims : ambient ?? claims }, error: null })),
      getUser: vi.fn(async (jwt?: string) => jwt === "bearer-a" || !ambient
        ? { data: { user: { id: returnedSubject } }, error: null }
        : { data: { user: { id: authSubject } }, error: null }),
    };
    vi.mocked(getServerSupabaseClient).mockResolvedValue({ auth } as unknown as Awaited<ReturnType<typeof getServerSupabaseClient>>);
    return auth;
  }

  it("derives a Recovery handoff scope unique to one DEMI User and session without exposing either", () => {
    const own = { userId: demiUserId, sessionHash: hashLineSessionId(sessionId) };
    const scope = lineRecoveryHandoffScope(own);
    expect(scope).toMatch(/^[a-f0-9]{64}$/u);
    expect(lineRecoveryHandoffScope({ ...own })).toBe(scope);
    expect(lineRecoveryHandoffScope({ ...own, userId: "93da3ab8-2895-4cab-bb63-19f807246288" })).not.toBe(scope);
    expect(lineRecoveryHandoffScope({ ...own, sessionHash: hashLineSessionId("80f59f2e-c97a-46d2-8c9f-bf35de411057") })).not.toBe(scope);
    expect(scope).not.toContain(demiUserId.replaceAll("-", "")); expect(scope).not.toBe(own.sessionHash);
  });

  it("verifies claims and the provider user for the same bearer, even when storage holds another session", async () => {
    const other = "1c712ccc-5a39-4628-98e3-d0a33b133baf";
    const auth = setAuth(claimsFor(sessionId), authSubject, claimsFor(other));
    const current = await getCurrentLineSession();
    expect(auth.getClaims).toHaveBeenCalledWith("bearer-a");
    expect(auth.getUser).toHaveBeenCalledWith("bearer-a");
    expect(auth.getClaims).not.toHaveBeenCalledWith();
    expect(auth.getUser).not.toHaveBeenCalledWith();
    expect(current.sessionHash).toBe(hashLineSessionId(sessionId));
    expect(authorize).toHaveBeenCalledWith({ userId: demiUserId }, current.accountSessionHash, "REQUEST", null);
  });

  it.each([
    ["no stored session", { data: { session: null }, error: null }],
    ["a session read error", { data: { session: null }, error: new Error("storage") }],
  ])("rejects %s before any provider verification", async (_label, captured) => {
    const auth = setAuth(claimsFor(sessionId));
    auth.getSession.mockResolvedValue(captured);
    await expect(getCurrentLineSession()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(auth.getClaims).not.toHaveBeenCalled();
    expect(auth.getUser).not.toHaveBeenCalled();
  });

  it.each([
    ["expired", { exp: Math.floor(Date.now() / 1000) - 1 }],
    ["foreign issuer", { iss: "https://evil.example/auth/v1" }],
    ["wrong audience", { aud: "anon" }],
    ["non-UUID session", { session_id: "not-a-uuid" }],
  ])("rejects %s claims", async (_label, overrides) => {
    setAuth(claimsFor(sessionId, overrides));
    await expect(getCurrentLineSession()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(authorize).not.toHaveBeenCalled();
  });

  it("rejects a provider verification failure for the bearer", async () => {
    const auth = setAuth(claimsFor(sessionId));
    auth.getUser.mockResolvedValue({ data: { user: null }, error: new Error("session_not_found") } as never);
    await expect(getCurrentLineSession()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(authorize).not.toHaveBeenCalled();
  });

  it("maps the verified auth subject to exact DEMI User and returns only a session hash", async () => {
    setAuth(claimsFor(sessionId));
    const current = await getCurrentLineSession();
    expect(current.userId).toBe(demiUserId);
    expect(current.sessionHash).toBe(hashLineSessionId(sessionId));
    expect(current.sessionHash).not.toContain(sessionId);
    expect(vi.mocked(getPrisma).mock.results[0]?.value.user.findUnique).toHaveBeenCalledWith({
      where: {
        authSubject,
        // Review F-09: an unsettled password change quarantines the LINE account APIs as well.
        AND: { OR: [
          { passwordChangeOperationId: null },
          { passwordChangeReconciliationRequiredAt: null, passwordChangeStartedAt: { gt: expect.any(Date) } },
        ] },
      },
      select: { id: true },
    });
  });

  it("takes the password sign-in time only from the claims verified for the captured bearer", async () => {
    const signedInAt = Math.floor(Date.now() / 1000) - 120;
    const amr = [{ method: "password", timestamp: signedInAt }];
    setAuth(claimsFor(sessionId, { amr }), authSubject, claimsFor(sessionId, { amr: [{ method: "password", timestamp: signedInAt + 100 }] }));
    expect((await getCurrentLineSession()).passwordAuthenticatedAt).toEqual(new Date(signedInAt * 1000));
    setAuth(claimsFor(sessionId, { amr: ["password"], iat: signedInAt }));
    expect((await getCurrentLineSession()).passwordAuthenticatedAt).toBeNull();
  });

  it.each(["REVOKED", "CONFLICT"])("rejects a %s DEMI account session and propagates registry outages", async (decision) => {
    setAuth(claimsFor(sessionId));
    authorize.mockResolvedValueOnce(decision);
    await expect(getCurrentLineSession()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(authorize).toHaveBeenCalledWith({ userId: demiUserId }, expect.stringMatching(/^[a-f0-9]{64}$/u), "REQUEST", null);
    authorize.mockRejectedValueOnce(Object.assign(new Error("unavailable"), { code: "INFRASTRUCTURE" }));
    await expect(getCurrentLineSession()).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
  });

  it("rejects missing session_id and mismatched current Supabase user", async () => {
    setAuth(claimsFor(sessionId, { session_id: undefined }));
    await expect(getCurrentLineSession()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    setAuth(claimsFor(sessionId), "93da3ab8-2895-4cab-bb63-19f807246288");
    await expect(getCurrentLineSession()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("rejects an authenticated provider identity that has no DEMI User mapping", async () => {
    setAuth(claimsFor(sessionId));
    vi.mocked(getPrisma).mockReturnValue({
      user: { findUnique: vi.fn().mockResolvedValue(null) },
    } as unknown as ReturnType<typeof getPrisma>);
    await expect(getCurrentLineSession()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("produces different hashes for different sessions", () => {
    expect(hashLineSessionId(sessionId)).not.toBe(hashLineSessionId("1c712ccc-5a39-4628-98e3-d0a33b133baf"));
  });
});
