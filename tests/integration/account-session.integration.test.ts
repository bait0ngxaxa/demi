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
