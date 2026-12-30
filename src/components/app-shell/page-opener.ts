import { matchesRoutePattern, pathnameOf } from "./mobile-screen-kind";

/*
 * ADR-0036 "Up is not system back": which page the person opened a patient page from, on the staff side or in the
 * patient's and family's own pages, so Back, Close and "finish" return there with its filters and page
 * number. The opener's URL can hold a patient's name or HN, so the origin lives in this module's memory only: never in a
 * URL, storage or `history.state`. Losing it on reload is accepted.
 */

const MAX_OPENERS = 50;

type PageRank = 1 | 2 | 3 | 4 | 5;

/** Rank 0 of the staff pages: the pages outside a patient that lead into one. */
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
const PATIENT_PAGE_RANKS: readonly (readonly [pattern: string, rank: PageRank])[] = [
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
const PATIENT_RECORD_RANK: PageRank = 5;

/** Rank 0 of the patient's and family's own pages. */
const PERSONAL_ENTRY_PAGE_PATTERNS: readonly string[] = [
  "/app/personal",
  "/app/personal/care",
  "/app/personal/health",
  "/app/personal/appointments",
  "/app/personal/services",
  "/app/family/members/[relationshipId]",
];

/** The care relationship, or the family member's grant, that a personal page belongs to. */
const PERSONAL_SUBJECT_PATHNAME = /^\/app\/(?:personal\/(?:care|appointments)|family\/grants)\/([^/]+)/u;

/** The step page (`…/rounds/[roundNumber]/steps/[stepKey]`) has its own `returnTo` and no rank. */
const PERSONAL_PAGE_RANKS: readonly (readonly [pattern: string, rank: PageRank])[] = [
  ["/app/personal/care/[relationshipId]", 1],
  ["/app/personal/care/[relationshipId]/programs/[programId]", 2],
  ["/app/personal/care/[relationshipId]/programs/[programId]/rounds", 3],
  ["/app/personal/appointments/[relationshipId]", 3],
  ["/app/personal/care/[relationshipId]/goal-plans/[goalPlanId]", 4],
  ["/app/personal/care/[relationshipId]/followups/[followupId]", 4],
  ["/app/personal/appointments/[relationshipId]/[appointmentId]", 4],
  ["/app/family/grants/[grantId]/appointments/[appointmentId]", 4],
];
const PERSONAL_RECORD_RANK: PageRank = 4;

/** A form is never a page to come back to. */
const FORM_PATHNAME = /\/(?:new|edit)$/u;

type RankedPage = {
  /** A page of one group is never the opener of a page of the other. */
  group: "staff" | "personal";
  /** Null for a patient page without a rank, forms included. */
  rank: 0 | PageRank | null;
  /** Whose page it is: the relationship, or the family grant. Null for rank 0. */
  patient: string | null;
  /** One appointment, plan, Follow-up, screening or report: the last rank of its group. */
  isRecord: boolean;
  /** Set for one round's page only. */
  roundOfProgram: string | null;
};

function describePersonalPage(pathname: string): RankedPage | null {
  const page = { group: "personal", roundOfProgram: null } as const;
  if (PERSONAL_ENTRY_PAGE_PATTERNS.some((pattern) => matchesRoutePattern(pathname, pattern))) {
    return { ...page, rank: 0, patient: null, isRecord: false };
  }
  const patient = PERSONAL_SUBJECT_PATHNAME.exec(pathname)?.[1]?.toLowerCase();
  if (!patient) return null;
  const rank = PERSONAL_PAGE_RANKS.find(([pattern]) => matchesRoutePattern(pathname, pattern))?.[1] ?? null;
  return { ...page, rank, patient, isRecord: rank === PERSONAL_RECORD_RANK };
}

function describeStaffPage(pathname: string): RankedPage | null {
  const page = { group: "staff", roundOfProgram: null, isRecord: false } as const;
  if (ENTRY_PAGE_PATTERNS.some((pattern) => matchesRoutePattern(pathname, pattern))) {
    return { ...page, rank: 0, patient: null };
  }
  const [, patientId, rest] = PATIENT_PATHNAME.exec(pathname) ?? [];
  if (!patientId) return null;
  const patient = patientId.toLowerCase();
  if (!rest) return { ...page, rank: 1, patient };
  const [pattern, rank] = FORM_PATHNAME.test(rest)
    ? []
    : PATIENT_PAGE_RANKS.find(([candidate]) => matchesRoutePattern(rest, candidate)) ?? [];
  const programId = pattern === ROUND_PATTERN ? rest.split("/")[2] : undefined;
  return {
    ...page,
    rank: rank ?? null,
    patient,
    isRecord: rank === PATIENT_RECORD_RANK,
    roundOfProgram: programId?.toLowerCase() ?? null,
  };
}

function describePage(pathname: string): RankedPage | null {
  return describeStaffPage(pathname) ?? describePersonalPage(pathname);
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
  const described = describePage(from);
  const source = described?.group === target.group ? described : null;

  if (source && target.rank !== null && source.rank !== null && source.rank < target.rank
    && (source.rank === 0 || source.patient === target.patient)) {
    setOpener(to, fromHref);
    return;
  }
  if (source && source.patient !== null && source.patient === target.patient) {
    if (source.roundOfProgram !== null && source.roundOfProgram === target.roundOfProgram) {
      setOpener(to, openerOf(from));
    } else if (source.isRecord && target.isRecord) {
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
