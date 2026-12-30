import { pathnameOf } from "./mobile-screen-kind";

/*
 * ADR-0036 "Up is not system back": which page the person opened a patient page from, so Back, Close and "finish"
 * return there with its filters and page number. The list URL can hold a patient's name or HN, so the origin lives in
 * this module's memory only: never in a URL, storage or `history.state`. Losing it on reload is accepted.
 */

const MAX_OPENERS = 50;

const LIST_PATHNAMES: ReadonlySet<string> = new Set(["/app/services", "/app/patients", "/app/patients/assigned"]);
const PATIENT_PATHNAME = /^\/app\/patients\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(\/.*)?$/iu;
const PROGRAM_REST = /^\/programs\/([^/]+)(\/rounds(?:\/[^/]+)?)?$/u;

type RankedPage = {
  /** 0 list · 1 patient page · 2 rounds · 3 Program · 4 one round or the Baseline; null for other patient pages. */
  rank: 0 | 1 | 2 | 3 | 4 | null;
  patient: string | null;
  /** Set for one round's page only. */
  roundOfProgram: string | null;
};

function describePage(pathname: string): RankedPage | null {
  if (LIST_PATHNAMES.has(pathname)) return { rank: 0, patient: null, roundOfProgram: null };
  const [, patientId, rest] = PATIENT_PATHNAME.exec(pathname) ?? [];
  if (!patientId) return null;
  const patient = patientId.toLowerCase();
  const page = (rank: RankedPage["rank"], roundOfProgram: string | null = null): RankedPage => ({ rank, patient, roundOfProgram });
  if (!rest) return page(1);
  if (rest === "/baseline") return page(4);
  const [, programId, rounds] = PROGRAM_REST.exec(rest) ?? [];
  if (!programId) return page(null);
  if (!rounds) return page(3);
  return rounds === "/rounds" ? page(2) : page(4, programId.toLowerCase());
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
 * Applies one confirmed link click. An opener always ranks below its page, so going back always ends at a list and
 * cannot loop.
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
