import type {
  ApplicationNavigationItem,
  ApplicationWorkspaceContext,
} from "./navigation-types";

/** Menus a patient detail page can belong to. */
export type PatientDetailDestination = "/app/appointments" | "/app/services" | "/app/patients/assigned" | "/app/patients";

function normalizePathname(pathname: string): string {
  const path = pathname.split("?")[0] ?? "";
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

function isPathWithin(pathname: string, basePath: string): boolean {
  return pathname === basePath || pathname.startsWith(`${basePath}/`);
}

export function getWorkspaceContextForPathname(
  pathname: string,
  search = "",
): ApplicationWorkspaceContext | null {
  const pathnameSearch = pathname.includes("?") ? pathname.slice(pathname.indexOf("?")) : "";
  const normalizedPathname = normalizePathname(pathname);

  if (isPathWithin(normalizedPathname, "/app/personal")) {
    return "personal";
  }

  if (
    normalizedPathname === "/app" ||
    ["/app/admin", "/app/appointments", "/app/hospitals", "/app/patients", "/app/services", "/app/users", "/app/workforce"].some((basePath) =>
      isPathWithin(normalizedPathname, basePath),
    )
  ) {
    return "work";
  }

  if (normalizedPathname === "/app/more") {
    const params = new URLSearchParams(search || pathnameSearch);
    const requestedWorkspaces = params.getAll("workspace");
    const requestedWorkspace = requestedWorkspaces.length === 1 ? requestedWorkspaces[0] : null;
    return requestedWorkspace === "personal" || requestedWorkspace === "work"
      ? requestedWorkspace
      : null;
  }

  return null;
}

export function resolveSelectedWorkspaceContext(
  availableContexts: readonly ApplicationWorkspaceContext[],
  requestedContext: ApplicationWorkspaceContext | null,
): ApplicationWorkspaceContext | null {
  if (requestedContext && availableContexts.includes(requestedContext)) {
    return requestedContext;
  }

  if (availableContexts.includes("work")) {
    return "work";
  }

  return availableContexts[0] ?? null;
}

export function resolveWorkspaceContextForPathname(
  pathname: string,
  availableContexts: readonly ApplicationWorkspaceContext[],
  previouslySelectedContext: ApplicationWorkspaceContext | null,
  search = "",
): ApplicationWorkspaceContext | null {
  const routeContext = getWorkspaceContextForPathname(pathname, search);
  return resolveSelectedWorkspaceContext(
    availableContexts,
    routeContext ?? previouslySelectedContext,
  );
}

/** An item's own query (e.g. `?task=screening`) must match the current URL; other current params are ignored. */
export function isNavigationItemActive(
  pathname: string,
  item: ApplicationNavigationItem,
  search = "",
): boolean {
  const [path = "", query = ""] = item.href.split("?");
  const current = new URLSearchParams(search);
  if (![...new URLSearchParams(query)].every(([key, value]) => current.get(key) === value)) {
    return false;
  }

  return item.match === "exact"
    ? pathname === path
    : pathname === path || pathname.startsWith(`${path}/`);
}

const patientDetailStaticSegments = new Set(["assigned", "activation", "provision", "service-requests"]);

/**
 * The menu a patient detail page belongs to, or `null` for any other path. One rule for the sidebar and the bottom
 * tabs: each caller says which of these destinations it shows.
 */
export function resolvePatientDetailDestination(
  pathname: string,
  isAvailable: (href: PatientDetailDestination) => boolean,
): PatientDetailDestination | null {
  const segments = pathname.split("/").filter(Boolean);
  const [root, section, relationshipId] = segments;
  if (root !== "app" || section !== "patients" || !relationshipId || patientDetailStaticSegments.has(relationshipId)) {
    return null;
  }

  const candidates: readonly PatientDetailDestination[] = [
    ...(segments.includes("appointments") ? ["/app/appointments" as const] : []),
    // OSM-SCREENING-IN-ROUND1: screening is part of Program round 1, reached through จัดบริการ.
    ...(segments.includes("screenings") ? ["/app/services" as const] : []),
    "/app/patients/assigned",
    "/app/patients",
  ];
  return candidates.find(isAvailable) ?? null;
}

/** Pages without a menu of their own, opened from the menu they belong to. */
function resolveParentDestination(pathname: string, isAvailable: (href: string) => boolean): string | null {
  const parent = isPathWithin(pathname, "/app/workforce")
    ? "/app/users"
    : isPathWithin(pathname, "/app/hospitals/contact")
      ? "/app/hospitals/settings"
      : null;
  return parent !== null && isAvailable(parent) ? parent : resolvePatientDetailDestination(pathname, isAvailable);
}

/**
 * The current hrefs: one menu at most. The longest matching path wins, then the more specific query among items that
 * share that path. A page that matches no menu belongs to the menu it is opened from. An action is never current.
 */
export function resolveActiveNavigationHrefs(
  pathname: string,
  search: string,
  items: readonly ApplicationNavigationItem[],
): ReadonlySet<string> {
  const menus = items.filter(({ kind }) => kind !== "action");
  const active = menus.filter((item) => isNavigationItemActive(pathname, item, search));
  if (active.length === 0) {
    const parent = resolveParentDestination(pathname, (href) => menus.some((item) => item.href === href));
    return new Set(parent === null ? [] : [parent]);
  }

  const pathLength = (href: string): number => (href.split("?")[0] ?? href).length;
  const specificity = (href: string): number => [...new URLSearchParams(href.split("?")[1] ?? "")].length;
  const longestPath = Math.max(...active.map(({ href }) => pathLength(href)));
  const closest = active.filter(({ href }) => pathLength(href) === longestPath);
  const mostSpecific = Math.max(...closest.map(({ href }) => specificity(href)));

  return new Set(closest.filter(({ href }) => specificity(href) === mostSpecific).map(({ href }) => href));
}
