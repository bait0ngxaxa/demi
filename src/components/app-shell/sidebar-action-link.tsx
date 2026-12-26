"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { classNames } from "@/components/ui/class-names";

import { NavigationPendingHint } from "./navigation-list";
import { isNavigationItemActive } from "./navigation-state";
import type { ApplicationNavigationItem } from "./navigation-types";

/** An item that creates something: a button above the scrolling list, so it is always in reach. */
export function SidebarActionLink({ collapsed, item }: {
  collapsed: boolean;
  item: ApplicationNavigationItem;
}): React.JSX.Element {
  const current = isNavigationItemActive(usePathname() ?? "", item);

  return (
    <Link
      aria-current={current ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={classNames(
        "type-action flex min-h-11 items-center justify-center gap-2 rounded-control border text-[0.9375rem] leading-6 transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-bright motion-reduce:transition-none",
        collapsed ? "mx-auto w-11" : "w-full px-3 py-1.5",
        current ? "border-navigation-active bg-navigation-active text-brand-deep" : "border-white/40 text-white hover:bg-navigation-hover",
      )}
      data-navigation-action=""
      data-navigation-tooltip={collapsed ? item.label : undefined}
      href={item.href}
      prefetch={item.prefetch}
    >
      <svg aria-hidden="true" className="size-5 shrink-0" fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.7" viewBox="0 0 24 24">
        <path d="M12 5v14M5 12h14" />
      </svg>
      {collapsed ? null : <span className="min-w-0">{item.label}</span>}
      <NavigationPendingHint />
    </Link>
  );
}
