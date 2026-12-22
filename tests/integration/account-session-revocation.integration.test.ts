import { randomBytes, randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { afterAll, describe, expect, it, vi } from "vitest";
import { getPrisma } from "@/lib/db/prisma";
import * as audit from "@/modules/audit/services/audit-service";
import { hashAccountSessionId, type AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import {
  assertAccountSessionAllowedInTransaction,
  authorizeAccountSession,
  captureLoginGeneration,
  reconcileAccountSessionsAfterPasswordChangeInTransaction,
  revokeAllAccountSessionsInTransaction,
  revokeCurrentAccountSessionOnSignOut,
  type LoginGenerationCapture,
} from "@/modules/auth/services/account-session-registry";
import { changeAuthenticatedUserPassword } from "@/modules/account-security/services/password-change-service";
import { UnauthenticatedError } from "@/shared/errors/application-error";
import {
  ACCOUNT_SESSION_PAGE_SIZE,
  AccountSessionChangedError,
  listMyAccountSessions,
  revokeAllOtherMyAccountSessions,
  revokeMyAccountSession,
} from "@/modules/auth/services/account-session-management-service";
import type { ProviderInvalidationOutcome } from "@/modules/auth/services/exact-session-service";
import { assertRequiredActorSessionInTransaction, bindVerifiedAccountSession } from "@/modules/auth/services/verified-account-session";
import type { ActorContext } from "@/modules/auth/types/actor-context";

const db = getPrisma();
/** Two lists compared as a whole need the same stale cutoff. */
const fixedClock = { now: () => new Date("2026-12-22T03:24:00.000Z") };
const owners: string[] = [];
const people: string[] = [];
const hash = (): AccountSessionHash => randomBytes(32).toString("hex") as AccountSessionHash;
const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36";

async function account(): Promise<string> {
  const person = await db.person.create({ data: {
    identityKeyHash: randomBytes(32).toString("hex"), givenName: "ทดสอบ", familyName: "อุปกรณ์",
  } });
  const { id } = await db.user.create({ data: { personId: person.id, status: "ACTIVE", authSubject: randomUUID() } });
  people.push(person.id);
  owners.push(id);
  return id;
}

/** A device whose session was verified in this process, as getProtectedApplicationActor would bind it. */
async function device(userId: string, at = new Date()): Promise<{ actor: ActorContext; sessionHash: AccountSessionHash; id: string }> {
  const sessionHash = hash();
  expect(await authorizeAccountSession({ userId }, sessionHash, "LOGIN", ua, at)).toBe("ALLOWED");
  const actor: ActorContext = { userId, personId: randomUUID(), roles: [], hospitalMemberships: [], osmHospitalRelationships: [] };
  bindVerifiedAccountSession(actor, sessionHash);
  const { id } = await db.accountSession.findUniqueOrThrow({ where: { sessionHash }, select: { id: true } });
  return { actor, sessionHash, id };
}

function live(
  current: { actor: ActorContext; sessionHash: AccountSessionHash },
  outcome: ProviderInvalidationOutcome | (() => Promise<ProviderInvalidationOutcome>),
) {
  const signOutProviderSessions = vi.fn<(scope: "others" | "global") => Promise<ProviderInvalidationOutcome>>(
    async () => typeof outcome === "function" ? outcome() : outcome);
  return {
    signOutProviderSessions,
    liveSession: async () => ({
      userId: current.actor.userId, sessionId: randomUUID(), authSubject: randomUUID(), checkedAt: new Date(),
      sessionHash: current.sessionHash, signOutProviderSessions,
    }),
  };
}

/** Resolves once another backend is blocked by `blockerPid` (pg_blocking_pids), instead of sleeping. */
async function untilBlockedBy(blockerPid: number): Promise<void> {
  for (let attempt = 0; attempt < 2000; attempt += 1) {
    const [{ waiting }] = await db.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS "waiting" FROM pg_stat_activity WHERE ${blockerPid}::int = ANY(pg_blocking_pids(pid))`;
    if (waiting > 0) return;
    await new Promise(resolve => setImmediate(resolve));
  }
  throw new Error("No backend is blocked by the held transaction");
}

const backendPid = async (tx: { $queryRaw: typeof db.$queryRaw }): Promise<number> =>
  (await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS "pid"`)[0].pid;

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>(settle => { resolve = settle; });
  return { promise, resolve };
}

const generationOf = async (userId: string): Promise<number> =>
  (await db.user.findUniqueOrThrow({ where: { id: userId }, select: { accountSessionGeneration: true } })).accountSessionGeneration;
const subjectOf = async (userId: string): Promise<string> =>
  (await db.user.findUniqueOrThrow({ where: { id: userId }, select: { authSubject: true } })).authSubject ?? "";

/** The transaction-aware password-change primitive in a transaction of its own (finalization adds the credential work). */
const reconcileAfterPasswordChange = (userId: string, currentSessionHash: AccountSessionHash) => db.$transaction(tx =>
  reconcileAccountSessionsAfterPasswordChangeInTransaction(tx, { userId, currentSessionHash, now: new Date(), actorUserId: userId }));

const events = (userId: string, action: string) => db.auditEvent.findMany({
  where: { action, OR: [{ actorUserId: userId }, { resourceId: userId }] }, select: { resourceId: true, metadata: true }, take: 50,
});

afterAll(async () => {
  await db.auditEvent.deleteMany({ where: { OR: [{ actorUserId: { in: owners } }, { resourceId: { in: owners } }] } });
  await db.accountSession.deleteMany({ where: { userId: { in: owners } } });
  await db.accountSessionBoundary.deleteMany({ where: { userId: { in: owners } } });
  await db.user.deleteMany({ where: { id: { in: owners } } });
  await db.person.deleteMany({ where: { id: { in: people } } });
});

describe("session listing", () => {
  it("lists only own unrevoked sessions, current first, then by latest observation, without private fields", async () => {
    const userId = await account();
    const foreign = await device(await account());
    const current = await device(userId, new Date(1000));
    const older = await device(userId, new Date(2000));
    const twin = await device(userId, new Date(2000)); // identical device metadata and observation time
    const newest = await device(userId, new Date(3000));
    const revoked = await device(userId, new Date(4000));
    await db.accountSession.update({ where: { id: revoked.id }, data: { revokedAt: new Date(), revokeReason: "USER_REVOKED" } });

    const page = await listMyAccountSessions(current.actor, {}, fixedClock);
    const tieOrder = [older.id, twin.id].sort().reverse();
    expect(page.sessions.map(row => row.id)).toEqual([current.id, newest.id, ...tieOrder]);
    expect(page.sessions.map(row => row.isCurrent)).toEqual([true, false, false, false]);
    expect(page.nextCursor).toBeNull();
    expect(page.sessions[0]).toEqual({
      id: current.id, deviceType: "DESKTOP", browserName: "Chrome", osName: "Windows", clientType: "WEB",
      firstObservedAt: new Date(1000).toISOString(), lastObservedAt: new Date(1000).toISOString(), isCurrent: true,
    });
    const serialized = JSON.stringify(page);
    for (const secret of [current.sessionHash, older.sessionHash, foreign.sessionHash, foreign.id, revoked.id, ua]) {
      expect(serialized).not.toContain(secret);
    }
    // A foreign or unknown cursor gives the first page again, never another account's rows.
    expect(await listMyAccountSessions(current.actor, { cursor: foreign.id, expectedCurrentSessionId: current.id }, fixedClock)).toEqual(page);
    await expect(listMyAccountSessions({ ...current.actor })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });

  it("pages deterministically with a bounded size", async () => {
    const userId = await account();
    const current = await device(userId, new Date(0));
    const others = [];
    for (let index = 1; index <= ACCOUNT_SESSION_PAGE_SIZE + 5; index += 1) others.push(await device(userId, new Date(index * 1000)));
    const first = await listMyAccountSessions(current.actor);
    expect(first.sessions).toHaveLength(ACCOUNT_SESSION_PAGE_SIZE + 1);
    expect(first.sessions[0].id).toBe(current.id);
    const second = await listMyAccountSessions(current.actor, { cursor: first.nextCursor, expectedCurrentSessionId: current.id });
    expect(second.nextCursor).toBeNull();
    expect(second.sessions.every(row => !row.isCurrent)).toBe(true);
    expect([...first.sessions.slice(1), ...second.sessions].map(row => row.id))
      .toEqual(others.reverse().map(row => row.id));
  });
});

describe("revoking one other session", () => {
  it("revokes once, keeps the terminal state, and treats foreign, unknown and repeated targets alike", async () => {
    const userId = await account();
    const current = await device(userId);
    const target = await device(userId);
    const foreign = await device(await account());

    expect(await revokeMyAccountSession(current.actor, { accountSessionId: target.id, expectedCurrentSessionId: current.id })).toEqual({ status: "REVOKED" });
    const terminal = await db.accountSession.findUniqueOrThrow({ where: { id: target.id } });
    expect(terminal.revokeReason).toBe("USER_REVOKED");
    for (const accountSessionId of [target.id, foreign.id, randomUUID()]) {
      expect(await revokeMyAccountSession(current.actor, { accountSessionId, expectedCurrentSessionId: current.id })).toEqual({ status: "NOT_ACTIVE" });
    }
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: target.id } })).toEqual(terminal);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({ revokedAt: null });
    expect(await revokeMyAccountSession(current.actor, { accountSessionId: current.id, expectedCurrentSessionId: current.id })).toEqual({ status: "CURRENT_SESSION" });
    await expect(revokeMyAccountSession(current.actor, { accountSessionId: "not-a-uuid", expectedCurrentSessionId: current.id })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(revokeMyAccountSession(current.actor, { accountSessionId: target.id, expectedCurrentSessionId: current.id, userId })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await events(userId, "SESSION_REVOKED")).toEqual([
      { resourceId: target.id, metadata: { reason: "USER_REVOKED" } },
    ]);

    // The revoked session is denied on its next request, even after a token refresh with the same session_id,
    // and later observation never resurrects it.
    expect(await authorizeAccountSession({ userId }, target.sessionHash, "REQUEST", ua, new Date(Date.now() + 3_600_000))).toBe("REVOKED");
    expect(await authorizeAccountSession({ userId }, target.sessionHash, "LOGIN", ua)).toBe("REVOKED");
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: target.id } })).toEqual(terminal);
    await expect(revokeMyAccountSession(target.actor, { accountSessionId: current.id, expectedCurrentSessionId: target.id })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(await authorizeAccountSession({ userId }, current.sessionHash, "REQUEST", ua)).toBe("ALLOWED");
  });

  it("records exactly one terminal transition and audit under concurrent requests", async () => {
    const userId = await account();
    const [left, right] = [await device(userId), await device(userId)];
    const target = await device(userId);
    const results = await Promise.all(Array.from({ length: 6 }, (_, index) => {
      const from = index % 2 ? left : right;
      return revokeMyAccountSession(from.actor, { accountSessionId: target.id, expectedCurrentSessionId: from.id });
    }));
    expect(results.filter(result => result.status === "REVOKED")).toHaveLength(1);
    expect(await events(userId, "SESSION_REVOKED")).toHaveLength(1);
  });

  it("rolls back the revocation when its audit event cannot be stored", async () => {
    const userId = await account();
    const current = await device(userId);
    const target = await device(userId);
    const failure = vi.spyOn(audit, "recordAuditEvent").mockRejectedValueOnce(new Error("audit unavailable"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(revokeMyAccountSession(current.actor, { accountSessionId: target.id, expectedCurrentSessionId: current.id })).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
    } finally {
      failure.mockRestore();
      vi.mocked(console.error).mockRestore();
    }
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({ revokedAt: null, revokeReason: null });
    expect(await events(userId, "SESSION_REVOKED")).toEqual([]);
  });

  it("never resurrects a session revoked during concurrent activity updates", async () => {
    const userId = await account();
    const current = await device(userId, new Date(0));
    for (let round = 0; round < 5; round += 1) {
      const target = await device(userId, new Date(0));
      const [, ...decisions] = await Promise.all([
        revokeMyAccountSession(current.actor, { accountSessionId: target.id, expectedCurrentSessionId: current.id }),
        ...Array.from({ length: 4 }, () => authorizeAccountSession({ userId }, target.sessionHash, "REQUEST", ua, new Date(600_000))),
      ]);
      expect(decisions.every(decision => decision === "ALLOWED" || decision === "REVOKED")).toBe(true);
      expect(await db.accountSession.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({ revokeReason: "USER_REVOKED", revokedAt: expect.any(Date) });
      expect(await authorizeAccountSession({ userId }, target.sessionHash, "REQUEST", ua, new Date(900_000))).toBe("REVOKED");
    }
  });
});

