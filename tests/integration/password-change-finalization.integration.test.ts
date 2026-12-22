import { randomBytes, randomUUID } from "node:crypto";
import { PrismaClient, type Prisma } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { getPrisma } from "@/lib/db/prisma";
import type { AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import {
  authorizeAccountSession,
  captureLoginGeneration,
} from "@/modules/auth/services/account-session-registry";
import { revokeAllOtherMyAccountSessions } from "@/modules/auth/services/account-session-management-service";
import { resolveActorAccessByUserId } from "@/modules/auth/services/actor-context-service";
import { settledPasswordChangeWhere } from "@/modules/auth/services/credential-recovery-state";
import type { ProviderInvalidationOutcome } from "@/modules/auth/services/exact-session-service";
import { bindVerifiedAccountSession } from "@/modules/auth/services/verified-account-session";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import {
  changeAuthenticatedUserPassword,
  PASSWORD_CHANGE_RECONCILIATION_MIN_AGE_MS,
  PasswordChangeOutcomeUncertainError,
  reconcileUnresolvedPasswordChange,
} from "@/modules/account-security/services/password-change-service";

/*
 * Review F-09: crash consistency of password change finalization on real PostgreSQL.
 * Interruptions are simulated by exception injection into the database client and by persisting the exact state a
 * stopped process leaves behind; no test kills a real process. Provider HTTP is replaced by controlled doubles.
 */

const db = getPrisma();
const owners: string[] = [];
const people: string[] = [];
const hash = (): AccountSessionHash => randomBytes(32).toString("hex") as AccountSessionHash;
const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36";
const input = { currentPassword: "old-password-for-finalization", newPassword: "fresh-password-for-finalization", passwordConfirmation: "fresh-password-for-finalization" };
const throttle = { isBlocked: async () => false, recordFailure: async () => undefined };
const operatorNote = "INC-9009: interrupted password change";

async function account(): Promise<string> {
  const person = await db.person.create({ data: {
    identityKeyHash: randomBytes(32).toString("hex"), givenName: "ทดสอบ", familyName: "รหัสผ่าน",
  } });
  const { id } = await db.user.create({ data: { personId: person.id, status: "ACTIVE", authSubject: randomUUID() } });
  people.push(person.id);
  owners.push(id);
  return id;
}

async function device(userId: string): Promise<{ actor: ActorContext; sessionHash: AccountSessionHash; id: string }> {
  const sessionHash = hash();
  expect(await authorizeAccountSession({ userId }, sessionHash, "LOGIN", ua)).toBe("ALLOWED");
  const actor: ActorContext = { userId, personId: randomUUID(), roles: [], hospitalMemberships: [], osmHospitalRelationships: [] };
  bindVerifiedAccountSession(actor, sessionHash);
  const { id } = await db.accountSession.findUniqueOrThrow({ where: { sessionHash }, select: { id: true } });
  return { actor, sessionHash, id };
}

function live(
  current: { actor: ActorContext; sessionHash: AccountSessionHash },
  outcome: ProviderInvalidationOutcome | ((scope: "others" | "global") => Promise<ProviderInvalidationOutcome>),
) {
  const signOutProviderSessions = vi.fn<(scope: "others" | "global") => Promise<ProviderInvalidationOutcome>>(
    async scope => typeof outcome === "function" ? outcome(scope) : outcome);
  return {
    signOutProviderSessions,
    liveSession: async () => ({
      userId: current.actor.userId, sessionId: randomUUID(), authSubject: randomUUID(), checkedAt: new Date(),
      sessionHash: current.sessionHash, signOutProviderSessions,
    }),
  };
}

type TransactionFault = (model: string, method: string, args: unknown[]) => boolean;

/** Wraps one interactive-transaction client so that the first operation matching `fault` throws inside it. */
function faultyClient(client: Prisma.TransactionClient, fault: TransactionFault): Prisma.TransactionClient {
  const raise = (): never => { throw new Error("injected database failure"); };
  return new Proxy(client, {
    get(target, model) {
      const value = Reflect.get(target, model);
      if (model === "$queryRaw" || model === "$executeRaw") {
        return (...args: unknown[]) => fault("$raw", String(model), args) ? raise() : (value as (...a: unknown[]) => unknown).apply(target, args);
      }
      if (typeof model !== "string" || model.startsWith("$") || typeof value !== "object" || value === null) return value;
      return new Proxy(value, {
        get(delegate, method) {
          const call = Reflect.get(delegate, method);
          if (typeof call !== "function") return call;
          return (...args: unknown[]) => fault(model, String(method), args) ? raise() : call.apply(delegate, args);
        },
      });
    },
  });
}

/**
 * The password change's database with a fault in exactly one numbered top-level transaction. Transactions of one
 * change: 1 process lease, 2 fence reservation, 3 finalization, then 4 the reconciliation-required mark on failure.
 */
function databaseWithFault(transactionNumber: number | "EVERY", fault: TransactionFault | "REJECT"): PrismaClient {
  let calls = 0;
  return new Proxy(db, {
    get(target, property) {
      if (property !== "$transaction") return Reflect.get(target, property);
      return (operation: (tx: Prisma.TransactionClient) => Promise<unknown>, options?: Parameters<typeof db.$transaction>[1]) => {
        calls += 1;
        if (transactionNumber !== "EVERY" && calls !== transactionNumber) return target.$transaction(operation, options);
        if (fault === "REJECT") return Promise.reject(new Error("database connection lost"));
        return target.$transaction(tx => operation(faultyClient(tx, fault)), options);
      };
    },
  });
}

const rawSql = (args: unknown[]): string => Array.isArray(args[0]) ? (args[0] as string[]).join("?") : "";

const generationOf = async (userId: string): Promise<number> =>
  (await db.user.findUniqueOrThrow({ where: { id: userId }, select: { accountSessionGeneration: true } })).accountSessionGeneration;
const operationOf = (userId: string) => db.user.findUniqueOrThrow({
  where: { id: userId },
  select: { passwordChangeOperationId: true, passwordChangeStartedAt: true, passwordChangeReconciliationRequiredAt: true },
});
const boundariesOf = (userId: string) => db.accountSessionBoundary.findMany({
  where: { userId }, orderBy: { generation: "asc" }, select: { generation: true, providerConfirmedAt: true }, take: 10,
});
const auditCount = (userId: string, action: string) => db.auditEvent.count({ where: { action, resourceId: userId } });
const quarantined = async (userId: string): Promise<boolean> =>
  (await resolveActorAccessByUserId(userId)).status === "UNMAPPED";

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  await db.auditEvent.deleteMany({ where: { OR: [{ actorUserId: { in: owners } }, { resourceId: { in: owners } }] } });
  await db.accountSession.deleteMany({ where: { userId: { in: owners } } });
  await db.accountSessionBoundary.deleteMany({ where: { userId: { in: owners } } });
  await db.user.deleteMany({ where: { id: { in: owners } } });
  await db.person.deleteMany({ where: { id: { in: people } } });
});

