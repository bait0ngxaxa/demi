import "server-only";

import { rateLimitPrincipalForIp } from "@/shared/http/trusted-client-ip";

import {
  HospitalOnboardingApplicationStatus,
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  Prisma,
  Role,
  UserStatus,
  type PrismaClient,
} from "@prisma/client";

import { getSupabaseAdminClient } from "@/lib/auth/supabase-admin";
import { runSerializableTransaction } from "@/lib/db/serializable-transaction";
import { assertWorkforceRelationshipsCompatible } from "@/modules/identity/services/workforce-relationship-compatibility";
import { z } from "zod";

import { getPrisma } from "@/lib/db/prisma";
import { pageNumberSchema, resolvePagePosition, type PageNumberPosition } from "@/shared/pagination/page-number";
import {
  provisionPasswordAuthIdentity,
  PasswordAuthProvisioningReconciliationError,
  type ProvisionPasswordAuthIdentityResult,
} from "@/modules/auth/services/password-auth-provisioning-service";
import { assertIdentityHashKeysMatch } from "@/modules/identity/services/identity-hash-key-state";
import { hashIdentityReference } from "@/modules/identity/services/identity-service";
import { recordPersonNationalId } from "@/modules/identity/services/national-id-vault";
import { throwIfPasswordPolicyIssue } from "@/modules/auth/domain/password-policy";
import { assertPasswordNotPersonal } from "@/modules/auth/domain/password-personal-info";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { assertRequiredActorSessionInTransaction } from "@/modules/auth/services/verified-account-session";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import {
  assertAccountCreationLegalIsCurrent,
  recordAccountCreationLegal,
} from "@/modules/legal/services/account-creation-legal-service";
import {
  ApplicationError,
  ConflictError,
  ForbiddenError,
  InfrastructureError,
  NotFoundError,
  ValidationError,
} from "@/shared/errors/application-error";

import {
  hospitalOnboardingApplicationIdSchema,
  hospitalOnboardingRejectionSchema,
  hospitalOnboardingSubmissionSchema,
  type HospitalOnboardingSubmissionInput,
} from "../schemas/hospital-onboarding-schemas";

import {
  createPublicSelfRegistrationRateLimiter,
  type PublicSelfRegistrationRateLimiter,
} from "@/modules/self-registration/services/public-self-registration-rate-limit";

import { publicOnboardableHospitalWhere } from "./onboarding-hospital-service";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type HospitalOnboardingDatabase = PrismaClient;

export type HospitalOnboardingDependencies = {
  database?: HospitalOnboardingDatabase;
  provisionIdentity?: (
    input: Pick<HospitalOnboardingSubmissionInput, "password"> & { userId: string },
  ) => Promise<ProvisionPasswordAuthIdentityResult>;
  deleteProviderIdentity?: (authSubject: string) => Promise<void>;
  rateLimiter?: PublicSelfRegistrationRateLimiter;
  now?: () => Date;
};

/** The public submission refused the client for now; the applicant waits and tries again. */
export class HospitalOnboardingSubmissionRateLimitedError extends Error {
  constructor() {
    super("Hospital onboarding submission is rate limited");
    this.name = "HospitalOnboardingSubmissionRateLimitedError";
  }
}

export type HospitalOnboardingSubmissionResult = {
  applicationId: string;
  applicantUserId: string;
};

export type HospitalOnboardingApplicationSummary = {
  id: string;
  status: HospitalOnboardingApplicationStatus;
  createdAt: Date;
  reviewedAt: Date | null;
  hospitalCode: string;
  hospitalName: string;
  applicantGivenName: string | null;
  applicantFamilyName: string | null;
};

const applicationSummarySelect = {
  id: true,
  status: true,
  createdAt: true,
  reviewedAt: true,
  hospital: {
    select: {
      hospitalCode: true,
      name: true,
    },
  },
  applicantUser: {
    select: {
      person: {
        select: {
          givenName: true,
          familyName: true,
        },
      },
    },
  },
} satisfies Prisma.HospitalOnboardingApplicationSelect;

const applicationDetailSelect = {
  ...applicationSummarySelect,
  rejectionReason: true,
  reviewedByUser: {
    select: {
      person: {
        select: {
          givenName: true,
          familyName: true,
        },
      },
    },
  },
} satisfies Prisma.HospitalOnboardingApplicationSelect;

