import "server-only";

import { THAI_NATIONAL_IDENTITY_NAMESPACE } from "@/modules/identity/schemas/identity-schemas";
import { hashIdentityReference, identityKeyHashesMatch } from "@/modules/identity/services/identity-service";

export const WORKFORCE_MAX_FAILED_VERIFICATIONS = 5;

const MASK = "***";
const segmenter = new Intl.Segmenter("th", { granularity: "grapheme" });

function maskNamePart(value: string | null | undefined): string {
  const graphemes = Array.from(segmenter.segment((value ?? "").trim()), ({ segment }) => segment);

  if (graphemes.length === 0) {
    return "";
  }

  // Always hide at least one character and never reveal more than two.
  const visible = Math.min(2, graphemes.length - 1);

  return `${graphemes.slice(0, visible).join("")}${MASK}`;
}

export function maskPersonName(
  givenName: string | null | undefined,
  familyName: string | null | undefined,
): string {
  return [maskNamePart(givenName), maskNamePart(familyName)].filter(Boolean).join(" ") || MASK;
}

/**
 * N-D1: the name a person sees when confirming their own record (self-registration lookup, activation-link
 * preview). The given name is shown in full so the person can recognise it; the family name keeps the
 * `maskPersonName` rule (at most 2 graphemes, at least one hidden). Staff-facing masks stay `maskPersonName` (N-D2).
 */
export function maskPersonNameForSelfConfirmation(
  givenName: string | null | undefined,
  familyName: string | null | undefined,
): string {
  return [(givenName ?? "").trim(), maskNamePart(familyName)].filter(Boolean).join(" ") || MASK;
}

export function matchesPersonNationalId(
  personIdentityKeyHash: string,
  nationalId: string,
): boolean {
  const suppliedIdentityHash = hashIdentityReference({
    namespace: THAI_NATIONAL_IDENTITY_NAMESPACE,
    value: nationalId,
  });
  return identityKeyHashesMatch(personIdentityKeyHash, suppliedIdentityHash);
}
