"use client";

import { usePathname, useSearchParams } from "next/navigation";

import { compareNavigationSections } from "./navigation-sections";
import {
  getWorkspaceContextForPathname,
  resolveActiveNavigationHrefs,
  resolveSelectedWorkspaceContext,
} from "./navigation-state";
import { useNavigationWorkspaceContext } from "./navigation-workspace-provider";
import type { ApplicationNavigationGroup, ApplicationWorkspaceContext } from "./navigation-types";

export type VisibleNavigation = {
  /** The sections of the selected workspace, in NAVIGATION_SECTION_ORDER. */
  groups: readonly ApplicationNavigationGroup[];
  /** Resolved over every visible section, so the list and the account menu never both claim the page. */
  activeHrefs: ReadonlySet<string>;
};

export function useVisibleNavigation(navigation: readonly ApplicationNavigationGroup[]): VisibleNavigation {
  const pathname = usePathname() ?? "";
  const search = useSearchParams()?.toString() ?? "";
  const navigationWorkspace = useNavigationWorkspaceContext();
  const availableContexts = (["personal", "work"] as const satisfies readonly ApplicationWorkspaceContext[])
    .filter((context) => navigation.some(({ workspace }) => workspace === context));
  const selectedContext = resolveSelectedWorkspaceContext(
    availableContexts,
    navigationWorkspace ?? getWorkspaceContextForPathname(pathname),
  );
  const groups = navigation
    .filter(({ workspace }) => workspace === undefined || workspace === "all" || workspace === selectedContext)
    .sort((left, right) => compareNavigationSections(left.id, right.id));

  return { groups, activeHrefs: resolveActiveNavigationHrefs(pathname, search, groups.flatMap(({ items }) => items)) };
}
