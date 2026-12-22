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
  };
  mocks.client.mockResolvedValue({ auth }); return auth;
}
describe("Auth-owned current live exact-session verification", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.env.mockReturnValue({ NEXT_PUBLIC_SUPABASE_URL: "https://test.supabase.co", NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon" }); mocks.owner.mockResolvedValue({ id: "canonical-owner", status: "ACTIVE" }); mocks.authorize.mockResolvedValue("ALLOWED"); });
  it.each(["REVOKED", "CONFLICT"])("rejects a %s registry decision for the verified session", async (decision) => {
    provider(); mocks.authorize.mockResolvedValue(decision);
    await expect(getLiveExactSession()).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(mocks.authorize).toHaveBeenCalledWith({ userId: "canonical-owner" }, "digest:" + sessionId, "REQUEST", expect.any(String));
  });
  it("keeps a registry outage a service failure", async () => {
    provider(); mocks.authorize.mockRejectedValue(Object.assign(new Error("db down"), { code: "INFRASTRUCTURE" }));
    await expect(getLiveExactSession()).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
  });
  it("ends other provider sessions once, through the real SDK, with the verified JWT and an explicit outcome", async () => {
    provider();
    const requests: { url: string; authorization: string | null }[] = [];
    let respond: () => Promise<Response> = async () => new Response(null, { status: 204 });
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      requests.push({ url: String(input), authorization: new Headers(init?.headers).get("authorization") });
      return respond();
    });
    try {
      const live = await getLiveExactSessionWithProviderLogout();
      expect(live).toMatchObject({ userId: "canonical-owner", sessionHash: "digest:" + sessionId });
      expect(JSON.stringify(live)).not.toContain("captured-jwt");
      expect(requests).toEqual([]);
      expect(await live.signOutProviderSessions("others")).toBe("CONFIRMED");
      expect(requests).toEqual([{ url: "https://test.supabase.co/auth/v1/logout?scope=others", authorization: "Bearer captured-jwt" }]);
      // One shot: a second call sends nothing and confirms nothing.
      expect(await live.signOutProviderSessions("others")).toBe("UNCONFIRMED");
      expect(requests).toHaveLength(1);
      // The SDK's own signOut() would report 401/403/404 as success; here every Auth API error is FAILED.
      for (const [status, code] of [[401, "bad_jwt"], [403, "session_not_found"], [404, "user_not_found"]] as const) {
        respond = async () => Response.json({ code, msg: "denied" }, { status });
        expect(await (await getLiveExactSessionWithProviderLogout()).signOutProviderSessions("others"), String(status)).toBe("FAILED");
      }
      // A 5xx may or may not have been applied: the SDK raises a retryable fetch error, reported as UNCONFIRMED.
      for (const status of [500, 503]) {
        respond = async () => Response.json({ code: "unexpected_failure", msg: "error" }, { status });
        expect(await (await getLiveExactSessionWithProviderLogout()).signOutProviderSessions("others"), String(status)).toBe("UNCONFIRMED");
      }
      respond = async () => { throw new TypeError("fetch failed"); };
      expect(await (await getLiveExactSessionWithProviderLogout()).signOutProviderSessions("others")).toBe("UNCONFIRMED");
      respond = async () => { throw new DOMException("The operation timed out.", "TimeoutError"); };
      expect(await (await getLiveExactSessionWithProviderLogout()).signOutProviderSessions("global")).toBe("UNCONFIRMED");
      expect(requests.at(-1)?.url).toBe("https://test.supabase.co/auth/v1/logout?scope=global");
    } finally {
      vi.unstubAllGlobals();
    }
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