function getDatabase(dependencies: HospitalOnboardingDependencies): HospitalOnboardingDatabase {
  return dependencies.database ?? getPrisma();
}

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function normalizeDatabaseError(error: unknown, fallbackMessage: string): ApplicationError {
  if (error instanceof ApplicationError) {
    return error;
  }

  if (isUniqueViolation(error)) {
    return new ConflictError("The requested onboarding state already exists");
  }

  return toInfrastructureError("hospital-onboarding.hospital-onboarding-service", error, fallbackMessage);
}

async function createApplicantIdentity(
  database: HospitalOnboardingDatabase,
  input: {
    identityKeyHash: string;
    nationalId: string;
    givenName: string;
    familyName: string;
  },
): Promise<{ personId: string; userId: string }> {
  try {
    return await database.$transaction(async (transaction) => {
      await assertIdentityHashKeysMatch(transaction);
      const person = await transaction.person.create({
        data: {
          identityKeyHash: input.identityKeyHash,
          givenName: input.givenName,
          familyName: input.familyName,
        },
        select: { id: true },
      });
      // ADR-0037 NID-D6; removed with the Person if the onboarding is compensated.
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

      return { personId: person.id, userId: user.id };
    });
  } catch (error: unknown) {
    throw normalizeDatabaseError(error, "Applicant identity could not be created");
  }
}

async function deleteApplicantIdentity(
  database: HospitalOnboardingDatabase,
  identity: { personId: string; userId: string },
  expectedAuthSubject: string | null,
): Promise<void> {
  try {
    await database.$transaction(async (transaction) => {
      const deletedUser = await transaction.user.deleteMany({
        where: expectedAuthSubject
          ? { id: identity.userId, authSubject: expectedAuthSubject }
          : { id: identity.userId, authSubject: null, status: UserStatus.PROVISIONED },
      });

      if (deletedUser.count !== 1) {
        throw new Error("Applicant identity changed during compensation");
      }

      const deletedPerson = await transaction.person.deleteMany({ where: { id: identity.personId } });

      if (deletedPerson.count !== 1) {
        throw new Error("Applicant person changed during compensation");
      }
    });
  } catch (error: unknown) {
    throw toInfrastructureError("hospital-onboarding.deleteApplicantIdentity", error, "Hospital onboarding requires identity reconciliation");
  }
}

async function deleteProviderIdentityByDefault(authSubject: string): Promise<void> {
  try {
    const { error } = await getSupabaseAdminClient().auth.admin.deleteUser(authSubject);

    if (error) {
      throw error;
    }
  } catch (error: unknown) {
    throw toInfrastructureError("hospital-onboarding.deleteProviderIdentityByDefault", error, "Hospital onboarding requires provider reconciliation");
  }
}

async function compensateProvisionedApplicant(
  database: HospitalOnboardingDatabase,
  identity: { personId: string; userId: string },
  authSubject: string,
  dependencies: HospitalOnboardingDependencies,
): Promise<void> {
  const deleteProviderIdentity =
    dependencies.deleteProviderIdentity ?? deleteProviderIdentityByDefault;

  try {
    await deleteProviderIdentity(authSubject);
  } catch (error: unknown) {
    throw toInfrastructureError("hospital-onboarding.compensateProvisionedApplicant", error, "Hospital onboarding requires provider reconciliation");
  }

  await deleteApplicantIdentity(database, identity, authSubject);
}

async function assertPlatformAdmin(
  transaction: Prisma.TransactionClient,
  reviewerUserId: string,
): Promise<void> {
  const reviewer = await transaction.user.findUnique({
    where: { id: reviewerUserId },
    select: {
      status: true,
      roles: { select: { role: true } },
    },
  });

  if (reviewer?.status !== UserStatus.ACTIVE || !reviewer.roles.some(({ role }) => role === Role.ADMIN)) {
    throw new ForbiddenError();
  }
}

async function throwDecisionConflict(
  transaction: Prisma.TransactionClient,
  applicationId: string,
): Promise<never> {
  const current = await transaction.hospitalOnboardingApplication.findUnique({
    where: { id: applicationId },
    select: { status: true },
  });

  if (!current) {
    throw new NotFoundError("Hospital onboarding application was not found");
  }

  throw new ConflictError("Hospital onboarding application has already been decided");
}

/**
 * Public and unauthenticated, and each valid submission provisions an auth identity, so every attempt (invalid input
 * included) counts per client IP and overall before parsing or any read; an unknown IP fails closed.
 */
