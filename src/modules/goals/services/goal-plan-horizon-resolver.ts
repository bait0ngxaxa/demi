import "server-only";

import type { Prisma } from "@prisma/client";

import { GOAL_PLAN_ROUND, toProgramRoundNumber } from "@/modules/patient-program-rounds/domain/round-catalog";
import { NotFoundError } from "@/shared/errors/application-error";

import { goalPlanHorizonForProgramRound, type GoalPlanHorizon } from "../domain/goal-plan-horizon";

/**
 * G-D10: the horizon of a new plan from its Program round: 2 for the first plan, else the source Follow-up's
 * Program round. A plan outside a Program keeps the 3-month form. The Follow-up must belong to the Program.
 */
export async function resolveGoalPlanHorizon(
  database: Pick<Prisma.TransactionClient, "patientFollowup">,
  patientProgramId: string | null,
  sourceFollowupId: string | null,
): Promise<GoalPlanHorizon> {
  if (!patientProgramId) {
    return goalPlanHorizonForProgramRound(null);
  }

  if (!sourceFollowupId) {
    return goalPlanHorizonForProgramRound(GOAL_PLAN_ROUND);
  }

  const followup = await database.patientFollowup.findFirst({
    where: { id: sourceFollowupId, patientProgramId },
    select: { roundNumber: true },
  });

  if (!followup) {
    throw new NotFoundError();
  }

  return goalPlanHorizonForProgramRound(toProgramRoundNumber(followup.roundNumber));
}
