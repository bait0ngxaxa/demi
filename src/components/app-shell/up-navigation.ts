import { pathnameOf, type MobileScreenKind } from "./mobile-screen-kind";
import type { ApplicationWorkspaceContext } from "./navigation-types";
import { clearOpeners, recordOpener } from "./page-opener";

/*
 * ADR-0036 Up navigation. Next 16 drops custom `history.state` on its own push/replace, so history depth cannot be
 * tracked. Instead this module remembers, per document, the last in-app link click and whether it produced the
 * current URL. Up goes back in history only when that click came from the Up target itself; otherwise it pushes the
 * target. It therefore never leaves the app, for example after a deep link opened from LINE. Each confirmed click also
 * feeds page-opener.ts, which remembers where a patient page was opened from.
 */

export type LinkArrival = { fromHref: string; toHref: string };

type UpRouter = { back(): void; push(href: string): void };

let lastLinkArrival: (LinkArrival & { confirmed: boolean }) | null = null;
let removeListeners: (() => void) | null = null;
let installations = 0;

function isAppPath(pathname: string): boolean {
  return pathname === "/app" || pathname.startsWith("/app/");
}

/**
 * pathname + search without the hash (the hash never changes the screen), with the query serialized the way
 * `useSearchParams().toString()` serializes it, so a clicked href and the routed URL compare equal.
 */
export function normalizeRoute(href: string): string {
  const url = new URL(href, "http://route.invalid");
  const search = url.searchParams.toString();
  return search ? `${url.pathname}?${search}` : url.pathname;
}

function routeOf(url: URL | Location): string {
  return normalizeRoute(`${url.pathname}${url.search}`);
}

/** The in-app destination of a primary, unmodified click on a same-origin link, or null for any other click. */
export function linkArrivalForClick(event: MouseEvent, location: Location): LinkArrival | null {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const target = event.target instanceof Element ? event.target : null;
  const anchor = target?.closest("a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return null;
  if (anchor.hasAttribute("download") || anchor.hasAttribute("data-up-navigation")) return null;
  const frame = anchor.getAttribute("target");
  if (frame !== null && frame !== "" && frame !== "_self") return null;
  let url: URL;
  try {
    url = new URL(anchor.href, location.href);
  } catch {
    return null;
  }
  if (url.origin !== location.origin || !isAppPath(url.pathname)) return null;
  return { fromHref: routeOf(location), toHref: routeOf(url) };
}

/** Records the click as pending until the route changes to its destination. */
export function recordLinkClick(event: MouseEvent, location: Location): void {
  const arrival = linkArrivalForClick(event, location);
  if (arrival) lastLinkArrival = { ...arrival, confirmed: false };
}

/** Called on every route change: confirms the pending click when it produced this route, otherwise forgets it. */
export function noteRouteChange(href: string): void {
  const currentHref = normalizeRoute(href);
  if (lastLinkArrival && !lastLinkArrival.confirmed && lastLinkArrival.toHref === currentHref) {
    lastLinkArrival = { ...lastLinkArrival, confirmed: true };
    recordOpener(lastLinkArrival.fromHref, lastLinkArrival.toHref);
    return;
  }
  if (lastLinkArrival?.confirmed && lastLinkArrival.toHref === currentHref) return;
  lastLinkArrival = null;
}

export function forgetLinkArrival(): void {
  lastLinkArrival = null;
}

/** One capture-phase click listener and one popstate listener per document, however many providers mount. */
export function installUpNavigationTracking(target: Document): () => void {
  installations += 1;
  if (!removeListeners) {
    const view = target.defaultView;
    const onClick = (event: MouseEvent): void => {
      if (view) recordLinkClick(event, view.location);
    };
    target.addEventListener("click", onClick, true);
    view?.addEventListener("popstate", forgetLinkArrival);
    removeListeners = () => {
      target.removeEventListener("click", onClick, true);
      view?.removeEventListener("popstate", forgetLinkArrival);
    };
  }
  return () => {
    installations -= 1;
    if (installations === 0 && removeListeners) {
      removeListeners();
      removeListeners = null;
      lastLinkArrival = null;
      clearOpeners();
    }
  };
}

/**
 * Back only when the current URL was reached by a link click from the Up target's pathname, which keeps that list's
 * query, page and scroll; push the target in every other case. When this page and the target share a pathname, they
 * differ only by query (for example a child report and the Parent's own), so the earlier page may be neither: push.
 */
export function navigateUp(parentHref: string, router: UpRouter, href: string): void {
  const currentHref = normalizeRoute(href);
  const arrival = lastLinkArrival;
  if (arrival?.confirmed && arrival.toHref === currentHref && pathnameOf(arrival.fromHref) === pathnameOf(parentHref) &&
    pathnameOf(currentHref) !== pathnameOf(parentHref)) {
    lastLinkArrival = null;
    router.back();
    return;
  }
  router.push(parentHref);
}

type UpTargetInput = {
  kind: MobileScreenKind;
  /** The page's back target (its opener or fallback), or else PageHeader's last linked breadcrumb. */
  breadcrumbHref: string | null;
  activeTabHref: string | null;
  pathname: string;
  workspace: ApplicationWorkspaceContext | null;
};

/**
 * The Up target: PageHeader's last linked breadcrumb; otherwise the screen's tab when it is not this page; otherwise,
 * for a flow, the home of the current workspace. Root screens and stack screens without either have none.
 */
export function resolveUpTarget({ kind, breadcrumbHref, activeTabHref, pathname, workspace }: UpTargetInput): string | null {
  if (kind === "root") return null;
  if (breadcrumbHref) return breadcrumbHref;
  if (activeTabHref && pathnameOf(activeTabHref) !== pathnameOf(pathname)) return activeTabHref;
  if (kind === "flow") return workspace === "personal" ? "/app/personal" : "/app";
  return null;
}
