import "server-only";

import { Prisma, Role, UserStatus, type PrismaClient } from "@prisma/client";

import { getSupabaseAdminClient } from "@/lib/auth/supabase-admin";
import { getPrisma } from "@/lib/db/prisma";
import { runSerializableTransaction } from "@/lib/db/serializable-transaction";
import { isTransientTransactionError } from "@/lib/db/transaction-error";
import {
  provisionPasswordAuthIdentity,
  type ProvisionPasswordAuthIdentityResult,
} from "@/modules/auth/services/password-auth-provisioning-service";
import { assertPasswordNotPersonal } from "@/modules/auth/domain/password-personal-info";
import { throwIfPasswordPolicyIssue } from "@/modules/auth/domain/password-policy";
import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import { assertIdentityHashKeysMatch } from "@/modules/identity/services/identity-hash-key-state";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { recordPersonNationalId } from "@/modules/identity/services/national-id-vault";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import type { LegalAcceptanceInput } from "@/modules/legal/schemas/legal-schemas";
import {
  assertAccountCreationLegalIsCurrent,
  recordAccountCreationLegal,
} from "@/modules/legal/services/account-creation-legal-service";
import {
  ApplicationError,
  ConflictError,
  InfrastructureError,
  ValidationError,
} from "@/shared/errors/application-error";

import {
  platformAdminBootstrapInputSchema,
  type PlatformAdminBootstrapInput,
} from "../schemas/platform-admin-bootstrap-schemas";
import { reportUnexpectedError, toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type PlatformAdminBootstrapDatabase = PrismaClient;

export type PlatformAdminBootstrapDependencies = {
  database?: PlatformAdminBootstrapDatabase;
  provisionIdentity?: (input: {
    userId: string;
    password: string;
  }) => Promise<ProvisionPasswordAuthIdentityResult>;
  deleteProviderIdentity?: (authSubject: string) => Promise<void>;
};

export type PlatformAdminBootstrapResult = {
  userId: string;
};

type BootstrapIdentity = {
  personId: string;
  userId: string;
  identityKeyHash: string;
};

export class PlatformAdminBootstrapReconciliationError extends InfrastructureError {
  readonly requiresReconciliation = true;

  constructor() {
    super("Platform admin bootstrap requires identity reconciliation");
    this.name = "PlatformAdminBootstrapReconciliationError";
  }
}

function getDatabase(
  dependencies: PlatformAdminBootstrapDependencies,
): PlatformAdminBootstrapDatabase {
  return dependencies.database ?? getPrisma();
}

function isKnownRequestError(error: unknown, code: string): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === code;
}

function normalizeDatabaseError(error: unknown, fallbackMessage: string): ApplicationError {
  if (error instanceof ApplicationError) {
    return error;
  }

  if (isKnownRequestError(error, "P2002")) {
    return new ConflictError("The requested platform admin identity already exists");
  }

  if (isTransientTransactionError(error)) {
    return new ConflictError("Platform admin bootstrap conflicted with another bootstrap");
  }

  return toInfrastructureError("platform-admin-bootstrap.platform-admin-bootstrap-service", error, fallbackMessage);
}

function requiresReconciliation(error: unknown): boolean {
  if (!(error instanceof Error) && (typeof error !== "object" || error === null)) {
    return false;
  }

  return "requiresReconciliation" in error && error.requiresReconciliation === true;
}

async function hasPlatformAdmin(database: PlatformAdminBootstrapDatabase): Promise<boolean> {
  try {
    const existingAdmin = await database.userRole.findFirst({
      where: { role: Role.ADMIN },
      select: { userId: true },
    });

    return existingAdmin !== null;
  } catch (error: unknown) {
    throw toInfrastructureError("platform-admin-bootstrap.hasPlatformAdmin", error, "Platform admin bootstrap could not verify existing admins");
  }
}

