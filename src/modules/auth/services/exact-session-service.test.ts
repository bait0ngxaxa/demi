import { maxHeaderSize } from "node:http";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ client: vi.fn(), owner: vi.fn(), env: vi.fn(), authorize: vi.fn() }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130" }) }));
vi.mock("./account-session-registry", () => ({ authorizeAccountSession: mocks.authorize }));
vi.mock("./account-session-identity", () => ({ hashAccountSessionId: (id: string) => "digest:" + id }));
vi.mock("@/lib/auth/supabase-server", () => ({ getServerSupabaseClient: mocks.client }));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => ({ user: { findUnique: mocks.owner } }) }));
vi.mock("@/lib/env/server", () => ({ getServerEnv: mocks.env }));
import { getLiveExactSession, getLiveExactSessionWithProviderLogout } from "./exact-session-service";

const subject = randomUUID(); const sessionId = randomUUID();
const claims = (): Record<string, unknown> => ({ sub: subject, session_id: sessionId, iss: "https://test.supabase.co/auth/v1", aud: "authenticated", exp: Math.floor(Date.now() / 1000) + 60 });
function provider(values = claims()) {
  const auth = {
    getSession: vi.fn(async () => ({ data: { session: { access_token: "captured-jwt" } }, error: null })),
    getClaims: vi.fn(async () => ({ data: { claims: values }, error: null })),
    getUser: vi.fn(async () => ({ data: { user: { id: subject } }, error: null })),
    admin: { signOut: vi.fn(async (): Promise<{ error: unknown }> => ({ error: null })) },
  };
  mocks.client.mockResolvedValue({ auth }); return auth;
}
describe("Auth-owned current live exact-session verification", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.env.mockReturnValue({ NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co" }); mocks.owner.mockResolvedValue({ id: "canonical-owner", status: "ACTIVE" }); mocks.authorize.mockResolvedValue("ALLOWED"); });
  it.each(["REVOKED", "CONFLICT"])("rejects a %s registry decision for the verified session", async (decision) => {
    provider(); mocks.authorize.mockResolvedValue(decision);
    await expect(getLiveExactSession()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(mocks.authorize).toHaveBeenCalledWith({ userId: "canonical-owner" }, "digest:" + sessionId, "REQUEST", expect.any(String));
  });
  it("keeps a registry outage a service failure", async () => {
    provider(); mocks.authorize.mockRejectedValue(Object.assign(new Error("db down"), { code: "INFRASTRUCTURE" }));
    await expect(getLiveExactSession()).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
  });
  it("signs out other provider sessions once, with the verified JWT, and reports provider errors", async () => {
    const auth = provider();
    const live = await getLiveExactSessionWithProviderLogout();
    expect(live).toMatchObject({ userId: "canonical-owner", sessionHash: "digest:" + sessionId });
    expect(JSON.stringify(live)).not.toContain("captured-jwt");
    expect(auth.admin.signOut).not.toHaveBeenCalled();
    expect(await live.signOutOtherProviderSessions()).toBe("CONFIRMED");
    expect(auth.admin.signOut).toHaveBeenCalledWith("captured-jwt", "others");
    expect(await live.signOutOtherProviderSessions()).toBe("FAILED");
    expect(auth.admin.signOut).toHaveBeenCalledOnce();
    // The SDK's own signOut would swallow these; the admin endpoint result is reported as is.
    for (const error of [{ status: 403, code: "session_not_found" }, { status: 401 }, { status: 503 }]) {
      auth.admin.signOut.mockResolvedValueOnce({ error });
      expect(await (await getLiveExactSessionWithProviderLogout()).signOutOtherProviderSessions()).toBe("FAILED");
    }
    auth.admin.signOut.mockRejectedValueOnce(new Error("network"));
    expect(await (await getLiveExactSessionWithProviderLogout()).signOutOtherProviderSessions()).toBe("FAILED");
  });
  it("uses one captured JWT for both verified claims and uncached provider liveness", async () => {
    const auth = provider();
    expect(await getLiveExactSession()).toMatchObject({ userId: "canonical-owner", sessionId });
    expect(auth.getClaims).toHaveBeenCalledWith("captured-jwt"); expect(auth.getUser).toHaveBeenCalledWith("captured-jwt");
    expect(auth.getSession).toHaveBeenCalledOnce();
    await getLiveExactSession(); expect(auth.getUser).toHaveBeenCalledTimes(2);
  });
  it("rejects an audience list larger than the session transport", async () => {
    const auth = provider({ ...claims(), aud: Array.from({ length: maxHeaderSize + 1 }, () => "authenticated") });
    await expect(getLiveExactSession()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(auth.getUser).not.toHaveBeenCalled();
  });
  it.each([
    { exp: 1 }, { sub: "not-uuid" }, { session_id: "invalid" }, { iss: "https://evil.example/auth/v1" }, { aud: "anon" },
  ])("rejects invalid verified claims %j", async (changes) => {
    const auth = provider({ ...claims(), ...changes });
    await expect(getLiveExactSession()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(auth.getUser).not.toHaveBeenCalled(); expect(mocks.owner).not.toHaveBeenCalled();
  });
  it("rejects provider subject mismatch", async () => {
    const auth = provider(); auth.getUser.mockResolvedValue({ data: { user: { id: randomUUID() } }, error: null });
    await expect(getLiveExactSession()).rejects.toMatchObject({ code: "UNAUTHENTICATED" }); expect(mocks.owner).not.toHaveBeenCalled();
  });
  it.each(["claims", "live"])("does not refresh/fallback after %s denial or outage", async (stage) => {
    const auth = provider();
    if (stage === "claims") auth.getClaims.mockRejectedValue(new Error("provider response JWT=private")); else auth.getUser.mockRejectedValue(new Error("unavailable"));
    await expect(getLiveExactSession()).rejects.toMatchObject({ code: "INFRASTRUCTURE" }); expect(auth.getSession).toHaveBeenCalledOnce();
  });
  it("requires ACTIVE canonical owner", async () => {
    provider(); mocks.owner.mockResolvedValue({ id: "canonical-owner", status: "SUSPENDED" });
    await expect(getLiveExactSession()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
  it("rejects an old provider session after canonical authSubject switches, even while fake getUser still accepts its JWT", async () => {
    let canonicalAuthSubject = subject;
    mocks.owner.mockImplementation(async (query: { where: { authSubject: string } }) =>
      query.where.authSubject === canonicalAuthSubject ? { id: "canonical-owner", status: "ACTIVE" } : null,
    );
    const auth = provider();

    await expect(getLiveExactSession()).resolves.toMatchObject({ userId: "canonical-owner", authSubject: subject });
    canonicalAuthSubject = randomUUID();

    await expect(getLiveExactSession()).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(auth.getUser).toHaveBeenCalledTimes(2);
    expect(mocks.owner).toHaveBeenLastCalledWith(expect.objectContaining({ where: expect.objectContaining({ authSubject: subject }) }));
  });
});
