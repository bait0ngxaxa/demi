import "server-only";
import { Prisma, type PrismaClient } from "@prisma/client";
import { z } from "zod";
import { getPrisma } from "@/lib/db/prisma";
import { ValidationError } from "@/shared/errors/application-error";
import { reportUnexpectedError } from "@/shared/errors/unexpected-error-report";
import { confirmedBoundaryCutoff, revokedSessionMetadataCutoff } from "../domain/account-session-retention";

export const ACCOUNT_SESSION_MAINTENANCE_DEFAULTS = { batchSize: 500, maxBatches: 20 } as const;
export const ACCOUNT_SESSION_MAINTENANCE_LIMITS = { batchSize: 1000, maxBatches: 200 } as const;
/** Upper bound of the reported pending count, so that the report never costs an unbounded count. */
export const PENDING_BOUNDARY_COUNT_LIMIT = 10_000;

const inputSchema = z.object({
  mode: z.enum(["DRY_RUN", "APPLY"]).default("DRY_RUN"),
  batchSize: z.number().int().min(1).max(ACCOUNT_SESSION_MAINTENANCE_LIMITS.batchSize)
    .default(ACCOUNT_SESSION_MAINTENANCE_DEFAULTS.batchSize),
  maxBatches: z.number().int().min(1).max(ACCOUNT_SESSION_MAINTENANCE_LIMITS.maxBatches)
    .default(ACCOUNT_SESSION_MAINTENANCE_DEFAULTS.maxBatches),
}).strict();

export type AccountSessionMaintenanceInput = z.input<typeof inputSchema>;

/** Counts only: no account, session or hash ever leaves the service. */
export type AccountSessionMaintenanceStep = {
  status: "COMPLETED" | "FAILED";
  cutoff: string;
  batches: number;
  /** Records past the cutoff that this run looked at. */
  eligible: number;
  /** Records this run changed; always 0 in a dry run. */
  changed: number;
  /** Eligible when read, but locked or already handled by another run at the point of mutation. */
  skipped: number;
  /** More eligible records remain: the batch limit was reached, some were skipped, or the step failed. */
  moreWork: boolean;
};

export type AccountSessionMaintenanceReport = {
  mode: "DRY_RUN" | "APPLY";
  executedAt: string;
  durationMs: number;
  batchSize: number;
  maxBatches: number;
  /** Device metadata of long-revoked sessions. The rows stay as revocation evidence, whatever their age. */
  revokedSessionMetadata: AccountSessionMaintenanceStep;
  /** Boundaries that the provider confirmed long ago. */
  confirmedBoundaries: AccountSessionMaintenanceStep;
  /** Pending boundaries older than the same period, all kept; null when they could not be counted. */
  retainedPendingBoundaries: number | null;
  errors: number;
  moreWork: boolean;
};

type Database = Pick<PrismaClient, "$queryRaw" | "$executeRaw" | "accountSessionBoundary">;
type Candidate = { id: string; at: Date };
type StepQueries = {
  cutoff: Date;
  /** The next candidates after `cursor`, oldest first. */
  read: (cursor: Candidate | null, take: number) => Promise<Candidate[]>;
  /** One statement, committed on its own, that checks eligibility again under the row lock. Returns the changed count. */
  apply: (ids: string[]) => Promise<number>;
};

/** Must stay identical to the predicate of the partial index in migration 20261224100000. */
const HAS_DEVICE_METADATA = Prisma.sql`("deviceType" <> 'UNKNOWN' OR "browserName" <> 'Unknown' OR "osName" <> 'Unknown' OR "clientType" <> 'UNKNOWN')`;

function revokedSessionMetadataStep(db: Database, now: Date): StepQueries {
  const cutoff = revokedSessionMetadataCutoff(now);
  const eligible = Prisma.sql`"revokedAt" IS NOT NULL AND ${HAS_DEVICE_METADATA} AND "revokedAt" < ${cutoff}`;
  return {
    cutoff,
    read: (cursor, take) => db.$queryRaw<Candidate[]>`
      SELECT "id", "revokedAt" AS "at" FROM "AccountSession"
      WHERE ${eligible} ${cursor ? Prisma.sql`AND ("revokedAt", "id") > (${cursor.at}, ${cursor.id}::uuid)` : Prisma.empty}
      ORDER BY "revokedAt", "id" LIMIT ${take}`,
    // Device families only: owner, digest, version, revocation, observation times and row identity stay as they are.
    apply: ids => db.$executeRaw`
      UPDATE "AccountSession"
      SET "deviceType" = 'UNKNOWN', "browserName" = 'Unknown', "osName" = 'Unknown', "clientType" = 'UNKNOWN', "updatedAt" = ${now}
      WHERE "id" IN (
        SELECT "id" FROM "AccountSession" WHERE "id" = ANY(${ids}::uuid[]) AND ${eligible}
        ORDER BY "revokedAt", "id" FOR UPDATE SKIP LOCKED
      )`,
  };
}

