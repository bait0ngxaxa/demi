import "server-only";

import { Prisma, Role, UserStatus, type PrismaClient } from "@prisma/client";

import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import { APPOINTMENT_READ_CAPABILITY } from "@/modules/appointments/policies/appointment-policy";
import { resolveAppointmentAccessContext } from "@/modules/appointments/services/appointment-access-service";
import { getPrisma } from "@/lib/db/prisma";
import { runSerializableTransaction } from "@/lib/db/serializable-transaction";
import { isTransactionConflictError } from "@/lib/db/transaction-error";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { activePatientHospitalRelationshipWhere } from "@/modules/patient-hospital-relationship/domain/patient-hospital-relationship-lifecycle";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/shared/errors/application-error";

import { PATIENT_HOSPITAL_ADDRESS_FIELDS, patientHospitalAddressSelect, formatPatientHospitalAddress } from "../domain/patient-hospital-address";

import {
  applyPatientHospitalProfilePatch,
  PATIENT_HOSPITAL_PROFILE_FIELDS,
  resolveEffectivePatientHospitalProfile,
  type PatientHospitalProfilePatch,
  type PatientHospitalProfileValues,
} from "../domain/patient-hospital-profile-values";
import {
  assertPatientHospitalProfileUpdatePolicy,
  PATIENT_HOSPITAL_PROFILE_UPDATE_CAPABILITY,
} from "../policies/patient-hospital-profile-policy";
import {
  patientHospitalProfileRelationshipIdSchema,
  patientHospitalProfileUpdateSchema,
  staffPatientHospitalProfileUpdateSchema,
} from "../schemas/patient-hospital-profile-schemas";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type PatientHospitalProfileDatabase = PrismaClient;

export type PatientHospitalProfileDetail = {
  relationshipId: string;
  hospitalName: string;
  person: {
    givenName: string | null;
    familyName: string | null;
  };
  profile: PatientHospitalProfileValues;
  emergencyContactRelationship: string | null;
  source: "HOSPITAL_LOCAL" | "LEGACY_FALLBACK";
  version: number;
};

export const patientHospitalProfileSelect = {
  id: true,
  hospital: { select: { id: true, name: true } },
  hospitalProfile: {
    select: {
      ...patientHospitalAddressSelect,
      emergencyContactRelationship: true,
      gender: true,
      phoneNumber: true,
      addressText: true,
      emergencyContactName: true,
      emergencyContactPhone: true,
      occupation: true,
      educationLevel: true,
      version: true,
    },
  },
  patientProfile: {
    select: {
      gender: true,
      phoneNumber: true,
      addressText: true,
      emergencyContactName: true,
      emergencyContactPhone: true,
      occupation: true,
      educationLevel: true,
      person: {
        select: {
          givenName: true,
          familyName: true,
          version: true,
        },
      },
    },
  },
} satisfies Prisma.PatientHospitalRelationshipSelect;

type PatientHospitalProfileRecord = Prisma.PatientHospitalRelationshipGetPayload<{
  select: typeof patientHospitalProfileSelect;
}>;

function toProfileValues(input: {
  gender: string | null;
  phoneNumber: string | null;
  addressText: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  occupation: string | null;
  educationLevel: string | null;
}): PatientHospitalProfileValues {
  return {
    gender: input.gender,
    phoneNumber: input.phoneNumber,
    addressText: input.addressText,
    emergencyContactName: input.emergencyContactName,
    emergencyContactPhone: input.emergencyContactPhone,
    occupation: input.occupation,
    educationLevel: input.educationLevel,
  };
}

function toDetail(record: PatientHospitalProfileRecord): PatientHospitalProfileDetail {
  const effective = resolveEffectivePatientHospitalProfile({
    legacy: toProfileValues(record.patientProfile),
    local: record.hospitalProfile,
  });

  return {
    relationshipId: record.id,
    hospitalName: record.hospital.name,
    person: {
      givenName: record.patientProfile.person.givenName,
      familyName: record.patientProfile.person.familyName,
    },
    profile: effective.values,
    emergencyContactRelationship: effective.emergencyContactRelationship,
    source: effective.source,
    version: effective.version,
  };
}

function ownRelationshipWhere(
  actor: ActorContext,
  relationshipId: string,
): Prisma.PatientHospitalRelationshipWhereInput {
  return {
    id: relationshipId,
    patientProfile: {
      is: {
        personId: actor.personId,
        person: {
          is: {
            user: {
              is: {
                id: actor.userId,
                status: UserStatus.ACTIVE,
                roles: { some: { role: Role.PATIENT } },
              },
            },
          },
        },
      },
    },
  };
}

