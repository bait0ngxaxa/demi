import type { MobileNavigationTab } from "./mobile-tab-projection";

/**
 * ADR-0036 mobile screen model, below `lg` only:
 * - root: a tab destination or home; the DEMI header and the bottom tabs.
 * - stack: a screen inside a tab; a sticky top bar with Up ("ย้อนกลับ") and the bottom tabs.
 * - flow: a task to finish or leave; a sticky top bar with Close ("ปิด") and no bottom tabs.
 */
export type MobileScreenKind = "root" | "stack" | "flow";

const ROOT_PATHNAMES: ReadonlySet<string> = new Set(["/app", "/app/personal", "/app/more"]);

/**
 * Flow routes besides every `…/new` and `…/edit` route. Patterns use `[param]` for one dynamic segment.
 * This is the single list; mobile-screen-kind-classification.test.ts checks each entry still matches a page.
 */
export const MOBILE_FLOW_ROUTE_PATTERNS: readonly string[] = [
  "/app/personal/password",
  "/app/personal/profile/[relationshipId]",
  "/app/patients/[relationshipId]/baseline",
  // M5-3: one round's step page is a flow; Close returns to the page that opened it, or else to the patient page.
  "/app/patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]",
  // M6: the patient records one step of their own round; Close returns to the services hub or their rounds page.
  "/app/personal/care/[relationshipId]/programs/[programId]/rounds/[roundNumber]/steps/[stepKey]",
];

const FLOW_LAST_SEGMENTS: ReadonlySet<string> = new Set(["new", "edit"]);

function segmentsOf(path: string): string[] {
  const pathname = path.split(/[?#]/u, 1)[0] ?? "";
  return pathname.split("/").filter(Boolean);
}

/** The pathname part of a path or href, without query, hash or trailing slash. */
export function pathnameOf(path: string): string {
  return `/${segmentsOf(path).join("/")}`;
}

function isDynamicSegment(segment: string): boolean {
  return segment.startsWith("[") && segment.endsWith("]");
}

/** Segment-by-segment match; a `[param]` pattern segment matches exactly one non-empty segment. */
export function matchesRoutePattern(pathname: string, pattern: string): boolean {
  const actual = segmentsOf(pathname);
  const expected = segmentsOf(pattern);
  return actual.length === expected.length
    && expected.every((segment, index) => isDynamicSegment(segment) || segment === actual[index]);
}

export function resolveMobileScreenKind(
  pathname: string,
  tabs: readonly MobileNavigationTab[],
): MobileScreenKind {
  const current = pathnameOf(pathname);
  if (ROOT_PATHNAMES.has(current) || tabs.some(({ href }) => href !== null && pathnameOf(href) === current)) {
    return "root";
  }

  const last = segmentsOf(current).at(-1);
  if ((last !== undefined && FLOW_LAST_SEGMENTS.has(last))
    || MOBILE_FLOW_ROUTE_PATTERNS.some((pattern) => matchesRoutePattern(current, pattern))) {
    return "flow";
  }

  return "stack";
}