function throwExistingAdminConflict(): never {
  throw new ConflictError(
    "A Platform ADMIN already exists; first-admin bootstrap is no longer available",
  );
}

function createIdentityKeyHash(nationalId: string): string {
  try {
    return hashIdentityReference({
      namespace: THAI_NATIONAL_IDENTITY_NAMESPACE,
      value: nationalId,
    });
  } catch (error: unknown) {
    throw toInfrastructureError("platform-admin-bootstrap.createIdentityKeyHash", error, "Platform admin identity resolution is unavailable");
  }
}

async function createBootstrapIdentity(
  database: PlatformAdminBootstrapDatabase,
  input: {
    identityKeyHash: string;
    nationalId: string;
    givenName: string;
    familyName: string;
  },
): Promise<BootstrapIdentity> {
  try {
    const identity = await database.$transaction(async (transaction) => {
      await assertIdentityHashKeysMatch(transaction);
      const person = await transaction.person.create({
        data: {
          identityKeyHash: input.identityKeyHash,
          givenName: input.givenName,
          familyName: input.familyName,
        },
        select: { id: true },
      });
      // ADR-0037 NID-D6: the bootstrap identifier is a login identifier; only a 13-digit national ID is stored.
      await recordPersonNationalId(transaction, {
        personId: person.id,
        identityKeyHash: input.identityKeyHash,
        nationalId: input.nationalId,
      });

      const user = await transaction.user.create({
        data: {
          personId: person.id,
          status: UserStatus.PROVISIONED,
        },
        select: { id: true },
      });

      return {
        personId: person.id,
        userId: user.id,
      };
    });

    return { ...identity, identityKeyHash: input.identityKeyHash };
  } catch (error: unknown) {
    throw normalizeDatabaseError(error, "Platform admin identity could not be created");
  }
}

/**
 * The exact identity this bootstrap created, before any authority or dependent record was attached to it. Destructive
 * compensation is allowed only while this holds.
 */
function compensatableUserWhere(
  identity: BootstrapIdentity,
  expectedAuthSubject: string | null,
): Prisma.UserWhereInput {
  return {
    id: identity.userId,
    personId: identity.personId,
    person: { is: { identityKeyHash: identity.identityKeyHash, patientProfile: { is: null } } },
    authSubject: expectedAuthSubject,
    status: UserStatus.PROVISIONED,
    roles: { none: {} },
    memberships: { none: {} },
    osmHospitalRelationships: { none: {} },
    workforceActivations: { none: {} },
    patientActivations: { none: {} },
    accountSessions: { none: {} },
    legalAcceptances: { none: {} },
    auditEvents: { none: {} },
    hospitalOnboardingApplications: { none: {} },
    hospitalOnboardingReviews: { none: {} },
  };
}

/**
 * Waits for any transaction still holding this User, including a finalization whose client already gave up, so the
 * conditional write that follows sees its final state. The lock also blocks new rows that reference the User.
 */
async function lockBootstrapUser(transaction: Prisma.TransactionClient, userId: string): Promise<void> {
  await transaction.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
}

async function deleteBootstrapIdentity(
  database: PlatformAdminBootstrapDatabase,
  identity: BootstrapIdentity,
  expectedAuthSubject: string | null,
): Promise<void> {
  try {
    await database.$transaction(async (transaction) => {
      await lockBootstrapUser(transaction, identity.userId);
      const deletedUser = await transaction.user.deleteMany({
        where: compensatableUserWhere(identity, expectedAuthSubject),
      });

      if (deletedUser.count !== 1) {
        throw new Error("Bootstrap identity changed during compensation");
      }

      const deletedPerson = await transaction.person.deleteMany({
        where: {
          id: identity.personId,
          identityKeyHash: identity.identityKeyHash,
        },
      });

      if (deletedPerson.count !== 1) {
        throw new Error("Bootstrap person changed during compensation");
      }
    });
  } catch {
    throw new PlatformAdminBootstrapReconciliationError();
  }
}

