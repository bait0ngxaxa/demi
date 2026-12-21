import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { getPrisma } from "@/lib/db/prisma";
import * as audit from "@/modules/audit/services/audit-service";
import type { AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import {
  assertAccountSessionAllowedInTransaction,
  authorizeAccountSession,
  reconcileAccountSessionsAfterPasswordChange,
  revokeAllAccountSessionsInTransaction,
} from "@/modules/auth/services/account-session-registry";
import {
  ACCOUNT_SESSION_PAGE_SIZE,
  listMyAccountSessions,
  revokeAllOtherMyAccountSessions,
  revokeMyAccountSession,
} from "@/modules/auth/services/account-session-management-service";
import { bindVerifiedAccountSession } from "@/modules/auth/services/verified-account-session";
import type { ActorContext } from "@/modules/auth/types/actor-context";

const db = getPrisma();
const owners: string[] = [];
const people: string[] = [];
const hash = (): AccountSessionHash => randomBytes(32).toString("hex") as AccountSessionHash;
const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36";

async function account(): Promise<string> {
  const person = await db.person.create({ data: {
    identityKeyHash: randomBytes(32).toString("hex"), givenName: "ทดสอบ", familyName: "อุปกรณ์",
  } });
  const { id } = await db.user.create({ data: { personId: person.id, status: "ACTIVE" } });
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

function live(current: { actor: ActorContext; sessionHash: AccountSessionHash }, outcome: "CONFIRMED" | "FAILED") {
  const signOutOtherProviderSessions = vi.fn(async () => outcome);
  return {
    signOutOtherProviderSessions,
    liveSession: async () => ({
      userId: current.actor.userId, sessionId: randomUUID(), authSubject: randomUUID(), checkedAt: new Date(),
      sessionHash: current.sessionHash, signOutOtherProviderSessions,
    }),
  };
}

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

    const page = await listMyAccountSessions(current.actor);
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
    expect(await listMyAccountSessions(current.actor, { cursor: foreign.id })).toEqual(page);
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
    const second = await listMyAccountSessions(current.actor, { cursor: first.nextCursor });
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

    expect(await revokeMyAccountSession(current.actor, { accountSessionId: target.id })).toEqual({ status: "REVOKED" });
    const terminal = await db.accountSession.findUniqueOrThrow({ where: { id: target.id } });
    expect(terminal.revokeReason).toBe("USER_REVOKED");
    for (const accountSessionId of [target.id, foreign.id, randomUUID()]) {
      expect(await revokeMyAccountSession(current.actor, { accountSessionId })).toEqual({ status: "NOT_ACTIVE" });
    }
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: target.id } })).toEqual(terminal);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: foreign.id } })).toMatchObject({ revokedAt: null });
    expect(await revokeMyAccountSession(current.actor, { accountSessionId: current.id })).toEqual({ status: "CURRENT_SESSION" });
    await expect(revokeMyAccountSession(current.actor, { accountSessionId: "not-a-uuid" })).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(revokeMyAccountSession(current.actor, { accountSessionId: target.id, userId })).rejects.toMatchObject({ code: "VALIDATION" });
    expect(await events(userId, "SESSION_REVOKED")).toEqual([
      { resourceId: target.id, metadata: { reason: "USER_REVOKED" } },
    ]);

    // The revoked session is denied on its next request, even after a token refresh with the same session_id,
    // and later observation never resurrects it.
    expect(await authorizeAccountSession({ userId }, target.sessionHash, "REQUEST", ua, new Date(Date.now() + 3_600_000))).toBe("REVOKED");
    expect(await authorizeAccountSession({ userId }, target.sessionHash, "LOGIN", ua)).toBe("REVOKED");
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: target.id } })).toEqual(terminal);
    await expect(revokeMyAccountSession(target.actor, { accountSessionId: current.id })).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(await authorizeAccountSession({ userId }, current.sessionHash, "REQUEST", ua)).toBe("ALLOWED");
  });

  it("records exactly one terminal transition and audit under concurrent requests", async () => {
    const userId = await account();
    const [left, right] = [await device(userId), await device(userId)];
    const target = await device(userId);
    const results = await Promise.all(Array.from({ length: 6 }, (_, index) =>
      revokeMyAccountSession(index % 2 ? left.actor : right.actor, { accountSessionId: target.id })));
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
      await expect(revokeMyAccountSession(current.actor, { accountSessionId: target.id })).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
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
        revokeMyAccountSession(current.actor, { accountSessionId: target.id }),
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

    expect(await revokeAllOtherMyAccountSessions(current.actor, { liveSession: provider.liveSession }))
      .toEqual({ revokedCount: 2, providerInvalidation: "CONFIRMED" });
    expect(provider.signOutOtherProviderSessions).toHaveBeenCalledOnce();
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

    expect(await revokeAllOtherMyAccountSessions(current.actor, { liveSession: live(current, "CONFIRMED").liveSession }))
      .toEqual({ revokedCount: 0, providerInvalidation: "CONFIRMED" });
    expect(await events(userId, "OTHER_SESSIONS_REVOKED")).toEqual([{
      resourceId: current.id,
      metadata: { reason: "OTHER_SESSIONS_REVOKED", revokedCount: 2, currentSessionPreserved: true },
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
      expect(await revokeAllOtherMyAccountSessions(current.actor, { liveSession: failed.liveSession }))
        .toEqual({ revokedCount: 0, providerInvalidation: "FAILED" });
    } finally {
      vi.mocked(console.error).mockRestore();
    }
    expect(await events(userId, "SESSION_PROVIDER_INVALIDATION_FAILED")).toEqual([
      { resourceId: userId, metadata: { scope: "OTHERS", revokedCount: 0 } },
    ]);

    // A session that existed before deployment and is first seen now.
    const unseen = hash();
    expect(await authorizeAccountSession({ userId }, unseen, "REQUEST", ua)).toBe("REVOKED");
    expect(await authorizeAccountSession({ userId }, unseen, "REQUEST", ua)).toBe("REVOKED");
    expect(await db.accountSession.findUniqueOrThrow({ where: { sessionHash: unseen } }))
      .toMatchObject({ revokeReason: "OTHER_SESSIONS_REVOKED", revokedAt: expect.any(Date) });
    expect(await authorizeAccountSession({ userId }, hash(), "LOGIN", ua)).toBe("ALLOWED");
    expect(await authorizeAccountSession({ userId }, current.sessionHash, "REQUEST", ua)).toBe("ALLOWED");

    // A repeated request retries the provider step; confirmation closes every earlier boundary.
    expect(await revokeAllOtherMyAccountSessions(current.actor, { liveSession: live(current, "CONFIRMED").liveSession }))
      .toMatchObject({ providerInvalidation: "CONFIRMED" });
    expect(await db.accountSessionBoundary.count({ where: { userId, providerConfirmedAt: null } })).toBe(0);
    expect(await authorizeAccountSession({ userId }, unseen, "REQUEST", ua)).toBe("REVOKED");
  });

  it("refuses provider evidence for a different session and changes nothing", async () => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    await expect(revokeAllOtherMyAccountSessions(current.actor, { liveSession: live(other, "CONFIRMED").liveSession }))
      .rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    expect(await db.accountSession.count({ where: { userId, revokedAt: null } })).toBe(2);
    expect(await db.accountSessionBoundary.count({ where: { userId } })).toBe(0);
  });

  it("lets only one of two devices that revoke each other concurrently keep access", async () => {
    const userId = await account();
    const [left, right] = [await device(userId), await device(userId)];
    const outcomes = await Promise.allSettled([
      revokeAllOtherMyAccountSessions(left.actor, { liveSession: live(left, "CONFIRMED").liveSession }),
      revokeAllOtherMyAccountSessions(right.actor, { liveSession: live(right, "CONFIRMED").liveSession }),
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
        revokeAllOtherMyAccountSessions(current.actor, { liveSession: live(current, "FAILED").liveSession }),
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

describe("in-transaction recheck", () => {
  it("serializes a sensitive mutation against a revocation of its session", async () => {
    const userId = await account();
    const current = await device(userId);
    const target = await device(userId);
    let release: () => void = () => undefined;
    const held = new Promise<void>(resolve => { release = resolve; });
    let entered: () => void = () => undefined;
    const inside = new Promise<void>(resolve => { entered = resolve; });
    const sensitive = db.$transaction(async tx => {
      await assertAccountSessionAllowedInTransaction(tx, userId, target.sessionHash);
      entered();
      await held;
    }, { timeout: 20_000 });
    await inside;
    const revoke = revokeMyAccountSession(current.actor, { accountSessionId: target.id });
    await new Promise(resolve => setTimeout(resolve, 300));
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
  it("revokes other registered sessions after a password change and keeps the current one", async () => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    expect(await reconcileAccountSessionsAfterPasswordChange({
      userId, currentSessionHash: current.sessionHash, otherProviderSessionsRevoked: true, now: new Date(),
    })).toBe(true);
    expect(await authorizeAccountSession({ userId }, current.sessionHash, "REQUEST", ua)).toBe("ALLOWED");
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ revokeReason: "PASSWORD_CHANGED" });
    expect(await db.accountSessionBoundary.count({ where: { userId } })).toBe(0);

    const later = await device(userId);
    expect(await reconcileAccountSessionsAfterPasswordChange({
      userId, currentSessionHash: current.sessionHash, otherProviderSessionsRevoked: false, now: new Date(),
    })).toBe(true);
    expect(await authorizeAccountSession({ userId }, later.sessionHash, "REQUEST", ua)).toBe("REVOKED");
    expect(await authorizeAccountSession({ userId }, hash(), "REQUEST", ua)).toBe("REVOKED");

    vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await reconcileAccountSessionsAfterPasswordChange({
        userId, currentSessionHash: null, otherProviderSessionsRevoked: true, now: new Date(),
      })).toBe(false);
    } finally {
      vi.mocked(console.error).mockRestore();
    }
    expect(await authorizeAccountSession({ userId }, current.sessionHash, "REQUEST", ua)).toBe("ALLOWED");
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
  await expect(db.accountSessionBoundary.create({ data: { userId: randomUUID() } })).rejects.toMatchObject({ code: "P2003" });
});
