import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { Prisma, type PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getPrisma } from "@/lib/db/prisma";
import { STALE_SESSION_AFTER_DAYS } from "@/modules/auth/domain/account-session-retention";
import type { AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import { runAccountSessionMaintenance, type AccountSessionMaintenanceReport } from "@/modules/auth/services/account-session-maintenance-service";
import {
  ACCOUNT_SESSION_PAGE_SIZE, listMyAccountSessions, revokeAllOtherMyAccountSessions, revokeMyAccountSession,
} from "@/modules/auth/services/account-session-management-service";
import {
  authorizeAccountSession, captureLoginGeneration, reconcileAccountSessionsAfterPasswordChangeInTransaction,
} from "@/modules/auth/services/account-session-registry";
import type { ProviderInvalidationOutcome } from "@/modules/auth/services/exact-session-service";
import { bindVerifiedAccountSession } from "@/modules/auth/services/verified-account-session";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import {
  UNREACHABLE_DATABASE, cleanupUnitArguments, createReleaseLayout, inLayout, reportOf, runNode,
} from "../support/release-layout.mjs";

const db = getPrisma();
const owners: string[] = [];
const people: string[] = [];
const DAY = 24 * 60 * 60 * 1000;
const now = new Date("2026-12-22T03:24:00.000Z");
const cutoff = new Date(now.getTime() - 90 * DAY);
const ago = (days: number): Date => new Date(now.getTime() - days * DAY);
const hash = (): AccountSessionHash => randomBytes(32).toString("hex") as AccountSessionHash;
const ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0 Safari/537.36";
const WINDOWS = { deviceType: "DESKTOP", browserName: "Chrome", osName: "Windows", clientType: "WEB" } as const;
const MINIMIZED = { deviceType: "UNKNOWN", browserName: "Unknown", osName: "Unknown", clientType: "UNKNOWN" } as const;

async function account(): Promise<string> {
  const person = await db.person.create({ data: { identityKeyHash: randomBytes(32).toString("hex"), givenName: "ทดสอบ", familyName: "เก็บรักษา" } });
  const { id } = await db.user.create({ data: { personId: person.id, status: "ACTIVE", authSubject: randomUUID() } });
  people.push(person.id);
  owners.push(id);
  return id;
}

async function row(userId: string, data: Partial<Prisma.AccountSessionUncheckedCreateInput> = {}) {
  const sessionHash = hash();
  const created = await db.accountSession.create({ data: { ...WINDOWS, userId, sessionHash, firstSeenAt: ago(400), lastSeenAt: ago(200), ...data } });
  return { ...created, sessionHash };
}
const revokedRow = (userId: string, revokedAt: Date) => row(userId, { revokedAt, revokeReason: "USER_REVOKED" });
const read = (id: string) => db.accountSession.findUniqueOrThrow({ where: { id } });

async function current(userId: string, at = now): Promise<{ actor: ActorContext; id: string; sessionHash: AccountSessionHash }> {
  const { id, sessionHash } = await row(userId, { lastSeenAt: at });
  const actor: ActorContext = { userId, personId: randomUUID(), roles: [], hospitalMemberships: [], osmHospitalRelationships: [] };
  bindVerifiedAccountSession(actor, sessionHash);
  return { actor, id, sessionHash };
}

const maintain = (input: Parameters<typeof runAccountSessionMaintenance>[0] = { mode: "APPLY" }, database = db): Promise<AccountSessionMaintenanceReport> =>
  runAccountSessionMaintenance(input, { database, now: () => now });
const decide = (userId: string, sessionHash: AccountSessionHash) => authorizeAccountSession({ userId }, sessionHash, "REQUEST", ua, now);
const pendingOf = async (actor: ActorContext) => (await listMyAccountSessions(actor)).providerConfirmationPending;

function revokeOthers(device: { actor: ActorContext; id: string; sessionHash: AccountSessionHash }, outcome: ProviderInvalidationOutcome | (() => Promise<ProviderInvalidationOutcome>), database = db) {
  return revokeAllOtherMyAccountSessions(device.actor, { expectedCurrentSessionId: device.id }, {
    database,
    liveSession: async () => ({
      userId: device.actor.userId, sessionId: randomUUID(), authSubject: randomUUID(), checkedAt: now, sessionHash: device.sessionHash,
      signOutProviderSessions: async () => typeof outcome === "function" ? outcome() : outcome,
    }),
  });
}

/** The client with one method replaced, for failures a healthy database does not produce. */
const failing = (method: "$executeRaw" | "$queryRaw", implementation: (...args: unknown[]) => unknown): PrismaClient =>
  new Proxy(db, { get: (target, key) => key === method ? implementation : Reflect.get(target, key) }) as PrismaClient;

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  // Maintenance is not per account; the disposable database starts every case empty.
  await db.accountSession.deleteMany();
  await db.accountSessionBoundary.deleteMany();
});

