import "server-only";

import { Prisma, PrismaClient } from "@prisma/client";
import { z } from "zod";

import { isTransientTransactionError } from "@/lib/db/transaction-error";
import { getServerEnv } from "@/lib/env/server";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import { lineFingerprintKeyId } from "@/modules/line/services/line-identity-fingerprint";
import { ApplicationError, ValidationError } from "@/shared/errors/application-error";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";

import {
  configuredIdentityHashKeyState,
  readIdentityHashKeyState,
  sameIdentityHashKeys,
  type IdentityHashKeyState,
} from "./identity-hash-key-state";
import { persistentHashLayers, wrapPersistentHash } from "./persistent-hash";

/**
 * ADR-0046: adds the newest wrap key to every stored persistent hash. Run by an operator with the new environment file
 * while the application is stopped (docs/operations/DEPLOY_VPS.md §5); never by a request.
 */

/** Every column that holds a persistent hash. `identity-hash-columns.test.ts` keeps this list complete. */
export const IDENTITY_HASH_COLUMNS = [
  { label: "persons", table: "Person", column: "identityKeyHash" },
  { label: "caregiverInvitations", table: "CaregiverInvitation", column: "recipientIdentityKeyHash" },
  { label: "patientAccessRequests", table: "PatientAccessRequest", column: "identityKeyHash" },
  { label: "accountSessions", table: "AccountSession", column: "sessionHash" },
  { label: "lineBindings", table: "LineAccountBinding", column: "lineSubjectFingerprint" },
  { label: "lineRecoveries", table: "LinePasswordRecoveryCapability", column: "lineSubjectFingerprint" },
] as const;

type HashColumn = (typeof IDENTITY_HASH_COLUMNS)[number];

export const IDENTITY_HASH_ROTATION_LIMITS = { defaultBatchSize: 1000, maxBatchSize: 5000 } as const;
/** Far above any expected run. Prisma cancels an interactive transaction after 5 seconds by default. */
const TRANSACTION_TIMEOUT_MS = 60 * 60 * 1000;
const TRANSACTION_MAX_WAIT_MS = 10_000;
/** SQLSTATE lock_not_available. */
const LOCK_NOT_AVAILABLE = "55P03";

const inputSchema = z.object({
  mode: z.enum(["DRY_RUN", "APPLY"]).default("DRY_RUN"),
  batchSize: z.number().int().min(1).max(IDENTITY_HASH_ROTATION_LIMITS.maxBatchSize)
    .default(IDENTITY_HASH_ROTATION_LIMITS.defaultBatchSize),
}).strict();

export type IdentityHashRotationInput = z.input<typeof inputSchema>;

export type IdentityHashRotationRefusal =
  /** The database has no recorded keys, so nothing proves that the old ones are right. */
  | "KEYS_NOT_RECORDED"
  /** The recorded keys are neither all configured layers nor all but the last. */
  | "KEYS_DO_NOT_MATCH"
  /** A LINE fingerprint was made with a key that is not the recorded one. */
  | "UNKNOWN_LINE_KEY"
  /** Another transaction holds the tables: the application still runs. */
  | "DATABASE_IN_USE"
  /** The number of changed rows differs from the number counted under the locks. */
  | "ROW_COUNT_MISMATCH";

/** Nothing was changed: the transaction was rolled back or never wrote. Carries a reason only. */
export class IdentityHashRotationRefusedError extends ApplicationError {
  constructor(readonly reason: IdentityHashRotationRefusal, options?: ErrorOptions) {
    super("CONFLICT", `Identity hash rotation refused: ${reason}`, options);
    this.name = "IdentityHashRotationRefusedError";
  }
}

/** Rows that hold a hash, per column. */
type RowCounts = Partial<Record<HashColumn["label"], number>>;

/** Counts and layer numbers only: no key, hash or person ever leaves the service. */
export type IdentityHashRotationReport = {
  mode: "DRY_RUN" | "APPLY";
  status: "READY" | "APPLIED" | "ALREADY_APPLIED";
  fromLayers: number;
  toLayers: number;
  batchSize: number;
  durationMs: number;
  /** An applied run changed exactly these. Empty when the key was already applied. */
  rows: RowCounts;
  /** LINE bindings that carried the identifier of the old key. */
  lineKeyIds: number;
};

