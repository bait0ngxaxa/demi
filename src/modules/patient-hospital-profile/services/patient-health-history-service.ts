import "server-only";

import { Prisma, type PatientHospitalHealthHistory, type PrismaClient } from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { runSerializableTransaction } from "@/lib/db/serializable-transaction";
import { isTransactionConflictError } from "@/lib/db/transaction-error";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import { APPOINTMENT_READ_CAPABILITY } from "@/modules/appointments/policies/appointment-policy";
import { resolveOwnPatientRelationshipContext } from "@/modules/patient-self/services/patient-self-query-service";
import { resolveAppointmentAccessContext } from "@/modules/appointments/services/appointment-access-service";
import { ApplicationError, ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/shared/errors/application-error";

import {
  importedPatientHealthHistorySchema,
  patientHealthHistorySchema,
  type ImportedPatientHealthHistory,
} from "../schemas/patient-health-history-schemas";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

async function authorizeHealthRead(actor: ActorContext, relationshipId: string, database: PrismaClient): Promise<void> {
  // The patient SELF path and the care path re-read current authority from the database.
  try {
    await resolveAppointmentAccessContext(actor, relationshipId, APPOINTMENT_READ_CAPABILITY, database);
  } catch (error: unknown) {
    if (!(error instanceof ForbiddenError || error instanceof NotFoundError)) throw error;
    await resolveOwnPatientRelationshipContext(actor, relationshipId, { database });
  }
}

export async function getPatientHealthHistory(
  actor: ActorContext, relationshipId: string, database: PrismaClient = getPrisma(),
): Promise<PatientHospitalHealthHistory | null> {
  await authorizeHealthRead(actor, relationshipId, database);
  return database.patientHospitalHealthHistory.findUnique({ where: { patientHospitalRelationshipId: relationshipId } });
}

/** Health history plus the patient's birth date for the age shown with it (D10). */
export async function getPatientHealthInformation(
  actor: ActorContext, relationshipId: string, database: PrismaClient = getPrisma(),
): Promise<{ history: PatientHospitalHealthHistory | null; dateOfBirth: Date | null }> {
  await authorizeHealthRead(actor, relationshipId, database);
  const [history, relationship] = await Promise.all([
    database.patientHospitalHealthHistory.findUnique({ where: { patientHospitalRelationshipId: relationshipId } }),
    database.patientHospitalRelationship.findUnique({
      where: { id: relationshipId }, select: { patientProfile: { select: { dateOfBirth: true } } },
    }),
  ]);
  return { history, dateOfBirth: relationship?.patientProfile.dateOfBirth ?? null };
}

export async function updatePatientHealthHistory(
  actor: ActorContext, relationshipId: string, input: unknown, database: PrismaClient = getPrisma(),
): Promise<{ version: number }> {
  const parsed = patientHealthHistorySchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("Health history data is invalid");
  try {
    // No replay: the version the person loaded decides; a concurrent change is a conflict they must see.
    return await runSerializableTransaction(database, async (tx) => {
      const access = await resolveAppointmentAccessContext(actor, relationshipId, APPOINTMENT_READ_CAPABILITY, tx);
      if (!access.scopes.directHospital) throw new ForbiddenError();
      const current = await tx.patientHospitalHealthHistory.findUnique({ where: { patientHospitalRelationshipId: relationshipId } });
      const { expectedVersion, ...values } = parsed.data;
      if ((current?.version ?? 0) !== expectedVersion) throw new ConflictError("Health history changed");
      if (current) {
        const updated = await tx.patientHospitalHealthHistory.updateMany({
          where: { id: current.id, version: expectedVersion }, data: { ...values, version: { increment: 1 } },
        });
        if (updated.count !== 1) throw new ConflictError("Health history changed");
      } else {
        await tx.patientHospitalHealthHistory.create({ data: { ...values, patientHospitalRelationshipId: relationshipId } });
      }
      await recordAuditEvent({ actorUserId: actor.userId, action: "patient.health_history.updated",
        resourceType: "PatientHospitalRelationship", resourceId: relationshipId,
        metadata: { hospitalId: access.target.hospitalId, fromVersion: expectedVersion, toVersion: expectedVersion + 1 },
      }, tx);
      return { version: expectedVersion + 1 };
    }, 0);
  } catch (error: unknown) {
    if (error instanceof ApplicationError) throw error;
    if (isTransactionConflictError(error)) throw new ConflictError("Health history changed");
    throw toInfrastructureError("patient-hospital-profile.updatePatientHealthHistory", error, "Health history could not be saved");
  }
}

/**
 * Create-only initial history for a relationship the caller's (roster import)
 * transaction just created. It never starts its own transaction, re-reads the
 * actor's direct Hospital authority like `updatePatientHealthHistory`, and a
 * history that already exists fails the caller's transaction (P2002).
 */
export async function createImportedPatientHealthHistoryInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  relationshipId: string,
  values: ImportedPatientHealthHistory,
): Promise<void> {
  const parsed = importedPatientHealthHistorySchema.safeParse(values);
  if (!parsed.success) throw new ValidationError("Health history data is invalid");
  const access = await resolveAppointmentAccessContext(actor, relationshipId, APPOINTMENT_READ_CAPABILITY, transaction);
  if (!access.scopes.directHospital) throw new ForbiddenError();
  await transaction.patientHospitalHealthHistory.create({
    data: { ...parsed.data, patientHospitalRelationshipId: relationshipId },
  });
  await recordAuditEvent({ actorUserId: actor.userId, action: "patient.health_history.imported",
    resourceType: "PatientHospitalRelationship", resourceId: relationshipId,
    metadata: { hospitalId: access.target.hospitalId, source: "ROSTER_IMPORT", toVersion: 1 },
  }, transaction);
}
