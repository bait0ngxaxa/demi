import { createHmac, randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createActorProvider } from "./actor-provider";
import { authenticateWithPassword } from "./authentication-service";
import { resolveCurrentActorAccess, type ActorUserRecord } from "./actor-context-service";

const observe = vi.hoisted(() => vi.fn());
vi.mock("./account-session-registry", () => ({ authorizeAccountSession: observe }));
let jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ "user-agent": "Android Mobile Line/14" }),
  cookies: async () => {
    const current = jar;
    return {
      getAll: () => Array.from(current, ([name, value]) => ({ name, value })),
      set: (name: string, value: string) => current.set(name, value),
    };
  },
}));
const key = randomUUID();
const origin = "https://example.supabase.co";
vi.mock("@/lib/env/server", () => ({ getServerEnv: () => ({
  NEXT_PUBLIC_SUPABASE_URL: origin, NEXT_PUBLIC_SUPABASE_ANON_KEY: "anonymous", IDENTITY_HASH_SECRET: key,
}) }));
const events: string[] = [];
vi.mock("@/lib/auth/supabase-server", async importOriginal => {
  const actual = await importOriginal<typeof import("@/lib/auth/supabase-server")>();
  return {
    async getServerSupabaseClient(options: Parameters<typeof actual.getServerSupabaseClient>[0]) {
      const client = await actual.getServerSupabaseClient(options);
      client.auth.onAuthStateChange(event => { events.push(event); });
      return client;
    },
  };
});

beforeEach(() => {
  observe.mockResolvedValue("ALLOWED");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  observe.mockReset();
  events.length = 0;
  jar.clear();
});

const sub = randomUUID();
const record: ActorUserRecord = { id: randomUUID(), personId: randomUUID(), status: "ACTIVE",
  roles: [], hospitalMemberships: [], osmHospitalRelationships: [] };
const store = { findUserByAuthSubject: async () => record };
const exp = Math.floor(Date.now()/1000) + 3600;
const encode = (part: unknown) => Buffer.from(JSON.stringify(part)).toString("base64url");
function token(session_id: string, overrides: Record<string, unknown> = {}) {
  return [encode({ alg: "HS256", typ: "JWT" }), encode({ sub, session_id, exp,
    aud: "authenticated", iss: origin + "/auth/v1", ...overrides }), encode("signature")].join(".");
}
const digest = (id: string) => createHmac("sha256", key).update("DEMI_ACCOUNT_SESSION_V1:" + id).digest("hex");

function fixture(jwt: string, renewed = jwt) {
  const user = { id: sub, aud: "authenticated", user_metadata: {}, app_metadata: {} };
  const calls: string[] = [];
  const requests: (string | null)[] = [];
  const control = { rejectAfter: Infinity, redirected: false, responseUrl: origin + "/auth/v1/user" };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const grant = new URL(url).searchParams.get("grant_type");
    calls.push(grant ?? new URL(url).pathname);
    if (grant) return Response.json({
      access_token: grant === "refresh_token" ? renewed : jwt, refresh_token: randomUUID(),
      token_type: "bearer", expires_in: 3600, expires_at: exp + (grant === "refresh_token" ? 3600 : 0), user,
    });
    if (!url.endsWith("/user")) throw new Error("Unexpected request");
    requests.push(new Headers(init.headers).get("authorization"));
    const response = requests.length > control.rejectAfter
      ? Response.json({ error_code: "session_not_found" }, { status: 403 }) : Response.json(user);
    return Object.defineProperties(response, {
      url: { value: control.responseUrl }, redirected: { value: control.redirected },
    });
  });
  return { calls, requests, control };
}

function login() {
  return authenticateWithPassword({ nationalId: "1000000000009", password: "valid-password" }, {
    actorStore: store, resolveLoginIdentity: async () => ({ authSubject: sub, providerLoginAlias: "test@example.org" }),
    attemptThrottle: { isBlocked: async () => false, recordFailure: vi.fn() },
  });
}

it("never performs a secondary /user that could sign out the primary session", async () => {
  const id = randomUUID();
  const { calls, control } = fixture(token(id));
  control.rejectAfter = 1;
  expect((await login()).status).toBe("AUTHORIZED");
  expect(calls).toEqual(["password", "/auth/v1/user"]);
  expect(observe).toHaveBeenCalledWith(expect.objectContaining({ userId: record.id }), digest(id), "LOGIN", "Android Mobile Line/14");
  expect([...jar.values()].some(Boolean)).toBe(true);
  const cookies = new Map(jar);
  control.rejectAfter = 2;
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  observe.mockRejectedValueOnce(new Error(token(id)));
  // A registry outage fails closed as a service failure: no access, but credentials are not cleared.
  await expect(resolveCurrentActorAccess(store)).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
  expect(calls).toEqual(["password", "/auth/v1/user", "/auth/v1/user"]);
  expect(jar).toEqual(cookies);
  expect(events).not.toContain("SIGNED_OUT");
  expect(log).toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toContain(token(id));
  expect(observe.mock.calls[1]?.slice(1, 3)).toEqual([digest(id), "REQUEST"]);
});

