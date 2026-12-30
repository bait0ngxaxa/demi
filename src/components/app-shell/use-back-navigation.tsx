"use client";

import { useSyncExternalStore, type MouseEvent, type MouseEventHandler } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import { resolveBackTarget, type BackFallback, type BackTarget } from "./back-target";
import { useMobileNavigationGuard } from "./mobile-navigation-guard";
import { openerOf, subscribeToOpeners } from "./page-opener";
import { navigateUp } from "./up-navigation";

/** The opener once it is confirmed, otherwise the fallback; the server and hydration always render the fallback. */
export function useBackTarget(fallback: BackFallback): BackTarget {
  const pathname = usePathname() ?? "";
  const opener = useSyncExternalStore(subscribeToOpeners, () => openerOf(pathname), () => null);
  return resolveBackTarget(opener, fallback);
}

/**
 * The click of every Up, Close and back control: the page's own exit guard first, then the pending-action guard, then
 * `navigateUp`. Render `dialog` next to the control.
 */
export function useUpNavigation(
  target: string | null,
  onBreadcrumbClick?: MouseEventHandler<HTMLAnchorElement>,
): { onClick: (event: MouseEvent<HTMLAnchorElement>) => void; dialog: React.JSX.Element } {
  const pathname = usePathname() ?? "";
  const search = useSearchParams().toString();
  const router = useRouter();
  const navigationGuard = useMobileNavigationGuard();

  function onClick(event: MouseEvent<HTMLAnchorElement>): void {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    onBreadcrumbClick?.(event);
    if (event.defaultPrevented || !target) return;
    event.preventDefault();
    const current = search ? `${pathname}?${search}` : pathname;
    navigationGuard.onNavigateAction(() => navigateUp(target, router, current));
  }

  return { onClick, dialog: navigationGuard.dialog };
}
