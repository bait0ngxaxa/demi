import "server-only";

import type { Prisma } from "@prisma/client";
import { ConflictError, ForbiddenError } from "@/shared/errors/application-error";

/** Revoking an issuer-visible token cannot undo an ambiguous global provider password change. */
export const unreconciledWorkforceResetWhere = {
  purpose: "RESET", claimedAt: { not: null }, usedAt: null,
} as const satisfies Prisma.WorkforceActivationWhereInput;

export const unreconciledAccountRecoveryWhere = {
  claimedAt: { not: null }, completedAt: null,
} as const satisfies Prisma.AccountRecoveryWhereInput;

export const unreconciledLinePasswordRecoveryWhere = {
  claimedAt: { not: null }, completedAt: null,
} as const satisfies Prisma.LinePasswordRecoveryCapabilityWhereInput;

/**
 * Longest a healthy authenticated password change holds its operation: the 60 s provider deadline plus margin for
 * fence resolution. The password-change lease uses the same bound. Past it, no running request owns the operation.
 */
export const PASSWORD_CHANGE_SETTLEMENT_WINDOW_MS = 2 * 60 * 1000;

/**
 * Application access is quarantined while a password change may have replaced the provider credential without the
 * local session finalization committing (ADR-0040): the operation is marked reconciliation-required (ambiguous provider
 * outcome, or local finalization failed after a confirmed update), or it has outlived the settlement window (the
 * process stopped). A healthy change inside the window is not quarantined. Successful finalization or manual
 * reconciliation, both of which revoke sessions in the same transaction that clears the operation, lifts it.
 */
export function settledPasswordChangeWhere(now: Date): Prisma.UserWhereInput {
  return {
    OR: [
      { passwordChangeOperationId: null },
      {
        passwordChangeReconciliationRequiredAt: null,
        passwordChangeStartedAt: { gt: new Date(now.getTime() - PASSWORD_CHANGE_SETTLEMENT_WINDOW_MS) },
      },
    ],
  };
}

/** A provider password change is outside the database transaction; keep recovery fenced until it settles. */
export async function assertPasswordChangeRecoveryAvailable(
  transaction: Prisma.TransactionClient,
  userId: string,
): Promise<void> {
  const user = await transaction.user.findUnique({
    where: { id: userId },
    select: { passwordChangeOperationId: true },
  });
  if (!user || user.passwordChangeOperationId) {
    throw new ConflictError("The account credential operation requires reconciliation");
  }
}

export function assertIndependentCredentialRecoverySupported(): never {
  throw new ForbiddenError("การกู้คืนรหัสผ่านยังไม่เปิดใช้งาน เนื่องจากยังไม่มีวิธียืนยันเจ้าของบัญชีที่เป็นอิสระจากผู้ดูแล กรุณาติดต่อผู้ดูแลระบบ DEMI เพื่อรับแนวทางดำเนินการ");
}