type HashRow = { id: string; hash: string };

const identifier = (name: string): Prisma.Sql => Prisma.raw(`"${name}"`);
/** An empty text is a removed hash, like NULL. */
const holdsHash = (column: HashColumn["column"]): Prisma.Sql =>
  Prisma.sql`${identifier(column)} IS NOT NULL AND ${identifier(column)} <> ''`;

async function countRows(transaction: Prisma.TransactionClient, table: HashColumn["table"], where: Prisma.Sql): Promise<number> {
  const [row] = await transaction.$queryRaw<{ count: bigint }[]>`
    SELECT count(*) AS "count" FROM ${identifier(table)} WHERE ${where}`;
  return Number(row.count);
}

/** The recorded keys when they are all configured layers but the last; null when they are already all of them. */
function previousKeys(stored: IdentityHashKeyState | null, layers: number): IdentityHashKeyState | null {
  if (!stored) throw new IdentityHashRotationRefusedError("KEYS_NOT_RECORDED");
  if (sameIdentityHashKeys(stored, configuredIdentityHashKeyState(layers))) return null;
  if (layers < 2 || !sameIdentityHashKeys(stored, configuredIdentityHashKeyState(layers - 1))) {
    throw new IdentityHashRotationRefusedError("KEYS_DO_NOT_MATCH");
  }
  return stored;
}

async function inspect(
  transaction: Prisma.TransactionClient,
  oldLineKeyId: string,
): Promise<{ rows: RowCounts; lineKeyIds: number }> {
  const unknown = await countRows(transaction, "LineAccountBinding", Prisma.sql`
    ${holdsHash("lineSubjectFingerprint")} AND "lineSubjectFingerprintKeyId" <> ${oldLineKeyId}`);
  if (unknown > 0) throw new IdentityHashRotationRefusedError("UNKNOWN_LINE_KEY");
  const rows: RowCounts = {};
  for (const { label, table, column } of IDENTITY_HASH_COLUMNS) {
    rows[label] = await countRows(transaction, table, holdsHash(column));
  }
  const lineKeyIds = await countRows(transaction, "LineAccountBinding", Prisma.sql`"lineSubjectFingerprintKeyId" = ${oldLineKeyId}`);
  return { rows, lineKeyIds };
}

/** Wraps one column in id order. The new hashes are computed here: PostgreSQL never sees a key. */
async function wrapColumn(
  transaction: Prisma.TransactionClient,
  { table, column }: HashColumn,
  batchSize: number,
): Promise<number> {
  let changed = 0;
  let cursor: string | null = null;
  while (true) {
    const batch: HashRow[] = await transaction.$queryRaw<HashRow[]>`
      SELECT "id", ${identifier(column)} AS "hash" FROM ${identifier(table)}
      WHERE ${holdsHash(column)} ${cursor === null ? Prisma.empty : Prisma.sql`AND "id" > ${cursor}::uuid`}
      ORDER BY "id" LIMIT ${batchSize}`;
    if (batch.length === 0) return changed;
    const ids = batch.map(({ id }) => id);
    const hashes = batch.map(({ hash }) => wrapPersistentHash(hash));
    // Raw SQL, so that updatedAt and version stay as they are.
    changed += await transaction.$executeRaw`
      UPDATE ${identifier(table)} AS target SET ${identifier(column)} = wrapped."hash"
      FROM unnest(${ids}::uuid[], ${hashes}::text[]) AS wrapped("id", "hash")
      WHERE target."id" = wrapped."id"`;
    if (batch.length < batchSize) return changed;
    cursor = ids[ids.length - 1];
  }
}