async function deleteProviderIdentityByDefault(authSubject: string): Promise<void> {
  try {
    const { error } = await getSupabaseAdminClient().auth.admin.deleteUser(authSubject);

    if (error) {
      throw error;
    }
  } catch {
    throw new PlatformAdminBootstrapReconciliationError();
  }
}

/**
 * Durably takes the provider mapping off the still-compensatable User. Finalization requires that mapping, so once this
 * commits the bootstrap can no longer succeed and its provider identity has no local owner. The User row and its
 * `providerLoginAlias` stay behind, so an interrupted compensation remains recoverable.
 */
async function detachBootstrapAuthSubject(
  database: PlatformAdminBootstrapDatabase,
  identity: BootstrapIdentity,
  authSubject: string,
): Promise<boolean> {
  try {
    return await database.$transaction(async (transaction) => {
      await lockBootstrapUser(transaction, identity.userId);
      const detached = await transaction.user.updateMany({
        where: compensatableUserWhere(identity, authSubject),
        data: { authSubject: null },
      });
      return detached.count === 1;
    });
  } catch (error: unknown) {
    reportUnexpectedError("platform-admin-bootstrap.detachBootstrapAuthSubject", error);
    throw new PlatformAdminBootstrapReconciliationError();
  }
}

/** Returns false, with nothing deleted, when the local identity is not (or no longer) safe to compensate. */
async function compensateProviderAndIdentity(
  database: PlatformAdminBootstrapDatabase,
  identity: BootstrapIdentity,
  authSubject: string,
  dependencies: PlatformAdminBootstrapDependencies,
): Promise<boolean> {
  if (!(await detachBootstrapAuthSubject(database, identity, authSubject))) {
    return false;
  }

  const deleteProviderIdentity =
    dependencies.deleteProviderIdentity ?? deleteProviderIdentityByDefault;

  try {
    await deleteProviderIdentity(authSubject);
  } catch {
    throw new PlatformAdminBootstrapReconciliationError();
  }

  await deleteBootstrapIdentity(database, identity, null);
  return true;
}

/**
 * Whether this exact bootstrap committed. Finalization writes the ACTIVE status, the ADMIN role, the legal acceptance
 * and the audit event in one transaction, so all of them must be present; another administrator proves nothing.
 */
async function isPlatformAdminFinalized(
  database: PlatformAdminBootstrapDatabase,
  identity: BootstrapIdentity,
  authSubject: string,
  acceptLegal: LegalAcceptanceInput,
): Promise<boolean> {
  try {
    const user = await database.user.findUnique({
      where: { id: identity.userId },
      select: {
        personId: true,
        authSubject: true,
        status: true,
        person: { select: { identityKeyHash: true } },
        roles: { select: { role: true }, take: 2 },
        memberships: { select: { id: true }, take: 1 },
        legalAcceptances: {
          where: { ...acceptLegal, source: "ADMIN_BOOTSTRAP" },
          select: { id: true },
          take: 1,
        },
      },
    });

    if (
      !user ||
      user.personId !== identity.personId ||
      user.person.identityKeyHash !== identity.identityKeyHash ||
      user.authSubject !== authSubject ||
      user.status !== UserStatus.ACTIVE ||
      user.roles.length !== 1 ||
      user.roles[0]?.role !== Role.ADMIN ||
      user.memberships.length !== 0 ||
      user.legalAcceptances.length !== 1
    ) {
      return false;
    }

    const audit = await database.auditEvent.findFirst({
      where: {
        resourceType: "User",
        resourceId: identity.userId,
        action: "platform_admin.bootstrapped",
      },
      select: { id: true },
    });

    return audit !== null;
  } catch (error: unknown) {
    reportUnexpectedError("platform-admin-bootstrap.isPlatformAdminFinalized", error);
    throw new PlatformAdminBootstrapReconciliationError();
  }
}

