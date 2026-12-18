import "server-only";

import { notFound } from "next/navigation";

import { getRequestApplicationActor } from "@/modules/auth/services/request-application-actor";
import { ApplicationError } from "@/shared/errors/application-error";

import { legalDocumentKindFromSlug } from "../domain/legal-documents";
import type { LegalVersionView } from "../domain/legal-views";
import { getCurrentLegalDocuments, getLegalDocumentVersion, listPublishedLegalVersions } from "../services/legal-service";
import { isLegalDocumentEnabled } from "../services/marketing-consent";
import { toLegalVersionView } from "./legal-page-context";

export type PublicLegalDocumentContext = {
  document: LegalVersionView & { body: string };
  isCurrent: boolean;
  history: LegalVersionView[];
  historicalOnly?: boolean;
};

/** `/legal/[kind]` (current) and `/legal/[kind]/[versionLabel]` (one published version); drafts are never served. */
export async function getPublicLegalDocumentContext(slug: string, versionLabel?: string): Promise<PublicLegalDocumentContext> {
  const kind = legalDocumentKindFromSlug(slug);
  if (!kind) notFound();
  try {
    const historicalOnly = !isLegalDocumentEnabled(kind);
    if (historicalOnly && versionLabel === undefined) notFound();
    const history = (await listPublishedLegalVersions(kind)).map(toLegalVersionView);
    if (versionLabel === undefined) {
      const current = (await getCurrentLegalDocuments())[kind];
      if (!current) notFound();
      return { document: { ...toLegalVersionView(current), body: current.body }, isCurrent: true, history };
    }
    const actor = historicalOnly ? await getRequestApplicationActor() : undefined;
    const version = await getLegalDocumentVersion({ kind, versionLabel: decodeURIComponent(versionLabel) }, { actor });
    return { document: { ...toLegalVersionView(version), body: version.body }, isCurrent: version.isCurrent, history, historicalOnly };
  } catch (error: unknown) {
    if (error instanceof ApplicationError && (error.code === "NOT_FOUND" || error.code === "VALIDATION" || error.code === "UNAUTHENTICATED" || error.code === "FORBIDDEN")) notFound();
    throw error;
  }
}
