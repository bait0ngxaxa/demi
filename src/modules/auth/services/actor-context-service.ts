import "server-only";

import { Prisma, UserStatus, type Role, type PrismaClient } from "@prisma/client";
import { isAuthError, isAuthSessionMissingError } from "@supabase/supabase-js";

import { createActorProvider } from "./actor-provider";
import type { AccountSessionHash } from "./account-session-identity";
import { getPrisma } from "@/lib/db/prisma";
import { InfrastructureError, UnauthenticatedError } from "@/shared/errors/application-error";
import {
  settledPasswordChangeWhere,
  unreconciledAccountRecoveryWhere,
  unreconciledLinePasswordRecoveryWhere,
  unreconciledWorkforceResetWhere,
} from "./credential-recovery-state";

import type {
  ActorContext,
  ActorHospitalMembership,
  ActorOsmHospitalRelationship,
} from "../types/actor-context";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

export type ActorUserRecord = {
  id: string;
  personId: string;
  status: UserStatus;
  roles: readonly Role[];
  hospitalMemberships: readonly ActorHospitalMembership[];
  osmHospitalRelationships: readonly ActorOsmHospitalRelationship[];
};

export type ActorContextStore = {
  findUserByAuthSubject(authSubject: string): Promise<ActorUserRecord | null>;
};

export type ActorContextUserIdStore = {
  findUserById(userId: string): Promise<ActorUserRecord | null>;
};

type ActorContextDatabase = PrismaClient | Prisma.TransactionClient;

export type ActorAuthenticationProvider = {
  getUser(): Promise<{
    /**
     * Required for an authorized result: the account session decision bound to this exact getUser response
     * (ADR-0040). A response without it cannot authorize and fails closed.
     */
    authorizeSession?: (actor: ActorContext) => Promise<"ALLOWED" | "REVOKED" | "CONFLICT">;
    /** Explicit sign-out only: the digest of the bearer this response verified (ADR-0040). */
    verifiedSessionHash?: () => AccountSessionHash;
    data: { user: { id: string } | null };
    error: unknown;
  }>;
};

export type ActorSubjectAccess =
  | { status: "AUTHORIZED"; actor: ActorContext }
  | { status: "UNMAPPED" }
  | { status: "ACCOUNT_NOT_ACTIVE"; accountStatus: UserStatus };

export type CurrentActorAccess =
  | { status: "UNAUTHENTICATED" }
  | { status: "AUTHORIZED"; actor: ActorContext }
  | {
      status: "APPLICATION_ACCESS_DENIED";
      reason: "UNMAPPED" | "ACCOUNT_NOT_ACTIVE" | "SUBJECT_MISMATCH";
    };

const unauthenticatedAuthErrorCodes = new Set([
  "bad_jwt",
  "invalid_jwt",
  "no_authorization",
  "refresh_token_already_used",
  "refresh_token_not_found",
  "session_expired",
  "session_not_found",
  "user_not_found",
]);

export function isUnauthenticatedAuthError(error: unknown): boolean {
  if (isAuthSessionMissingError(error)) {
    return true;
  }

  if (!isAuthError(error) || typeof error.code !== "string") {
    return false;
  }

  return unauthenticatedAuthErrorCodes.has(error.code);
}

const actorContextUserSelect = {
  id: true,
  personId: true,
  status: true,
  roles: {
    select: { role: true },
  },
  memberships: {
    select: {
      hospitalId: true,
      membershipType: true,
      profession: true,
      status: true,
      reportExportGrantedAt: true,
      hospital: {
        select: { status: true },
      },
    },
  },
  osmHospitalRelationships: {
    select: {
      hospitalId: true,
      status: true,
      hospital: {
        select: { status: true },
      },
    },
  },
} satisfies Prisma.UserSelect;

type ActorContextUserProjection = Prisma.UserGetPayload<{
  select: typeof actorContextUserSelect;
}>;

function toActorUserRecord(user: ActorContextUserProjection): ActorUserRecord {
  return {
    id: user.id,
    personId: user.personId,
    status: user.status,
    roles: user.roles.map(({ role }) => role),
    hospitalMemberships: user.memberships.map((membership) => ({
      hospitalId: membership.hospitalId,
      membershipType: membership.membershipType,
      profession: membership.profession,
      status: membership.status,
      hospitalStatus: membership.hospital.status,
      reportExportGranted: membership.reportExportGrantedAt !== null,
    })),
    osmHospitalRelationships: user.osmHospitalRelationships.map((relationship) => ({
      hospitalId: relationship.hospitalId,
      status: relationship.status,
      hospitalStatus: relationship.hospital.status,
    })),
  };
}