describe("atomic password change finalization (review F-09)", () => {
  it("commits recovery, session revocation, one generation, one boundary and the audit together, before provider logout", async () => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    const earlier = await device(userId);
    await db.accountSession.update({ where: { id: earlier.id }, data: { revokedAt: new Date(1000), revokeReason: "USER_REVOKED" } });
    const provider = vi.fn(async () => undefined);
    const observer = new PrismaClient();
    let committedAtLogout: unknown;
    const logout = live(current, async () => {
      // A process stopping here leaves only committed state: read it through an independent client.
      committedAtLogout = {
        operation: await observer.user.findUniqueOrThrow({ where: { id: userId }, select: { passwordChangeOperationId: true, accountSessionGeneration: true } }),
        boundaries: await observer.accountSessionBoundary.count({ where: { userId, providerConfirmedAt: null } }),
        other: (await observer.accountSession.findUniqueOrThrow({ where: { id: other.id } })).revokeReason,
        unseen: await authorizeAccountSession({ userId }, hash(), "REQUEST", ua),
      };
      return "CONFIRMED";
    });
    try {
      await expect(changeAuthenticatedUserPassword(current.actor, input, {
        database: db, provider, attemptThrottle: throttle, liveSession: logout.liveSession,
      })).resolves.toEqual({ otherSessionsRevoked: true });
    } finally {
      await observer.$disconnect();
    }
    expect(provider).toHaveBeenCalledOnce();
    expect(logout.signOutProviderSessions).toHaveBeenCalledOnce();
    expect(logout.signOutProviderSessions).toHaveBeenCalledWith("others");
    expect(committedAtLogout).toEqual({
      operation: { passwordChangeOperationId: null, accountSessionGeneration: 1 },
      boundaries: 1,
      other: "PASSWORD_CHANGED",
      unseen: "REVOKED",
    });
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: current.id } })).toMatchObject({ revokedAt: null });
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: earlier.id } }))
      .toMatchObject({ revokedAt: new Date(1000), revokeReason: "USER_REVOKED" });
    expect(await generationOf(userId)).toBe(1);
    expect((await boundariesOf(userId)).map(({ generation, providerConfirmedAt }) => [generation, providerConfirmedAt !== null]))
      .toEqual([[1, true]]);
    const changed = await db.auditEvent.findMany({ where: { action: "ACCOUNT_PASSWORD_CHANGED", resourceId: userId }, select: { metadata: true }, take: 2 });
    expect(changed).toEqual([{ metadata: {
      operationId: expect.stringMatching(/^[0-9a-f-]{36}$/iu), sessionGeneration: 1, currentSessionPreserved: true, revokedSessionCount: 1,
    } }]);
    expect(await auditCount(userId, "OTHER_SESSIONS_REVOKED")).toBe(1);
    expect(await quarantined(userId)).toBe(false);
  });

  it("reproduces the F-09 window: a failure after recovery revocation never leaves a cleared operation with live sessions", async () => {
    // Before the fix, finalization cleared the operation and committed first, then reconciled sessions separately.
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    const logout = live(current, "CONFIRMED");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(changeAuthenticatedUserPassword(current.actor, input, {
      // Wherever session revocation runs (formerly its own later transaction), it fails.
      database: databaseWithFault("EVERY", (model, method) => model === "accountSession" && method === "updateMany"),
      provider: async () => undefined, attemptThrottle: throttle, liveSession: logout.liveSession,
    })).rejects.toBeInstanceOf(PasswordChangeOutcomeUncertainError);
    const operation = await operationOf(userId);
    expect(operation.passwordChangeOperationId).toMatch(/^[0-9a-f-]{36}$/iu);
    expect(operation.passwordChangeReconciliationRequiredAt).toBeInstanceOf(Date);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ revokedAt: null });
    // Durable denial until reconciliation: the outstanding, marked operation quarantines application access.
    expect(await quarantined(userId)).toBe(true);
    expect(logout.signOutProviderSessions).toHaveBeenCalledOnce();
    expect(logout.signOutProviderSessions).toHaveBeenCalledWith("global");
    expect(await boundariesOf(userId)).toEqual([]);
  });

  it.each([
    ["recovery capability revocation", ((model, method) => model === "workforceActivation" && method === "updateMany") as TransactionFault],
    ["current session revalidation", ((model, _method, args) => model === "$raw" && rawSql(args).includes("FROM \"AccountSession\"")) as TransactionFault],
    ["account session update", ((model, method) => model === "accountSession" && method === "updateMany") as TransactionFault],
    ["generation allocation", ((model, _method, args) => model === "$raw" && rawSql(args).includes("\"accountSessionGeneration\" + 1")) as TransactionFault],
    ["boundary insertion", ((model, method) => model === "accountSessionBoundary" && method === "create") as TransactionFault],
    ["the session revocation audit", ((model, method, args) => model === "auditEvent" && method === "create" &&
      JSON.stringify(args).includes("OTHER_SESSIONS_REVOKED")) as TransactionFault],
    ["the password change audit", ((model, method, args) => model === "auditEvent" && method === "create" &&
      JSON.stringify(args).includes("ACCOUNT_PASSWORD_CHANGED")) as TransactionFault],
    ["operation finalization", ((model, method) => model === "user" && method === "updateMany") as TransactionFault],
  ])("rolls back every local effect when %s fails, keeping the operation recoverable", async (_label, fault) => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    const logout = live(current, "CONFIRMED");
    const base = new Date();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(changeAuthenticatedUserPassword(current.actor, input, {
      database: databaseWithFault(3, fault), provider: async () => undefined, attemptThrottle: throttle,
      liveSession: logout.liveSession, now: () => base,
    })).rejects.toBeInstanceOf(PasswordChangeOutcomeUncertainError);

    expect(await generationOf(userId)).toBe(0);
    expect(await boundariesOf(userId)).toEqual([]);
    expect(await db.accountSession.count({ where: { userId, revokedAt: null } })).toBe(2);
    expect(await auditCount(userId, "ACCOUNT_PASSWORD_CHANGED")).toBe(0);
    expect(await auditCount(userId, "OTHER_SESSIONS_REVOKED")).toBe(0);
    const operation = await operationOf(userId);
    expect(operation).toMatchObject({ passwordChangeStartedAt: base, passwordChangeReconciliationRequiredAt: base });
    expect(await quarantined(userId)).toBe(true);
    expect(logout.signOutProviderSessions).toHaveBeenCalledWith("global");

    // Recovery from a fresh service call with no in-memory state: every session revoked, boundary pending, released.
    const later = new Date(base.getTime() + PASSWORD_CHANGE_RECONCILIATION_MIN_AGE_MS + 1000);
    await expect(reconcileUnresolvedPasswordChange({ userId, operationId: operation.passwordChangeOperationId, operatorNote }, { database: db, now: () => later }))
      .resolves.toEqual({ outcome: "RELEASED", revoked: { workforce: 0, patient: 0, line: 0 }, sessions: { revokedCount: 2, generation: 1 } });
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ revokeReason: "PASSWORD_CHANGED" });
    expect(await boundariesOf(userId)).toEqual([{ generation: 1, providerConfirmedAt: null }]);
    expect(await quarantined(userId)).toBe(false);
    expect(await authorizeAccountSession({ userId }, hash(), "REQUEST", ua)).toBe("REVOKED");
  });

  it("rolls back on a real PostgreSQL constraint violation at boundary insertion", async () => {
    const userId = await account();
    const current = await device(userId);
    // A boundary that already holds the next generation makes the (userId, generation) insert fail in PostgreSQL.
    await db.accountSessionBoundary.create({ data: { userId, generation: 1 } });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(changeAuthenticatedUserPassword(current.actor, input, {
      database: db, provider: async () => undefined, attemptThrottle: throttle, liveSession: live(current, "CONFIRMED").liveSession,
    })).rejects.toBeInstanceOf(PasswordChangeOutcomeUncertainError);
    expect(await generationOf(userId)).toBe(0);
    expect(await boundariesOf(userId)).toEqual([{ generation: 1, providerConfirmedAt: null }]);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: current.id } })).toMatchObject({ revokedAt: null });
    expect((await operationOf(userId)).passwordChangeReconciliationRequiredAt).toBeInstanceOf(Date);
  });
});

