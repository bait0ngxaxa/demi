import { authorizeAccountSession } from "@/modules/auth/services/account-session-registry";
import type { AccountSessionHash } from "@/modules/auth/services/account-session-identity";
import { randomBytes, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { getPrisma } from "@/lib/db/prisma";

const db = getPrisma();

it("uses the Prisma owner with RLS, no policies or PUBLIC privileges and a real owner FK", async () => {
  const rows = await db.$queryRaw<{ protected: boolean }[]>`
    SELECT relrowsecurity AND pg_get_userbyid(relowner) = current_user
      AND NOT EXISTS (SELECT FROM pg_policy WHERE polrelid = c.oid)
      AND NOT EXISTS (
        SELECT FROM aclexplode(coalesce(relacl, acldefault('r', relowner))) WHERE grantee = 0
      ) AS protected
    FROM pg_class c WHERE c.oid = 'public."AccountSession"'::regclass`;
  expect(rows).toEqual([{ protected: true }]);
  await expect(db.accountSession.create({ data: {
    userId: randomUUID(), sessionHash: randomBytes(32).toString("hex"),
  } })).rejects.toMatchObject({ code: "P2003" });
});

it("rejects browser SQL after revoking the fixture grants", async () => {
  expect(await db.$queryRaw`
    SELECT obj_description(oid, 'pg_event_trigger') AS marker
    FROM pg_event_trigger WHERE evtname = 'fixture_account_session_grants'
  `).toEqual([{ marker: "browser grants applied" }]);
  expect(await db.$queryRaw`
    SELECT rolname, rolsuper OR rolbypassrls OR has_table_privilege(rolname, 'public."AccountSession"',
      'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') AS privileged
    FROM pg_roles WHERE rolname IN ('anon', 'authenticated') ORDER BY rolname
  `).toEqual([{ rolname: "anon", privileged: false }, { rolname: "authenticated", privileged: false }]);

  const person = await db.person.create({ data: {
    identityKeyHash: randomBytes(32).toString("hex"), givenName: "ทดสอบ", familyName: "Browser",
    user: { create: { status: "ACTIVE" } },
  }, include: { user: true } });
  if (!person.user) throw new Error("Missing fixture owner");
  const userId = person.user.id;
  try {
    const { id } = await db.accountSession.create({ data: { userId, sessionHash: randomBytes(32).toString("hex") } });
    expect(await db.accountSession.count({ where: { id } })).toBe(1);
    for (const role of ["anon", "authenticated"]) {
      for (const operation of ["select", "insert", "update", "delete"]) {
        await expect(db.$transaction(async tx => {
          if (role === "anon") await tx.$executeRaw`SET LOCAL ROLE anon`;
          else await tx.$executeRaw`SET LOCAL ROLE authenticated`;
          expect(await tx.$queryRaw`SELECT current_user AS name`).toEqual([{ name: role }]);
          switch (operation) {
            case "select": return tx.$queryRaw`SELECT id FROM "AccountSession" WHERE id = ${id}::uuid`;
            case "insert": return tx.$executeRaw`INSERT INTO "AccountSession" (id, "userId", "sessionHash", "updatedAt")
              VALUES (gen_random_uuid(), ${userId}::uuid, ${randomBytes(32).toString("hex")}, now())`;
            case "update": return tx.$executeRaw`UPDATE "AccountSession" SET "lastSeenAt" = now() WHERE id = ${id}::uuid`;
            case "delete": return tx.$executeRaw`DELETE FROM "AccountSession" WHERE id = ${id}::uuid`;
          }
        }), role + " " + operation).rejects.toMatchObject({
          code: "P2010", meta: { code: "42501", message: expect.stringContaining("permission denied for table AccountSession") },
        });
      }
    }
  } finally {
    await db.accountSession.deleteMany({ where: { userId } });
    await db.user.delete({ where: { id: userId } });
    await db.person.delete({ where: { id: person.id } });
  }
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
    authorizeAccountSession({ userId: owner }, sessionHash, "REQUEST", "private", new Date(ms));
  try {
    expect(await Promise.all([observe(0), observe(0), observe(0)])).toEqual(["ALLOWED", "ALLOWED", "ALLOWED"]);
    const first = await read();
    expect(first).toMatchObject({ userId, signedInAt: null, firstSeenAt: new Date(0), lastSeenAt: new Date(0) });
    expect(JSON.stringify(first)).not.toContain("private");
    expect(await db.auditEvent.findMany({ where: { resourceId: first.id } })).toMatchObject([
      { actorUserId: userId, action: "SESSION_REGISTERED", metadata: { source: "REQUEST" } },
    ]);
    await expect(db.accountSession.create({ data: { sessionHash, userId } })).rejects.toMatchObject({ code: "P2002" });
    await observe(299999);
    expect(await observe(600000, randomUUID())).toBe("CONFLICT");
    expect(await read()).toEqual(first);
    await Promise.all([observe(300000), observe(300000)]);
    await observe(0);
    expect(await read()).toMatchObject({ firstSeenAt: new Date(0), lastSeenAt: new Date(300000) });
    await observe(600001);
    const revoked = await db.accountSession.update({ where: { sessionHash }, data: { revokedAt: new Date(700000) } });
    expect(revoked.lastSeenAt).toEqual(new Date(600001));
    expect(await Promise.all([observe(1000000), observe(1100000)])).toEqual(["REVOKED", "REVOKED"]);
    expect(await read()).toEqual(revoked);
    await authorizeAccountSession({ userId }, hash(), "LOGIN", null);
    expect(await db.accountSession.count({ where: { userId } })).toBe(2);
  } finally {
    await db.auditEvent.deleteMany({ where: { actorUserId: userId } });
    await db.accountSession.deleteMany({ where: { userId } });
    await db.user.delete({ where: { id: userId } });
    await db.person.delete({ where: { id: person.id } });
  }
});