/**
 * A failed finalization call does not prove a rollback: the commit may have succeeded with its acknowledgement lost.
 * Resolves when this bootstrap did commit, rethrows the original error after a confirmed cleanup, and otherwise fails
 * closed with everything left in place for reconciliation.
 */
async function resolveFailedFinalization(
  database: PlatformAdminBootstrapDatabase,
  identity: BootstrapIdentity,
  authSubject: string,
  acceptLegal: LegalAcceptanceInput,
  dependencies: PlatformAdminBootstrapDependencies,
  finalizationError: unknown,
): Promise<void> {
  if (await isPlatformAdminFinalized(database, identity, authSubject, acceptLegal)) {
    return;
  }

  if (await compensateProviderAndIdentity(database, identity, authSubject, dependencies)) {
    throw finalizationError;
  }

  // The commit may have landed between the check above and the row lock taken by the compensation.
  if (!(await isPlatformAdminFinalized(database, identity, authSubject, acceptLegal))) {
    throw new PlatformAdminBootstrapReconciliationError();
  }
}

async function verifyProvisionedMapping(
  database: PlatformAdminBootstrapDatabase,
  identity: BootstrapIdentity,
  authSubject: string,
): Promise<void> {
  let user: {
    personId: string;
    authSubject: string | null;
    status: UserStatus;
  } | null;

  try {
    user = await database.user.findUnique({
      where: { id: identity.userId },
      select: {
        personId: true,
        authSubject: true,
        status: true,
      },
    });
  } catch (error: unknown) {
    throw toInfrastructureError("platform-admin-bootstrap.verifyProvisionedMapping", error, "Platform admin authentication mapping could not be verified");
  }

  if (!user || user.personId !== identity.personId || user.authSubject !== authSubject) {
    throw new InfrastructureError("Platform admin authentication mapping is not ready");
  }

  if (user.status !== UserStatus.PROVISIONED) {
    throw new ConflictError("Platform admin identity changed before activation");
  }
}

async function finalizePlatformAdmin(
  database: PlatformAdminBootstrapDatabase,
  identity: BootstrapIdentity,
  authSubject: string,
  acceptLegal: LegalAcceptanceInput,
): Promise<void> {
  try {
    // No replay: a lost race means that another first ADMIN may exist, which is checked below.
    await runSerializableTransaction(
      database,
      async (transaction) => {
        const existingAdmin = await transaction.userRole.findFirst({
          where: { role: Role.ADMIN },
          select: { userId: true },
        });

        if (existingAdmin) {
          throwExistingAdminConflict();
        }

        const targetUser = await transaction.user.findUnique({
          where: { id: identity.userId },
          select: {
            personId: true,
            authSubject: true,
            status: true,
            roles: { select: { role: true } },
            memberships: { select: { id: true } },
          },
        });

        if (
          !targetUser ||
          targetUser.personId !== identity.personId ||
          targetUser.status !== UserStatus.PROVISIONED ||
          targetUser.authSubject !== authSubject
        ) {
          throw new ConflictError("Platform admin identity changed before activation");
        }

        if (targetUser.roles.length > 0 || targetUser.memberships.length > 0) {
          throw new ConflictError("Platform admin identity already has application authority");
        }

        const activatedUser = await transaction.user.updateMany({
          where: {
            id: identity.userId,
            personId: identity.personId,
            status: UserStatus.PROVISIONED,
            authSubject,
          },
          data: { status: UserStatus.ACTIVE },
        });

        if (activatedUser.count !== 1) {
          throw new ConflictError("Platform admin identity changed during activation");
        }

        await transaction.userRole.create({
          data: {
            userId: identity.userId,
            role: Role.ADMIN,
          },
        });

        // LG-1 §3: the operator's CLI acceptance commits with the ADMIN authority or not at all.
        await recordAccountCreationLegal(transaction, {
          userId: identity.userId,
          acceptLegal,
          consents: [],
          source: "ADMIN_BOOTSTRAP",
          channel: null,
        });

        await recordAuditEvent(
          {
            actorUserId: null,
            action: "platform_admin.bootstrapped",
            resourceType: "User",
            resourceId: identity.userId,
            metadata: {
              role: Role.ADMIN,
              source: "trusted_cli",
            },
          },
          transaction,
        );
      },
      0,
    );
  } catch (error: unknown) {
    if (isTransientTransactionError(error)) {
      if (await hasPlatformAdmin(database)) {
        throwExistingAdminConflict();
      }
    }

    throw normalizeDatabaseError(error, "Platform admin authority could not be finalized");
  }
}

