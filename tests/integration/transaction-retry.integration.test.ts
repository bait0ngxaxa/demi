import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { Prisma, PrismaClient, UserStatus } from "@prisma/client";
import { afterAll, afterEach, describe, expect, it } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import { runSerializableTransaction } from "@/lib/db/serializable-transaction";
import { isTransientTransactionError, type UniqueConstraint } from "@/lib/db/transaction-error";
import { updateOwnContactEmail } from "@/modules/account-settings/services/contact-setting-service";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { ConflictError } from "@/shared/errors/application-error";

import { deferred, holdFirstCommit, observeTransactions, reportFirstBackend } from "./support/observed-transactions";
import { waitUntilBlockedBy } from "./support/postgres-locks";

/** ADR-0043 on real PostgreSQL. The integration guard refuses any database that is not the disposable one. */
const db = getPrisma();
const second = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
const personIds: string[] = [];

async function person(givenName = "0"): Promise<string> {
  const { id } = await db.person.create({ data: { identityKeyHash: randomBytes(32).toString("hex"), givenName, familyName: "ทดสอบ" } });
  personIds.push(id);
  return id;
}
const nameOf = async (id: string): Promise<string | null> => (await db.person.findUniqueOrThrow({ where: { id }, select: { givenName: true } })).givenName;

/** Reads the name and writes it back with one more letter, so a lost update or a stale read shows in the result. */
async function append(transaction: Prisma.TransactionClient, id: string, letter: string): Promise<void> {
  const { givenName } = await transaction.person.findUniqueOrThrow({ where: { id }, select: { givenName: true } });
  await transaction.person.update({ where: { id }, data: { givenName: givenName + letter } });
}

async function lockThenAppend(transaction: Prisma.TransactionClient, id: string, letter: string): Promise<void> {
  await transaction.$queryRaw`SELECT "id" FROM "Person" WHERE "id" = ${id}::uuid FOR UPDATE`;
  await append(transaction, id, letter);
}

afterEach(async () => {
  const users = await db.user.findMany({ where: { personId: { in: personIds } }, select: { id: true } });
  const ids = { in: users.map(({ id }) => id) };
  await db.userContactSetting.deleteMany({ where: { userId: ids } });
  await db.auditEvent.deleteMany({ where: { actorUserId: ids } });
  await db.user.deleteMany({ where: { id: ids } });
  await db.person.deleteMany({ where: { id: { in: personIds } } });
  personIds.length = 0;
});

afterAll(async () => {
  await second.$disconnect();
  await db.$disconnect();
});

