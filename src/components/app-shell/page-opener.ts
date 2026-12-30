import { matchesRoutePattern, pathnameOf } from "./mobile-screen-kind";

/*
 * ADR-0036 "Up is not system back": which page the person opened a patient page from, so Back, Close and "finish"
 * return there with its filters and page number. The opener's URL can hold a patient's name or HN, so the origin lives in
 * this module's memory only: never in a URL, storage or `history.state`. Losing it on reload is accepted.
 */

const MAX_OPENERS = 50;

type PatientPageRank = 1 | 2 | 3 | 4 | 5;

/** Rank 0: the pages outside a patient that lead into one. */
const ENTRY_PAGE_PATTERNS: readonly string[] = [
  "/app",
  "/app/services",
  "/app/patients",
  "/app/patients/assigned",
  "/app/patients/service-requests",
  "/app/appointments",
  "/app/hospitals/reporting",
  "/app/workforce/osm/[relationshipId]",
  "/app/users/patient/[relationshipId]",
];

const PATIENT_PATHNAME = /^\/app\/patients\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(\/.*)?$/iu;
const ROUND_PATTERN = "/programs/[programId]/rounds/[roundNumber]";

/** The pages below `/app/patients/[relationshipId]`, which itself is rank 1. */
const PATIENT_PAGE_RANKS: readonly (readonly [pattern: string, rank: PatientPageRank])[] = [
  ["/programs/[programId]/rounds", 2],
  ["/programs/[programId]", 3],
  [ROUND_PATTERN, 4],
  ["/baseline", 4],
  ["/profile", 4],
  ["/appointments", 4],
  ["/goals", 4],
  ["/followups", 4],
  ["/screenings", 4],
  ["/programs/[programId]/goals", 4],
  ["/programs/[programId]/followups", 4],
  ["/appointments/[appointmentId]", 5],
  ["/goals/[goalPlanId]", 5],
  ["/followups/[followupId]", 5],
  ["/screenings/[screeningId]", 5],
  ["/programs/[programId]/goals/[goalPlanId]", 5],
  ["/programs/[programId]/followups/[followupId]", 5],
  ["/programs/[programId]/report", 5],
];

/** A form is never a page to come back to. */
const FORM_PATHNAME = /\/(?:new|edit)$/u;

type RankedPage = {
  /** Null for a patient page without a rank, forms included. */
  rank: 0 | PatientPageRank | null;
  patient: string | null;
  /** Set for one round's page only. */
  roundOfProgram: string | null;
};

function describePage(pathname: string): RankedPage | null {
  if (ENTRY_PAGE_PATTERNS.some((pattern) => matchesRoutePattern(pathname, pattern))) {
    return { rank: 0, patient: null, roundOfProgram: null };
  }
  const [, patientId, rest] = PATIENT_PATHNAME.exec(pathname) ?? [];
  if (!patientId) return null;
  const patient = patientId.toLowerCase();
  if (!rest) return { rank: 1, patient, roundOfProgram: null };
  const [pattern, rank] = FORM_PATHNAME.test(rest)
    ? []
    : PATIENT_PAGE_RANKS.find(([candidate]) => matchesRoutePattern(rest, candidate)) ?? [];
  const programId = pattern === ROUND_PATTERN ? rest.split("/")[2] : undefined;
  return { rank: rank ?? null, patient, roundOfProgram: programId?.toLowerCase() ?? null };
}

/** Page pathname → the href (pathname and query) it was opened from, oldest first. */
const openers = new Map<string, string>();
const listeners = new Set<() => void>();

function setOpener(pathname: string, href: string | null): void {
  if ((openers.get(pathname) ?? null) === href) return;
  openers.delete(pathname);
  if (href !== null) {
    openers.set(pathname, href);
    const oldest = openers.size > MAX_OPENERS ? openers.keys().next().value : undefined;
    if (oldest !== undefined) openers.delete(oldest);
  }
  listeners.forEach((listener) => listener());
}

/**
 * Applies one confirmed link click. An opener always ranks below its page, so going back always ends at a rank-0 page
 * or a fallback and cannot loop.
 */
export function recordOpener(fromHref: string, toHref: string): void {
  const from = pathnameOf(fromHref);
  const to = pathnameOf(toHref);
  if (from === to) return;
  const target = describePage(to);
  if (!target) return;
  const source = describePage(from);

  if (source && target.rank !== null && source.rank !== null && source.rank < target.rank
    && (source.rank === 0 || source.patient === target.patient)) {
    setOpener(to, fromHref);
    return;
  }
  if (source && source.patient !== null && source.patient === target.patient) {
    if (source.roundOfProgram !== null && source.roundOfProgram === target.roundOfProgram) {
      setOpener(to, openerOf(from));
    } else if (source.rank === 5 && target.rank === 5) {
      // One record opened from another: where the target was opened from earlier has nothing to do with this visit.
      setOpener(to, null);
    }
    return;
  }
  setOpener(to, null);
}

/** The href this page was opened from, or null when unknown (direct link, LINE, reload, new tab). */
export function openerOf(pathname: string): string | null {
  return openers.get(pathnameOf(pathname)) ?? null;
}

export function subscribeToOpeners(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function clearOpeners(): void {
  if (openers.size === 0) return;
  openers.clear();
  listeners.forEach((listener) => listener());
}
