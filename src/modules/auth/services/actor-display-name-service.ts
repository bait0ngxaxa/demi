import "server-only";

import { getPrisma } from "@/lib/db/prisma";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

/** The stored name, or null when the person has none. */
export function formatPersonName(person: { givenName: string | null; familyName: string | null } | null | undefined): string | null {
  return [person?.givenName, person?.familyName]
    .map((part) => part?.trim())
    .filter((part): part is string => Boolean(part))
    .join(" ") || null;
}

export async function getActorDisplayName(actor: ActorContext): Promise<string> {
  try {
    const person = await getPrisma().person.findUnique({
      where: { id: actor.personId },
      select: { givenName: true, familyName: true },
    });
    return formatPersonName(person) ?? "ผู้ใช้งาน DEMI";
  } catch (error: unknown) {
    throw toInfrastructureError("auth.getActorDisplayName", error, "Actor display name could not be loaded");
  }
}
