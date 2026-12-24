import "server-only";

import {
  Prisma,
  type PrismaClient,
} from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import {
  DEFAULT_SERIALIZABLE_TRANSACTION_RETRIES,
  runSerializableTransaction,
} from "@/lib/db/serializable-transaction";
import { isTransientTransactionError } from "@/lib/db/transaction-error";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { assertRequiredActorSessionInTransaction } from "@/modules/auth/services/verified-account-session";
import { ApplicationError, ConflictError, ForbiddenError, ValidationError } from "@/shared/errors/application-error";

import {
  patientOsmAssignmentRequestSchema,
  patientOsmBulkAssignmentRequestSchema,
  patientOsmUnassignmentRequestSchema,
} from "../schemas/patient-osm-assignment-schemas";
import {
  assignOsmToPatientsInTransaction,
  type PatientOsmBulkAssignmentResult,
} from "./patient-osm-bulk-assignment-transaction";
import {
  assignOsmToPatientInTransaction,
  OSM_ASSIGNMENT_UNIQUE_RACES,
  patientOsmAssignmentTransactionInternals,
  unassignOsmFromPatientInTransaction,
  type PatientOsmAssignmentMutationResult,
} from "./patient-osm-assignment-transaction";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type {
  PatientOsmAssignmentMutationResult,
  PatientOsmAssignmentOperation,
} from "./patient-osm-assignment-transaction";

export type {
  PatientOsmBulkAssignmentOperation,
  PatientOsmBulkAssignmentResult,
} from "./patient-osm-bulk-assignment-transaction";

export type PatientOsmAssignmentDatabase = PrismaClient;

/**
 * Operational baseline for one batch of up to 500 assignments in a single transaction.
 * It predates the set-based rewrite and is not a benchmark-derived optimum; do not
 * shorten it without latency measurements on production-like infrastructure.
 */
const BULK_ASSIGNMENT_TRANSACTION_TIMEOUT_MS = 60_000;

export type PatientOsmAssignmentServiceDependencies = {
  database?: PatientOsmAssignmentDatabase;
  now?: () => Date;
  transactionRetries?: number;
};

function getDatabase(
  dependencies: PatientOsmAssignmentServiceDependencies,
): PatientOsmAssignmentDatabase {
  return dependencies.database ?? getPrisma();
}

function getNow(dependencies: PatientOsmAssignmentServiceDependencies): Date {
  return dependencies.now ? new Date(dependencies.now().getTime()) : new Date();
}

function isKnownRequestError(error: unknown, code: string): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}

function normalizeDatabaseError(error: unknown): ApplicationError {
  if (error instanceof ApplicationError) {
    return error;
  }

  if (isKnownRequestError(error, "P2002")) {
    return new ConflictError("The patient assignment conflicts with another request");
  }

  if (isTransientTransactionError(error)) {
    return new ConflictError("The patient assignment conflicted with another request");
  }

  return toInfrastructureError("patient-assignment.patient-osm-assignment-service", error, "Patient assignment could not be completed");
}

export async function assignOsmToPatient(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientOsmAssignmentServiceDependencies = {},
): Promise<PatientOsmAssignmentMutationResult> {
  const parsed = patientOsmAssignmentRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Patient assignment data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializableTransaction(
      getDatabase(dependencies),
      async (transaction) => {
        await assertRequiredActorSessionInTransaction(transaction, actor);
        return assignOsmToPatientInTransaction(transaction, actor, parsed.data, getNow(dependencies));
      },
      dependencies.transactionRetries ?? DEFAULT_SERIALIZABLE_TRANSACTION_RETRIES,
      { retryUniqueViolations: OSM_ASSIGNMENT_UNIQUE_RACES },
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function assignOsmToPatients(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientOsmAssignmentServiceDependencies = {},
): Promise<PatientOsmBulkAssignmentResult> {
  const parsed = patientOsmBulkAssignmentRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Patient bulk assignment data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializableTransaction(
      getDatabase(dependencies),
      async (transaction) => {
        await assertRequiredActorSessionInTransaction(transaction, actor);
        return assignOsmToPatientsInTransaction(transaction, actor, parsed.data, getNow(dependencies));
      },
      dependencies.transactionRetries ?? DEFAULT_SERIALIZABLE_TRANSACTION_RETRIES,
      { timeout: BULK_ASSIGNMENT_TRANSACTION_TIMEOUT_MS, retryUniqueViolations: OSM_ASSIGNMENT_UNIQUE_RACES },
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function unassignOsmFromPatient(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientOsmAssignmentServiceDependencies = {},
): Promise<PatientOsmAssignmentMutationResult> {
  const parsed = patientOsmUnassignmentRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Patient assignment data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializableTransaction(
      getDatabase(dependencies),
      async (transaction) => {
        await assertRequiredActorSessionInTransaction(transaction, actor);
        return unassignOsmFromPatientInTransaction(transaction, actor, parsed.data, getNow(dependencies));
      },
      dependencies.transactionRetries ?? DEFAULT_SERIALIZABLE_TRANSACTION_RETRIES,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export const patientOsmAssignmentInternals = {
  assertOperatorInDatabase: patientOsmAssignmentTransactionInternals.assertOperatorInDatabase,
  assertTargetOsmInDatabase:
    patientOsmAssignmentTransactionInternals.assertTargetOsmInDatabase,
  normalizeDatabaseError,
  resolveActiveAssignment: patientOsmAssignmentTransactionInternals.resolveActiveAssignment,
  resolvePatientHospitalRelationship:
    patientOsmAssignmentTransactionInternals.resolvePatientHospitalRelationship,
};
