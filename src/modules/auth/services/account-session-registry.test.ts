import { randomBytes, randomUUID } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
import { authorizeAccountSession } from "./account-session-registry";
import type { AccountSessionHash } from "./account-session-identity";

const table = vi.hoisted(() => ({ findUnique: vi.fn(), updateMany: vi.fn() }));
vi.mock("@/lib/db/prisma", () => ({ getPrisma: () => ({ accountSession: table }) }));

const userId = randomUUID();
const sessionHash = randomBytes(32).toString("hex") as AccountSessionHash;
const row = { userId, lastSeenAt: new Date(1000), hashVersion: 1, revokedAt: null };

beforeEach(() => {
  table.findUnique.mockReset().mockResolvedValue(row);
  table.updateMany.mockReset().mockResolvedValue({ count: 1 });
});

it("does not issue a write for context changes, stale observations or terminal records", async () => {
  for (const actor of [
    { userId, role: "ADMIN" }, { userId, hospitalId: randomUUID() }, { userId, familyMemberId: randomUUID() },
  ]) {
    expect(await authorizeAccountSession(actor, sessionHash, "REQUEST", null, new Date(300999))).toBe("ALLOWED");
  }
  expect(await authorizeAccountSession({ userId }, sessionHash, "REQUEST", null, new Date(0))).toBe("ALLOWED");
  table.findUnique.mockResolvedValueOnce({ ...row, revokedAt: new Date(2000) });
  expect(await authorizeAccountSession({ userId }, sessionHash, "LOGIN", null, new Date(400000))).toBe("REVOKED");
  expect(table.updateMany).not.toHaveBeenCalled();
  expect(table.findUnique.mock.calls.map(([query]) => query.where)).toEqual(Array(5).fill({ sessionHash }));
  expect(await authorizeAccountSession({ userId }, sessionHash, "REQUEST", null, new Date(301000))).toBe("ALLOWED");
  expect(table.updateMany).toHaveBeenCalledWith({
    where: { userId, sessionHash, hashVersion: 1, revokedAt: null, lastSeenAt: { lte: row.lastSeenAt } },
    data: { lastSeenAt: new Date(301000) },
  });
});

it("denies a registry ownership or version conflict without writing", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  table.findUnique.mockResolvedValueOnce({ ...row, userId: randomUUID() });
  expect(await authorizeAccountSession({ userId }, sessionHash, "REQUEST", null, new Date(600000))).toBe("CONFLICT");
  table.findUnique.mockResolvedValueOnce({ ...row, hashVersion: 2 });
  expect(await authorizeAccountSession({ userId }, sessionHash, "REQUEST", null, new Date(600000))).toBe("CONFLICT");
  expect(table.updateMany).not.toHaveBeenCalled();
  expect(JSON.stringify(log.mock.calls)).not.toContain(sessionHash);
  log.mockRestore();
});

it("fails closed on an unavailable revocation lookup, but not on a failed activity write", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  table.findUnique.mockRejectedValueOnce(new Error("connection refused " + sessionHash));
  await expect(authorizeAccountSession({ userId }, sessionHash, "REQUEST", null)).rejects.toMatchObject({ code: "INFRASTRUCTURE" });
  table.updateMany.mockRejectedValueOnce(new Error("write timeout"));
  expect(await authorizeAccountSession({ userId }, sessionHash, "REQUEST", null, new Date(600000))).toBe("ALLOWED");
  expect(JSON.stringify(log.mock.calls)).not.toContain(sessionHash);
  log.mockRestore();
});