describe("revoking all other sessions", () => {
  it("keeps the current session, revokes the others once, preserves terminal rows and confirms the provider boundary", async () => {
    const userId = await account();
    const foreign = await device(await account());
    const current = await device(userId);
    const [a, b] = [await device(userId), await device(userId)];
    const earlier = await device(userId);
    const earlierRevokedAt = new Date(5000);
    await db.accountSession.update({ where: { id: earlier.id }, data: { revokedAt: earlierRevokedAt, revokeReason: "USER_REVOKED" } });
    const provider = live(current, "CONFIRMED");

    expect(await revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { liveSession: provider.liveSession }))
      .toEqual({ revokedCount: 2, providerInvalidation: "CONFIRMED", accountProviderConfirmation: "SETTLED" });
    expect(provider.signOutProviderSessions).toHaveBeenCalledOnce();
    expect(provider.signOutProviderSessions).toHaveBeenCalledWith("others");
    expect(await authorizeAccountSession({ userId }, current.sessionHash, "REQUEST", ua)).toBe("ALLOWED");
    for (const other of [a, b]) {
      expect(await db.accountSession.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ revokeReason: "OTHER_SESSIONS_REVOKED" });
      expect(await authorizeAccountSession({ userId }, other.sessionHash, "REQUEST", ua)).toBe("REVOKED");
    }
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: earlier.id } }))
      .toMatchObject({ revokedAt: earlierRevokedAt, revokeReason: "USER_REVOKED" });
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({ revokedAt: null });
    expect(await db.accountSessionBoundary.findMany({ where: { userId }, select: { providerConfirmedAt: true }, take: 5 }))
      .toEqual([{ providerConfirmedAt: expect.any(Date) }]);

    expect(await revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { liveSession: live(current, "CONFIRMED").liveSession }))
      .toEqual({ revokedCount: 0, providerInvalidation: "CONFIRMED", accountProviderConfirmation: "SETTLED" });
    expect(await events(userId, "OTHER_SESSIONS_REVOKED")).toEqual([{
      resourceId: current.id,
      metadata: { reason: "OTHER_SESSIONS_REVOKED", revokedCount: 2, currentSessionPreserved: true, generation: 1 },
    }]);
    // After provider confirmation an unseen session cannot be an old one, so a later request may enroll again.
    expect(await authorizeAccountSession({ userId }, hash(), "REQUEST", ua)).toBe("ALLOWED");
  });

  it("denies unseen pre-boundary sessions while the provider step is unconfirmed, but admits a genuine new login", async () => {
    const userId = await account();
    const current = await device(userId);
    const failed = live(current, "FAILED");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { liveSession: failed.liveSession }))
        .toEqual({ revokedCount: 0, providerInvalidation: "FAILED", accountProviderConfirmation: "PENDING" });
    } finally {
      vi.mocked(console.error).mockRestore();
    }
    expect(await events(userId, "SESSION_PROVIDER_INVALIDATION_FAILED")).toEqual([
      { resourceId: userId, metadata: { scope: "OTHERS", outcome: "FAILED", revokedCount: 0, generation: 1 } },
    ]);

    // A session that existed before deployment and is first seen now.
    const unseen = hash();
    expect(await authorizeAccountSession({ userId }, unseen, "REQUEST", ua)).toBe("REVOKED");
    expect(await authorizeAccountSession({ userId }, unseen, "REQUEST", ua)).toBe("REVOKED");
    expect(await db.accountSession.findUniqueOrThrow({ where: { sessionHash: unseen } }))
      .toMatchObject({ revokeReason: "OTHER_SESSIONS_REVOKED", revokedAt: expect.any(Date) });
    // A genuine new login captured the committed generation before its password grant (ADR-0040).
    const capture = await captureLoginGeneration(await subjectOf(userId));
    expect(await authorizeAccountSession({ userId }, hash(), "LOGIN", ua, new Date(), capture ?? undefined)).toBe("ALLOWED");
    // Without a capture a login proves nothing and is treated like an ordinary request.
    expect(await authorizeAccountSession({ userId }, hash(), "LOGIN", ua)).toBe("REVOKED");
    expect(await authorizeAccountSession({ userId }, current.sessionHash, "REQUEST", ua)).toBe("ALLOWED");

    // A repeated request retries the provider step; confirmation closes every earlier boundary.
    expect(await revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { liveSession: live(current, "CONFIRMED").liveSession }))
      .toMatchObject({ providerInvalidation: "CONFIRMED" });
    expect(await db.accountSessionBoundary.count({ where: { userId, providerConfirmedAt: null } })).toBe(0);
    expect(await authorizeAccountSession({ userId }, unseen, "REQUEST", ua)).toBe("REVOKED");
  });

  it("refuses provider evidence for a different session and changes nothing", async () => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    await expect(revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { liveSession: live(other, "CONFIRMED").liveSession }))
      .rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(await db.accountSession.count({ where: { userId, revokedAt: null } })).toBe(2);
    expect(await db.accountSessionBoundary.count({ where: { userId } })).toBe(0);
  });

  it("lets only one of two devices that revoke each other concurrently keep access", async () => {
    const userId = await account();
    const [left, right] = [await device(userId), await device(userId)];
    const outcomes = await Promise.allSettled([
      revokeAllOtherMyAccountSessions(left.actor, { expectedCurrentSessionId: left.id }, { liveSession: live(left, "CONFIRMED").liveSession }),
      revokeAllOtherMyAccountSessions(right.actor, { expectedCurrentSessionId: right.id }, { liveSession: live(right, "CONFIRMED").liveSession }),
    ]);
    expect(outcomes.filter(outcome => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.find(outcome => outcome.status === "rejected")).toMatchObject({ reason: { code: "UNAUTHENTICATED" } });
    expect(await db.accountSession.count({ where: { userId, revokedAt: null } })).toBe(1);
    expect(await events(userId, "OTHER_SESSIONS_REVOKED")).toHaveLength(1);
  });

  it("revokes every concurrently enrolling unseen session, whichever commits first", async () => {
    const userId = await account();
    const current = await device(userId);
    const unseen = Array.from({ length: 6 }, hash);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await Promise.all([
        revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { liveSession: live(current, "FAILED").liveSession }),
        ...unseen.map(sessionHash => authorizeAccountSession({ userId }, sessionHash, "REQUEST", ua)),
      ]);
    } finally {
      vi.mocked(console.error).mockRestore();
    }
    for (const sessionHash of unseen) {
      expect(await authorizeAccountSession({ userId }, sessionHash, "REQUEST", ua)).toBe("REVOKED");
    }
    expect(await db.accountSession.count({ where: { userId, revokedAt: null } })).toBe(1);
  });
});

