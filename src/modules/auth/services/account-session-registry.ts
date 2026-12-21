import "server-only";
import { getPrisma } from "@/lib/db/prisma";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";
import type { ActorContext } from "../types/actor-context";
import type { AccountSessionHash } from "./account-session-identity";
import { accountDevice } from "./account-device";

const ACTIVITY_INTERVAL_MS = 5 * 60 * 1000;

export async function observeAccountSession(
  { userId }: Pick<ActorContext, "userId">,
  sessionHash: AccountSessionHash,
  source: "LOGIN" | "REQUEST",
  userAgent: string | null,
  now = new Date(),
): Promise<void> {
  const db = getPrisma();
  const read = () => db.accountSession.findUnique({
    where: { sessionHash },
    select: { userId: true, revokedAt: true, lastSeenAt: true, hashVersion: true },
  });
  let row = await read();
  if (!row) {
    const device = accountDevice(userAgent);
    const created = await db.$transaction(async tx => {
      const [inserted] = await tx.accountSession.createManyAndReturn({
        data: [{ userId, sessionHash, ...device, firstSeenAt: now, lastSeenAt: now }],
        skipDuplicates: true,
        select: { id: true },
      });
      if (!inserted) return false;
      await recordAuditEvent({
        actorUserId: userId, action: "SESSION_REGISTERED", resourceType: "AccountSession",
        resourceId: inserted.id, metadata: { source },
      }, tx);
      return true;
    });
    if (created) return;
    // A concurrent insert won. Check its owner even if the session is terminal.
    row = await read();
  }
  if (!row || row.userId !== userId || row.hashVersion !== 1) {
    reportUnexpectedError("auth.account-session.integrity", new Error("Registry identity conflict"));
    return;
  }
  const cutoff = new Date(now.getTime() - ACTIVITY_INTERVAL_MS);
  if (row.revokedAt || row.lastSeenAt > cutoff) return;
  await db.accountSession.updateMany({
    where: { sessionHash, userId, hashVersion: 1, revokedAt: null, lastSeenAt: { lte: cutoff } },
    data: { lastSeenAt: now },
  });
}