async function consumeSubmissionLimits(
  client: { ipAddress: string },
  dependencies: HospitalOnboardingDependencies,
): Promise<void> {
  if (!client.ipAddress || client.ipAddress.length > 64) {
    throw new InfrastructureError("Hospital onboarding client address is unavailable");
  }
  const limiter = dependencies.rateLimiter ?? createPublicSelfRegistrationRateLimiter();
  const now = dependencies.now?.() ?? new Date();
  if (!await limiter.consume("ONBOARD_IP", rateLimitPrincipalForIp(client.ipAddress), now)) {
    throw new HospitalOnboardingSubmissionRateLimitedError();
  }
  if (!await limiter.consume("ONBOARD_GLOBAL", "GLOBAL", now)) {
    throw new HospitalOnboardingSubmissionRateLimitedError();
  }
}

export async function submitHospitalOnboarding(
  input: HospitalOnboardingSubmissionInput,
  client: { ipAddress: string },
  dependencies: HospitalOnboardingDependencies = {},
): Promise<HospitalOnboardingSubmissionResult> {
  await consumeSubmissionLimits(client, dependencies);

  const parsed = hospitalOnboardingSubmissionSchema.safeParse(input);

  if (!parsed.success) {
    throwIfPasswordPolicyIssue(parsed.error.issues, ["password"]);
    throw new ValidationError("Hospital onboarding data is invalid");
  }
  // ADR-0030: a new applicant; the only personal data known is the National ID typed in this request.
  assertPasswordNotPersonal(parsed.data.password, { nationalIds: [parsed.data.nationalId] });

  const database = getDatabase(dependencies);
  const hospitalCode = parsed.data.hospitalCode;
  let hospital: { id: string; status: HospitalStatus } | null;
  let existingApplication: { id: string } | null;
  let existingPerson: { id: string } | null;

  try {
    hospital = await database.hospital.findFirst({
      where: { hospitalCode, ...publicOnboardableHospitalWhere },
      select: { id: true, status: true },
    });

    existingApplication = hospital
      ? await database.hospitalOnboardingApplication.findFirst({
          where: { hospitalId: hospital.id },
          select: { id: true },
        })
      : null;

    const identityKeyHash = hashIdentityReference({
      namespace: "thai-national-id",
      value: parsed.data.nationalId,
    });
    existingPerson = await database.person.findUnique({
      where: { identityKeyHash },
      select: { id: true },
    });
  } catch (error: unknown) {
    throw normalizeDatabaseError(error, "Hospital onboarding could not be checked");
  }

  if (!hospital || hospital.status !== HospitalStatus.PENDING_VERIFICATION) {
    throw new ConflictError("The selected hospital is not available for onboarding");
  }

  if (existingApplication) {
    throw new ConflictError("The selected hospital already has an onboarding decision");
  }

  if (existingPerson) {
    throw new ConflictError("This identity must use the existing account path");
  }

  const legal = {
    acceptLegal: parsed.data.acceptLegal,
    consents: [],
    source: "HOSPITAL_ONBOARDING",
    channel: parsed.data.channel,
  } as const;
  await assertAccountCreationLegalIsCurrent(database, legal);

  const identity = await createApplicantIdentity(database, {
    identityKeyHash: hashIdentityReference({
      namespace: "thai-national-id",
      value: parsed.data.nationalId,
    }),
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
    if (error instanceof PasswordAuthProvisioningReconciliationError) {
      throw error;
    }

    try {
      await deleteApplicantIdentity(database, identity, null);
    } catch (compensationError: unknown) {
      throw compensationError;
    }

    throw normalizeDatabaseError(error, "Applicant authentication could not be provisioned");
  }

  if (provisionedIdentity.userId !== identity.userId || !provisionedIdentity.authSubject.trim()) {
    if (!provisionedIdentity.authSubject.trim()) {
      await deleteApplicantIdentity(database, identity, null);
      throw new InfrastructureError("Applicant authentication returned an invalid identity");
    }

    try {
      await compensateProvisionedApplicant(
        database,
        identity,
        provisionedIdentity.authSubject,
        dependencies,
      );
    } catch (error: unknown) {
      throw error;
    }

    throw new InfrastructureError("Applicant authentication returned an invalid identity");
  }

  let persistedUser: { authSubject: string | null; status: UserStatus } | null;

  try {
    persistedUser = await database.user.findUnique({
      where: { id: identity.userId },
      select: { authSubject: true, status: true },
    });
  } catch (error: unknown) {
    await compensateProvisionedApplicant(
      database,
      identity,
      provisionedIdentity.authSubject,
      dependencies,
    );
    throw toInfrastructureError("hospital-onboarding.submitHospitalOnboarding", error, "Applicant authentication mapping could not be verified");
  }

  if (
    !persistedUser ||
    persistedUser.authSubject !== provisionedIdentity.authSubject ||
    persistedUser.status !== UserStatus.PROVISIONED
  ) {
    await compensateProvisionedApplicant(
      database,
      identity,
      provisionedIdentity.authSubject,
      dependencies,
    );
    throw new InfrastructureError("Applicant authentication mapping is not ready");
  }

  try {
    // Serializable with the status re-read: a concurrent ADMIN retire (N1-D2/D3) or ADMIN OWNER invitation (ADR-0024)
    // and this submit cannot both commit.
    // No replay: any failure compensates the provider identity that was provisioned for this submission.
    const application = await runSerializableTransaction(database, async (transaction) => {
      const current = await transaction.hospital.findFirst({
        where: { id: hospital.id, ...publicOnboardableHospitalWhere },
        select: { status: true },
      });

      if (current?.status !== HospitalStatus.PENDING_VERIFICATION) {
        throw new ConflictError("The selected hospital is not available for onboarding");
      }

      const created = await transaction.hospitalOnboardingApplication.create({
        data: {
          hospitalId: hospital.id,
          applicantUserId: identity.userId,
          status: HospitalOnboardingApplicationStatus.PENDING,
        },
        select: { id: true },
      });

      // LG-1 §3: the applicant's acceptance commits with the application or not at all.
      await recordAccountCreationLegal(transaction, { userId: identity.userId, ...legal, consents: [] });

      await recordAuditEvent(
        {
          actorUserId: null,
          action: "hospital_onboarding.submitted",
          resourceType: "HospitalOnboardingApplication",
          resourceId: created.id,
          metadata: {
            hospitalCode,
            status: HospitalOnboardingApplicationStatus.PENDING,
          },
        },
        transaction,
      );

      return created;
    }, 0);

    return {
      applicationId: application.id,
      applicantUserId: identity.userId,
    };
  } catch (error: unknown) {
    const normalizedError = normalizeDatabaseError(
      error,
      "Hospital onboarding application could not be created",
    );

    await compensateProvisionedApplicant(
      database,
      identity,
      provisionedIdentity.authSubject,
      dependencies,
    );

    throw normalizedError;
  }
}

/** Pending applications shown per page of the ADMIN review queue. */
export const PENDING_HOSPITAL_ONBOARDING_PAGE_SIZE = 25;

const pendingApplicationPageSchema = z.object({ page: pageNumberSchema }).strict();

export type PendingHospitalOnboardingApplicationPage = PageNumberPosition & {
  items: HospitalOnboardingApplicationSummary[];
  /** Pending applications across all pages. */
  total: number;
};

/** One counted page of the pending review queue, oldest first. The page authorizes the platform ADMIN. */
export async function listPendingHospitalOnboardingApplications(
  input: unknown = {},
  database: HospitalOnboardingDatabase = getPrisma(),
): Promise<PendingHospitalOnboardingApplicationPage> {
  const parsed = pendingApplicationPageSchema.safeParse(input);
  if (!parsed.success) {
    throw new ValidationError("Hospital onboarding application page is invalid");
  }

  try {
    const where = { status: HospitalOnboardingApplicationStatus.PENDING };
    const total = await database.hospitalOnboardingApplication.count({ where });
    const { skip, ...position } = resolvePagePosition(parsed.data.page, total, PENDING_HOSPITAL_ONBOARDING_PAGE_SIZE);
    const applications = total === 0 ? [] : await database.hospitalOnboardingApplication.findMany({
      where,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      skip,
      take: PENDING_HOSPITAL_ONBOARDING_PAGE_SIZE,
      select: applicationSummarySelect,
    });

    return { ...position, total, items: applications.map((application) => ({
      id: application.id,
      status: application.status,
      createdAt: application.createdAt,
      reviewedAt: application.reviewedAt,
      hospitalCode: application.hospital.hospitalCode,
      hospitalName: application.hospital.name,
      applicantGivenName: application.applicantUser.person.givenName,
      applicantFamilyName: application.applicantUser.person.familyName,
    })) };
  } catch (error: unknown) {
    throw toInfrastructureError("hospital-onboarding.listPendingHospitalOnboardingApplications", error, "Hospital onboarding applications could not be loaded");
  }
}

export async function getHospitalOnboardingApplication(
  applicationId: string,
  database: HospitalOnboardingDatabase = getPrisma(),
): Promise<HospitalOnboardingApplicationSummary & { rejectionReason: string | null; reviewerName: string | null }> {
  const parsedId = hospitalOnboardingApplicationIdSchema.safeParse(applicationId);

  if (!parsedId.success) {
    throw new NotFoundError("Hospital onboarding application was not found");
  }

  try {
    const application = await database.hospitalOnboardingApplication.findUnique({
      where: { id: parsedId.data },
      select: applicationDetailSelect,
    });

    if (!application) {
      throw new NotFoundError("Hospital onboarding application was not found");
    }

    const reviewerPerson = application.reviewedByUser?.person;

    return {
      id: application.id,
      status: application.status,
      createdAt: application.createdAt,
      reviewedAt: application.reviewedAt,
      hospitalCode: application.hospital.hospitalCode,
      hospitalName: application.hospital.name,
      applicantGivenName: application.applicantUser.person.givenName,
      applicantFamilyName: application.applicantUser.person.familyName,
      rejectionReason: application.rejectionReason,
      reviewerName: reviewerPerson
        ? [reviewerPerson.givenName, reviewerPerson.familyName].filter(Boolean).join(" ")
        : null,
    };
  } catch (error: unknown) {
    if (error instanceof NotFoundError) {
      throw error;
    }

    throw toInfrastructureError("hospital-onboarding.getHospitalOnboardingApplication", error, "Hospital onboarding application could not be loaded");
  }
}

export async function approveHospitalOnboarding(
  actor: ActorContext,
  input: { applicationId: string },
  dependencies: HospitalOnboardingDependencies = {},
): Promise<{ applicationId: string }> {
  const parsedApplicationId = hospitalOnboardingApplicationIdSchema.safeParse(input.applicationId);

  if (!parsedApplicationId.success) {
    throw new ValidationError("Hospital onboarding review data is invalid");
  }

  const database = getDatabase(dependencies);
  const now = dependencies.now ?? (() => new Date());

  try {
    const result = await runSerializableTransaction(database, async (transaction) => {
      await assertRequiredActorSessionInTransaction(transaction, actor);
      await assertPlatformAdmin(transaction, actor.userId);

      const application = await transaction.hospitalOnboardingApplication.findUnique({
        where: { id: parsedApplicationId.data },
        select: {
          id: true,
          status: true,
          hospital: { select: { id: true, hospitalCode: true, status: true } },
          applicantUser: { select: { id: true, status: true, authSubject: true } },
        },
      });

      if (!application) {
        throw new NotFoundError("Hospital onboarding application was not found");
      }

      if (application.status !== HospitalOnboardingApplicationStatus.PENDING) {
        throw new ConflictError("Hospital onboarding application has already been decided");
      }

      await assertWorkforceRelationshipsCompatible(transaction, application.applicantUser.id, "HOSPITAL");

      const claimed = await transaction.hospitalOnboardingApplication.updateMany({
        where: {
          id: parsedApplicationId.data,
          status: HospitalOnboardingApplicationStatus.PENDING,
        },
        data: {
          status: HospitalOnboardingApplicationStatus.APPROVED,
          reviewedAt: now(),
          reviewedByUserId: actor.userId,
        },
      });

      if (claimed.count !== 1) {
        return throwDecisionConflict(transaction, parsedApplicationId.data);
      }

      if (application.hospital.status !== HospitalStatus.PENDING_VERIFICATION) {
        throw new ConflictError("Hospital is not in an approvable state");
      }

      // ADR-0018: only an onboardable Parent; a Parent-created Child never takes the public path. ADR-0024: never while
      // platform ADMIN has an open OWNER invitation for this Hospital.
      const onboardable = await transaction.hospital.findFirst({
        where: { id: application.hospital.id, ...publicOnboardableHospitalWhere },
        select: { id: true },
      });

      if (!onboardable) {
        throw new ConflictError("Hospital is not in an approvable state");
      }

      if (
        !application.applicantUser.authSubject?.trim() ||
        application.applicantUser.status !== UserStatus.PROVISIONED
      ) {
        throw new ConflictError("Applicant account is not ready for activation");
      }

      const existingMembership = await transaction.hospitalMembership.findFirst({ where: { userId: application.applicantUser.id,
            hospitalId: application.hospital.id, status: { not: "ENDED" } },
        select: { id: true },
      });

      if (existingMembership) {
        throw new ConflictError("Applicant already has a relationship with this hospital");
      }

      const existingOwner = await transaction.hospitalMembership.findFirst({
        where: {
          hospitalId: application.hospital.id,
          membershipType: MembershipType.OWNER,
          status: MembershipStatus.ACTIVE,
        },
        select: { id: true },
      });

      if (existingOwner) {
        throw new ConflictError("Hospital ownership is already assigned");
      }

      const activatedHospital = await transaction.hospital.updateMany({
        where: {
          id: application.hospital.id,
          status: HospitalStatus.PENDING_VERIFICATION,
        },
        data: { status: HospitalStatus.ACTIVE },
      });

      if (activatedHospital.count !== 1) {
        throw new ConflictError("Hospital changed state during approval");
      }

      const activatedUser = await transaction.user.updateMany({
        where: {
          id: application.applicantUser.id,
          authSubject: { not: null },
          status: UserStatus.PROVISIONED,
        },
        data: { status: UserStatus.ACTIVE },
      });

      if (activatedUser.count !== 1) {
        throw new ConflictError("Applicant account changed state during approval");
      }

      await transaction.userRole.upsert({
        where: {
          userId_role: {
            userId: application.applicantUser.id,
            role: Role.HOSPITAL,
          },
        },
        update: {},
        create: {
          userId: application.applicantUser.id,
          role: Role.HOSPITAL,
        },
      });

      await transaction.hospitalMembership.create({
        data: {
          userId: application.applicantUser.id,
          hospitalId: application.hospital.id,
          membershipType: MembershipType.OWNER,
          status: MembershipStatus.ACTIVE,
        },
      });

      await recordAuditEvent(
        {
          actorUserId: actor.userId,
          action: "hospital_onboarding.approved",
          resourceType: "HospitalOnboardingApplication",
          resourceId: application.id,
          metadata: {
            hospitalCode: application.hospital.hospitalCode,
            status: HospitalOnboardingApplicationStatus.APPROVED,
          },
        },
        transaction,
      );

      return { applicationId: application.id };
    });

    return result;
  } catch (error: unknown) {
    throw normalizeDatabaseError(error, "Hospital onboarding approval could not be completed");
  }
}

export async function rejectHospitalOnboarding(
  actor: ActorContext,
  input: { applicationId: string; rejectionReason?: string },
  dependencies: HospitalOnboardingDependencies = {},
): Promise<{ applicationId: string }> {
  const parsedApplicationId = hospitalOnboardingApplicationIdSchema.safeParse(input.applicationId);
  const parsedReason = hospitalOnboardingRejectionSchema.safeParse(input.rejectionReason);

  if (!parsedApplicationId.success || !parsedReason.success) {
    throw new ValidationError("Hospital onboarding review data is invalid");
  }

  const database = getDatabase(dependencies);
  const now = dependencies.now ?? (() => new Date());

  try {
    return await database.$transaction(async (transaction) => {
      await assertRequiredActorSessionInTransaction(transaction, actor);
      await assertPlatformAdmin(transaction, actor.userId);

      const application = await transaction.hospitalOnboardingApplication.findUnique({
        where: { id: parsedApplicationId.data },
        select: { id: true, status: true },
      });

      if (!application) {
        throw new NotFoundError("Hospital onboarding application was not found");
      }

      if (application.status !== HospitalOnboardingApplicationStatus.PENDING) {
        throw new ConflictError("Hospital onboarding application has already been decided");
      }

      const claimed = await transaction.hospitalOnboardingApplication.updateMany({
        where: {
          id: parsedApplicationId.data,
          status: HospitalOnboardingApplicationStatus.PENDING,
        },
        data: {
          status: HospitalOnboardingApplicationStatus.REJECTED,
          reviewedAt: now(),
          reviewedByUserId: actor.userId,
          rejectionReason: parsedReason.data ?? null,
        },
      });

      if (claimed.count !== 1) {
        return throwDecisionConflict(transaction, parsedApplicationId.data);
      }

      await recordAuditEvent(
        {
          actorUserId: actor.userId,
          action: "hospital_onboarding.rejected",
          resourceType: "HospitalOnboardingApplication",
          resourceId: application.id,
          metadata: {
            status: HospitalOnboardingApplicationStatus.REJECTED,
          },
        },
        transaction,
      );

      return { applicationId: application.id };
    });
  } catch (error: unknown) {
    throw normalizeDatabaseError(error, "Hospital onboarding rejection could not be completed");
  }
}
