import "server-only";

import type { LegalDocumentKind } from "@prisma/client";

/** Only an explicit server opt-in permits new marketing grants and publication. */
export function isLegalDocumentEnabled(kind: LegalDocumentKind): boolean {
  return kind !== "MARKETING_CONSENT" || process.env.FEATURE_MARKETING_CONSENT === "true";
}
