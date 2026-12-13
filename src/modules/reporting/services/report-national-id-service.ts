import "server-only";

import type { Prisma, PrismaClient } from "@prisma/client";

import { revealNationalIdsForExport } from "@/modules/identity/services/national-id-vault";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

import type { HospitalReportProgramRow } from "../projections/hospital-report-projection";

type ReportNationalIdDatabase = Pick<PrismaClient, "patientHospitalRelationship" | "personNationalIdentity"> | Prisma.TransactionClient;

/**
 * ADR-0037 NID-D7: the national ID of each exported Patient, keyed by `patientHospitalRelationshipId`, for the
 * workbook column D "ID" only. Called after the export dataset is authorised and built; two queries per export,
 * bounded by the export's Program limit. A Patient without a readable ID is absent (the cell stays empty).
 */
export async function loadReportNationalIds(
  database: ReportNationalIdDatabase,
  programs: readonly Pick<HospitalReportProgramRow, "patientHospitalRelationshipId">[],
): Promise<ReadonlyMap<string, string>> {
  const relationshipIds = [...new Set(programs.map(({ patientHospitalRelationshipId }) => patientHospitalRelationshipId))];
  if (relationshipIds.length === 0) return new Map();

  try {
    const relationships = await database.patientHospitalRelationship.findMany({
      where: { id: { in: relationshipIds } },
      select: { id: true, patientProfile: { select: { person: { select: { id: true, identityKeyHash: true } } } } },
      take: relationshipIds.length,
    });
    const revealed = await revealNationalIdsForExport(
      database,
      relationships.map(({ patientProfile }) => ({
        personId: patientProfile.person.id,
        identityKeyHash: patientProfile.person.identityKeyHash,
      })),
    );

    const byRelationship = new Map<string, string>();
    for (const { id, patientProfile } of relationships) {
      const nationalId = revealed.get(patientProfile.person.id);
      if (nationalId !== undefined) byRelationship.set(id, nationalId);
    }
    return byRelationship;
  } catch (error: unknown) {
    throw toInfrastructureError("reporting.loadReportNationalIds", error, "The report national IDs could not be prepared");
  }
}