describe("confirmation bound to the current session", () => {
  /** Everything a revocation could change for one account. */
  const stateOf = async (userId: string) => ({
    sessions: await db.accountSession.findMany({ where: { userId }, orderBy: { id: "asc" }, take: 20 }),
    generation: await generationOf(userId),
    boundaries: await db.accountSessionBoundary.count({ where: { userId } }),
    audits: await db.auditEvent.count({
      where: { actorUserId: userId, action: { in: ["SESSION_REVOKED", "OTHER_SESSIONS_REVOKED", "SESSION_PROVIDER_INVALIDATION_FAILED"] } },
    }),
  });

  it("refuses a confirmation made as another account and changes neither account", async () => {
    const [accountA, accountB] = [await account(), await account()];
    const [a1, a2] = [await device(accountA), await device(accountA)];
    const [b1, b2] = [await device(accountB), await device(accountB)];
    const before = [await stateOf(accountA), await stateOf(accountB)];
    const provider = live(b1, "CONFIRMED");

    await expect(revokeAllOtherMyAccountSessions(b1.actor, { expectedCurrentSessionId: a1.id }, { liveSession: provider.liveSession }))
      .rejects.toBeInstanceOf(AccountSessionChangedError);
    for (const accountSessionId of [a2.id, b2.id, b1.id, randomUUID()]) {
      await expect(revokeMyAccountSession(b1.actor, { accountSessionId, expectedCurrentSessionId: a1.id }))
        .rejects.toBeInstanceOf(AccountSessionChangedError);
    }
    expect(provider.signOutProviderSessions).not.toHaveBeenCalled();
    expect([await stateOf(accountA), await stateOf(accountB)]).toEqual(before);
  });

  it("refuses a confirmation made before the same account signed in again", async () => {
    const userId = await account();
    const [a1, a2, other] = [await device(userId), await device(userId), await device(userId)];
    const before = await stateOf(userId);
    const provider = live(a2, "CONFIRMED");

    await expect(revokeAllOtherMyAccountSessions(a2.actor, { expectedCurrentSessionId: a1.id }, { liveSession: provider.liveSession }))
      .rejects.toBeInstanceOf(AccountSessionChangedError);
    await expect(revokeMyAccountSession(a2.actor, { accountSessionId: other.id, expectedCurrentSessionId: a1.id }))
      .rejects.toBeInstanceOf(AccountSessionChangedError);
    expect(provider.signOutProviderSessions).not.toHaveBeenCalled();
    expect(await stateOf(userId)).toEqual(before);
  });

  it("accepts the same provider session after its access token was refreshed", async () => {
    const userId = await account();
    const providerSessionId = randomUUID();
    /** What the actor provider does with each verified bearer: a new actor, bound to the digest of its session_id. */
    const request = async (source: "LOGIN" | "REQUEST") => {
      const sessionHash = hashAccountSessionId(providerSessionId);
      expect(await authorizeAccountSession({ userId }, sessionHash, source, ua)).toBe("ALLOWED");
      const actor: ActorContext = { userId, personId: randomUUID(), roles: [], hospitalMemberships: [], osmHospitalRelationships: [] };
      bindVerifiedAccountSession(actor, sessionHash);
      return { actor, sessionHash };
    };
    const shown = await listMyAccountSessions((await request("LOGIN")).actor);
    const expectedCurrentSessionId = shown.sessions[0].id;
    const [one, another] = [await device(userId), await device(userId)];

    const refreshed = await request("REQUEST");
    // Postgres compares UUIDs without case; the reference does too.
    expect(await revokeMyAccountSession(refreshed.actor, { accountSessionId: one.id, expectedCurrentSessionId: expectedCurrentSessionId.toUpperCase() }))
      .toEqual({ status: "REVOKED" });
    expect(await revokeAllOtherMyAccountSessions(refreshed.actor, { expectedCurrentSessionId }, { liveSession: live(refreshed, "CONFIRMED").liveSession }))
      .toEqual({ revokedCount: 1, providerInvalidation: "CONFIRMED", accountProviderConfirmation: "SETTLED" });
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: another.id } })).toMatchObject({ revokeReason: "OTHER_SESSIONS_REVOKED" });
    expect((await listMyAccountSessions(refreshed.actor)).sessions.map(({ id }) => id)).toEqual([expectedCurrentSessionId]);
  });

  it("lets the authentication check win when the confirmed session itself was revoked", async () => {
    const userId = await account();
    const [current, revoker, other] = [await device(userId), await device(userId), await device(userId)];
    expect(await revokeMyAccountSession(revoker.actor, { accountSessionId: current.id, expectedCurrentSessionId: revoker.id }))
      .toEqual({ status: "REVOKED" });
    const before = await stateOf(userId);
    const provider = live(current, "CONFIRMED");

    // With its own reference and with one of a session that is still valid.
    for (const expectedCurrentSessionId of [current.id, revoker.id]) {
      await expect(revokeMyAccountSession(current.actor, { accountSessionId: other.id, expectedCurrentSessionId }))
        .rejects.toMatchObject({ code: "UNAUTHENTICATED" });
      await expect(revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId }, { liveSession: provider.liveSession }))
        .rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    }
    expect(provider.signOutProviderSessions).not.toHaveBeenCalled();
    expect(await stateOf(userId)).toEqual(before);
  });

  it("rejects a missing, malformed or extended reference before any provider request", async () => {
    const userId = await account();
    const [current, other] = [await device(userId), await device(userId)];
    const before = await stateOf(userId);
    const liveSession = vi.fn(live(current, "CONFIRMED").liveSession);

    for (const reference of [{}, { expectedCurrentSessionId: undefined }, { expectedCurrentSessionId: "not-a-uuid" }, { expectedCurrentSessionId: current.id, userId }]) {
      await expect(revokeAllOtherMyAccountSessions(current.actor, reference, { liveSession })).rejects.toMatchObject({ code: "VALIDATION" });
      await expect(revokeMyAccountSession(current.actor, { accountSessionId: other.id, ...reference })).rejects.toMatchObject({ code: "VALIDATION" });
    }
    await expect(revokeAllOtherMyAccountSessions(current.actor, undefined, { liveSession })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(liveSession).not.toHaveBeenCalled();
    expect(await stateOf(userId)).toEqual(before);
  });

  it("restarts paging from the signed-in session's own first page when the cursor belongs to an earlier sign-in", async () => {
    const userId = await account();
    const [a1, a2] = [await device(userId, new Date(1000)), await device(userId, new Date(2000))];
    const other = await device(userId, new Date(3000));
    const firstPage = await listMyAccountSessions(a2.actor, {}, fixedClock);
    expect(firstPage.sessions.map(({ id, isCurrent }) => [id, isCurrent])).toEqual([[a2.id, true], [other.id, false], [a1.id, false]]);

    // The cursor is valid for this account, but the list being continued was a1's (or names no session).
    for (const expectedCurrentSessionId of [a1.id, undefined]) {
      expect(await listMyAccountSessions(a2.actor, { cursor: other.id, expectedCurrentSessionId }, fixedClock)).toEqual(firstPage);
    }
    expect((await listMyAccountSessions(a2.actor, { cursor: other.id, expectedCurrentSessionId: a2.id })).sessions)
      .toEqual([expect.objectContaining({ id: a1.id, isCurrent: false })]);
  });
});

