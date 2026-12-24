import "server-only";

import { Role, UserStatus, WorkforceActivationPurpose, type Prisma, type PrismaClient } from "@prisma/client";

import {
  unreconciledAccountRecoveryWhere,
  unreconciledLinePasswordRecoveryWhere,
  unreconciledWorkforceResetWhere,
} from "@/modules/auth/services/credential-recovery-state";
import { PATIENT_ACTIVATION_CLAIM_LEASE_MS } from "@/modules/patient-activation/services/activation-token-service";

/**
 * The one definition of a stuck first activation (ADR-0044), as a Prisma `where` and as a pure function. They must
 * stay equal; the reconciliation integration suite compares them.
 *
 * A User is stuck when the first password may have reached the provider and no running request can still finish it.
 * Accounts whose `PROVISIONED` state with a provider identity is normal (Hospital onboarding applicants, platform
 * ADMIN bootstrap) are never stuck, and an unresolved recovery belongs to the reset reconciliation.
 */
export const FIRST_ACTIVATION_SETTLEMENT_WINDOW_MS = PATIENT_ACTIVATION_CLAIM_LEASE_MS;

function settlementCutoff(now: Date): Date {
  return new Date(now.getTime() - FIRST_ACTIVATION_SETTLEMENT_WINDOW_MS);
}

/** Every purpose except a reset sets the first password. */
export const firstCredentialWorkforceActivationWhere = {
  purpose: { not: WorkforceActivationPurpose.RESET },
} as const satisfies Prisma.WorkforceActivationWhereInput;

export function stuckWorkforceActivationWhere(now: Date): Prisma.WorkforceActivationWhereInput {
  return {
    ...firstCredentialWorkforceActivationWhere,
    usedAt: null,
    claimedAt: { not: null },
    OR: [{ reconciliationRequiredAt: { not: null } }, { claimedAt: { lte: settlementCutoff(now) } }],
  };
}

export function stuckPatientActivationWhere(now: Date): Prisma.PatientActivationWhereInput {
  return {
    usedAt: null,
    OR: [
      { reconciliationRequiredAt: { not: null } },
      { providerStartedAt: { not: null }, claimedAt: { lte: settlementCutoff(now) } },
    ],
  };
}

/** Account-level conditions that apply whatever makes the first activation stuck. */
export const firstActivationReconcilableUserWhere = {
  status: UserStatus.PROVISIONED,
  roles: { none: { role: Role.ADMIN } },
  hospitalOnboardingApplications: { none: {} },
  accountRecoveries: { none: unreconciledAccountRecoveryWhere },
  linePasswordRecoveryCapabilities: { none: unreconciledLinePasswordRecoveryWhere },
  workforceActivations: { none: unreconciledWorkforceResetWhere },
} as const satisfies Prisma.UserWhereInput;

/** A provider identity is mapped, a first activation exists, and no claim can still be running. */
export function stuckProviderMappingWhere(now: Date): Prisma.UserWhereInput {
  const runningClaim = { usedAt: null, claimedAt: { gt: settlementCutoff(now) } };
  return {
    authSubject: { not: null },
    AND: [
      { OR: [{ workforceActivations: { some: firstCredentialWorkforceActivationWhere } }, { patientActivations: { some: {} } }] },
      { workforceActivations: { none: { ...firstCredentialWorkforceActivationWhere, ...runningClaim } } },
      { patientActivations: { none: runningClaim } },
    ],
  };
}

export function stuckFirstActivationWhere(now: Date): Prisma.UserWhereInput {
  return {
    AND: [
      firstActivationReconcilableUserWhere,
      {
        OR: [
          { workforceActivations: { some: stuckWorkforceActivationWhere(now) } },
          { patientActivations: { some: stuckPatientActivationWhere(now) } },
          stuckProviderMappingWhere(now),
        ],
      },
    ],
  };
}