export async function getOwnPatientHospitalProfile(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  database: PatientHospitalProfileDatabase = getPrisma(),
): Promise<PatientHospitalProfileDetail> {
  if (!actor?.roles.includes(Role.PATIENT) || !actor.userId.trim() || !actor.personId.trim()) {
    throw new ForbiddenError();
  }

  const parsedRelationshipId = patientHospitalProfileRelationshipIdSchema.safeParse(relationshipId);

  if (!parsedRelationshipId.success) {
    throw new NotFoundError();
  }

  try {
    // Phase F: the hospital-local profile is an editing surface, not care history; closed once care ended.
    const relationship = await database.patientHospitalRelationship.findFirst({
      where: { ...ownRelationshipWhere(actor, parsedRelationshipId.data.toLowerCase()), ...activePatientHospitalRelationshipWhere },
      select: patientHospitalProfileSelect,
    });

    if (!relationship) {
      throw new NotFoundError();
    }

    return toDetail(relationship);
  } catch (error: unknown) {
    if (error instanceof NotFoundError || error instanceof ForbiddenError) {
      throw error;
    }

    throw toInfrastructureError("patient-hospital-profile.getOwnPatientHospitalProfile", error, "Patient profile could not be loaded");
  }
}

function toPatch(input: ReturnType<typeof patientHospitalProfileUpdateSchema.parse>): PatientHospitalProfilePatch {
  return {
    gender: input.gender,
    phoneNumber: input.phoneNumber,
    addressText: input.addressText,
    emergencyContactName: input.emergencyContactName,
    emergencyContactPhone: input.emergencyContactPhone,
    occupation: input.occupation,
    educationLevel: input.educationLevel,
  };
}

function toUpdateManyData(
  patch: PatientHospitalProfilePatch,
): Prisma.PatientHospitalProfileUpdateManyMutationInput {
  const data: Prisma.PatientHospitalProfileUpdateManyMutationInput = {
    version: { increment: 1 },
  };

  for (const field of PATIENT_HOSPITAL_PROFILE_FIELDS) {
    const value = patch[field];

    if (value !== undefined) {
      data[field] = value;
    }
  }

  return data;
}

export async function updateOwnPatientHospitalProfile(
  actor: ActorContext | null | undefined,
  relationshipId: unknown,
  input: unknown,
  database: PatientHospitalProfileDatabase = getPrisma(),
): Promise<{ version: number }> {
  if (!actor) {
    throw new ForbiddenError();
  }

  assertPatientHospitalProfileUpdatePolicy({
    actor,
    capability: PATIENT_HOSPITAL_PROFILE_UPDATE_CAPABILITY,
  });

  const parsedRelationshipId = patientHospitalProfileRelationshipIdSchema.safeParse(relationshipId);
  const parsedInput = patientHospitalProfileUpdateSchema.safeParse(input);

  if (!parsedRelationshipId.success || !parsedInput.success) {
    throw new ValidationError("Patient profile update data is invalid");
  }

  const normalizedRelationshipId = parsedRelationshipId.data.toLowerCase();
  const patch = toPatch(parsedInput.data);

  try {
    // No replay: the version the person loaded decides; a concurrent change is a conflict they must see.
    return await runSerializableTransaction(
      database,
      async (transaction) => {
        const relationship = await transaction.patientHospitalRelationship.findFirst({
          where: { ...ownRelationshipWhere(actor, normalizedRelationshipId), ...activePatientHospitalRelationshipWhere },
          select: {
            id: true,
            hospitalProfile: {
              select: {
                ...patientHospitalAddressSelect,
                gender: true,
                phoneNumber: true,
                addressText: true,
                emergencyContactName: true,
                emergencyContactPhone: true,
                occupation: true,
                educationLevel: true,
                version: true,
              },
            },
            patientProfile: {
              select: {
                gender: true,
                phoneNumber: true,
                addressText: true,
                emergencyContactName: true,
                emergencyContactPhone: true,
                occupation: true,
                educationLevel: true,
              },
            },
          },
        });

        if (!relationship) {
          throw new NotFoundError();
        }

        const expectedVersion = parsedInput.data.expectedVersion;

        if (relationship.hospitalProfile) {
          if (relationship.hospitalProfile.version !== expectedVersion) {
            throw new ConflictError("Patient profile changed after it was loaded");
          }

          const data = toUpdateManyData(patch);
          if (patch.addressText !== undefined &&
              patch.addressText === formatPatientHospitalAddress(relationship.hospitalProfile)) {
            // Full forms resubmit the displayed address even for unrelated edits.
            delete data.addressText;
          } else if (patch.addressText !== undefined) {
            for (const field of PATIENT_HOSPITAL_ADDRESS_FIELDS) data[field] = null;
          }
          const updated = await transaction.patientHospitalProfile.updateMany({
            where: {
              patientHospitalRelationshipId: relationship.id,
              version: expectedVersion,
            },
            data,
          });

          if (updated.count !== 1) {
            throw new ConflictError("Patient profile changed after it was loaded");
          }

          return { version: expectedVersion + 1 };
        }

        if (expectedVersion !== 0) {
          throw new ConflictError("Patient profile changed after it was loaded");
        }

        const initialValues = applyPatientHospitalProfilePatch(
          toProfileValues(relationship.patientProfile),
          patch,
        );

        await transaction.patientHospitalProfile.create({
          data: {
            patientHospitalRelationshipId: relationship.id,
            ...initialValues,
            version: 1,
          },
        });

        return { version: 1 };
      },
      0,
    );
  } catch (error: unknown) {
    if (
      error instanceof ConflictError ||
      error instanceof NotFoundError ||
      error instanceof ForbiddenError ||
      error instanceof ValidationError
    ) {
      throw error;
    }

    if (isTransactionConflictError(error)) {
      throw new ConflictError("Patient profile changed after it was loaded");
    }

    throw toInfrastructureError("patient-hospital-profile.updateOwnPatientHospitalProfile", error, "Patient profile could not be updated");
  }
}

