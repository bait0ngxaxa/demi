import { observeAccountSession } from "@/modules/auth/services/account-session-registry";
import type { AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import { randomBytes, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { getPrisma } from "@/lib/db/prisma";

const db = getPrisma();

it("denies browser roles by default and requires a real owner", async () => {
  const rows = await db.$queryRaw<{ protected: boolean }[]>`
    SELECT relrowsecurity AND NOT EXISTS (
      SELECT FROM pg_policy WHERE polrelid = c.oid
    ) AND NOT EXISTS (
      SELECT FROM pg_roles WHERE rolname IN ('anon','authenticated')
      AND has_table_privilege(rolname, c.oid, 'SELECT,INSERT,UPDATE,DELETE')
    ) AS protected FROM pg_class c WHERE c.oid = 'public."AccountSession"'::regclass`;
  expect(rows).toEqual([{ protected: true }]);
  await expect(db.accountSession.create({ data: {
    userId: randomUUID(), sessionHash: randomBytes(32).toString("hex"),
  } })).rejects.toMatchObject({ code: "P2003" });
});

it("serializes first observation and preserves ownership, activity and terminal state", async () => {
  const person = await db.person.create({ data: {
    identityKeyHash: randomBytes(32).toString("hex"), givenName: "ทดสอบ", familyName: "Session",
  } });
  const { id: userId } = await db.user.create({ data: { personId: person.id, status: "ACTIVE" } });
  const hash = () => randomBytes(32).toString("hex") as AccountSessionHash;
  const sessionHash = hash();
  const read = () => db.accountSession.findUniqueOrThrow({ where: { sessionHash } });
  const observe = (ms: number, owner = userId) =>
    observeAccountSession({ userId: owner }, sessionHash, "REQUEST", "private", new Date(ms));
  try {
    await Promise.all([observe(0), observe(0), observe(0)]);
    const first = await read();
    expect(first).toMatchObject({ userId, signedInAt: null, firstSeenAt: new Date(0), lastSeenAt: new Date(0) });
    expect(JSON.stringify(first)).not.toContain("private");
    expect(await db.auditEvent.findMany({ where: { resourceId: first.id } })).toMatchObject([
      { actorUserId: userId, action: "SESSION_REGISTERED", metadata: { source: "REQUEST" } },
    ]);
    await expect(db.accountSession.create({ data: { sessionHash, userId } })).rejects.toMatchObject({ code: "P2002" });
    await observe(299999);
    await observe(600000, randomUUID());
    expect(await read()).toEqual(first);
    await Promise.all([observe(300000), observe(300000)]);
    await observe(0);
    expect(await read()).toMatchObject({ firstSeenAt: new Date(0), lastSeenAt: new Date(300000) });
    await observe(600001);
    const revoked = await db.accountSession.update({ where: { sessionHash }, data: { revokedAt: new Date(700000) } });
    expect(revoked.lastSeenAt).toEqual(new Date(600001));
    await Promise.all([observe(1000000), observe(1100000)]);
    expect(await read()).toEqual(revoked);
    await observeAccountSession({ userId }, hash(), "LOGIN", null);
    expect(await db.accountSession.count({ where: { userId } })).toBe(2);
  } finally {
    await db.auditEvent.deleteMany({ where: { actorUserId: userId } });
    await db.accountSession.deleteMany({ where: { userId } });
    await db.user.delete({ where: { id: userId } });
    await db.person.delete({ where: { id: person.id } });
  }
});