export async function bootstrapPlatformAdmin(
  input: PlatformAdminBootstrapInput,
  dependencies: PlatformAdminBootstrapDependencies = {},
): Promise<PlatformAdminBootstrapResult> {
  const parsed = platformAdminBootstrapInputSchema.safeParse(input);

  if (!parsed.success) {
    throwIfPasswordPolicyIssue(parsed.error.issues, ["password"]);
    throw new ValidationError("Platform admin bootstrap data is invalid");
  }
  // ADR-0030: the first ADMIN is a new person; the only personal data known is the identifier typed here.
  assertPasswordNotPersonal(parsed.data.password, { nationalIds: [parsed.data.nationalId] });

  const database = getDatabase(dependencies);

  if (await hasPlatformAdmin(database)) {
    throwExistingAdminConflict();
  }

  await assertAccountCreationLegalIsCurrent(database, { acceptLegal: parsed.data.acceptLegal });

  const identityKeyHash = createIdentityKeyHash(parsed.data.nationalId);
  let existingPerson: { id: string } | null;

  try {
    existingPerson = await database.person.findUnique({
      where: { identityKeyHash },
      select: { id: true },
    });
  } catch (error: unknown) {
    throw toInfrastructureError("platform-admin-bootstrap.bootstrapPlatformAdmin", error, "Platform admin identity could not be resolved");
  }

  if (existingPerson) {
    throw new ConflictError(
      "This Thai National ID already maps to an existing DEMI identity; explicit reconciliation is required",
    );
  }

  const identity = await createBootstrapIdentity(database, {
    identityKeyHash,
    nationalId: parsed.data.nationalId,
    givenName: parsed.data.givenName,
    familyName: parsed.data.familyName,
  });

  const provisionIdentity = dependencies.provisionIdentity ?? provisionPasswordAuthIdentity;
  let provisionedIdentity: ProvisionPasswordAuthIdentityResult;

  try {
    provisionedIdentity = await provisionIdentity({
      userId: identity.userId,
      password: parsed.data.password,
    });
  } catch (error: unknown) {
    if (requiresReconciliation(error)) {
      throw error;
    }

    await deleteBootstrapIdentity(database, identity, null);
    throw normalizeDatabaseError(error, "Platform admin authentication could not be provisioned");
  }

  const authSubject = provisionedIdentity.authSubject.trim();

  if (provisionedIdentity.userId !== identity.userId || !authSubject) {
    if (provisionedIdentity.userId !== identity.userId) {
      throw new PlatformAdminBootstrapReconciliationError();
    }

    await deleteBootstrapIdentity(database, identity, null);
    throw new InfrastructureError("Platform admin authentication returned an invalid identity");
  }

  try {
    await verifyProvisionedMapping(database, identity, authSubject);
  } catch (error: unknown) {
    if (!(await compensateProviderAndIdentity(database, identity, authSubject, dependencies))) {
      throw new PlatformAdminBootstrapReconciliationError();
    }
    throw error;
  }

  try {
    await finalizePlatformAdmin(database, identity, authSubject, parsed.data.acceptLegal);
  } catch (error: unknown) {
    await resolveFailedFinalization(
      database,
      identity,
      authSubject,
      parsed.data.acceptLegal,
      dependencies,
      error,
    );
  }

  return { userId: identity.userId };
}
