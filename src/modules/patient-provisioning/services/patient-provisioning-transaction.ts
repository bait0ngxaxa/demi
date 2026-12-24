import "server-only";

import {
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  Prisma,
  Role,
  UserStatus,
  type PrismaClient,
} from "@prisma/client";

import type { ActorContext } from "@/modules/auth/types/actor-context";
import {
  lockCaregiverInvitationIdentityInTransaction,
  TAKEOVER_LOCK_UNIQUE_RACES,
  type CaregiverInvitationTakeoverTask,
} from "@/modules/account-security/services/caregiver-invitation-takeover-lock";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import {
  createIdentityStore,
  resolvePerson,
} from "@/modules/identity/services/identity-service";
import { PERSON_NATIONAL_ID_UNIQUE_RACES, recordPersonNationalId } from "@/modules/identity/services/national-id-vault";
import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import { userHasWorkforceAuthority } from "@/modules/identity/services/workforce-authority";
import {
  ConflictError,
  ForbiddenError,
  InfrastructureError,
} from "@/shared/errors/application-error";

import {
  assertPatientBulkProvisioningPolicy,
  PATIENT_PROVISIONING_CAPABILITY,
  patientProvisioningPolicyInternals,
} from "../policies/patient-provisioning-policy";
import type { ProvisionPatientInput } from "../schemas/patient-provisioning-schemas";
import type { UniqueConstraint } from "@/lib/db/transaction-error";

/**
 * Every step is find-or-create, so the next attempt reuses what another request committed for the same person. A
 * duplicate national identity is not here: the identity service answers it with a terminal conflict.
 */
export const PATIENT_PROVISIONING_UNIQUE_RACES: readonly UniqueConstraint[] = [
  ...PERSON_NATIONAL_ID_UNIQUE_RACES,
  ...TAKEOVER_LOCK_UNIQUE_RACES,
  { model: "User", fields: ["personId"] },
  { model: "UserRole", fields: ["userId", "role"] },
  { model: "PatientProfile", fields: ["personId"] },
  { model: "PatientHospitalRelationship", fields: ["patientProfileId", "hospitalId"] },
];
export type PatientTransactionDatabase = Prisma.TransactionClient | PrismaClient;
export type PatientProvisioningAuthorizationMode = "SINGLE" | "BULK";
export type PatientProvisioningOutcome = "CREATED" | "ALREADY_PROVISIONED";

export type PatientProvisioningResult = {
  outcome: PatientProvisioningOutcome;
  personId: string;
  userId: string;
  patientProfileId: string;
  relationshipId: string;
  hospitalId: string;
  accountStatus: UserStatus;
  reusedExistingUser: boolean;
  takeoverTask?: CaregiverInvitationTakeoverTask | null;
};

export type PatientProvisioningConflictKind =
  | "IDENTITY_CONFLICT"
  | "RELATIONSHIP_CONFLICT"
  | "RECONCILIATION_REQUIRED"
  /** Phase F: care with this Hospital ended; never reactivated here, only a platform ADMIN reopens it (reopenPatientHospitalRelationship, ADR-0032). */
  | "ENDED_RELATIONSHIP";

export class PatientProvisioningConflictError extends ConflictError {
  readonly kind: PatientProvisioningConflictKind;

  constructor(kind: PatientProvisioningConflictKind, message: string) {
    super(message);
    this.name = "PatientProvisioningConflictError";
    this.kind = kind;
  }
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(
    value,
  );
}

function assertReusableUser(user: {
  status: UserStatus;
  authSubject: string | null;
}): void {
  if (user.status === UserStatus.ACTIVE && user.authSubject && isUuid(user.authSubject)) {
    return;
  }

  if (user.status === UserStatus.PROVISIONED && !user.authSubject) {
    return;
  }

  throw new PatientProvisioningConflictError(
    "RECONCILIATION_REQUIRED",
    "The existing account requires reconciliation before patient provisioning",
  );
}

function assertActorPolicy(
  actor: ActorContext,
  targetHospitalId: string,
  authorizationMode: PatientProvisioningAuthorizationMode,
): void {
  if (authorizationMode !== "BULK") throw new ForbiddenError();

  assertPatientBulkProvisioningPolicy({
    actor,
    capability: PATIENT_PROVISIONING_CAPABILITY,
    targetHospitalId,
  });
}

