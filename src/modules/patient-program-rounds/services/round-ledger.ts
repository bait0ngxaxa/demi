import "server-only";

import { randomUUID } from "node:crypto";

import type {
  PatientProgramRoundActivityMode,
  PatientProgramRoundActivitySource,
  PatientProgramRoundLinkedRecordType,
  PatientProgramRoundToolCode,
  Prisma,
} from "@prisma/client";
import type { UniqueConstraint } from "@/lib/db/transaction-error";

/** The ledger row and the audit receipt of a round submission are the idempotency backstops: a reread returns them. */
export const ROUND_LEDGER_UNIQUE_RACES: readonly UniqueConstraint[] = [
  { model: "PatientProgramRoundActivity", fields: ["patientProgramId", "roundNumber", "toolCode"] },
  { model: "PatientProgramRoundActivity", fields: ["submissionNonce"] },
  // "AuditEvent_round_plan_submission_nonce_key" is an expression index; PostgreSQL reports its SQL text.
  { model: "AuditEvent", expression: "(metadata ->> 'submissionNonce'::text)" },
];

export type RoundLedgerEntryInput = {
  patientProgramId: string;
  patientHospitalRelationshipId: string;
  roundNumber: number;
  toolCode: PatientProgramRoundToolCode;
  source: PatientProgramRoundActivitySource;
  mode: PatientProgramRoundActivityMode;
  linkedRecordType: PatientProgramRoundLinkedRecordType | null;
  linkedRecordId: string | null;
  recordedByUserId: string;
  performedAt: Date;
  /** Caller-supplied token for navigator submissions; system-linked entries get a fresh one. */
  submissionNonce?: string;
};

export const roundLedgerSelect = {
  id: true,
  patientProgramId: true,
  roundNumber: true,
  toolCode: true,
  source: true,
  mode: true,
  linkedRecordType: true,
  linkedRecordId: true,
  performedAt: true,
  recordedByUserId: true,
  submissionNonce: true,
} satisfies Prisma.PatientProgramRoundActivitySelect;

export type RoundLedgerRecord = Prisma.PatientProgramRoundActivityGetPayload<{
  select: typeof roundLedgerSelect;
}>;

/**
 * Writes one ledger row inside the caller's transaction. The (program, round, tool) unique key is
 * the idempotency backstop: when the row already exists it is returned unchanged.
 */
export async function ensureRoundLedgerEntry(
  transaction: Prisma.TransactionClient,
  input: RoundLedgerEntryInput,
): Promise<{ entry: RoundLedgerRecord; created: boolean }> {
  const existing = await transaction.patientProgramRoundActivity.findUnique({
    where: {
      patientProgramId_roundNumber_toolCode: {
        patientProgramId: input.patientProgramId,
        roundNumber: input.roundNumber,
        toolCode: input.toolCode,
      },
    },
    select: roundLedgerSelect,
  });

  if (existing) {
    return { entry: existing, created: false };
  }

  const entry = await transaction.patientProgramRoundActivity.create({
    data: {
      patientProgramId: input.patientProgramId,
      patientHospitalRelationshipId: input.patientHospitalRelationshipId,
      roundNumber: input.roundNumber,
      toolCode: input.toolCode,
      source: input.source,
      mode: input.mode,
      linkedRecordType: input.linkedRecordType,
      linkedRecordId: input.linkedRecordId,
      performedAt: input.performedAt,
      recordedByUserId: input.recordedByUserId,
      submissionNonce: input.submissionNonce ?? randomUUID(),
    },
    select: roundLedgerSelect,
  });

  return { entry, created: true };
}

/** Refreshes the evidence pointer's provenance only after an authorized, open-round re-recording. */
export async function recordRoundLedgerEvidence(transaction: Prisma.TransactionClient, input: RoundLedgerEntryInput): Promise<RoundLedgerRecord> {
  const { entry, created } = await ensureRoundLedgerEntry(transaction, input);
  if (created) return entry;
  return transaction.patientProgramRoundActivity.update({ where: { id: entry.id }, data: { recordedByUserId: input.recordedByUserId, performedAt: input.performedAt, source: input.source, mode: input.mode, linkedRecordType: input.linkedRecordType, linkedRecordId: input.linkedRecordId }, select: roundLedgerSelect });
}
