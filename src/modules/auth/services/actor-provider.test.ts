import { createHmac, randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createActorProvider } from "./actor-provider";
import { authenticateWithPassword, signOutCurrentDevice } from "./authentication-service";
import { resolveCurrentActorAccess, type ActorUserRecord } from "./actor-context-service";

const observe = vi.hoisted(() => vi.fn());
const capture = vi.hoisted(() => vi.fn());
const signedOut = vi.hoisted(() => vi.fn());
vi.mock("./account-session-registry", () => ({
  authorizeAccountSession: observe, captureLoginGeneration: capture, revokeCurrentAccountSessionOnSignOut: signedOut,
}));
const owner = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => ({ user: { findUnique: owner } }) }));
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
}), getIdentityHashWrapKeys: () => [] }));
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
  owner.mockReset().mockResolvedValue({ id: record.id });
  signedOut.mockReset().mockResolvedValue(true);
  observe.mockResolvedValue("ALLOWED");
  capture.mockResolvedValue({ userId: record.id, generation: 3 });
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
  const control = { rejectAfter: Infinity, redirected: false, responseUrl: origin + "/auth/v1/user", logoutStatus: 204 };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const grant = new URL(url).searchParams.get("grant_type");
    if (new URL(url).pathname.endsWith("/logout")) {
      calls.push("logout:" + new URL(url).searchParams.get("scope"));
      return control.logoutStatus === 204 ? new Response(null, { status: 204 })
        : Response.json({ code: control.logoutStatus === 401 ? "bad_jwt" : "unexpected_failure", msg: "x" }, { status: control.logoutStatus });
    }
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
  // The generation read before the password grant travels with the login to enrollment (ADR-0040).
  expect(capture).toHaveBeenCalledWith(sub);
  expect(observe).toHaveBeenCalledWith(expect.objectContaining({ userId: record.id }), digest(id), "LOGIN", "Android Mobile Line/14",
    expect.any(Date), { userId: record.id, generation: 3 });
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
  if (["malformed", "redirect", "destination"].includes(reason)) {
    // Our own transport evidence failed: a service error, the provider session is left alone.
    expect(events).not.toContain("SIGNED_OUT");
    expect([...jar.values()].some(Boolean)).toBe(true);
  } else {
    // The provider-issued session is unusable for DEMI: only that new session is ended locally, so no cookie remains.
    expect(events).toContain("SIGNED_OUT");
    expect([...jar.values()].some(Boolean)).toBe(false);
  }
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
  expect(observe).toHaveBeenCalledWith(expect.objectContaining({ userId: record.id }), digest(first), "REQUEST", expect.any(String), expect.any(Date), undefined);
  expect(observe).toHaveBeenCalledWith(expect.objectContaining({ userId: record.id }), digest(second), "REQUEST", expect.any(String), expect.any(Date), undefined);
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

describe("explicit sign-out of this device (ADR-0040)", () => {
  it("marks only the verified session signed out, then ends it locally and clears the cookies", async () => {
    const id = randomUUID();
    const { calls } = fixture(token(id));
    await login();
    calls.length = 0;
    expect(await signOutCurrentDevice()).toEqual({ registry: "REVOKED" });
    expect(owner).toHaveBeenCalledWith({ where: { authSubject: sub }, select: { id: true } });
    expect(signedOut).toHaveBeenCalledWith(record.id, digest(id));
    expect(calls).toEqual(["/auth/v1/user", "logout:local"]);
    expect([...jar.values()].some(Boolean)).toBe(false);
    expect(observe).toHaveBeenCalledTimes(1); // only the login: sign-out never authorizes or enrolls
  });

  it("still signs out locally when the registry is unavailable, without leaking evidence", async () => {
    const id = randomUUID();
    const { calls } = fixture(token(id));
    await login();
    calls.length = 0;
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    signedOut.mockRejectedValueOnce(new Error("connection refused " + token(id)));
    expect(await signOutCurrentDevice()).toEqual({ registry: "UNAVAILABLE" });
    expect(calls).toEqual(["/auth/v1/user", "logout:local"]);
    expect([...jar.values()].some(Boolean)).toBe(false);
    expect(JSON.stringify(log.mock.calls)).not.toContain(token(id));
  });

  it("changes nothing in the registry for a session the provider already ended, and clears the cookies", async () => {
    const { calls, control } = fixture(token(randomUUID()));
    await login();
    calls.length = 0;
    control.rejectAfter = 1;
    expect(await signOutCurrentDevice()).toEqual({ registry: "UNCHANGED" });
    expect(signedOut).not.toHaveBeenCalled();
    expect([...jar.values()].some(Boolean)).toBe(false);
    expect(calls.filter(call => call.startsWith("logout"))).not.toContain("logout:global");
  });

  it("never trusts unverified cookie contents for the registry when transport evidence is missing", async () => {
    const { control } = fixture(token(randomUUID()));
    await login();
    control.redirected = true;
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await signOutCurrentDevice()).toEqual({ registry: "UNAVAILABLE" });
    expect(signedOut).not.toHaveBeenCalled();
    expect([...jar.values()].some(Boolean)).toBe(false);
  });

  it("clears local cookies when the provider rejects or cannot process the logout", async () => {
    const { control } = fixture(token(randomUUID()));
    await login();
    control.logoutStatus = 401;
    expect(await signOutCurrentDevice()).toEqual({ registry: "REVOKED" });
    expect([...jar.values()].some(Boolean)).toBe(false);

    fixture(token(randomUUID())).control.logoutStatus = 503;
    await login();
    // Unchanged reporting: the action shows its retry message, but the SDK has already removed the local session.
    await expect(signOutCurrentDevice()).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
    expect([...jar.values()].some(Boolean)).toBe(false);
  });
});