export async function assertPatientProvisioningActorInDatabase(
  database: PatientTransactionDatabase,
  actorUserId: string,
  targetHospitalId: string,
  authorizationMode: PatientProvisioningAuthorizationMode,
): Promise<void> {
  const actor = await database.user.findUnique({
    where: { id: actorUserId },
    select: {
      status: true,
      roles: { select: { role: true } },
    },
  });

  if (!actor || actor.status !== UserStatus.ACTIVE) {
    throw new ForbiddenError();
  }

  const hospital = await database.hospital.findUnique({
    where: { id: targetHospitalId },
    select: { status: true },
  });

  if (!hospital || hospital.status !== HospitalStatus.ACTIVE) {
    throw new ForbiddenError();
  }

  const hasHospitalRole = actor.roles.some(({ role }) => role === Role.HOSPITAL);
  if (authorizationMode !== "BULK") throw new ForbiddenError();

  const directMembership = hasHospitalRole
    ? await database.hospitalMembership.findFirst({
        where: {
          userId: actorUserId,
          hospitalId: targetHospitalId,
          membershipType: MembershipType.OWNER,
          status: MembershipStatus.ACTIVE,
        },
        select: { membershipType: true, status: true },
      })
    : null;

  const hasDirectScope = Boolean(
    directMembership &&
      patientProvisioningPolicyInternals.isActiveDirectHospitalScope({
        membershipType: directMembership.membershipType,
        status: directMembership.status,
        hospitalStatus: hospital.status,
      }),
  );
  const authorized = hasDirectScope;

  if (!authorized) {
    throw new ForbiddenError();
  }
}

async function resolvePatientPerson(
  transaction: Prisma.TransactionClient,
  input: ProvisionPatientInput,
): Promise<{
  person: {
    id: string;
    givenName: string | null;
    familyName: string | null;
  };
  changed: boolean;
}> {
  const resolved = await resolvePerson(
    {
      identity: input.identity,
      givenName: input.givenName,
      familyName: input.familyName,
    },
    createIdentityStore(transaction),
  );

  const current = await transaction.person.findUnique({
    where: { id: resolved.id },
    select: { nameIsSelfAsserted: true },
  });
  if (!current) throw new InfrastructureError("The resolved Patient identity no longer exists");

  if (
    !current.nameIsSelfAsserted &&
    ((resolved.givenName && resolved.givenName !== input.givenName) ||
      (resolved.familyName && resolved.familyName !== input.familyName))
  ) {
    throw new PatientProvisioningConflictError(
      "IDENTITY_CONFLICT",
      "The existing Person has conflicting authoritative name data",
    );
  }

  // ADR-0037 NID-D6: the hospital-proofed national ID, for a new Person or a matched one that has no row yet.
  if (input.identity.namespace === THAI_NATIONAL_IDENTITY_NAMESPACE) {
    await recordPersonNationalId(transaction, {
      personId: resolved.id,
      identityKeyHash: resolved.identityKeyHash,
      nationalId: input.identity.value,
    });
  }

  const data: Prisma.PersonUpdateInput = {};

  if (current.nameIsSelfAsserted || !resolved.givenName) {
    data.givenName = input.givenName;
  }

  if (current.nameIsSelfAsserted || !resolved.familyName) {
    data.familyName = input.familyName;
  }
  if (current.nameIsSelfAsserted) data.nameIsSelfAsserted = false;

  if (Object.keys(data).length === 0) {
    return {
      person: {
        id: resolved.id,
        givenName: resolved.givenName,
        familyName: resolved.familyName,
      },
      changed: false,
    };
  }

  const updated = await transaction.person.update({
    where: { id: resolved.id },
    // E3: name corrections use Person.version; filling a missing name is also a name change.
    data: { ...data, version: { increment: 1 } },
    select: { id: true, givenName: true, familyName: true },
  });

  return { person: updated, changed: true };
}