describe("in-transaction recheck", () => {
  it("serializes a sensitive mutation against a revocation of its session", async () => {
    const userId = await account();
    const current = await device(userId);
    const target = await device(userId);
    let release: () => void = () => undefined;
    const held = new Promise<void>(resolve => { release = resolve; });
    let entered: (pid: number) => void = () => undefined;
    const inside = new Promise<number>(resolve => { entered = resolve; });
    const sensitive = db.$transaction(async tx => {
      await assertAccountSessionAllowedInTransaction(tx, userId, target.sessionHash);
      entered(await backendPid(tx));
      await held;
    }, { timeout: 20_000 });
    const blocker = await inside;
    const revoke = revokeMyAccountSession(current.actor, { accountSessionId: target.id, expectedCurrentSessionId: current.id });
    await untilBlockedBy(blocker);
    // The revocation is queued behind the mutation that was already authorized.
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: target.id } })).toMatchObject({ revokedAt: null });
    release();
    await sensitive;
    expect(await revoke).toEqual({ status: "REVOKED" });
    await expect(db.$transaction(tx => assertAccountSessionAllowedInTransaction(tx, userId, target.sessionHash)))
      .rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });
});

describe("credential lifecycle reconciliation", () => {
  it("keeps a still-valid current session, revokes the others and leaves a pending boundary for the provider step", async () => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    expect(await reconcileAfterPasswordChange(userId, current.sessionHash))
      .toEqual({ generation: 1, currentSessionPreserved: true, revokedCount: 1 });
    expect(await authorizeAccountSession({ userId }, current.sessionHash, "REQUEST", ua)).toBe("ALLOWED");
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ revokeReason: "PASSWORD_CHANGED" });
    expect(await db.accountSessionBoundary.findMany({ where: { userId }, select: { generation: true, providerConfirmedAt: true }, take: 5 }))
      .toEqual([{ generation: 1, providerConfirmedAt: null }]);
    // Unconfirmed provider step: an unseen session is denied.
    expect(await authorizeAccountSession({ userId }, hash(), "REQUEST", ua)).toBe("REVOKED");
  });

  it.each([
    ["revoked before reconciliation", "REVOKED"],
    ["missing from the registry", "MISSING"],
    ["registered to another account", "FOREIGN"],
    ["on an unsupported hash version", "VERSION"],
  ] as const)("keeps no session when the current one is %s, and never reopens a terminal row", async (_label, state) => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    const foreignOwner = await account();
    let sessionHash = current.sessionHash;
    if (state === "REVOKED") {
      await db.accountSession.update({ where: { id: current.id }, data: { revokedAt: new Date(1000), revokeReason: "USER_REVOKED" } });
    } else if (state === "MISSING") {
      sessionHash = hash();
    } else if (state === "FOREIGN") {
      sessionHash = (await device(foreignOwner)).sessionHash;
    } else {
      await db.accountSession.update({ where: { id: current.id }, data: { hashVersion: 2 } });
    }
    const result = await reconcileAfterPasswordChange(userId, sessionHash);
    expect(result).toMatchObject({ currentSessionPreserved: false });
    expect(await db.accountSession.count({ where: { userId, revokedAt: null } })).toBe(0);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ revokeReason: "PASSWORD_CHANGED" });
    if (state === "REVOKED") {
      expect(await db.accountSession.findUniqueOrThrow({ where: { id: current.id } }))
        .toMatchObject({ revokedAt: new Date(1000), revokeReason: "USER_REVOKED" });
    }
    expect(await db.accountSession.count({ where: { userId: foreignOwner, revokedAt: null } })).toBe(state === "FOREIGN" ? 1 : 0);
  });

  it("serializes password-change reconciliation with a concurrent revoke-all in either order", async () => {
    for (const first of ["REVOKE_ALL", "PASSWORD"] as const) {
      const userId = await account();
      const changer = await device(userId);
      const other = await device(userId);
      const hold = deferred<void>();
      const entered = deferred<number>();
      const blocker = db.$transaction(async tx => {
        await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR NO KEY UPDATE`;
        entered.resolve(await backendPid(tx));
        await hold.promise;
      }, { timeout: 20_000 });
      const blockerPid = await entered.promise;
      // Queue the first operation behind the held owner lock, then the second; PostgreSQL grants them in order.
      const revokeAll = () => revokeAllOtherMyAccountSessions(other.actor, { expectedCurrentSessionId: other.id }, { liveSession: live(other, "CONFIRMED").liveSession });
      const password = () => reconcileAfterPasswordChange(userId, changer.sessionHash);
      const firstRun = first === "REVOKE_ALL" ? revokeAll() : password();
      await untilBlockedBy(blockerPid);
      hold.resolve();
      await blocker;
      const [firstOutcome] = await Promise.allSettled([firstRun]);
      const secondOutcome = (await Promise.allSettled([first === "REVOKE_ALL" ? password() : revokeAll()]))[0];
      if (first === "REVOKE_ALL") {
        // The changer was revoked first: reconciliation keeps nothing; the revoker stays the only valid session.
        expect(firstOutcome.status).toBe("fulfilled");
        expect(secondOutcome).toMatchObject({ status: "fulfilled", value: { currentSessionPreserved: false } });
        expect(await db.accountSession.count({ where: { userId, revokedAt: null } })).toBe(0);
      } else {
        // The password change went first and revoked the other device, so its revoke-all is refused.
        expect(firstOutcome).toMatchObject({ status: "fulfilled", value: { currentSessionPreserved: true } });
        expect(secondOutcome).toMatchObject({ status: "rejected", reason: { code: "UNAUTHENTICATED" } });
        expect(await db.accountSession.findMany({ where: { userId, revokedAt: null }, select: { id: true }, take: 3 }))
          .toEqual([{ id: changer.id }]);
      }
    }
  });

  it("revokes every registered session when the credential is replaced", async () => {
    const userId = await account();
    const devices = [await device(userId), await device(userId)];
    expect(await db.$transaction(tx => revokeAllAccountSessionsInTransaction(tx, userId, "CREDENTIAL_RESET", new Date()))).toBe(2);
    for (const { sessionHash } of devices) {
      expect(await authorizeAccountSession({ userId }, sessionHash, "REQUEST", ua)).toBe("REVOKED");
    }
    expect(await db.$transaction(tx => revokeAllAccountSessionsInTransaction(tx, userId, "CREDENTIAL_RESET", new Date()))).toBe(0);
    expect(await events(userId, "OTHER_SESSIONS_REVOKED")).toHaveLength(1);
  });
});

it("keeps the boundary table owner-only with RLS and no browser-role access", async () => {
  expect(await db.$queryRaw`
    SELECT relrowsecurity AND pg_get_userbyid(relowner) = current_user
      AND NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = c.oid)
      AND NOT EXISTS (SELECT FROM aclexplode(coalesce(relacl, acldefault('r', relowner))) WHERE grantee = 0) AS protected
    FROM pg_class c WHERE c.oid = 'public."AccountSessionBoundary"'::regclass`).toEqual([{ protected: true }]);
  expect(await db.$queryRaw`
    SELECT rolname, has_table_privilege(rolname, 'public."AccountSessionBoundary"',
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') AS privileged
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated') ORDER BY rolname
  `).toEqual([{ rolname: "anon", privileged: false }, { rolname: "authenticated", privileged: false }]);
  for (const role of ["anon", "authenticated"]) {
    await expect(db.$transaction(async tx => {
      if (role === "anon") await tx.$executeRaw`SET LOCAL ROLE anon`;
      else await tx.$executeRaw`SET LOCAL ROLE authenticated`;
      return tx.$queryRaw`SELECT "id" FROM "AccountSessionBoundary" LIMIT 1`;
    })).rejects.toMatchObject({ code: "P2010", meta: { code: "42501" } });
  }
  await expect(db.accountSessionBoundary.create({ data: { userId: randomUUID(), generation: 1 } })).rejects.toMatchObject({ code: "P2003" });
});

describe("durable revocation ordering (review F-01, F-04)", () => {
  /** A password login: generation read before the grant, provider session created, enrollment later. */
  async function startLogin(userId: string): Promise<{ capture: LoginGenerationCapture; sessionHash: AccountSessionHash }> {
    const capture = await captureLoginGeneration(await subjectOf(userId));
    if (!capture) throw new Error("Missing fixture subject");
    return { capture, sessionHash: hash() };
  }
  const enrollLogin = (userId: string, login: { capture: LoginGenerationCapture; sessionHash: AccountSessionHash }) =>
    authorizeAccountSession({ userId }, login.sessionHash, "LOGIN", ua, new Date(), login.capture);

  it.each(["CONFIRMED", "FAILED", "UNCONFIRMED"] as const)(
    "refuses a login that started before a committed revoke-all (provider %s), terminally", async outcome => {
      const userId = await account();
      const current = await device(userId);
      const stale = await startLogin(userId);
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        await revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { liveSession: live(current, outcome).liveSession });
      } finally {
        vi.mocked(console.error).mockRestore();
      }
      expect(await enrollLogin(userId, stale)).toBe("REVOKED");
      const witness = await db.accountSession.findUniqueOrThrow({ where: { sessionHash: stale.sessionHash } });
      expect(witness).toMatchObject({ revokeReason: "OTHER_SESSIONS_REVOKED", revokedAt: expect.any(Date) });
      expect(await events(userId, "SESSION_REVOKED")).toEqual([
        { resourceId: witness.id, metadata: { reason: "OTHER_SESSIONS_REVOKED", source: "STALE_LOGIN" } },
      ]);
      // Its cookie cannot come back through an ordinary request, even after the boundary is confirmed.
      await db.accountSessionBoundary.updateMany({ where: { userId }, data: { providerConfirmedAt: new Date() } });
      expect(await authorizeAccountSession({ userId }, stale.sessionHash, "REQUEST", ua)).toBe("REVOKED");
      expect(await db.accountSession.findUniqueOrThrow({ where: { sessionHash: stale.sessionHash } })).toEqual(witness);
      expect(await authorizeAccountSession({ userId }, current.sessionHash, "REQUEST", ua)).toBe("ALLOWED");
    });

  it("admits a login that started after the committed generation, even while the provider step is unconfirmed", async () => {
    const userId = await account();
    const current = await device(userId);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { liveSession: live(current, "FAILED").liveSession });
    } finally {
      vi.mocked(console.error).mockRestore();
    }
    const fresh = await startLogin(userId);
    expect(fresh.capture.generation).toBe(1);
    expect(await enrollLogin(userId, fresh)).toBe("ALLOWED");
    // The same unseen session through an ordinary request would still be denied.
    expect(await authorizeAccountSession({ userId }, hash(), "REQUEST", ua)).toBe("REVOKED");
  });

  it("refuses a login capture that names another owner without writing anything", async () => {
    const userId = await account();
    const other = await account();
    const login = await startLogin(other);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await enrollLogin(userId, login)).toBe("CONFLICT");
    } finally {
      vi.mocked(console.error).mockRestore();
    }
    expect(await db.accountSession.count({ where: { sessionHash: login.sessionHash } })).toBe(0);
  });

  it("orders an enrollment and a revoke-all by commit, whichever runs first", async () => {
    const userId = await account();
    const current = await device(userId);
    const before = hash();
    expect(await authorizeAccountSession({ userId }, before, "REQUEST", ua)).toBe("ALLOWED");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { liveSession: live(current, "FAILED").liveSession });
    } finally {
      vi.mocked(console.error).mockRestore();
    }
    const after = hash();
    expect(await authorizeAccountSession({ userId }, after, "REQUEST", ua)).toBe("REVOKED");
    for (const sessionHash of [before, after]) {
      expect(await db.accountSession.findUniqueOrThrow({ where: { sessionHash } })).toMatchObject({ revokeReason: "OTHER_SESSIONS_REVOKED" });
    }
  });

  it.each([
    ["reversed", 2_000_000, 1_000_000],
    ["identical", 1_000_000, 1_000_000],
  ])("never lets a delayed confirmation close a newer pending boundary (%s application clocks)", async (_label, olderClock, newerClock) => {
    const userId = await account();
    const current = await device(userId);
    const started = deferred<void>();
    const providerOfN = deferred<ProviderInvalidationOutcome>();
    const operationN = revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, {
      now: () => new Date(olderClock),
      liveSession: live(current, () => { started.resolve(); return providerOfN.promise; }).liveSession,
    });
    await started.promise; // N has committed generation 1 and is waiting on the provider.
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { now: () => new Date(newerClock), liveSession: live(current, "FAILED").liveSession }))
        .toMatchObject({ providerInvalidation: "FAILED" });
    } finally {
      vi.mocked(console.error).mockRestore();
    }
    providerOfN.resolve("CONFIRMED");
    expect(await operationN).toMatchObject({ providerInvalidation: "CONFIRMED" });
    expect(await db.accountSessionBoundary.findMany({
      where: { userId }, orderBy: { generation: "asc" }, select: { generation: true, providerConfirmedAt: true }, take: 5,
    })).toEqual([{ generation: 1, providerConfirmedAt: expect.any(Date) }, { generation: 2, providerConfirmedAt: null }]);
    expect(await authorizeAccountSession({ userId }, hash(), "REQUEST", ua)).toBe("REVOKED");
  });

  it("lets a newer confirmation cover an older pending boundary, and a late older failure reopen nothing", async () => {
    const userId = await account();
    const current = await device(userId);
    const started = deferred<void>();
    const providerOfN = deferred<ProviderInvalidationOutcome>();
    const operationN = revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, {
      liveSession: live(current, () => { started.resolve(); return providerOfN.promise; }).liveSession,
    });
    await started.promise;
    await revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { liveSession: live(current, "CONFIRMED").liveSession });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      providerOfN.resolve("FAILED");
      expect(await operationN).toMatchObject({ providerInvalidation: "FAILED" });
    } finally {
      vi.mocked(console.error).mockRestore();
    }
    expect(await db.accountSessionBoundary.count({ where: { userId, providerConfirmedAt: null } })).toBe(0);
    expect(await generationOf(userId)).toBe(2);
  });

  it("observes one generation order through independent Prisma clients", async () => {
    const userId = await account();
    const current = await device(userId);
    const otherClient = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
    try {
      const stale = await startLogin(userId);
      expect(await revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { database: otherClient, liveSession: live(current, "CONFIRMED").liveSession }))
        .toMatchObject({ providerInvalidation: "CONFIRMED" });
      expect(await enrollLogin(userId, stale)).toBe("REVOKED");
      expect((await otherClient.user.findUniqueOrThrow({ where: { id: userId }, select: { accountSessionGeneration: true } })).accountSessionGeneration).toBe(1);
    } finally {
      await otherClient.$disconnect();
    }
  });

  it("rolls back the generation, boundary and revocations when the audit write fails", async () => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    const failure = vi.spyOn(audit, "recordAuditEvent").mockRejectedValueOnce(new Error("audit unavailable"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const provider = live(current, "CONFIRMED");
    try {
      await expect(revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, { liveSession: provider.liveSession }))
        .rejects.toMatchObject({ code: "INFRASTRUCTURE" });
    } finally {
      failure.mockRestore();
      vi.mocked(console.error).mockRestore();
    }
    expect(provider.signOutProviderSessions).not.toHaveBeenCalled();
    expect(await generationOf(userId)).toBe(0);
    expect(await db.accountSessionBoundary.count({ where: { userId } })).toBe(0);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ revokedAt: null });
  });

  it("documents the provider limitation: a late `others` logout also ends a login that DEMI admitted after the boundary", async () => {
    // Faithful double of Auth `logout?scope=others`: deletes every session of the user except the caller's,
    // at the moment it runs. It cannot target sessions by creation time.
    const providerSessions = new Set<string>();
    const userId = await account();
    const current = await device(userId);
    providerSessions.add(current.sessionHash);
    const started = deferred<void>();
    const release = deferred<void>();
    const operation = revokeAllOtherMyAccountSessions(current.actor, { expectedCurrentSessionId: current.id }, {
      liveSession: live(current, async () => {
        started.resolve();
        await release.promise;
        for (const session of providerSessions) if (session !== current.sessionHash) providerSessions.delete(session);
        return "CONFIRMED";
      }).liveSession,
    });
    await started.promise;
    const fresh = await startLogin(userId);
    providerSessions.add(fresh.sessionHash);
    expect(await enrollLogin(userId, fresh)).toBe("ALLOWED");
    release.resolve();
    await operation;
    // DEMI still allows the registry entry, but the provider has ended it: its next getUser fails before the registry.
    expect(await authorizeAccountSession({ userId }, fresh.sessionHash, "REQUEST", ua)).toBe("ALLOWED");
    expect(providerSessions.has(fresh.sessionHash)).toBe(false);
  });
});

describe("explicit local sign-out (review F-06)", () => {
  it("marks only the current session signed out, once, and drops it from the device list", async () => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    expect(await revokeCurrentAccountSessionOnSignOut(userId, current.sessionHash)).toBe(true);
    expect(await revokeCurrentAccountSessionOnSignOut(userId, current.sessionHash)).toBe(false);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: current.id } })).toMatchObject({ revokeReason: "SIGNED_OUT" });
    expect((await listMyAccountSessions(other.actor)).sessions.map(row => row.id)).toEqual([other.id]);
    expect(await events(userId, "SESSION_REVOKED")).toEqual([{ resourceId: current.id, metadata: { reason: "SIGNED_OUT" } }]);
  });

  it("keeps an earlier revocation and another owner's session untouched", async () => {
    const userId = await account();
    const current = await device(userId);
    await db.accountSession.update({ where: { id: current.id }, data: { revokedAt: new Date(1000), revokeReason: "USER_REVOKED" } });
    expect(await revokeCurrentAccountSessionOnSignOut(userId, current.sessionHash)).toBe(false);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: current.id } })).toMatchObject({ revokedAt: new Date(1000), revokeReason: "USER_REVOKED" });
    const foreign = await device(await account());
    expect(await revokeCurrentAccountSessionOnSignOut(userId, foreign.sessionHash)).toBe(false);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({ revokedAt: null });
  });

  it("rolls the sign-out mark back with its audit event", async () => {
    const userId = await account();
    const current = await device(userId);
    const failure = vi.spyOn(audit, "recordAuditEvent").mockRejectedValueOnce(new Error("audit unavailable"));
    try {
      await expect(revokeCurrentAccountSessionOnSignOut(userId, current.sessionHash)).rejects.toThrow();
    } finally {
      failure.mockRestore();
    }
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: current.id } })).toMatchObject({ revokedAt: null });
  });
});

describe("password change end to end (review F-02, F-03)", () => {
  const input = { currentPassword: "old-password-for-session-test", newPassword: "fresh-password-for-session-test", passwordConfirmation: "fresh-password-for-session-test" };
  const throttle = { isBlocked: async () => false, recordFailure: async () => undefined };

  it("denies unseen sessions and reports no remote sign-out when the provider step is unconfirmed", async () => {
    const userId = await account();
    const current = await device(userId);
    const provider = live(current, "UNCONFIRMED");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await expect(changeAuthenticatedUserPassword(current.actor, input, {
        database: db, provider: async () => undefined, attemptThrottle: throttle, liveSession: provider.liveSession,
      })).resolves.toEqual({ otherSessionsRevoked: false });
    } finally {
      vi.mocked(console.error).mockRestore();
    }
    expect(provider.signOutProviderSessions).toHaveBeenCalledOnce();
    expect(provider.signOutProviderSessions).toHaveBeenCalledWith("others");
    expect(await authorizeAccountSession({ userId }, current.sessionHash, "REQUEST", ua)).toBe("ALLOWED");
    expect(await authorizeAccountSession({ userId }, hash(), "REQUEST", ua)).toBe("REVOKED");
    expect(await events(userId, "SESSION_PROVIDER_INVALIDATION_FAILED")).toEqual([
      { resourceId: userId, metadata: { scope: "OTHERS", outcome: "UNCONFIRMED", revokedCount: 0, generation: 1 } },
    ]);
  });

  it("keeps a session revoked during the provider call terminal and ends every provider session", async () => {
    const userId = await account();
    const current = await device(userId);
    const revoker = await device(userId);
    const provider = live(current, "CONFIRMED");
    await expect(changeAuthenticatedUserPassword(current.actor, input, {
      database: db, attemptThrottle: throttle, liveSession: provider.liveSession,
      provider: async () => {
        expect(await revokeMyAccountSession(revoker.actor, { accountSessionId: current.id, expectedCurrentSessionId: revoker.id })).toEqual({ status: "REVOKED" });
      },
    })).resolves.toEqual({ otherSessionsRevoked: true });
    expect(provider.signOutProviderSessions).toHaveBeenCalledWith("global");
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: current.id } })).toMatchObject({ revokeReason: "USER_REVOKED" });
    expect(await db.accountSession.count({ where: { userId, revokedAt: null } })).toBe(0);
  });

  it("changes nothing when the current session was revoked before the provider call", async () => {
    const userId = await account();
    const current = await device(userId);
    const providerCall = vi.fn();
    await expect(changeAuthenticatedUserPassword(current.actor, input, {
      database: db, attemptThrottle: throttle, provider: providerCall,
      liveSession: async () => { throw new UnauthenticatedError(); },
    })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(providerCall).not.toHaveBeenCalled();
    expect(await generationOf(userId)).toBe(0);
  });
});

describe("sensitive-mutation recheck helper (review F-07)", () => {
  it("passes a still-valid session, rejects a revoked one and an actor without its own session evidence", async () => {
    const userId = await account();
    const current = await device(userId);
    await db.$transaction(tx => assertRequiredActorSessionInTransaction(tx, current.actor));
    await db.accountSession.update({ where: { id: current.id }, data: { revokedAt: new Date(), revokeReason: "USER_REVOKED" } });
    await expect(db.$transaction(tx => assertRequiredActorSessionInTransaction(tx, current.actor)))
      .rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    const live = await device(userId);
    const copied: ActorContext = { ...live.actor };
    await expect(db.$transaction(tx => assertRequiredActorSessionInTransaction(tx, copied)))
      .rejects.toMatchObject({ code: "UNAUTHENTICATED" });
  });
});
