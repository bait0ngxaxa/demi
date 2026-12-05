"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";

import { LoadingSpinner } from "@/components/ui/button";
import { ActionRequiredDot, pendingActionLabel } from "@/components/ui/action-required-dot";

import { classNames } from "@/components/ui/class-names";

import { useMobileNavigationGuard } from "./mobile-navigation-guard";
import { useMobileScreen } from "./mobile-screen-provider";
import { useMobileNavigationTabs } from "./use-mobile-navigation-tabs";
import { NavigationIcon } from "./navigation-icon";
import { resolveActiveMobileTabId } from "./mobile-navigation-state";
import type { MobileNavigationProjection, MobileNavigationTab } from "./mobile-tab-projection";

type MobileBottomNavigationProps = {
  projection: MobileNavigationProjection;
};

function MobileTabLinkContent({ active, tab }: { active: boolean; tab: MobileNavigationTab }): React.JSX.Element {
  const { pending } = useLinkStatus();

  return (
    <span
      aria-busy={pending || undefined}
      className="flex min-w-0 flex-col items-center justify-center gap-0.5"
    >
      {pending ? (
        <LoadingSpinner aria-hidden="true" className="size-5" />
      ) : (
        <span className="relative inline-flex">
          <NavigationIcon active={active} href={tab.href} icon={tab.icon} />
          <ActionRequiredDot action={tab.pendingAction} className="absolute -right-2 -top-1" />
        </span>
      )}
      <span className="max-w-full truncate text-xs leading-4">{tab.label}</span>
      {pending ? <span className="sr-only" role="status">กำลังเปิด{tab.accessibleLabel}</span> : null}
    </span>
  );
}

export function MobileBottomNavigation({
  projection,
}: MobileBottomNavigationProps): React.JSX.Element | null {
  const pathname = usePathname() ?? "";
  const { selectedWorkspace, tabs } = useMobileNavigationTabs(projection);
  const { kind } = useMobileScreen();
  const navigationGuard = useMobileNavigationGuard();

  // ADR-0036: a flow screen is finished or closed from its top bar, so it shows no tabs.
  if (!selectedWorkspace || tabs.length === 0 || kind === "flow") {
    return null;
  }

  const activeTabId = resolveActiveMobileTabId(pathname, tabs);

  return (
    <nav
      aria-label="เมนูหลักบนมือถือ"
      className="app-mobile-bottom-navigation fixed inset-x-0 bottom-0 z-40 border-t border-border bg-surface shadow-surface lg:hidden"
    >
      <ul
        className="m-0 grid h-full list-none p-0"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      >
        {tabs.map((tab) => {
          const href = tab.href && tab.id === "more" && projection.availableWorkspaces.length > 1
            ? `${tab.href}?workspace=${selectedWorkspace}`
            : tab.pendingAction?.href ?? tab.href;

          return (
            <li className="min-w-0" key={`${selectedWorkspace}:${tab.id}`}>
              {href ? (
                <Link
                  aria-current={activeTabId === tab.id ? "page" : undefined}
                  aria-label={[tab.accessibleLabel, pendingActionLabel(tab.pendingAction)].filter(Boolean).join(" · ")}
                  className={classNames(
                    "flex h-full min-h-11 min-w-0 flex-col items-center justify-center rounded-control px-1 text-text-muted transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-inset motion-reduce:transition-none",
                    activeTabId === tab.id
                      ? "type-nav-active bg-brand-soft text-brand-strong"
                      : "hover:bg-surface-muted hover:text-text",
                  )}
                  href={href}
                  onNavigate={(event) => navigationGuard.onNavigate(href, event)}
                  prefetch={false}
                >
                  <MobileTabLinkContent active={activeTabId === tab.id} tab={tab} />
                </Link>
              ) : null}
            </li>
          );
        })}
      </ul>
      {navigationGuard.dialog}
    </nav>
  );
}
