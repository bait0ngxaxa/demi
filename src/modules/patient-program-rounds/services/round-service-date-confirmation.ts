import "server-only";

import type { Prisma } from "@prisma/client";

import { ConfirmationRequiredError } from "@/shared/errors/application-error";
import type { ServiceDateWarning } from "@/shared/save-warnings/save-warning";
import { toServiceDateOnly } from "@/shared/time/service-date";
import { serviceDateWarnings } from "@/shared/time/service-date-warnings";

import { toFollowupRoundNumber } from "../domain/round-catalog";
import { latestRoundServiceDate } from "../domain/round-service-dates";

/**
 * Asks for a confirmation of an unlikely service date. Call it inside the write transaction, after authorization, the
 * replay checks and every refusal, and before the first write. Returns the warnings the user confirmed, for the audit.
 */
export async function assertServiceDateConfirmed(
  transaction: Prisma.TransactionClient,
  input: {
    serviceDate: string;
    now: Date;
    confirmWarnings: boolean | undefined;
    /** The Program whose earlier rounds are compared; null outside a Program. */
    patientProgramId: string | null;
    /** Compare with the rounds below this one; null compares with every round of the Program. */
    beforeRoundNumber: number | null;
  },
): Promise<readonly ServiceDateWarning[]> {
  const previous = input.patientProgramId === null
    ? null
    : await findLatestServiceDate(transaction, input.patientProgramId, input.beforeRoundNumber);
  const warnings = serviceDateWarnings(input.serviceDate, toServiceDateOnly(input.now), previous);

  if (warnings.length > 0 && input.confirmWarnings !== true) {
    throw new ConfirmationRequiredError(warnings);
  }

  return warnings;
}

async function findLatestServiceDate(
  transaction: Prisma.TransactionClient,
  patientProgramId: string,
  beforeRoundNumber: number | null,
) {
  const vitals = await transaction.patientProgramRoundVitals.findFirst({
    where: {
      patientProgramId,
      ...(beforeRoundNumber === null ? {} : { roundNumber: { lt: beforeRoundNumber } }),
    },
    orderBy: [{ serviceDate: "desc" }, { roundNumber: "desc" }],
    select: { roundNumber: true, serviceDate: true },
  });
  const followup = await transaction.patientFollowup.findFirst({
    where: {
      patientProgramId,
      serviceDate: { not: null },
      ...(beforeRoundNumber === null ? {} : { roundNumber: { lt: toFollowupRoundNumber(beforeRoundNumber) } }),
    },
    orderBy: [{ serviceDate: "desc" }, { roundNumber: "desc" }],
    select: { roundNumber: true, serviceDate: true },
  });

  return latestRoundServiceDate({
    roundVitals: vitals ? [vitals] : [],
    followups: followup ? [followup] : [],
  });
}
