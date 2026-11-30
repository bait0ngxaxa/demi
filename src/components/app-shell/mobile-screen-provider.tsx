"use client";

import { createContext, useContext, useEffect, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";

import { resolveActiveMobileTabId } from "./mobile-navigation-state";
import { resolveMobileScreenKind, type MobileScreenKind } from "./mobile-screen-kind";
import type { MobileNavigationProjection } from "./mobile-tab-projection";
import type { ApplicationWorkspaceContext } from "./navigation-types";
import { installUpNavigationTracking, noteRouteChange } from "./up-navigation";
import { useMobileNavigationTabs } from "./use-mobile-navigation-tabs";

export type MobileScreen = {
  kind: MobileScreenKind;
  /** The href of the bottom tab this screen belongs to, if any. */
  activeTabHref: string | null;
  selectedWorkspace: ApplicationWorkspaceContext | null;
};

/** Outside the shell (public pages, isolated renders) every screen is a root screen with no chrome of its own. */
const ROOT_SCREEN: MobileScreen = { kind: "root", activeTabHref: null, selectedWorkspace: null };

const MobileScreenContext = createContext<MobileScreen>(ROOT_SCREEN);

type MobileScreenProviderProps = {
  children: ReactNode;
  className: string;
  projection: MobileNavigationProjection;
};

/**
 * ADR-0036: computes the screen kind from the URL and the selected workspace's tabs only, so SSR and hydration agree,
 * and marks the shell root with `data-mobile-screen` for the chrome CSS.
 */
export function MobileScreenProvider({ children, className, projection }: MobileScreenProviderProps): React.JSX.Element {
  const pathname = usePathname() ?? "";
  const search = useSearchParams().toString();
  const { selectedWorkspace, tabs } = useMobileNavigationTabs(projection);
  const kind = resolveMobileScreenKind(pathname, tabs);
  const activeTabId = resolveActiveMobileTabId(pathname, tabs);
  const activeTabHref = tabs.find(({ id }) => id === activeTabId)?.href ?? null;

  useEffect(() => installUpNavigationTracking(document), []);
  useEffect(() => {
    noteRouteChange(search ? `${pathname}?${search}` : pathname);
  }, [pathname, search]);

  return (
    <MobileScreenContext.Provider value={{ kind, activeTabHref, selectedWorkspace }}>
      <div className={className} data-mobile-screen={kind}>
        {children}
      </div>
    </MobileScreenContext.Provider>
  );
}

export function useMobileScreen(): MobileScreen {
  return useContext(MobileScreenContext);
}