afterAll(async () => {
  vi.restoreAllMocks();
  await db.auditEvent.deleteMany({ where: { OR: [{ actorUserId: { in: owners } }, { resourceId: { in: owners } }] } });
  await db.accountSession.deleteMany();
  await db.accountSessionBoundary.deleteMany();
  await db.user.deleteMany({ where: { id: { in: owners } } });
  await db.person.deleteMany({ where: { id: { in: people } } });
});

describe("minimizing revoked sessions", () => {
  it("removes only device metadata, only past the cutoff, and the session stays denied", async () => {
    const userId = await account();
    const old = await revokedRow(userId, new Date(cutoff.getTime() - 1));
    const kept = [await revokedRow(userId, cutoff), await revokedRow(userId, ago(1)), await row(userId, { lastSeenAt: ago(300) })];
    const audits = await db.auditEvent.count();

    const report = await maintain();
    expect(report).toMatchObject({
      mode: "APPLY", executedAt: now.toISOString(), errors: 0, moreWork: false,
      revokedSessionMetadata: { status: "COMPLETED", cutoff: cutoff.toISOString(), batches: 1, eligible: 1, changed: 1, skipped: 0 },
    });
    expect(await read(old.id)).toEqual({ ...old, ...MINIMIZED, updatedAt: now });
    for (const session of kept) expect(await read(session.id)).toEqual(session);
    expect(await db.auditEvent.count()).toBe(audits);

    // No boundary is pending, so only the kept row stops this provider session from enrolling again.
    expect(await decide(userId, old.sessionHash)).toBe("REVOKED");
    expect(await authorizeAccountSession({ userId }, old.sessionHash, "LOGIN", ua, now)).toBe("REVOKED");
    expect(await read(old.id)).toMatchObject({ ...MINIMIZED, revokedAt: old.revokedAt, revokeReason: "USER_REVOKED" });
    expect(await db.accountSession.count({ where: { userId } })).toBe(4);
  });

  it("shows why the row is kept: without it the same provider session would be admitted", async () => {
    const userId = await account();
    const old = await revokedRow(userId, ago(1000));
    await db.accountSession.delete({ where: { id: old.id } });
    expect(await decide(userId, old.sessionHash)).toBe("ALLOWED");
  });

  it("writes nothing on a repeated run or on a row that never had metadata", async () => {
    const userId = await account();
    const old = await revokedRow(userId, ago(120));
    const blank = await row(userId, { ...MINIMIZED, revokedAt: ago(120), revokeReason: "SIGNED_OUT" });
    await maintain();
    const [first, versions] = [await read(old.id), await db.$queryRaw`SELECT "id", xmin::text FROM "AccountSession" ORDER BY "id"`];
    const again = await runAccountSessionMaintenance({ mode: "APPLY" }, { now: () => new Date(now.getTime() + DAY) });
    expect(again.revokedSessionMetadata).toMatchObject({ batches: 0, eligible: 0, changed: 0 });
    expect(await read(old.id)).toEqual(first);
    expect(await read(blank.id)).toEqual(blank);
    expect(await db.$queryRaw`SELECT "id", xmin::text FROM "AccountSession" ORDER BY "id"`).toEqual(versions);
  });
});