async function readActorUser(
  where: Prisma.UserWhereUniqueInput,
  database?: ActorContextDatabase,
): Promise<ActorUserRecord | null> {
  try {
    const user = await (database ?? getPrisma()).user.findUnique({
      where: {
        ...where,
        // A legacy global RESET may already have changed the provider password. Token revocation
        // alone cannot make that identity safe; quarantine application access pending reconciliation.
        workforceActivations: { none: unreconciledWorkforceResetWhere },
        accountRecoveries: { none: unreconciledAccountRecoveryWhere },
        linePasswordRecoveryCapabilities: { none: unreconciledLinePasswordRecoveryWhere },
        // An unsettled password change may already have replaced the credential while old sessions survive.
        AND: settledPasswordChangeWhere(new Date()),
      },
      select: actorContextUserSelect,
    });
    return user ? toActorUserRecord(user) : null;
  } catch (error: unknown) {
    throw toInfrastructureError("auth.readActorUser", error, "Actor context could not be loaded");
  }
}

export function createActorContextStore(
  database?: ActorContextDatabase,
): ActorContextStore & ActorContextUserIdStore {
  return {
    findUserByAuthSubject(authSubject): Promise<ActorUserRecord | null> {
      return readActorUser({ authSubject }, database);
    },
    findUserById(userId): Promise<ActorUserRecord | null> {
      return readActorUser({ id: userId }, database);
    },
  };
}

const prismaActorContextStore = createActorContextStore();

function actorAccessFromRecord(user: ActorUserRecord | null): ActorSubjectAccess {
  if (!user) {
    return { status: "UNMAPPED" };
  }

  if (user.status !== UserStatus.ACTIVE) {
    return { status: "ACCOUNT_NOT_ACTIVE", accountStatus: user.status };
  }

  return {
    status: "AUTHORIZED",
    actor: {
      userId: user.id,
      personId: user.personId,
      roles: user.roles,
      hospitalMemberships: user.hospitalMemberships,
      osmHospitalRelationships: user.osmHospitalRelationships,
    },
  };
}

export async function resolveActorAccessByAuthSubject(
  authSubject: string,
  store: ActorContextStore = prismaActorContextStore,
): Promise<ActorSubjectAccess> {
  const normalizedSubject = authSubject.trim();

  if (!normalizedSubject) {
    return { status: "UNMAPPED" };
  }

  return actorAccessFromRecord(await store.findUserByAuthSubject(normalizedSubject));
}

export async function resolveActorAccessByUserId(
  userId: string,
  store: ActorContextUserIdStore = prismaActorContextStore,
): Promise<ActorSubjectAccess> {
  if (!userId.trim()) {
    return { status: "UNMAPPED" };
  }

  return actorAccessFromRecord(await store.findUserById(userId));
}

export async function resolveActorContextByAuthSubject(
  authSubject: string,
  store: ActorContextStore = prismaActorContextStore,
): Promise<ActorContext | null> {
  const access = await resolveActorAccessByAuthSubject(authSubject, store);

  return access.status === "AUTHORIZED" ? access.actor : null;
}

export async function resolveCurrentActorAccess(
  store: ActorContextStore = prismaActorContextStore,
  provider?: ActorAuthenticationProvider,
  expectedAuthSubject?: string,
): Promise<CurrentActorAccess> {
  let authResponse: Awaited<ReturnType<ActorAuthenticationProvider["getUser"]>>;

  try {
    const authProvider = provider ?? await createActorProvider("REQUEST");
    authResponse = await authProvider.getUser();
  } catch (error) {
    if (isUnauthenticatedAuthError(error)) {
      return { status: "UNAUTHENTICATED" };
    }

    throw toInfrastructureError("auth.resolveCurrentActorAccess", error, "Authentication service could not be reached");
  }

  const {
    data: { user },
    error,
  } = authResponse;

  if (error) {
    if (isUnauthenticatedAuthError(error)) {
      return { status: "UNAUTHENTICATED" };
    }

    throw new InfrastructureError("Authentication service could not be reached");
  }

  if (!user) {
    return { status: "UNAUTHENTICATED" };
  }

  if (expectedAuthSubject && user.id !== expectedAuthSubject) {
    return {
      status: "APPLICATION_ACCESS_DENIED",
      reason: "SUBJECT_MISMATCH",
    };
  }

  const actorAccess = await resolveActorAccessByAuthSubject(user.id, store);

  if (actorAccess.status === "AUTHORIZED") {
    // Account eligibility (status, recovery quarantine) is checked first; a valid session never overrides it.
    if (!authResponse.authorizeSession) {
      throw new InfrastructureError("Account session evidence is unavailable");
    }
    try {
      const decision = await authResponse.authorizeSession(actorAccess.actor);
      return decision === "ALLOWED" ? actorAccess : { status: "UNAUTHENTICATED" };
    } catch (error: unknown) {
      if (error instanceof UnauthenticatedError) return { status: "UNAUTHENTICATED" };
      throw error;
    }
  }

  return {
    status: "APPLICATION_ACCESS_DENIED",
    reason: actorAccess.status,
  };
}

export async function resolveCurrentActorContext(
  store: ActorContextStore = prismaActorContextStore,
  provider?: ActorAuthenticationProvider,
): Promise<ActorContext | null> {
  const access = await resolveCurrentActorAccess(store, provider);
  return access.status === "AUTHORIZED" ? access.actor : null;
}