describe("interrupted password change recovery (review F-09)", () => {
  async function persistOperation(userId: string, startedAt: Date, marked: boolean): Promise<string> {
    const operationId = randomUUID();
    await db.user.update({ where: { id: userId }, data: {
      passwordChangeOperationId: operationId, passwordChangeStartedAt: startedAt,
      passwordChangeReconciliationRequiredAt: marked ? startedAt : null,
    } });
    return operationId;
  }

  it("quarantines only an operation that is marked or past the settlement window, through either authorization path", async () => {
    const healthy = await account();
    await persistOperation(healthy, new Date(), false);
    const stopped = await account();
    await persistOperation(stopped, new Date(Date.now() - 3 * 60_000), false);
    const marked = await account();
    await persistOperation(marked, new Date(), true);
    const settled = await account();

    for (const [userId, expected] of [[healthy, false], [stopped, true], [marked, true], [settled, false]] as const) {
      expect(await quarantined(userId)).toBe(expected);
      // The exact-session owner lookup uses the same predicate.
      expect(await db.user.count({ where: { id: userId, AND: settledPasswordChangeWhere(new Date()) } })).toBe(expected ? 0 : 1);
    }
  });

  it("recovers a confirmed change whose process stopped before finalization, with independent clients and no memory", async () => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    const startedAt = new Date(Date.now() - 3 * 60_000);
    // Provider confirmed; the finalization and the mark both fail, as if the process died right after the update.
    let calls = 0;
    const dying = new Proxy(db, {
      get(target, property) {
        if (property !== "$transaction") return Reflect.get(target, property);
        return (...args: Parameters<typeof db.$transaction>) => {
          calls += 1;
          return calls >= 3 ? Promise.reject(new Error("process stopped")) : target.$transaction(...args);
        };
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(changeAuthenticatedUserPassword(current.actor, input, {
      database: dying, provider: async () => undefined, attemptThrottle: throttle,
      liveSession: live(current, "UNCONFIRMED").liveSession, now: () => startedAt,
    })).rejects.toBeInstanceOf(PasswordChangeOutcomeUncertainError);

    const first = new PrismaClient();
    const second = new PrismaClient();
    try {
      const stranded = await first.user.findUniqueOrThrow({ where: { id: userId }, select: {
        passwordChangeOperationId: true, passwordChangeReconciliationRequiredAt: true, accountSessionGeneration: true,
      } });
      expect(stranded).toMatchObject({ passwordChangeReconciliationRequiredAt: null, accountSessionGeneration: 0 });
      expect(await first.accountSession.count({ where: { userId, revokedAt: null } })).toBe(2);
      // No marker could be written, yet access is denied because the operation outlived the settlement window.
      expect(await quarantined(userId)).toBe(true);

      const later = new Date(startedAt.getTime() + PASSWORD_CHANGE_RECONCILIATION_MIN_AGE_MS + 1000);
      const operationId = stranded.passwordChangeOperationId ?? "";
      const outcomes = await Promise.all([
        reconcileUnresolvedPasswordChange({ userId, operationId, operatorNote }, { database: first, now: () => later }),
        reconcileUnresolvedPasswordChange({ userId, operationId, operatorNote }, { database: second, now: () => later }),
      ]);
      expect(outcomes.map(({ outcome }) => outcome).sort()).toEqual(["ALREADY_RELEASED", "RELEASED"]);
      await expect(reconcileUnresolvedPasswordChange({ userId, operationId, operatorNote }, { database: second, now: () => later }))
        .resolves.toEqual({ outcome: "ALREADY_RELEASED" });
    } finally {
      await first.$disconnect();
      await second.$disconnect();
    }
    // Exactly one transition: one generation, one boundary, one release audit, one session revocation audit.
    expect(await generationOf(userId)).toBe(1);
    expect(await boundariesOf(userId)).toEqual([{ generation: 1, providerConfirmedAt: null }]);
    expect(await auditCount(userId, "account.password_change.reconciled")).toBe(1);
    expect(await auditCount(userId, "OTHER_SESSIONS_REVOKED")).toBe(1);
    for (const id of [current.id, other.id]) {
      expect(await db.accountSession.findUniqueOrThrow({ where: { id } })).toMatchObject({ revokeReason: "PASSWORD_CHANGED" });
    }
    expect(await quarantined(userId)).toBe(false);
  });

  it("leaves a newer operation and its sessions untouched when an old operation ID is replayed", async () => {
    const userId = await account();
    const session = await device(userId);
    const old = new Date(Date.now() - 20 * 60_000);
    const stale = await persistOperation(userId, old, true);
    const later = new Date();
    await expect(reconcileUnresolvedPasswordChange({ userId, operationId: stale, operatorNote }, { database: db, now: () => later }))
      .resolves.toMatchObject({ outcome: "RELEASED" });
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: session.id } })).toMatchObject({ revokeReason: "PASSWORD_CHANGED" });
    // A genuine password login after the release is admitted despite the pending boundary (its capture is newer).
    const subject = (await db.user.findUniqueOrThrow({ where: { id: userId }, select: { authSubject: true } })).authSubject ?? "";
    const capture = await captureLoginGeneration(subject);
    if (!capture) throw new Error("Missing login capture");
    const freshHash = hash();
    expect(await authorizeAccountSession({ userId }, freshHash, "LOGIN", ua, new Date(), capture)).toBe("ALLOWED");
    const fresh = await db.accountSession.findUniqueOrThrow({ where: { sessionHash: freshHash }, select: { id: true } });
    const newer = await persistOperation(userId, old, true);
    await expect(reconcileUnresolvedPasswordChange({ userId, operationId: stale, operatorNote }, { database: db, now: () => later }))
      .resolves.toEqual({ outcome: "ALREADY_RELEASED" });
    expect((await operationOf(userId)).passwordChangeOperationId).toBe(newer);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: fresh.id } })).toMatchObject({ revokedAt: null });
    expect(await generationOf(userId)).toBe(1);
  });

  it("rolls back the session revocation, generation and boundary when the release audit fails", async () => {
    const userId = await account();
    const session = await device(userId);
    const earlier = await device(userId);
    await db.accountSession.update({ where: { id: earlier.id }, data: { revokedAt: new Date(1000), revokeReason: "USER_REVOKED" } });
    const operationId = await persistOperation(userId, new Date(Date.now() - 20 * 60_000), true);
    const failingAudit = databaseWithFault(1, (model, method, args) => model === "auditEvent" && method === "create" &&
      JSON.stringify(args).includes("account.password_change.reconciled"));
    await expect(reconcileUnresolvedPasswordChange({ userId, operationId, operatorNote }, { database: failingAudit, now: () => new Date() }))
      .rejects.toThrow();
    expect((await operationOf(userId)).passwordChangeOperationId).toBe(operationId);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: session.id } })).toMatchObject({ revokedAt: null });
    expect(await generationOf(userId)).toBe(0);
    expect(await boundariesOf(userId)).toEqual([]);
    expect(await auditCount(userId, "OTHER_SESSIONS_REVOKED")).toBe(0);
    await expect(reconcileUnresolvedPasswordChange({ userId, operationId, operatorNote }, { database: db, now: () => new Date() }))
      .resolves.toMatchObject({ outcome: "RELEASED", sessions: { revokedCount: 1, generation: 1 } });
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: earlier.id } }))
      .toMatchObject({ revokedAt: new Date(1000), revokeReason: "USER_REVOKED" });
  });
});