describe("boundaries", () => {
  it("removes only long-confirmed boundaries and leaves every generation rule in force", async () => {
    const userId = await account();
    await db.user.update({ where: { id: userId }, data: { accountSessionGeneration: 5 } });
    const beforeRevocation = await captureLoginGeneration((await db.user.findUniqueOrThrow({ where: { id: userId } })).authSubject ?? "");
    await db.accountSessionBoundary.createMany({ data: [
      { userId, generation: 1, createdAt: ago(300), providerConfirmedAt: new Date(cutoff.getTime() - 1) },
      { userId, generation: 2, createdAt: ago(300), providerConfirmedAt: cutoff },
      { userId, generation: 3, createdAt: ago(300), providerConfirmedAt: ago(1) },
      { userId, generation: 4, createdAt: ago(3000), providerConfirmedAt: null },
    ] });
    expect(await maintain()).toMatchObject({ confirmedBoundaries: { eligible: 1, changed: 1 }, retainedPendingBoundaries: 1 });
    const generations = async () => (await db.accountSessionBoundary.findMany({ where: { userId }, orderBy: { generation: "asc" }, select: { generation: true }, take: 10 })).map(({ generation }) => generation);
    expect(await generations()).toEqual([2, 3, 4]);
    expect((await db.user.findUniqueOrThrow({ where: { id: userId } })).accountSessionGeneration).toBe(5);

    // The ancient pending boundary still denies an unseen session.
    expect(await decide(userId, hash())).toBe("REVOKED");
    // The next sign-out continues the sequence, and a login that started before it is still refused.
    const device = await current(userId);
    await revokeOthers(device, "CONFIRMED");
    expect(await generations()).toEqual([2, 3, 4, 6]);
    expect(await authorizeAccountSession({ userId }, hash(), "LOGIN", ua, now, beforeRevocation ?? undefined)).toBe("REVOKED");
  });

  it("refuses a login older than a revocation even after that revocation's boundary is gone", async () => {
    const userId = await account();
    const subject = (await db.user.findUniqueOrThrow({ where: { id: userId } })).authSubject ?? "";
    const stale = await captureLoginGeneration(subject);
    const device = await current(userId);
    await revokeOthers(device, "CONFIRMED");
    await db.accountSessionBoundary.updateMany({ where: { userId }, data: { providerConfirmedAt: ago(100) } });
    expect(await maintain()).toMatchObject({ confirmedBoundaries: { changed: 1 } });
    expect(await db.accountSessionBoundary.count()).toBe(0);
    expect(await authorizeAccountSession({ userId }, hash(), "LOGIN", ua, now, stale ?? undefined)).toBe("REVOKED");
    expect(await authorizeAccountSession({ userId }, hash(), "LOGIN", ua, now, await captureLoginGeneration(subject) ?? undefined)).toBe("ALLOWED");
  });
});