it("uses the renewed bearer once and leaves primary session_missing cleanup intact", async () => {
  const id = randomUUID();
  const jwt = token(id);
  const renewed = token(id, { exp: exp + 3600 });
  const { calls, requests, control } = fixture(jwt, renewed);
  await login();
  vi.spyOn(Date, "now").mockReturnValue(exp * 1000 + 1000);
  expect((await resolveCurrentActorAccess(store)).status).toBe("AUTHORIZED");
  expect(calls).toEqual(["password", "/auth/v1/user", "refresh_token", "/auth/v1/user"]);
  expect(requests).toEqual(["Bearer " + jwt, "Bearer " + renewed]);
  expect(observe.mock.calls.map(call => call[1])).toEqual([digest(id), digest(id)]);
  expect((await resolveCurrentActorAccess({ findUserByAuthSubject: async () => null })).status).toBe("APPLICATION_ACCESS_DENIED");
  control.rejectAfter = 3;
  expect((await resolveCurrentActorAccess(store)).status).toBe("UNAUTHENTICATED");
  expect(events).toContain("SIGNED_OUT");
  expect([...jar.values()].some(Boolean)).toBe(false);
  expect((await resolveCurrentActorAccess(store)).status).toBe("UNAUTHENTICATED");
  expect(observe).toHaveBeenCalledTimes(2);
});

it.each([
  ["malformed", "bad"], ["invalid session", token("bad")], ["issuer", token(randomUUID(), { iss: "wrong" })],
  ["audience", token(randomUUID(), { aud: "other" })], ["expired", token(randomUUID(), { exp: 1 })],
  ["subject", token(randomUUID(), { sub: randomUUID() })], ["redirect", token(randomUUID())],
  ["destination", token(randomUUID())],
])("denies %s evidence after provider success", async (reason, jwt) => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const { control } = fixture(jwt);
  control.redirected = reason === "redirect";
  if (reason === "destination") control.responseUrl = "https://other.invalid/auth/v1/user";
  await expect(login()).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
  expect(observe).not.toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toContain(jwt);
  expect(events).not.toContain("SIGNED_OUT");
  expect([...jar.values()].some(Boolean)).toBe(true);
});

it.each(["REVOKED", "CONFLICT"])("treats a %s registry decision as unauthenticated without clearing cookies", async decision => {
  const id = randomUUID();
  fixture(token(id));
  expect((await login()).status).toBe("AUTHORIZED");
  const cookies = new Map(jar);
  observe.mockResolvedValueOnce(decision);
  expect(await resolveCurrentActorAccess(store)).toEqual({ status: "UNAUTHENTICATED" });
  expect(observe.mock.calls[1]?.slice(1, 3)).toEqual([digest(id), "REQUEST"]);
  expect(jar).toEqual(cookies);
  expect(events).not.toContain("SIGNED_OUT");
});

it("keeps concurrent sessions for the same subject bound to their own successful requests", async () => {
  const first = randomUUID();
  const second = randomUUID();
  fixture(token(first));
  await login();
  const left = await createActorProvider("REQUEST");
  jar = new Map();
  fixture(token(second));
  await login();
  const right = await createActorProvider("REQUEST");
  observe.mockClear();
  await Promise.all([resolveCurrentActorAccess(store, left), resolveCurrentActorAccess(store, right)]);
  expect(observe).toHaveBeenCalledTimes(2);
  expect(observe).toHaveBeenCalledWith(expect.objectContaining({ userId: record.id }), digest(first), "REQUEST", expect.any(String));
  expect(observe).toHaveBeenCalledWith(expect.objectContaining({ userId: record.id }), digest(second), "REQUEST", expect.any(String));
});

it("cannot reuse a failed operation's bearer when the next response is ambiguous", async () => {
  const { control } = fixture(token(randomUUID()));
  await login();
  const client = await createActorProvider("REQUEST");
  control.rejectAfter = 1;
  expect((await resolveCurrentActorAccess(store, client)).status).toBe("UNAUTHENTICATED");
  await client.signInWithPassword({ email: "test@example.org", password: "valid-password" });
  control.rejectAfter = Infinity;
  control.redirected = true;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  await expect(resolveCurrentActorAccess(store, client)).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
  expect(observe).toHaveBeenCalledTimes(1);
});