export const patientHospitalProfileInternals = {
  ownRelationshipWhere,
  toDetail,
  toPatch,
  toProfileValues,
  toUpdateManyData,
};

export async function getStaffPatientHospitalProfile(
  actor: ActorContext, relationshipId: string, database: PatientHospitalProfileDatabase = getPrisma(),
): Promise<PatientHospitalProfileRecord> {
  const access = await resolveAppointmentAccessContext(actor, relationshipId, APPOINTMENT_READ_CAPABILITY, database);
  // ADR-0016: an audited network reader may read (never update) the Hospital-local profile.
  if (!access.scopes.directHospital && !access.scopes.networkRead) throw new ForbiddenError();
  const record = await database.patientHospitalRelationship.findUnique({ where: { id: relationshipId }, select: patientHospitalProfileSelect });
  if (!record) throw new NotFoundError();
  return record;
}

export async function updateStaffPatientHospitalProfile(
  actor: ActorContext, relationshipId: string, input: unknown, database: PatientHospitalProfileDatabase = getPrisma(),
): Promise<{ version: number }> {
  const parsed = staffPatientHospitalProfileUpdateSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("Patient profile data is invalid");
  try {
    // No replay: the version the person loaded decides; a concurrent change is a conflict they must see.
    return await runSerializableTransaction(database, async (tx) => {
      const access = await resolveAppointmentAccessContext(actor, relationshipId, APPOINTMENT_READ_CAPABILITY, tx);
      if (!access.scopes.directHospital) throw new ForbiddenError();
      const record = await tx.patientHospitalRelationship.findUnique({ where: { id: relationshipId }, select: patientHospitalProfileSelect });
      if (!record) throw new NotFoundError();
      const { expectedVersion, ...patch } = parsed.data;
      if ((record.hospitalProfile?.version ?? 0) !== expectedVersion) throw new ConflictError("Patient profile changed");
      if (record.hospitalProfile) {
        const updated = await tx.patientHospitalProfile.updateMany({ where: { patientHospitalRelationshipId: relationshipId, version: expectedVersion },
          data: { ...patch, version: { increment: 1 } } });
        if (updated.count !== 1) throw new ConflictError("Patient profile changed");
      } else {
        await tx.patientHospitalProfile.create({ data: { ...toProfileValues(record.patientProfile), ...patch, patientHospitalRelationshipId: relationshipId } });
      }
      await recordAuditEvent({ actorUserId: actor.userId, action: "patient.hospital_profile.updated", resourceType: "PatientHospitalRelationship", resourceId: relationshipId,
        metadata: { hospitalId: access.target.hospitalId, fromVersion: expectedVersion, toVersion: expectedVersion + 1 } }, tx);
      return { version: expectedVersion + 1 };
    }, 0);
  } catch (error: unknown) {
    if (error instanceof ConflictError || error instanceof ForbiddenError || error instanceof NotFoundError) throw error;
    if (isTransactionConflictError(error)) throw new ConflictError("Patient profile changed");
    throw toInfrastructureError("patient-hospital-profile.updateStaffPatientHospitalProfile", error, "Patient profile could not be updated");
  }
}
