"use client";

import { usePathname, useSearchParams } from "next/navigation";

import { getWorkspaceContextForPathname, resolveSelectedWorkspaceContext } from "./navigation-state";
import { useNavigationWorkspaceContext } from "./navigation-workspace-provider";
import type { MobileNavigationProjection, MobileNavigationTab } from "./mobile-tab-projection";
import type { ApplicationWorkspaceContext } from "./navigation-types";

export type MobileNavigationTabs = {
  selectedWorkspace: ApplicationWorkspaceContext | null;
  tabs: readonly MobileNavigationTab[];
};

/** The bottom tabs of the selected workspace: one resolution for the tab bar and the mobile screen model. */
export function useMobileNavigationTabs(projection: MobileNavigationProjection): MobileNavigationTabs {
  const pathname = usePathname() ?? "";
  const searchParams = useSearchParams();
  const navigationWorkspace = useNavigationWorkspaceContext();
  const selectedWorkspace = resolveSelectedWorkspaceContext(
    projection.availableWorkspaces,
    navigationWorkspace ?? getWorkspaceContextForPathname(pathname, searchParams.toString()),
  );

  return { selectedWorkspace, tabs: selectedWorkspace ? projection.tabsByWorkspace[selectedWorkspace] : [] };
}