describe("runSerializableTransaction on PostgreSQL", () => {
  it.each([
    ["an ORM write conflict", append, { code: "P2034" }],
    ["a serialization failure of SELECT … FOR UPDATE", lockThenAppend, { code: "P2010", meta: { code: "40001" } }],
  ])("runs the whole callback again after %s", async (_name, operation, shape) => {
    const id = await person();
    const holder = holdFirstCommit(db);
    const waiter = reportFirstBackend(second);
    const first = runSerializableTransaction(holder.database, (transaction) => operation(transaction, id, "a"));
    first.catch(() => undefined);
    let waiting: Promise<void> = Promise.resolve();
    try {
      const holderPid = await holder.held;
      waiting = runSerializableTransaction(waiter.database, (transaction) => operation(transaction, id, "b"));
      waiting.catch(() => undefined);
      await waitUntilBlockedBy(db, await waiter.started, holderPid);
    } finally {
      holder.release();
    }
    await Promise.all([first, waiting]);
    expect(waiter.failures).toHaveLength(1);
    expect(waiter.failures[0]).toMatchObject(shape);
    expect(waiter.attempts()).toBe(2);
    expect(await nameOf(id)).toBe("0ab");
  });

  it.each([
    ["raw queries", lockThenAppend],
    ["ORM statements", append],
  ])("recovers whichever transaction PostgreSQL chooses in a deadlock of %s", async (_name, operation) => {
    const [left, right] = [await person(), await person()];
    const bothLocked = [deferred(), deferred()];
    const run = (client: PrismaClient, index: number, order: readonly [string, string], letter: string) => {
      const observed = observeTransactions(client, {});
      const done = runSerializableTransaction(observed.database, async (transaction) => {
        await operation(transaction, order[0], letter);
        // Only the first attempts meet with one row each; a retry finds both barriers open.
        bothLocked[index].resolve();
        await bothLocked[1 - index].promise;
        await operation(transaction, order[1], letter);
      });
      done.catch(() => bothLocked[index].resolve());
      return { ...observed, done };
    };
    const a = run(db, 0, [left, right], "a");
    const b = run(second, 1, [right, left], "b");
    await Promise.all([a.done, b.done]);

    const failures = [...a.failures, ...b.failures];
    const deadlocks = failures.filter((error) => error instanceof Error && (
      (error as Prisma.PrismaClientKnownRequestError).meta?.code === "40P01" || error.message.includes('code: "40P01"')
    ));
    expect(deadlocks).toHaveLength(1);
    expect(failures.every(isTransientTransactionError)).toBe(true);
    // One serial order for both rows, and each letter applied once.
    expect(["0ab", "0ba"]).toContain(await nameOf(left));
    expect(await nameOf(right)).toBe(await nameOf(left));
  });

  it("never replays a versioned edit: the loser of a real race gets a CONFLICT after one attempt", async () => {
    const personId = await person();
    const { id: userId } = await db.user.create({ data: { personId, status: UserStatus.ACTIVE } });
    const actor: ActorContext = { userId, personId, roles: [], hospitalMemberships: [], osmHospitalRelationships: [] };
    await updateOwnContactEmail(actor, { email: "start@example.org", expectedVersion: 0 });

    const holder = holdFirstCommit(db);
    const waiter = reportFirstBackend(second);
    const first = updateOwnContactEmail(actor, { email: "first@example.org", expectedVersion: 1 }, { database: holder.database });
    first.catch(() => undefined);
    let waiting: Promise<unknown> = Promise.resolve();
    try {
      const holderPid = await holder.held;
      waiting = updateOwnContactEmail(actor, { email: "second@example.org", expectedVersion: 1 }, { database: waiter.database })
        .catch((error: unknown) => error);
      await waitUntilBlockedBy(db, await waiter.started, holderPid);
    } finally {
      holder.release();
    }
    await expect(first).resolves.toEqual({ email: "first@example.org", version: 2 });
    expect(await waiting).toBeInstanceOf(ConflictError);
    expect(waiter.attempts()).toBe(1);
    expect(waiter.failures.every(isTransientTransactionError)).toBe(true);
    expect(await db.userContactSetting.findUnique({ where: { userId }, select: { email: true, version: true } }))
      .toEqual({ email: "first@example.org", version: 2 });
    expect(await db.auditEvent.count({ where: { actorUserId: userId } })).toBe(2);
  });
});

describe("unique race policies", () => {
  const source = join(process.cwd(), "src");
  const declarations = readdirSync(source, { recursive: true, encoding: "utf8" })
    .filter((path) => /\.ts$/u.test(path) && !/\.test\.ts$/u.test(path))
    .flatMap((path) => Array.from(
      readFileSync(join(source, path), "utf8").matchAll(/^(?:export )?const (\w+_UNIQUE_RACES)\b/gmu),
      ([, name]) => [name, path] as const,
    ));

  it("name only unique indexes that exist, exactly as PostgreSQL has them", async () => {
    const rows = await db.$queryRaw<{ model: string; columns: string[] | null; expression: string | null }[]>`
      SELECT t.relname AS "model", pg_get_expr(i.indexprs, i.indrelid) AS "expression",
        (SELECT array_agg(a.attname::text ORDER BY a.attname::text) FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey::int2[])) AS "columns"
      FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid JOIN pg_namespace n ON n.oid = t.relnamespace
      WHERE i.indisunique AND n.nspname = current_schema()`;
    const existing = new Set(rows.map(({ model, columns, expression }) => `${model}: ${expression ?? columns?.join(",")}`));

    expect(declarations.length).toBeGreaterThan(20);
    const unknown: string[] = [];
    for (const [name, path] of declarations) {
      const policy = (await import(/* @vite-ignore */ join(source, path)) as Record<string, readonly UniqueConstraint[] | undefined>)[name];
      if (!policy) throw new Error(`${name} must be exported to be verified`);
      for (const constraint of policy) {
        const key = `${constraint.model}: ${"expression" in constraint ? constraint.expression : [...constraint.fields].sort().join(",")}`;
        if (!existing.has(key)) unknown.push(`${name} → ${key}`);
      }
    }
    expect(unknown).toEqual([]);
  });
});