function confirmedBoundaryStep(db: Database, now: Date): StepQueries {
  const cutoff = confirmedBoundaryCutoff(now);
  // A null confirmation is never below the cutoff, so a pending boundary cannot match; stated anyway.
  const eligible = Prisma.sql`"providerConfirmedAt" IS NOT NULL AND "providerConfirmedAt" < ${cutoff}`;
  return {
    cutoff,
    read: (cursor, take) => db.$queryRaw<Candidate[]>`
      SELECT "id", "providerConfirmedAt" AS "at" FROM "AccountSessionBoundary"
      WHERE ${eligible} ${cursor ? Prisma.sql`AND ("providerConfirmedAt", "id") > (${cursor.at}, ${cursor.id}::uuid)` : Prisma.empty}
      ORDER BY "providerConfirmedAt", "id" LIMIT ${take}`,
    apply: ids => db.$executeRaw`
      DELETE FROM "AccountSessionBoundary" WHERE "id" IN (
        SELECT "id" FROM "AccountSessionBoundary" WHERE "id" = ANY(${ids}::uuid[]) AND ${eligible}
        ORDER BY "providerConfirmedAt", "id" FOR UPDATE SKIP LOCKED
      )`,
  };
}

async function runStep(
  operation: string,
  { cutoff, read, apply }: StepQueries,
  { mode, batchSize, maxBatches }: z.output<typeof inputSchema>,
): Promise<AccountSessionMaintenanceStep> {
  const step: AccountSessionMaintenanceStep = {
    status: "COMPLETED", cutoff: cutoff.toISOString(), batches: 0, eligible: 0, changed: 0, skipped: 0, moreWork: false,
  };
  let cursor: Candidate | null = null;
  try {
    while (step.batches < maxBatches) {
      const rows: Candidate[] = await read(cursor, batchSize + 1);
      const batch = rows.slice(0, batchSize);
      if (batch.length === 0) break;
      step.batches += 1;
      step.eligible += batch.length;
      if (mode === "APPLY") {
        const changed = await apply(batch.map(({ id }) => id));
        step.changed += changed;
        step.skipped += batch.length - changed;
      }
      cursor = batch[batch.length - 1];
      step.moreWork = rows.length > batchSize;
      if (!step.moreWork) break;
    }
    step.moreWork ||= step.skipped > 0;
  } catch (error: unknown) {
    // Committed batches stay committed, and the next run finds only what is left.
    reportUnexpectedError(operation, error);
    step.status = "FAILED";
    step.moreWork = true;
  }
  return step;
}

/**
 * Retention maintenance of the session registry (ADR-0042), run by an operator or an external scheduler and never by a
 * request. It never calls the provider, never reads or writes an owner generation and never deletes a session:
 *
 * - a revoked session is the only thing that keeps a provider session that may still refresh from enrolling again;
 * - a pending boundary has no age limit. A confirmed one is read by no decision, because generations live on User.
 *
 * Every batch is one short autocommitted statement on rows that no application transaction locks (they are already
 * terminal). SKIP LOCKED keeps overlapping runs from waiting for each other, and a repeated run finds nothing to change.
 * A failed step is reported and does not stop the other one.
 */
export async function runAccountSessionMaintenance(
  input: AccountSessionMaintenanceInput = {},
  dependencies: { database?: Database; now?: () => Date } = {},
): Promise<AccountSessionMaintenanceReport> {
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("Account session maintenance options are invalid");
  const options = parsed.data;
  const db = dependencies.database ?? getPrisma();
  const now = dependencies.now?.() ?? new Date();
  const startedAt = performance.now();

  const revokedSessionMetadata = await runStep(
    "auth.account-session.maintenance.metadata", revokedSessionMetadataStep(db, now), options);
  const confirmedBoundaries = await runStep(
    "auth.account-session.maintenance.boundaries", confirmedBoundaryStep(db, now), options);
  let retainedPendingBoundaries: number | null = null;
  try {
    retainedPendingBoundaries = await db.accountSessionBoundary.count({
      where: { providerConfirmedAt: null, createdAt: { lt: confirmedBoundaryCutoff(now) } }, take: PENDING_BOUNDARY_COUNT_LIMIT,
    });
  } catch (error: unknown) {
    reportUnexpectedError("auth.account-session.maintenance.pending", error);
  }
  const steps = [revokedSessionMetadata, confirmedBoundaries];
  return {
    mode: options.mode,
    executedAt: now.toISOString(),
    durationMs: Math.round(performance.now() - startedAt),
    batchSize: options.batchSize,
    maxBatches: options.maxBatches,
    revokedSessionMetadata,
    confirmedBoundaries,
    retainedPendingBoundaries,
    errors: steps.filter(({ status }) => status === "FAILED").length + (retainedPendingBoundaries === null ? 1 : 0),
    moreWork: steps.some(({ moreWork }) => moreWork),
  };
}
