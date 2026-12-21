import { randomUUID } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { authenticateWithPassword } from "./authentication-service";
import { resolveCurrentActorAccess, type ActorUserRecord } from "./actor-context-service";

const observe = vi.hoisted(() => vi.fn());
vi.mock("./account-session-registry", () => ({ observeAccountSession: observe }));
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": "Android Mobile Line/14" }),
  cookies: async () => ({
    getAll: () => Array.from(jar, ([name, value]) => ({ name, value })),
    set: (name: string, value: string) => jar.set(name, value),
  }),
}));
const key = randomUUID();
const origin = "https://example.supabase.co";
vi.mock("@/lib/env/server", () => ({ getServerEnv: () => ({
  NEXT_PUBLIC_SUPABASE_URL: origin, NEXT_PUBLIC_SUPABASE_ANON_KEY: "anonymous", IDENTITY_HASH_SECRET: key,
}) }));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); jar.clear(); });

it("observes the actual SSR bearer on login and lazy resolution without changing denials or availability", async () => {
  const sub = randomUUID();
  const user = { id: sub, aud: "authenticated", user_metadata: {}, app_metadata: {} };
  const record: ActorUserRecord = { id: randomUUID(), personId: randomUUID(), status: "ACTIVE",
    roles: [], hospitalMemberships: [], osmHospitalRelationships: [] };
  const store = { findUserByAuthSubject: async () => record };
  const exp = Math.floor(Date.now()/1000) + 3600;
  const encode = (part: unknown) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const session_id = randomUUID();
  const jwt = [encode({ alg: "HS256", typ: "JWT" }), encode({ sub, session_id, exp,
    aud: "authenticated", iss: origin + "/auth/v1" }), encode("signature")].join(".");
  const requests: (string | null)[] = [];
  let refreshed = false;
  const renewed = [encode({ alg: "HS256", typ: "JWT" }), encode({ sub, session_id, exp: exp + 3600,
    aud: "authenticated", iss: origin + "/auth/v1" }), encode("renewed")].join(".");
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.includes("grant_type=refresh_token")) {
      refreshed = true;
      return Response.json({ access_token: renewed, refresh_token: randomUUID(), token_type: "bearer",
        expires_in: 3600, expires_at: exp + 3600, user });
    }
    if (url.includes("/token?")) return Response.json({
      access_token: jwt, refresh_token: randomUUID(), token_type: "bearer", expires_in: 3600, expires_at: exp, user,
    });
    if (!url.endsWith("/user")) throw new Error("Unexpected request");
    requests.push(new Headers(init.headers).get("authorization"));
    return Response.json(user);
  });
  const login = await authenticateWithPassword({ nationalId: "1000000000009", password: "valid-password" }, {
    actorStore: store, resolveLoginIdentity: async () => ({ authSubject: sub, providerLoginAlias: "test@example.org" }),
    attemptThrottle: { isBlocked: async () => false, recordFailure: vi.fn() },
  });
  expect(login.status).toBe("AUTHORIZED");
  expect(observe).toHaveBeenCalledWith(expect.objectContaining({ userId: record.id }), expect.stringMatching(/^[a-f0-9]{64}$/), "LOGIN", "Android Mobile Line/14");
  expect(requests).toEqual(["Bearer " + jwt, "Bearer " + jwt]);
  vi.spyOn(Date, "now").mockReturnValue(exp * 1000 + 1000);
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  observe.mockRejectedValueOnce(new Error(jwt));
  expect((await resolveCurrentActorAccess(store)).status).toBe("AUTHORIZED");
  expect(refreshed).toBe(true);
  expect(requests.slice(-2)).toEqual(["Bearer " + renewed, "Bearer " + renewed]);
  expect(observe.mock.calls[1]?.slice(1, 3)).toEqual([observe.mock.calls[0][1], "REQUEST"]);
  expect(log).toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toContain(jwt);
  expect((await resolveCurrentActorAccess({ findUserByAuthSubject: async () => null })).status).toBe("APPLICATION_ACCESS_DENIED");
  expect(observe).toHaveBeenCalledTimes(2);
});