export async function provisionPatientInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: ProvisionPatientInput,
  authorizationMode: PatientProvisioningAuthorizationMode,
): Promise<PatientProvisioningResult> {
  assertActorPolicy(actor, input.targetHospitalId, authorizationMode);
  await assertPatientProvisioningActorInDatabase(
    transaction,
    actor.userId,
    input.targetHospitalId,
    authorizationMode,
  );

  const personState = await resolvePatientPerson(transaction, input);
  let user = await transaction.user.findUnique({
    where: { personId: personState.person.id },
    select: { id: true, personId: true, status: true, authSubject: true },
  });
  const reusedExistingUser = user !== null;
  let changed = personState.changed;

  if (!user) {
    user = await transaction.user.create({
      data: {
        personId: personState.person.id,
        status: UserStatus.PROVISIONED,
      },
      select: { id: true, personId: true, status: true, authSubject: true },
    });
    changed = true;
  }

  assertReusableUser(user);

  // Adding PATIENT authority to an account still waiting for its first (workforce) activation would invalidate that
  // activation and let a different issuer's token claim the same global credential. Never add it silently.
  if (
    reusedExistingUser &&
    user.status === UserStatus.PROVISIONED &&
    (await userHasWorkforceAuthority(transaction, user.id))
  ) {
    throw new PatientProvisioningConflictError(
      "RECONCILIATION_REQUIRED",
      "บัญชีนี้มีสิทธิ์เจ้าหน้าที่โรงพยาบาลที่รอเปิดใช้งานอยู่แล้ว ต้องเปิดใช้งานบัญชีให้เสร็จหรือให้ผู้ดูแลระบบ DEMI ตรวจสอบก่อน จึงจะเพิ่มข้อมูลผู้ป่วยได้",
    );
  }

  const existingPatientRole = await transaction.userRole.findUnique({
    where: {
      userId_role: {
        userId: user.id,
        role: Role.PATIENT,
      },
    },
    select: { userId: true },
  });

  if (!existingPatientRole) {
    await transaction.userRole.create({
      data: { userId: user.id, role: Role.PATIENT },
    });
    changed = true;
  }

  let patientProfile = await transaction.patientProfile.findUnique({
    where: { personId: personState.person.id },
    select: { id: true },
  });

  if (!patientProfile) {
    patientProfile = await transaction.patientProfile.create({
      data: { personId: personState.person.id },
      select: { id: true },
    });
    changed = true;
  }

  let relationship = await transaction.patientHospitalRelationship.findUnique({
    where: {
      patientProfileId_hospitalId: {
        patientProfileId: patientProfile.id,
        hospitalId: input.targetHospitalId,
      },
    },
    select: { id: true, hospitalNumber: true, endedAt: true },
  });

  if (relationship) {
    if (relationship.endedAt !== null) {
      throw new PatientProvisioningConflictError(
        "ENDED_RELATIONSHIP",
        "The Patient's care relationship with this Hospital has ended",
      );
    }

    if (
      input.hospitalNumber &&
      relationship.hospitalNumber &&
      relationship.hospitalNumber !== input.hospitalNumber
    ) {
      throw new PatientProvisioningConflictError(
        "RELATIONSHIP_CONFLICT",
        "The existing Hospital relationship has a different HN",
      );
    }

    if (!relationship.hospitalNumber && input.hospitalNumber) {
      relationship = await transaction.patientHospitalRelationship.update({
        where: { id: relationship.id },
        data: { hospitalNumber: input.hospitalNumber },
        select: { id: true, hospitalNumber: true, endedAt: true },
      });
      changed = true;
    }
  } else {
    relationship = await transaction.patientHospitalRelationship.create({
      data: {
        patientProfileId: patientProfile.id,
        hospitalId: input.targetHospitalId,
        hospitalNumber: input.hospitalNumber,
      },
      select: { id: true, hospitalNumber: true, endedAt: true },
    });
    changed = true;
  }

  const takeoverTask = await lockCaregiverInvitationIdentityInTransaction(transaction, {
    userId: user.id,
    actorUserId: actor.userId,
    hospitalId: input.targetHospitalId,
    now: new Date(),
  });

  const outcome: PatientProvisioningOutcome = changed ? "CREATED" : "ALREADY_PROVISIONED";

  if (changed) {
    await recordAuditEvent(
      {
        actorUserId: actor.userId,
        action: "patient.provisioned",
        resourceType: "PatientProfile",
        resourceId: patientProfile.id,
        metadata: {
          outcome,
          hospitalId: input.targetHospitalId,
          relationshipId: relationship.id,
          accountStatus: takeoverTask ? UserStatus.SUSPENDED : user.status,
          role: Role.PATIENT,
        },
      },
      transaction,
    );
  }

  return {
    outcome,
    personId: personState.person.id,
    userId: user.id,
    patientProfileId: patientProfile.id,
    relationshipId: relationship.id,
    hospitalId: input.targetHospitalId,
    accountStatus: takeoverTask ? UserStatus.SUSPENDED : user.status,
    reusedExistingUser,
    takeoverTask,
  };
}

export const patientProvisioningTransactionInternals = {
  assertActorPolicy,
  assertReusableUser,
  resolvePatientPerson,
};