describe("password change finalization outcomes and concurrency (review F-09)", () => {
  it.each(["FAILED", "UNCONFIRMED"] as const)("keeps local revocation durable and the boundary pending when provider logout is %s", async outcome => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    const logout = live(current, outcome);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(changeAuthenticatedUserPassword(current.actor, input, {
      database: db, provider: async () => undefined, attemptThrottle: throttle, liveSession: logout.liveSession,
    })).resolves.toEqual({ otherSessionsRevoked: false });
    expect(logout.signOutProviderSessions).toHaveBeenCalledOnce();
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ revokeReason: "PASSWORD_CHANGED" });
    expect(await boundariesOf(userId)).toEqual([{ generation: 1, providerConfirmedAt: null }]);
    expect((await operationOf(userId)).passwordChangeOperationId).toBeNull();
  });

  it("keeps the boundary pending and reactivates nothing when the provider confirmation cannot be persisted", async () => {
    const userId = await account();
    const current = await device(userId);
    const other = await device(userId);
    const noConfirmation = new Proxy(db, {
      get(target, property) {
        if (property !== "accountSessionBoundary") return Reflect.get(target, property);
        return { updateMany: async () => { throw new Error("confirmation store unavailable"); } };
      },
    });
    const logout = live(current, "CONFIRMED");
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    // The provider did end the other sessions and they are revoked locally; only the confirmation stays unrecorded.
    await expect(changeAuthenticatedUserPassword(current.actor, input, {
      database: noConfirmation, provider: async () => undefined, attemptThrottle: throttle, liveSession: logout.liveSession,
    })).resolves.toEqual({ otherSessionsRevoked: true });
    expect(logout.signOutProviderSessions).toHaveBeenCalledOnce();
    expect(await boundariesOf(userId)).toEqual([{ generation: 1, providerConfirmedAt: null }]);
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({ revokeReason: "PASSWORD_CHANGED" });
    expect(await authorizeAccountSession({ userId }, hash(), "REQUEST", ua)).toBe("REVOKED");
  });

  it("orders a revoke-all committed during the provider update before finalization, keeping nothing of the changer", async () => {
    const userId = await account();
    const changer = await device(userId);
    const revoker = await device(userId);
    const logout = live(changer, "CONFIRMED");
    await expect(changeAuthenticatedUserPassword(changer.actor, input, {
      database: db, attemptThrottle: throttle, liveSession: logout.liveSession,
      provider: async () => {
        await revokeAllOtherMyAccountSessions(revoker.actor, { expectedCurrentSessionId: revoker.id }, { liveSession: live(revoker, "CONFIRMED").liveSession });
      },
    })).resolves.toEqual({ otherSessionsRevoked: true });
    expect(logout.signOutProviderSessions).toHaveBeenCalledWith("global");
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: changer.id } })).toMatchObject({ revokeReason: "OTHER_SESSIONS_REVOKED" });
    expect(await db.accountSession.findUniqueOrThrow({ where: { id: revoker.id } })).toMatchObject({ revokeReason: "PASSWORD_CHANGED" });
    expect(await generationOf(userId)).toBe(2);
    expect((await boundariesOf(userId)).map(({ generation }) => generation)).toEqual([1, 2]);
  });

  it("refuses a password login that started before the finalization committed, whatever its provider outcome", async () => {
    const userId = await account();
    const current = await device(userId);
    const subject = (await db.user.findUniqueOrThrow({ where: { id: userId }, select: { authSubject: true } })).authSubject ?? "";
    let capture: Awaited<ReturnType<typeof captureLoginGeneration>> = null;
    await expect(changeAuthenticatedUserPassword(current.actor, input, {
      database: db, attemptThrottle: throttle, liveSession: live(current, "CONFIRMED").liveSession,
      provider: async () => { capture = await captureLoginGeneration(subject); },
    })).resolves.toEqual({ otherSessionsRevoked: true });
    if (!capture) throw new Error("Missing login capture");
    const stale = hash();
    expect(await authorizeAccountSession({ userId }, stale, "LOGIN", ua, new Date(), capture)).toBe("REVOKED");
    expect(await db.accountSession.findUniqueOrThrow({ where: { sessionHash: stale } })).toMatchObject({ revokeReason: "OTHER_SESSIONS_REVOKED" });
    const fresh = await captureLoginGeneration(subject);
    if (!fresh) throw new Error("Missing login capture");
    expect(await authorizeAccountSession({ userId }, hash(), "LOGIN", ua, new Date(), fresh)).toBe("ALLOWED");
  });
});
