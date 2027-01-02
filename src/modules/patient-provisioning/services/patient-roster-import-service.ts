import "server-only";

import { getPrisma } from "@/lib/db/prisma";
import {
  DEFAULT_SERIALIZABLE_TRANSACTION_RETRIES,
  runSerializableTransaction,
} from "@/lib/db/serializable-transaction";
import { isTransactionConflictError } from "@/lib/db/transaction-error";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import {
  revokeCaregiverInvitationTakeoverSessionsAfterCommit,
  type CaregiverInvitationTakeoverTask,
} from "@/modules/account-security/services/caregiver-invitation-takeover-lock";
import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { PERSON_NATIONAL_ID_UNIQUE_RACES, recordPersonNationalId } from "@/modules/identity/services/national-id-vault";
import { createPatientBaselineInTransaction } from "@/modules/patient-baseline/services/patient-baseline-transaction";
import { PATIENT_CLASSIFICATION_UNIQUE_RACES, setPatientClassificationInTransaction } from "@/modules/patient-classification/services/patient-classification-transaction";
import { createImportedPatientHealthHistoryInTransaction } from "@/modules/patient-hospital-profile/services/patient-health-history-service";
import {
  ForbiddenError,
  InfrastructureError,
  ValidationError,
  ApplicationError,
} from "@/shared/errors/application-error";

