import { randomBytes, randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { observeAccountSession } from "./account-session-registry";
import type { AccountSessionHash } from "./account-session-identity";

const table = vi.hoisted(() => ({ findUnique: vi.fn(), updateMany: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => ({ accountSession: table }) }));

it("does not issue a write for context changes, stale observations or terminal records", async () => {
  const userId = randomUUID();
  const sessionHash = randomBytes(32).toString("hex") as AccountSessionHash;
  const row = { userId, lastSeenAt: new Date(1000), hashVersion: 1, revokedAt: null };
  table.findUnique.mockResolvedValue(row);
  for (const actor of [
    { userId, role: "ADMIN" }, { userId, hospitalId: randomUUID() }, { userId, familyMemberId: randomUUID() },
  ]) {
    await observeAccountSession(actor, sessionHash, "REQUEST", null, new Date(300999));
  }
  await observeAccountSession({ userId }, sessionHash, "REQUEST", null, new Date(0));
  table.findUnique.mockResolvedValueOnce({ ...row, revokedAt: new Date(2000) });
  await observeAccountSession({ userId }, sessionHash, "LOGIN", null, new Date(400000));
  expect(table.updateMany).not.toHaveBeenCalled();
  expect(table.findUnique.mock.calls.map(([query]) => query.where)).toEqual(Array(5).fill({ sessionHash }));
  await observeAccountSession({ userId }, sessionHash, "REQUEST", null, new Date(301000));
  expect(table.updateMany).toHaveBeenCalledWith({
    where: { userId, sessionHash, hashVersion: 1, revokedAt: null, lastSeenAt: { lte: row.lastSeenAt } },
    data: { lastSeenAt: new Date(301000) },
  });
});