describe("bounded, repeatable runs", () => {
  async function seed(count: number): Promise<string> {
    const userId = await account();
    await db.accountSession.createMany({ data: Array.from({ length: count }, (_, index) => ({
      // Equal instants, so that only the id orders some neighbours.
      ...WINDOWS, userId, sessionHash: hash(), revokedAt: ago(100 + Math.floor(index / 3)), revokeReason: "USER_REVOKED",
    })) });
    await db.accountSessionBoundary.createMany({ data: Array.from({ length: count }, (_, index) => ({ userId, generation: index + 1, providerConfirmedAt: ago(100) })) });
    return userId;
  }
  const minimized = () => db.accountSession.count({ where: MINIMIZED });

  it("is a dry run by default and then changes nothing at all", async () => {
    await seed(7);
    const snapshot = () => Promise.all([
      db.$queryRaw`SELECT *, xmin::text FROM "AccountSession" ORDER BY "id"`, db.$queryRaw`SELECT *, xmin::text FROM "AccountSessionBoundary" ORDER BY "id"`,
      db.$queryRaw`SELECT "id", xmin::text FROM "User" ORDER BY "id"`, db.auditEvent.count(),
    ]);
    const before = await snapshot();
    const report = await maintain({ batchSize: 3 });
    expect(report).toMatchObject({
      mode: "DRY_RUN", moreWork: false, errors: 0,
      revokedSessionMetadata: { batches: 3, eligible: 7, changed: 0, skipped: 0 }, confirmedBoundaries: { batches: 3, eligible: 7, changed: 0 },
    });
    expect(await snapshot()).toEqual(before);
    expect(await maintain({ batchSize: 3, maxBatches: 2 })).toMatchObject({ moreWork: true, revokedSessionMetadata: { eligible: 6, moreWork: true } });
  });

  it("stops at the batch limit, says so, and the next run continues", async () => {
    await seed(7);
    expect(await maintain({ mode: "APPLY", batchSize: 3, maxBatches: 2 })).toMatchObject({ moreWork: true, revokedSessionMetadata: { batches: 2, eligible: 6, changed: 6 } });
    expect([await minimized(), await db.accountSessionBoundary.count()]).toEqual([6, 1]);
    expect(await maintain({ mode: "APPLY", batchSize: 3, maxBatches: 2 })).toMatchObject({ moreWork: false, revokedSessionMetadata: { batches: 1, eligible: 1, changed: 1 } });
    expect([await minimized(), await db.accountSessionBoundary.count()]).toEqual([7, 0]);
  });

  it.each([{ batchSize: 0 }, { batchSize: 1001 }, { maxBatches: 0 }, { maxBatches: 201 }, { batchSize: 1.5 }, { mode: "FORCE" }])("refuses %o", async (input) => {
    await expect(maintain(input as never)).rejects.toMatchObject({ code: "VALIDATION" });
  });

  it("reports a failed batch, keeps earlier ones, still runs the other step and finishes on retry", async () => {
    await seed(5);
    let calls = 0;
    const report = await maintain({ mode: "APPLY", batchSize: 2 }, failing("$executeRaw", (...args) => {
      calls += 1;
      if (calls === 2) return Promise.reject(new Error("connection lost"));
      return (db.$executeRaw as (...values: unknown[]) => unknown)(...args);
    }));
    expect(report).toMatchObject({
      errors: 1, moreWork: true, revokedSessionMetadata: { status: "FAILED", changed: 2, moreWork: true }, confirmedBoundaries: { status: "COMPLETED", changed: 5 },
    });
    expect(await minimized()).toBe(2);
    expect(await db.accountSession.count({ where: { revokedAt: null } })).toBe(0);
    expect(await maintain()).toMatchObject({ errors: 0, moreWork: false, revokedSessionMetadata: { changed: 3 } });
  });

  it("lets overlapping runs share the work without waiting or doing it twice", async () => {
    await seed(60);
    const reports = await Promise.all(Array.from({ length: 4 }, () => maintain({ mode: "APPLY", batchSize: 7 })));
    expect(reports.every(({ errors }) => errors === 0)).toBe(true);
    expect(reports.reduce((sum, { revokedSessionMetadata }) => sum + revokedSessionMetadata.changed, 0)).toBeLessThanOrEqual(60);
    await maintain();
    expect([await minimized(), await db.accountSessionBoundary.count()]).toEqual([60, 0]);
  });

  it("skips a locked record instead of waiting and leaves it for the next run", async () => {
    await seed(3);
    const locked = await db.accountSession.findFirstOrThrow({ select: { id: true } });
    await db.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "AccountSession" WHERE "id" = ${locked.id}::uuid FOR UPDATE`;
      expect(await maintain()).toMatchObject({ moreWork: true, errors: 0, revokedSessionMetadata: { eligible: 3, changed: 2, skipped: 1 } });
    });
    expect(await maintain()).toMatchObject({ moreWork: false, revokedSessionMetadata: { changed: 1 } });
  });

  it("checks eligibility again when it writes", async () => {
    const userId = await seed(2);
    // Between the read and the write the rows stop being eligible (constructed: revocation is terminal in the application).
    await db.accountSession.updateMany({ where: { userId }, data: { revokedAt: ago(100) } });
    const report = await maintain({ mode: "APPLY" }, failing("$executeRaw", async (...args) => {
      await db.accountSession.updateMany({ where: { userId }, data: { revokedAt: ago(1) } });
      await db.accountSessionBoundary.updateMany({ where: { userId }, data: { providerConfirmedAt: null } });
      return (db.$executeRaw as (...values: unknown[]) => unknown)(...args);
    }));
    expect(report.revokedSessionMetadata).toMatchObject({ eligible: 2, changed: 0, skipped: 2 });
    expect([await minimized(), await db.accountSessionBoundary.count()]).toEqual([0, 2]);
  });

  it("runs beside revocations and observations without changing their result", async () => {
    const userId = await seed(40);
    const device = await current(userId);
    const targets = await Promise.all(Array.from({ length: 6 }, () => row(userId)));
    const seen = await row(userId);
    const [decision, revoked] = await Promise.all([
      decide(userId, seen.sessionHash),
      Promise.all(targets.map(({ id }) => revokeMyAccountSession(device.actor, { accountSessionId: id, expectedCurrentSessionId: device.id }))),
      ...Array.from({ length: 3 }, () => maintain({ mode: "APPLY", batchSize: 5 })),
    ]);
    expect(decision).toBe("ALLOWED");
    expect(revoked.every(({ status }) => status === "REVOKED")).toBe(true);
    for (const { id } of targets) expect(await read(id)).toMatchObject({ ...WINDOWS, revokeReason: "USER_REVOKED" });
    expect(await read(seen.id)).toMatchObject({ ...WINDOWS, revokedAt: null, lastSeenAt: now });
    await maintain();
    expect(await minimized()).toBe(40);
  });
});

describe("the maintenance command", () => {
  const script = resolve(__dirname, "../../scripts/account-session-cleanup.mjs");
  const applicationName = "demi-session-cleanup-test";
  function start(args: string[]): { child: ChildProcess; done: Promise<{ code: number | null; signal: NodeJS.Signals | null; output: string }> } {
    const url = new URL(process.env.DATABASE_URL ?? "");
    url.searchParams.set("application_name", applicationName);
    const child = spawn(process.execPath, [script, ...args], { env: { ...process.env, DATABASE_URL: url.toString() }, windowsHide: true });
    let output = "";
    child.stdout?.on("data", (chunk) => { output += String(chunk); });
    child.stderr?.on("data", (chunk) => { output += String(chunk); });
    return { child, done: new Promise(settle => child.once("close", (code, signal) => settle({ code, signal, output }))) };
  }

  it("changes nothing without --apply, prints counts only, and tells finished from unfinished", async () => {
    const userId = await account();
    // The command uses the real clock.
    const long = new Date(Date.now() - 200 * DAY);
    const [a, b] = [await revokedRow(userId, long), await revokedRow(userId, long)];
    const dry = await start([]).done;
    expect(dry.code).toBe(0);
    expect(dry.output).toContain('"mode":"DRY_RUN"');
    expect(await read(a.id)).toEqual(a);
    const [bounded, invalid] = await Promise.all([start(["--apply", "--batch-size", "1", "--max-batches", "1"]).done, start(["--apply", "--batch-size", "9999"]).done]);
    expect([bounded.code, invalid.code]).toEqual([2, 1]);
    const last = await start(["--apply"]).done;
    expect(last.code).toBe(0);
    expect(await db.accountSession.count({ where: MINIMIZED })).toBe(2);
    for (const secret of [userId, a.id, b.id, a.sessionHash, b.sessionHash]) expect(dry.output + bounded.output + last.output).not.toContain(secret);
  }, 60_000);

  it("leaves a consistent registry when its process is killed in the middle of a write", async () => {
    const userId = await account();
    const old = await revokedRow(userId, new Date(Date.now() - 200 * DAY));
    const waiting = () => db.$queryRaw<{ pid: number }[]>`
      SELECT pid FROM pg_stat_activity WHERE application_name = ${applicationName} AND wait_event_type = 'Lock' AND query LIKE '%UPDATE%'`;
    const until = async (reached: () => Promise<boolean>): Promise<void> => {
      for (const deadline = Date.now() + 20_000; Date.now() < deadline; await new Promise(next => setTimeout(next, 50))) if (await reached()) return;
      throw new Error("The command did not reach the expected state");
    };
    const { child, done } = start(["--apply"]);
    await db.$transaction(async tx => {
      // Reads pass and the command's UPDATE waits for this table lock.
      await tx.$executeRaw`LOCK TABLE "AccountSession" IN SHARE ROW EXCLUSIVE MODE`;
      await until(async () => (await waiting()).length > 0);
      child.kill("SIGKILL");
      expect((await done).signal).toBe("SIGKILL");
    }, { timeout: 40_000, maxWait: 5_000 });
    await until(async () => (await db.$queryRaw<{ n: number }[]>`SELECT count(*)::int AS n FROM pg_stat_activity WHERE application_name = ${applicationName}`)[0].n === 0);

    // Whether the server still finished the one statement or not, the row is entire, still revoked and still denied.
    const after = await read(old.id);
    expect([{ ...WINDOWS }, { ...MINIMIZED }]).toContainEqual({ deviceType: after.deviceType, browserName: after.browserName, osName: after.osName, clientType: after.clientType });
    expect(after).toMatchObject({ sessionHash: old.sessionHash, revokedAt: old.revokedAt, revokeReason: old.revokeReason });
    expect((await start(["--apply"]).done).code).toBe(0);
    expect(await read(old.id)).toMatchObject(MINIMIZED);
    expect(await authorizeAccountSession({ userId }, old.sessionHash, "REQUEST", ua)).toBe("REVOKED");
  }, 90_000);
});

describe("the maintenance command as deployed", () => {
  const layout = createReleaseLayout();
  const secrets = { IDENTITY_HASH_SECRET: `identity-${randomUUID()}`, DEMI_APP_SIGNING_SECRET: `signing-${randomUUID()}` };
  const minimized = () => db.accountSession.count({ where: MINIMIZED });
  // The example unit's own arguments, through the `current` symlink; every variable comes from the environment file.
  const apply = inLayout(cleanupUnitArguments(), layout);
  const run = (...args: string[]) => runNode([...apply.slice(0, -1), ...args], { cwd: layout.current });

  beforeAll(() => {
    layout.switchTo(layout.addRelease("release-001", { sources: true }));
    layout.writeEnvironment({
      ...Object.fromEntries(["DATABASE_URL", "DIRECT_URL", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY", "DEMI_NATIONAL_ID_KEYS", "DEMI_NATIONAL_ID_KEY_CURRENT"]
        .map(name => [name, process.env[name] ?? ""])), ...secrets,
    });
  });
  afterAll(() => layout.remove());

  it("reports, applies, continues and settles through the release symlink without printing a secret", async () => {
    expect(apply.at(-1)).toBe("--apply");
    const userId = await account();
    const long = new Date(Date.now() - 200 * DAY);
    const rows = [await revokedRow(userId, long), await revokedRow(userId, long), await revokedRow(userId, long)];

    const dry = await run("--dry-run");
    expect([dry.code, reportOf(dry)]).toEqual([0, expect.objectContaining({ mode: "DRY_RUN", errors: 0, revokedSessionMetadata: expect.objectContaining({ eligible: 3, changed: 0 }) })]);
    expect(await minimized()).toBe(0);

    const bounded = await run("--apply", "--batch-size", "1", "--max-batches", "1");
    expect([bounded.code, reportOf(bounded).moreWork, await minimized()]).toEqual([2, true, 1]);

    const applied = await runNode(apply, { cwd: layout.current });
    expect([applied.code, reportOf(applied)]).toEqual([0, expect.objectContaining({ mode: "APPLY", errors: 0, revokedSessionMetadata: expect.objectContaining({ changed: 2 }) })]);
    expect(await minimized()).toBe(3);

    const again = await runNode(apply, { cwd: layout.current });
    expect([again.code, reportOf(again)]).toEqual([0, expect.objectContaining({ mode: "APPLY", revokedSessionMetadata: expect.objectContaining({ eligible: 0, changed: 0 }) })]);

    const output = [dry, bounded, applied, again].map(({ stdout, stderr }) => stdout + stderr).join("");
    for (const secret of [...Object.values(secrets), process.env.DATABASE_URL ?? "", userId, ...rows.flatMap(({ id, sessionHash }) => [id, sessionHash])]) {
      expect(output).not.toContain(secret);
    }
  }, 60_000);

  it("fails with a report when the database cannot be reached", async () => {
    // The process environment wins over the file.
    const failed = await runNode(apply, { cwd: layout.current, env: UNREACHABLE_DATABASE });
    expect(failed.code).toBe(1);
    expect(reportOf(failed)).toMatchObject({ errors: 3, revokedSessionMetadata: { status: "FAILED" }, confirmedBoundaries: { status: "FAILED" } });
    expect(failed.stdout + failed.stderr).not.toContain("unreachable-password");
  }, 60_000);
});

it("reads its queue through the partial index", async () => {
  const userId = await account();
  await db.$executeRaw`
    INSERT INTO "AccountSession" ("id", "userId", "sessionHash", "deviceType", "browserName", "osName", "clientType", "revokedAt", "revokeReason", "updatedAt")
    SELECT gen_random_uuid(), ${userId}::uuid, encode(sha256(i::text::bytea), 'hex'),
      (CASE WHEN i % 50 = 0 THEN 'DESKTOP' ELSE 'UNKNOWN' END)::"AccountDevice", 'Unknown', 'Unknown', 'UNKNOWN',
      ${ago(100)}::timestamptz - i * interval '1 second', 'USER_REVOKED', now()
    FROM generate_series(1, 20000) AS i`;
  await db.$executeRaw`ANALYZE "AccountSession"`;
  const statements: Prisma.Sql[] = [];
  await maintain({}, failing("$queryRaw", (...args) => {
    const [strings, ...values] = args as [TemplateStringsArray, ...unknown[]];
    statements.push(Prisma.sql(strings, ...(values as Prisma.Sql[])));
    return (db.$queryRaw as (...inner: unknown[]) => unknown)(...args);
  }));
  const plan = JSON.stringify(await db.$queryRaw`EXPLAIN (FORMAT JSON) ${statements[0]}`);
  expect(plan).toContain("AccountSession_revoked_metadata_idx");
  expect(plan).not.toContain("Seq Scan");
}, 60_000);

describe("stale devices", () => {
  const day = (days: number, ms = 0): Date => new Date(ago(days).getTime() + ms);

  it("pages from recent into stale sessions without a gap or a repeat, with a cutoff the server computes", async () => {
    const userId = await account();
    const device = await current(userId, day(500));
    const recent = Array.from({ length: ACCOUNT_SESSION_PAGE_SIZE + 2 }, (_, index) => day(1 + index));
    const stale = Array.from({ length: ACCOUNT_SESSION_PAGE_SIZE + 3 }, (_, index) => day(STALE_SESSION_AFTER_DAYS, -1 - Math.floor(index / 2)));
    await db.accountSession.createMany({ data: [...recent, day(STALE_SESSION_AFTER_DAYS), ...stale].map(lastSeenAt => ({ ...WINDOWS, userId, sessionHash: hash(), lastSeenAt })) });

    const pages = [await listMyAccountSessions(device.actor, {}, { now: () => now })];
    for (let cursor = pages[0].nextCursor; cursor; cursor = pages[pages.length - 1].nextCursor) {
      pages.push(await listMyAccountSessions(device.actor, { cursor, expectedCurrentSessionId: device.id }, { now: () => now }));
    }
    const { staleBefore } = pages[0];
    expect(staleBefore).toBe(cutoff.toISOString());
    expect(pages[0].sessions[0]).toMatchObject({ id: device.id, isCurrent: true });
    expect(pages[0].sessions.slice(1).some(({ lastObservedAt }) => lastObservedAt < staleBefore)).toBe(false);
    const others = pages.flatMap(({ sessions }) => sessions).filter(({ isCurrent }) => !isCurrent);
    expect(new Set(others.map(({ id }) => id)).size).toBe(recent.length + 1 + stale.length);
    const flags = others.map(({ lastObservedAt }) => lastObservedAt < staleBefore);
    expect(flags).toEqual([...Array(recent.length + 1).fill(false), ...Array(stale.length).fill(true)]);
  });

  it("stay usable and revocable: observed again, signed out alone, or with all others", async () => {
    const userId = await account();
    const device = await current(userId);
    const [returning, single, rest] = [await row(userId), await row(userId), await row(userId)];
    await maintain();
    expect(await decide(userId, returning.sessionHash)).toBe("ALLOWED");
    const page = await listMyAccountSessions(device.actor, {}, { now: () => now });
    expect(page.sessions[1]).toMatchObject({ id: returning.id, lastObservedAt: now.toISOString() });

    expect(await revokeMyAccountSession(device.actor, { accountSessionId: single.id, expectedCurrentSessionId: device.id })).toEqual({ status: "REVOKED" });
    expect(await decide(userId, single.sessionHash)).toBe("REVOKED");
    expect(await revokeOthers(device, "CONFIRMED")).toMatchObject({ revokedCount: 2, accountProviderConfirmation: "SETTLED" });
    expect(await decide(userId, rest.sessionHash)).toBe("REVOKED");
  });
});

describe("unresolved provider confirmation", () => {
  it.each(["FAILED", "UNCONFIRMED"] as const)("%s stays visible to its owner only, through maintenance and a failed retry, until a confirmed one", async (outcome) => {
    const device = await current(await account());
    const secondDevice = await current(device.actor.userId);
    const other = await current(await account());
    expect(await pendingOf(device.actor)).toBe(false);
    expect(await revokeOthers(device, outcome)).toMatchObject({ providerInvalidation: outcome, accountProviderConfirmation: "PENDING" });
    await expect(pendingOf(secondDevice.actor)).rejects.toMatchObject({ code: "UNAUTHENTICATED" });
    await db.accountSessionBoundary.updateMany({ data: { createdAt: ago(1000) } });
    await maintain();
    // Reading is only reading: neither the answer nor the boundary changes however often the page is opened.
    for (let visit = 0; visit < 2; visit += 1) expect(await pendingOf(device.actor)).toBe(true);
    expect(await pendingOf(other.actor)).toBe(false);

    await revokeOthers(device, "UNCONFIRMED");
    expect(await pendingOf(device.actor)).toBe(true);
    expect(await revokeOthers(device, "CONFIRMED")).toMatchObject({ accountProviderConfirmation: "SETTLED" });
    expect(await pendingOf(device.actor)).toBe(false);
    expect(await db.accountSessionBoundary.count({ where: { providerConfirmedAt: null } })).toBe(0);
  });

  const PENDING = null;
  /** Generation 1 waits for the provider while generation 2 of the same account commits and settles. */
  async function overlap(older: ProviderInvalidationOutcome, newer: ProviderInvalidationOutcome) {
    const device = await current(await account());
    const bystander = await current(await account());
    let second: Awaited<ReturnType<typeof revokeOthers>> | undefined;
    const first = await revokeOthers(device, async () => {
      expect(await pendingOf(device.actor)).toBe(true);
      second = await revokeOthers(device, newer);
      return older;
    });
    const boundaries = await db.accountSessionBoundary.findMany({ where: { userId: device.actor.userId }, orderBy: { generation: "asc" }, select: { generation: true, providerConfirmedAt: true }, take: 5 });
    expect(await pendingOf(bystander.actor)).toBe(false);
    expect(await revokeOthers(bystander, "CONFIRMED")).toMatchObject({ accountProviderConfirmation: "SETTLED" });
    return { device, first, second, boundaries, pending: await pendingOf(device.actor) };
  }
  const settledAt = expect.any(Date);

  it.each([
    ["CONFIRMED", "FAILED", settledAt, PENDING, "PENDING", "PENDING"],
    ["CONFIRMED", "UNCONFIRMED", settledAt, PENDING, "PENDING", "PENDING"],
    ["FAILED", "CONFIRMED", settledAt, settledAt, "SETTLED", "SETTLED"],
    ["UNCONFIRMED", "CONFIRMED", settledAt, settledAt, "SETTLED", "SETTLED"],
    ["CONFIRMED", "CONFIRMED", settledAt, settledAt, "SETTLED", "SETTLED"],
    ["FAILED", "FAILED", PENDING, PENDING, "PENDING", "PENDING"],
  ] as const)("older %s after newer %s: the answers, the list and the boundaries agree", async (older, newer, one, two, firstState, secondState) => {
    const { device, first, second, boundaries, pending } = await overlap(older, newer);
    expect(first).toEqual({ revokedCount: 0, providerInvalidation: older, accountProviderConfirmation: firstState });
    expect(second).toEqual({ revokedCount: 0, providerInvalidation: newer, accountProviderConfirmation: secondState });
    expect(boundaries).toEqual([{ generation: 1, providerConfirmedAt: one }, { generation: 2, providerConfirmedAt: two }]);
    expect(pending).toBe(firstState === "PENDING");
    // Enrollment follows the same boundaries.
    expect(await decide(device.actor.userId, hash())).toBe(pending ? "REVOKED" : "ALLOWED");
  });

  it("answers UNKNOWN when the state cannot be read after the commit, and keeps the revocation", async () => {
    const device = await current(await account());
    const other = await row(device.actor.userId);
    const unreadable = new Proxy(db, { get: (target, key) => key === "accountSessionBoundary"
      ? { findFirst: () => Promise.reject(new Error("unavailable")), updateMany: () => Promise.reject(new Error("unavailable")) }
      : Reflect.get(target, key) }) as PrismaClient;
    expect(await revokeOthers(device, "CONFIRMED", unreadable)).toEqual({ revokedCount: 1, providerInvalidation: "CONFIRMED", accountProviderConfirmation: "UNKNOWN" });
    expect(await decide(device.actor.userId, other.sessionHash)).toBe("REVOKED");
    // The confirmation was not stored either, so the boundary still denies unseen sessions and the page says so.
    expect(await decide(device.actor.userId, hash())).toBe("REVOKED");
    expect(await pendingOf(device.actor)).toBe(true);
    expect(await revokeOthers(device, "CONFIRMED")).toMatchObject({ accountProviderConfirmation: "SETTLED" });
  });

  it("stays when the provider confirmed but the confirmation could not be stored", async () => {
    const device = await current(await account());
    const database = new Proxy(db, { get: (target, key) => key === "accountSessionBoundary"
      ? { updateMany: () => Promise.reject(new Error("unavailable")), findFirst: db.accountSessionBoundary.findFirst } : Reflect.get(target, key) }) as PrismaClient;
    expect(await revokeOthers(device, "CONFIRMED", database)).toMatchObject({ providerInvalidation: "CONFIRMED", accountProviderConfirmation: "PENDING" });
    expect(await pendingOf(device.actor)).toBe(true);
  });

  it("includes a password change whose provider step is unresolved", async () => {
    const device = await current(await account());
    await db.$transaction(tx => reconcileAccountSessionsAfterPasswordChangeInTransaction(tx, {
      userId: device.actor.userId, currentSessionHash: device.sessionHash, now, actorUserId: device.actor.userId,
    }));
    expect(await pendingOf(device.actor)).toBe(true);
  });

  it("fails the page instead of reporting a confirmed state when the lookup fails, and refuses a changed session", async () => {
    const device = await current(await account());
    await revokeOthers(device, "FAILED");
    const database = new Proxy(db, { get: (target, key) => key === "accountSessionBoundary"
      ? { findFirst: () => Promise.reject(new Error("unavailable")) } : Reflect.get(target, key) }) as PrismaClient;
    await expect(listMyAccountSessions(device.actor, {}, { database })).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
    await expect(revokeOthers({ ...device, id: randomUUID() }, "CONFIRMED")).rejects.toMatchObject({ code: "CONFLICT" });
    expect(await pendingOf(device.actor)).toBe(true);
  });
});