import type { PatientProvisioningImportCandidate } from "../import/patient-import-contract";
import { readPatientImportProfile } from "../import/patient-import-profile";
import { PATIENT_IMPORT_CLASSIFICATION_INVALID_MESSAGE } from "../import/patient-import-template-contract";
import type { ProvisionPatientInput } from "../schemas/patient-provisioning-schemas";
import {
  assertPatientProvisioningActorInDatabase,
  PATIENT_PROVISIONING_UNIQUE_RACES,
  PatientProvisioningConflictError,
  provisionPatientInTransaction,
} from "./patient-provisioning-transaction";
import {
  baselineImportReason,
  buildBaselineCreateInput,
  buildPreviewPersonSelect,
  classifyExistingPatient,
  getImportNow,
  hasInvalidPatientImportProfile,
  readValidImportedDateOfBirth,
  normalizeImportCandidates,
  normalizeImportOptions,
  patientRosterImportPreviewInternals,
  preparePatientRosterImportPreview,
  readBaselineImportState,
  readHealthHistoryImportState,
  readPatientClassificationImportState,
  validateRosterImportTarget,
} from "./patient-roster-import-preview";
import type {
  PatientImportBaselineStatus,
  PatientImportOptions,
  PatientImportPreview,
  PatientImportPreviewRow,
  PatientImportResultSummary,
  PatientImportRowResult,
  PatientRosterImportDatabase,
  PatientRosterImportServiceDependencies,
} from "./patient-roster-import-types";
import { reportUnexpectedError, toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type {
  PatientImportBaselineStatus,
  PatientImportClassification,
  PatientImportClassificationPreview,
  PatientImportClassificationStatus,
  PatientImportOptions,
  PatientImportPreview,
  PatientImportPreviewRow,
  PatientImportResultSummary,
  PatientImportRowResult,
  PatientRosterImportDatabase,
  PatientRosterImportServiceDependencies,
} from "./patient-roster-import-types";
export type { PatientProvisioningImportCandidate } from "../import/patient-import-contract";

function getDatabase(
  dependencies: PatientRosterImportServiceDependencies,
): PatientRosterImportDatabase {
  return dependencies.database ?? getPrisma();
}

function normalizeDatabaseError(error: unknown): ApplicationError {
  if (error instanceof ApplicationError) {
    return error;
  }

  if (isTransactionConflictError(error)) {
    return new PatientProvisioningConflictError(
      "RECONCILIATION_REQUIRED",
      "Patient provisioning conflicted with another request",
    );
  }

  return toInfrastructureError("patient-provisioning.patient-roster-import-service", error, "Patient provisioning could not be completed");
}

function toImportResultRow(
  row: PatientImportPreviewRow,
  result: PatientImportRowResult["result"],
  reason = row.reason,
  baselineStatus = row.baselineStatus,
): PatientImportRowResult {
  return { ...row, result, reason, baselineStatus };
}

/** Rows that are not importable never reach the database; `READY` rows return null. */
function getResultStatusForPreview(
  row: PatientImportPreviewRow,
): PatientImportRowResult["result"] | null {
  return row.classification === "READY" ? null : row.classification;
}

type PatientRosterImportRowResult = {
  baselineStatus: PatientImportBaselineStatus;
  classificationCreated: boolean;
  healthHistoryCreated: boolean;
};

/** The patient gained a relationship with this Hospital after the preview: nothing is written. */
type PatientRosterImportExistingRow = {
  existing: { classification: "ALREADY_EXISTS" | "CONFLICT"; reason: string | null };
};

type PatientRosterImportRowCommit = {
  result: PatientRosterImportRowResult;
  takeoverTask: CaregiverInvitationTakeoverTask | null;
};

/**
 * ADR-0037 NID-D6 (verified backfill): a row that names a Patient this Hospital already has writes nothing else,
 * but stores the national ID of that Person when none is stored yet. The value hashes to the Person, the actor is
 * re-checked in the transaction, and a failure leaves the row result unchanged.
 */
async function backfillExistingPatientNationalId(
  actor: ActorContext,
  input: ProvisionPatientInput,
  dependencies: PatientRosterImportServiceDependencies,
): Promise<void> {
  if (input.identity.namespace !== THAI_NATIONAL_IDENTITY_NAMESPACE) return;

  try {
    await runSerializableTransaction(getDatabase(dependencies), async (transaction) => {
      await assertPatientProvisioningActorInDatabase(transaction, actor.userId, input.targetHospitalId, "BULK");
      const identityKeyHash = hashIdentityReference(input.identity);
      const person = await transaction.person.findFirst({
        where: {
          identityKeyHash,
          patientProfile: { is: { hospitalRelationships: { some: { hospitalId: input.targetHospitalId } } } },
        },
        select: { id: true },
      });
      if (!person) return;
      await recordPersonNationalId(transaction, { personId: person.id, identityKeyHash, nationalId: input.identity.value });
    }, dependencies.transactionRetries ?? DEFAULT_SERIALIZABLE_TRANSACTION_RETRIES, { retryUniqueViolations: PERSON_NATIONAL_ID_UNIQUE_RACES });
  } catch (error: unknown) {
    if (error instanceof ForbiddenError) throw error;
    reportUnexpectedError("patient-provisioning.backfillExistingPatientNationalId", error);
  }
}

async function importPatientRosterRow(
  actor: ActorContext,
  candidate: PatientProvisioningImportCandidate,
  effectiveDate: string | null,
  dependencies: PatientRosterImportServiceDependencies,
): Promise<PatientRosterImportRowResult | PatientRosterImportExistingRow> {
  if (!candidate.input) {
    throw new ValidationError("ข้อมูลแถวนี้ไม่ถูกต้อง");
  }

  const patientInput = candidate.input;
  try {
    const committed = await runSerializableTransaction(
      getDatabase(dependencies),
      async (transaction): Promise<PatientRosterImportRowCommit | PatientRosterImportExistingRow> => {
        // Import creates new patients only. A relationship that appeared after the
        // preview (a double submit, another user) is only identity-checked, exactly
        // like an existing row in the preview: no HN fill-in, baseline, classification or health history.
        const person = await transaction.person.findUnique({
          where: { identityKeyHash: hashIdentityReference(patientInput.identity) },
          select: buildPreviewPersonSelect(patientInput.targetHospitalId),
        });

        const importedDateOfBirth = readValidImportedDateOfBirth(candidate);
        if (person?.patientProfile?.dateOfBirth && importedDateOfBirth &&
            person.patientProfile.dateOfBirth.toISOString().slice(0, 10) !== importedDateOfBirth) {
          throw new PatientProvisioningConflictError("IDENTITY_CONFLICT", "Patient date of birth conflicts");
        }

        if (person?.patientProfile?.hospitalRelationships.length) {
          const { classification, reason } = classifyExistingPatient(person, patientInput);

          if (classification !== "READY") {
            return { existing: { classification, reason } };
          }
        }

        if (hasInvalidPatientImportProfile(candidate)) {
          throw new ValidationError("ข้อมูลโปรไฟล์ในแถวนี้ไม่ถูกต้อง");
        }
        const importedProfile = readPatientImportProfile(candidate.canonicalRow);
        const baselineState = readBaselineImportState(candidate, effectiveDate);

        if (baselineState.status === "BASELINE_DATA_INVALID") {
          throw new ValidationError("ข้อมูลตั้งต้นของแถวนี้ไม่ถูกต้อง");
        }

        if (baselineState.status === "BASELINE_DATE_REQUIRED") {
          throw new ValidationError("ต้องระบุวันที่ข้อมูลตั้งต้นก่อนยืนยันนำเข้า");
        }

        const classificationSource = readPatientClassificationImportState(candidate, null);

        if (classificationSource.status === "CLASSIFICATION_DATA_INVALID") {
          throw new ValidationError(PATIENT_IMPORT_CLASSIFICATION_INVALID_MESSAGE);
        }

        const healthHistoryState = readHealthHistoryImportState(candidate);

        if (healthHistoryState.status === "HEALTH_HISTORY_DATA_INVALID") {
          throw new ValidationError("ประวัติโรคหรือประวัติครอบครัวของแถวนี้ไม่ถูกต้อง");
        }

        const patient = await provisionPatientInTransaction(
          transaction,
          actor,
          patientInput,
          "BULK",
        );

        if (patient.outcome !== "CREATED") {
          throw new PatientProvisioningConflictError(
            "RECONCILIATION_REQUIRED",
            "The patient was added after the import preview",
          );
        }

        const { dateOfBirth, ...hospitalProfile } = importedProfile;
        if (dateOfBirth && !person?.patientProfile?.dateOfBirth) {
          await transaction.patientProfile.update({
            where: { id: patient.patientProfileId },
            data: { dateOfBirth: new Date(`${dateOfBirth}T00:00:00.000Z`) },
          });
        }
        await transaction.patientHospitalProfile.create({
          data: { patientHospitalRelationshipId: patient.relationshipId, ...hospitalProfile },
        });

        const now = getImportNow(dependencies);
        let baselineStatus: PatientImportBaselineStatus = "NOT_APPLICABLE";

        if (baselineState.status === "BASELINE_READY") {
          await createPatientBaselineInTransaction(
            transaction,
            actor,
            buildBaselineCreateInput(patient.relationshipId, baselineState),
            now,
            "ROSTER_IMPORT",
          );
          baselineStatus = "BASELINE_CREATED";
        }

        let classificationCreated = false;

        if (classificationSource.sourceClassification) {
          const existingClassification = await transaction.patientClassification.findUnique({
            where: { patientProfileId: patient.patientProfileId },
            select: { id: true },
          });

          if (!existingClassification) {
            await setPatientClassificationInTransaction(
              transaction,
              actor,
              {
                patientProfileId: patient.patientProfileId,
                patientHospitalRelationshipId: patient.relationshipId,
                targetHospitalId: patient.hospitalId,
                classification: classificationSource.sourceClassification,
                source: "ROSTER_IMPORT",
              },
              now,
            );
            classificationCreated = true;
          }
        }

        // The relationship was created above, so this history is local to it; another
        // Hospital's history for the same patient is never copied.
        let healthHistoryCreated = false;

        if (healthHistoryState.status === "HEALTH_HISTORY_READY") {
          await createImportedPatientHealthHistoryInTransaction(
            transaction,
            actor,
            patient.relationshipId,
            healthHistoryState.values,
          );
          healthHistoryCreated = true;
        }

        return {
          result: { baselineStatus, classificationCreated, healthHistoryCreated },
          takeoverTask: patient.takeoverTask ?? null,
        };
      },
      dependencies.transactionRetries ?? DEFAULT_SERIALIZABLE_TRANSACTION_RETRIES,
      { retryUniqueViolations: [...PATIENT_PROVISIONING_UNIQUE_RACES, ...PATIENT_CLASSIFICATION_UNIQUE_RACES] },
    );
    if ("existing" in committed) return committed;
    if (committed.takeoverTask) {
      await revokeCaregiverInvitationTakeoverSessionsAfterCommit(
        getDatabase(dependencies),
        committed.takeoverTask,
        { revokeProviderSessions: dependencies.revokeProviderSessions },
      );
    }
    return committed.result;
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

function isExistingRow(
  result: PatientRosterImportRowResult | PatientRosterImportExistingRow,
): result is PatientRosterImportExistingRow {
  return "existing" in result;
}

function importResultReason(result: PatientRosterImportRowResult): string {
  const parts = ["บันทึกข้อมูลผู้ป่วยและโปรไฟล์จากไฟล์แล้ว"];

  if (result.baselineStatus === "BASELINE_CREATED") {
    parts.push("บันทึกข้อมูลตั้งต้นแล้ว");
  }

  if (result.classificationCreated) {
    parts.push("บันทึกสถานะผู้ป่วยแล้ว");
  }

  if (result.healthHistoryCreated) {
    parts.push("บันทึกประวัติโรคและประวัติครอบครัวแล้ว");
  }

  return parts.join(" ");
}

function summarizePatientRosterImportRows(input: {
  targetHospitalId: string;
  rows: readonly PatientImportRowResult[];
  domainOutcomesByIndex: ReadonlyMap<number, PatientRosterImportRowResult>;
  file: PatientImportResultSummary["file"];
}): PatientImportResultSummary {
  const summary = {
    targetHospitalId: input.targetHospitalId,
    imported: 0,
    alreadyExists: 0,
    duplicateInFile: 0,
    invalid: 0,
    conflict: 0,
    failed: 0,
    baselineCreated: 0,
    classificationCreated: 0,
    rows: [...input.rows],
    file: input.file,
  } satisfies PatientImportResultSummary;

  for (const [index, row] of input.rows.entries()) {
    switch (row.result) {
      case "IMPORTED":
        summary.imported += 1;
        break;
      case "ALREADY_EXISTS":
        summary.alreadyExists += 1;
        break;
      case "DUPLICATE_IN_FILE":
        summary.duplicateInFile += 1;
        break;
      case "INVALID":
        summary.invalid += 1;
        break;
      case "CONFLICT":
        summary.conflict += 1;
        break;
      case "FAILED":
        summary.failed += 1;
        break;
    }

    const domainOutcome = input.domainOutcomesByIndex.get(index);

    if (domainOutcome?.baselineStatus === "BASELINE_CREATED") {
      summary.baselineCreated += 1;
    }

    if (domainOutcome?.classificationCreated) {
      summary.classificationCreated += 1;
    }
  }

  const primaryResultCount =
    summary.imported +
    summary.alreadyExists +
    summary.duplicateInFile +
    summary.invalid +
    summary.conflict +
    summary.failed;

  if (primaryResultCount !== input.rows.length) {
    throw new InfrastructureError("Patient import result summary is inconsistent");
  }

  return summary;
}

export async function previewPatientRosterImport(
  actor: ActorContext | null | undefined,
  targetHospitalId: string,
  candidates: readonly PatientProvisioningImportCandidate[],
  database: PatientRosterImportDatabase = getPrisma(),
  options: PatientImportOptions = {},
  now: Date = new Date(),
): Promise<PatientImportPreview> {
  const validatedTargetHospitalId = validateRosterImportTarget(actor, targetHospitalId);
  const normalizedOptions = normalizeImportOptions(options, now);
  const normalizedCandidates = normalizeImportCandidates(
    candidates,
    validatedTargetHospitalId,
  );

  if (!actor) {
    throw new ForbiddenError();
  }

  return preparePatientRosterImportPreview(
    actor,
    validatedTargetHospitalId,
    normalizedCandidates,
    database ?? getPrisma(),
    normalizedOptions,
  );
}

export async function importPatientRoster(
  actor: ActorContext | null | undefined,
  targetHospitalId: string,
  candidates: readonly PatientProvisioningImportCandidate[],
  dependencies: PatientRosterImportServiceDependencies = {},
  options: PatientImportOptions = {},
): Promise<PatientImportResultSummary> {
  const validatedTargetHospitalId = validateRosterImportTarget(actor, targetHospitalId);
  const normalizedOptions = normalizeImportOptions(options, getImportNow(dependencies));
  const normalizedCandidates = normalizeImportCandidates(
    candidates,
    validatedTargetHospitalId,
  );

  if (!actor) {
    throw new ForbiddenError();
  }

  // The server never trusts the client preview: everything is re-validated here.
  const preview = await preparePatientRosterImportPreview(
    actor,
    validatedTargetHospitalId,
    normalizedCandidates,
    getDatabase(dependencies),
    normalizedOptions,
  );

  if (preview.baselineDateRequired) {
    throw new ValidationError("ต้องระบุวันที่ข้อมูลตั้งต้นก่อนยืนยันนำเข้า");
  }

  const rows: PatientImportRowResult[] = [];
  const domainOutcomesByIndex = new Map<number, PatientRosterImportRowResult>();

  for (const [index, candidate] of normalizedCandidates.entries()) {
    const previewRow = preview.rows[index];

    if (!previewRow) {
      throw new InfrastructureError("Patient import preview row is missing");
    }

    const previewResult = getResultStatusForPreview(previewRow);

    if (previewResult) {
      if (previewResult === "ALREADY_EXISTS" && candidate.input) {
        await backfillExistingPatientNationalId(actor, candidate.input, dependencies);
      }
      rows.push(toImportResultRow(previewRow, previewResult));
      continue;
    }

    if (!candidate.input) {
      rows.push(toImportResultRow(previewRow, "INVALID", "ข้อมูลแถวนี้ไม่ครบถ้วน"));
      continue;
    }

    try {
      const result = await importPatientRosterRow(
        actor,
        candidate,
        normalizedOptions.effectiveDate,
        dependencies,
      );

      if (isExistingRow(result)) {
        if (result.existing.classification === "ALREADY_EXISTS") {
          await backfillExistingPatientNationalId(actor, candidate.input, dependencies);
        }
        rows.push(
          toImportResultRow(previewRow, result.existing.classification, result.existing.reason),
        );
        continue;
      }

      domainOutcomesByIndex.set(index, result);
      rows.push(
        toImportResultRow(previewRow, "IMPORTED", importResultReason(result), result.baselineStatus),
      );
    } catch (error: unknown) {
      if (error instanceof ForbiddenError) {
        throw error;
      }

      if (error instanceof ValidationError) {
        rows.push(
          toImportResultRow(
            previewRow,
            "INVALID",
            previewRow.baselineStatus === "BASELINE_DATA_INVALID" ||
              previewRow.baselineStatus === "BASELINE_DATE_REQUIRED"
              ? baselineImportReason(previewRow.baselineStatus) ?? "ข้อมูลแถวนี้ไม่ถูกต้อง"
              : "ข้อมูลแถวนี้ไม่ถูกต้อง",
            previewRow.baselineStatus,
          ),
        );
        continue;
      }

      if (error instanceof ApplicationError && error.code === "CONFLICT") {
        rows.push(
          toImportResultRow(previewRow, "CONFLICT", "ข้อมูลขัดแย้ง ต้องตรวจสอบโดยผู้ดูแล"),
        );
        continue;
      }

      rows.push(toImportResultRow(previewRow, "FAILED", "ระบบไม่สามารถบันทึกแถวนี้ได้"));
    }
  }

  return summarizePatientRosterImportRows({
    targetHospitalId: validatedTargetHospitalId,
    rows,
    domainOutcomesByIndex,
    file: preview.file,
  });
}

export const patientRosterImportInternals = {
  ...patientRosterImportPreviewInternals,
  getResultStatusForPreview,
  summarizePatientRosterImportRows,
};