/** What the pure definition reads. Bounded by one User's own rows. */
export const firstActivationStateSelect = {
  id: true,
  status: true,
  authSubject: true,
  updatedAt: true,
  roles: { select: { role: true } },
  hospitalOnboardingApplications: { select: { id: true }, take: 1 },
  accountRecoveries: { where: unreconciledAccountRecoveryWhere, select: { id: true }, take: 1 },
  linePasswordRecoveryCapabilities: { where: unreconciledLinePasswordRecoveryWhere, select: { id: true }, take: 1 },
  workforceActivations: {
    select: {
      id: true, purpose: true, relationshipKind: true, operationState: true, claimedAt: true, usedAt: true,
      revokedAt: true, reconciliationRequiredAt: true, createdAt: true, hospital: { select: { name: true } },
    },
  },
  patientActivations: {
    select: {
      id: true, purpose: true, hospitalId: true, claimedAt: true, providerStartedAt: true, usedAt: true,
      revokedAt: true, reconciliationRequiredAt: true, createdAt: true, hospital: { select: { name: true } },
    },
  },
} satisfies Prisma.UserSelect;

export type FirstActivationState = Prisma.UserGetPayload<{ select: typeof firstActivationStateSelect }>;

type WorkforceRow = FirstActivationState["workforceActivations"][number];
type PatientRow = FirstActivationState["patientActivations"][number];

/** One first-credential activation of either table. */
export type FirstActivationRow =
  | { storage: "WORKFORCE"; row: WorkforceRow }
  | { storage: "PATIENT"; row: PatientRow };

export function firstActivationRows(state: FirstActivationState): FirstActivationRow[] {
  return [
    ...state.workforceActivations
      .filter(({ purpose }) => purpose !== WorkforceActivationPurpose.RESET)
      .map((row): FirstActivationRow => ({ storage: "WORKFORCE", row })),
    ...state.patientActivations.map((row): FirstActivationRow => ({ storage: "PATIENT", row })),
  ];
}

/** An unused activation that still carries a claim or a marker. Every one of them blocks a new link. */
export function isHeldFirstActivation({ row }: FirstActivationRow): boolean {
  return row.usedAt === null && (row.claimedAt !== null || row.reconciliationRequiredAt !== null);
}

export function isStuckFirstActivationRow(activation: FirstActivationRow, now: Date): boolean {
  const { row, storage } = activation;
  if (row.usedAt) return false;
  const settledClaim = row.claimedAt !== null && row.claimedAt <= settlementCutoff(now);
  return storage === "WORKFORCE"
    ? row.claimedAt !== null && (row.reconciliationRequiredAt !== null || settledClaim)
    : row.reconciliationRequiredAt !== null || (activation.row.providerStartedAt !== null && settledClaim);
}

export function isFirstActivationStuck(state: FirstActivationState, now: Date): boolean {
  if (
    state.status !== UserStatus.PROVISIONED ||
    state.roles.some(({ role }) => role === Role.ADMIN) ||
    state.hospitalOnboardingApplications.length > 0 ||
    state.accountRecoveries.length > 0 ||
    state.linePasswordRecoveryCapabilities.length > 0 ||
    state.workforceActivations.some(({ purpose, claimedAt, usedAt }) =>
      purpose === WorkforceActivationPurpose.RESET && claimedAt !== null && usedAt === null)
  ) return false;

  const rows = firstActivationRows(state);
  if (rows.some((activation) => isStuckFirstActivationRow(activation, now))) return true;
  const cutoff = settlementCutoff(now);
  return state.authSubject !== null && rows.length > 0 &&
    !rows.some(({ row }) => row.usedAt === null && row.claimedAt !== null && row.claimedAt > cutoff);
}

/** When the newest claim leaves the settlement window; null when no claim is inside it. */
export function firstActivationSettlesAt(state: FirstActivationState, now: Date): Date | null {
  const started = firstActivationRows(state)
    .filter(isHeldFirstActivation)
    .map(({ row }) => (row.claimedAt ?? row.reconciliationRequiredAt)?.getTime() ?? 0);
  const settlesAt = Math.max(0, ...started) + FIRST_ACTIVATION_SETTLEMENT_WINDOW_MS;
  return settlesAt > now.getTime() ? new Date(settlesAt) : null;
}

/**
 * For the Hospital screens: which of these Users need a platform ADMIN, in one statement. The caller bounds `userIds`.
 * Call it outside a Serializable transaction: its relation filters read whole tables, which would make unrelated
 * activations conflict.
 */
export async function findStuckFirstActivationUserIds(
  database: PrismaClient | Prisma.TransactionClient,
  userIds: readonly string[],
  now: Date,
): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const users = await database.user.findMany({
    where: { id: { in: [...userIds] }, ...stuckFirstActivationWhere(now) },
    select: { id: true },
  });
  return new Set(users.map(({ id }) => id));
}