/** Every lock is taken before the first change. A longer wait than this proves that something else is writing. */
async function lockForRotation(transaction: Prisma.TransactionClient): Promise<void> {
  await transaction.$executeRaw`SET LOCAL lock_timeout = '5s'`;
  // First the state row, which every guarded write share-locks, then the writers of the tables. Reads stay possible.
  await transaction.$queryRaw`SELECT "id" FROM "IdentityHashKeyState" WHERE "id" = 1 FOR UPDATE`;
  const tables = Prisma.join(IDENTITY_HASH_COLUMNS.map(({ table }) => identifier(table)));
  await transaction.$executeRaw`LOCK TABLE ${tables} IN SHARE ROW EXCLUSIVE MODE`;
}

function isLockFailure(error: unknown): boolean {
  return isTransientTransactionError(error) || (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2010" && error.meta?.code === LOCK_NOT_AVAILABLE
  );
}

async function rotate(
  transaction: Prisma.TransactionClient,
  { mode, batchSize }: z.output<typeof inputSchema>,
): Promise<Omit<IdentityHashRotationReport, "durationMs">> {
  if (mode === "APPLY") await lockForRotation(transaction);
  else await transaction.$executeRaw`SET TRANSACTION READ ONLY`;

  const toLayers = persistentHashLayers();
  const previous = previousKeys(await readIdentityHashKeyState(transaction), toLayers);
  if (!previous) {
    return { mode, status: "ALREADY_APPLIED", fromLayers: toLayers, toLayers, batchSize, rows: {}, lineKeyIds: 0 };
  }
  const fromLayers = previous.layers;
  const oldLineKeyId = lineFingerprintKeyId(fromLayers);
  const { rows, lineKeyIds } = await inspect(transaction, oldLineKeyId);
  const report = { mode, fromLayers, toLayers, batchSize, rows, lineKeyIds };
  if (mode === "DRY_RUN") return { ...report, status: "READY" };

  for (const target of IDENTITY_HASH_COLUMNS) {
    if (await wrapColumn(transaction, target, batchSize) !== rows[target.label]) {
      throw new IdentityHashRotationRefusedError("ROW_COUNT_MISMATCH");
    }
  }
  const changedKeyIds = await transaction.$executeRaw`
    UPDATE "LineAccountBinding" SET "lineSubjectFingerprintKeyId" = ${lineFingerprintKeyId()}
    WHERE "lineSubjectFingerprintKeyId" = ${oldLineKeyId}`;
  const configured = configuredIdentityHashKeyState();
  const changedStates = await transaction.$executeRaw`
    UPDATE "IdentityHashKeyState"
    SET "layers" = ${configured.layers}, "checkValue" = ${configured.checkValue}, "updatedAt" = CURRENT_TIMESTAMP
    WHERE "id" = 1`;
  if (changedKeyIds !== lineKeyIds || changedStates !== 1) throw new IdentityHashRotationRefusedError("ROW_COUNT_MISMATCH");
  await recordAuditEvent({
    actorUserId: null,
    action: "identity.hash_keys.rotated",
    resourceType: "IdentityHashKeyState",
    resourceId: "1",
    metadata: { fromLayers, toLayers, ...rows, lineKeyIds },
  }, transaction);
  return { ...report, status: "APPLIED" };
}

/**
 * All or nothing, in one transaction on DIRECT_URL. A dry run checks the same preconditions in a read-only transaction.
 * After the commit there is no way back but a backup: an HMAC cannot be undone.
 */
export async function rotateIdentityHashKeys(input: IdentityHashRotationInput = {}): Promise<IdentityHashRotationReport> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("Identity hash rotation options are invalid");
  const startedAt = performance.now();
  const database = new PrismaClient({ datasources: { db: { url: getServerEnv().DIRECT_URL } } });
  try {
    const report = await database.$transaction((transaction) => rotate(transaction, parsed.data), {
      timeout: TRANSACTION_TIMEOUT_MS,
      maxWait: TRANSACTION_MAX_WAIT_MS,
    });
    return { ...report, durationMs: Math.round(performance.now() - startedAt) };
  } catch (error: unknown) {
    if (isLockFailure(error)) throw new IdentityHashRotationRefusedError("DATABASE_IN_USE", { cause: error });
    reportUnexpectedError("identity.hash-keys.rotation", error);
    throw error;
  } finally {
    await database.$disconnect();
  }
}
