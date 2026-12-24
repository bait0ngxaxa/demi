import "server-only";

import type { Prisma, PrismaClient } from "@prisma/client";

import { InfrastructureError } from "@/shared/errors/application-error";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";

import { persistentHash, persistentHashLayers } from "./persistent-hash";

/**
 * ADR-0046: the single row of `IdentityHashKeyState` records which keys made the stored hashes. `checkValue` is the full
 * chain over a fixed text, so it holds no secret and says nothing about a person.
 */
export type IdentityHashKeyState = { readonly layers: number; readonly checkValue: string };

const CHECK_MESSAGE = "demi.identity-hash.check.v1\u0000DEMI";

type StateDatabase = Pick<PrismaClient | Prisma.TransactionClient, "$queryRaw">;

/** What this process would record for its first `layers` keys (all of them by default). */
export function configuredIdentityHashKeyState(layers = persistentHashLayers()): IdentityHashKeyState {
  return { layers, checkValue: persistentHash(CHECK_MESSAGE, layers) };
}

export function sameIdentityHashKeys(left: IdentityHashKeyState, right: IdentityHashKeyState): boolean {
  return left.layers === right.layers && left.checkValue === right.checkValue;
}

export async function readIdentityHashKeyState(database: StateDatabase): Promise<IdentityHashKeyState | null> {
  const rows = await database.$queryRaw<IdentityHashKeyState[]>`
    SELECT "layers", "checkValue" FROM "IdentityHashKeyState" WHERE "id" = 1`;
  return rows[0] ?? null;
}

async function readSharedLockedState(transaction: Prisma.TransactionClient): Promise<IdentityHashKeyState | null> {
  const rows = await transaction.$queryRaw<IdentityHashKeyState[]>`
    SELECT "layers", "checkValue" FROM "IdentityHashKeyState" WHERE "id" = 1 FOR SHARE`;
  return rows[0] ?? null;
}

/**
 * Must run in the transaction of every write of a freshly computed persistent hash. The shared lock keeps a rotation from
 * committing between this check and that write. A database without the row records the keys of this process, which are
 * trusted at that moment. Database errors pass through unchanged, so that the caller's retry policy still sees them.
 */
export async function assertIdentityHashKeysMatch(transaction: Prisma.TransactionClient): Promise<void> {
  const configured = configuredIdentityHashKeyState();
  let stored = await readSharedLockedState(transaction);
  if (!stored) {
    await transaction.$executeRaw`
      INSERT INTO "IdentityHashKeyState" ("id", "layers", "checkValue")
      VALUES (1, ${configured.layers}, ${configured.checkValue})
      ON CONFLICT ("id") DO NOTHING`;
    stored = await readSharedLockedState(transaction);
  }
  if (stored && sameIdentityHashKeys(stored, configured)) return;
  reportUnexpectedError("identity.hash-keys", new Error("The identity hash keys are not those of this database"));
  throw new InfrastructureError("Identity services are unavailable");
}

/** For readiness only: never writes. True as well when nothing was recorded yet. */
export async function identityHashKeysMatchDatabase(database: StateDatabase): Promise<boolean> {
  // First, so that an unusable key list is never reported as a match.
  const configured = configuredIdentityHashKeyState();
  const stored = await readIdentityHashKeyState(database);
  return stored === null || sameIdentityHashKeys(stored, configured);
}
