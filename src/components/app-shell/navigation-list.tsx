"use client";

import Link, { useLinkStatus } from "next/link";

import { pendingActionLabel, type PendingAction } from "@/components/ui/action-required-dot";
import { LoadingSpinner } from "@/components/ui/button";
import { classNames } from "@/components/ui/class-names";

import { getNavigationItemIcon } from "./mobile-navigation-glyph";
import { NavigationIcon } from "./navigation-icon";
import { navigationPendingAction } from "./navigation-pending-actions";
import { resolvePrimaryNavigationSection } from "./navigation-sections";
import type { ApplicationNavigationGroup, ApplicationNavigationItem } from "./navigation-types";

type NavigationListProps = {
  /** Visible sections in display order; the sidebar shows the account section and the actions elsewhere. */
  groups: readonly ApplicationNavigationGroup[];
  activeHrefs: ReadonlySet<string>;
  /** Icon rail: every item stays reachable as an icon link named by `aria-label`; headings are visually hidden. */
  collapsed?: boolean;
};

/** `primary` is the group people work in all day; `secondary` is everything else, smaller and quieter. */
type NavigationEmphasis = "primary" | "secondary";

const rowClasses: Record<NavigationEmphasis, string> = {
  primary: "min-h-11 py-1.5 text-[0.9375rem] leading-6",
  secondary: "min-h-9 py-1 text-sm leading-5",
};

const idleRowClasses: Record<NavigationEmphasis, string> = {
  primary: "font-(weight:--font-weight-section) text-white hover:bg-white/10 [&>svg]:text-brand-bright",
  secondary: "font-normal text-white/80 hover:bg-navigation-hover hover:text-white [&>svg]:text-white/60",
};

export function NavigationList({ activeHrefs, collapsed = false, groups }: NavigationListProps): React.JSX.Element {
  const primarySection = resolvePrimaryNavigationSection(groups);
  const home = groups.filter(({ id }) => id === "home");
  const primary = groups.filter(({ id }) => id === primarySection);
  const others = groups.filter(({ id }) => id !== "home" && id !== primarySection);
  // The panel is wider than its rows, and every other group has the same inset, so all rows and labels line up.
  const inset = collapsed ? undefined : "px-1.5";

  return (
    <div className="space-y-3">
      {home.map((group) => (
        <div className={inset} key={group.id}>
          <NavigationSection activeHrefs={activeHrefs} collapsed={collapsed} emphasis="primary" group={group} />
        </div>
      ))}
      {primary.map((group) => (
        <div className={classNames("rounded-panel bg-white/7 py-2", inset)} data-navigation-primary="" key={group.id}>
          <NavigationSection activeHrefs={activeHrefs} collapsed={collapsed} emphasis="primary" group={group} />
        </div>
      ))}
      {others.map((group, index) => (
        <div className={inset} key={group.id}>
          {index > 0 ? <div aria-hidden="true" className={classNames("mb-3 border-t border-white/14", !collapsed && "mx-3")} /> : null}
          <NavigationSection activeHrefs={activeHrefs} collapsed={collapsed} emphasis="secondary" group={group} />
        </div>
      ))}
    </div>
  );
}

function NavigationSection({ activeHrefs, collapsed, emphasis, group }: {
  activeHrefs: ReadonlySet<string>;
  collapsed: boolean;
  emphasis: NavigationEmphasis;
  group: ApplicationNavigationGroup;
}): React.JSX.Element {
  const headingId = `navigation-section-desktop-${group.id}`;

  return (
    <>
      {group.label ? (
        <p
          className={collapsed ? "sr-only" : classNames(
            "mb-1 px-3 text-[0.8125rem] font-(weight:--font-weight-section) leading-5",
            emphasis === "primary" ? "text-brand-bright" : "text-white/70",
          )}
          id={headingId}
        >
          {group.label}
        </p>
      ) : null}
      <ul aria-labelledby={group.label ? headingId : undefined}>
        {group.items.map((item) => (
          <li key={item.href}>
            <NavigationRow active={activeHrefs.has(item.href)} collapsed={collapsed} emphasis={emphasis} item={item} />
          </li>
        ))}
      </ul>
    </>
  );
}

function NavigationRow({ active, collapsed, emphasis, item }: {
  active: boolean;
  collapsed: boolean;
  emphasis: NavigationEmphasis;
  item: ApplicationNavigationItem;
}): React.JSX.Element {
  const action = navigationPendingAction(item);

  return (
    <Link
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? [item.label, pendingActionLabel(action)].filter(Boolean).join(" · ") : undefined}
      className={classNames(
        "relative flex min-w-0 items-center gap-3 rounded-control transition-colors focus-visible:z-10 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-brand-bright motion-reduce:transition-none",
        rowClasses[emphasis],
        collapsed ? "justify-center px-0" : "px-3",
        active ? "bg-navigation-active font-bold text-brand-deep" : idleRowClasses[emphasis],
      )}
      data-navigation-tooltip={collapsed ? item.label : undefined}
      href={action?.href ?? item.href}
      prefetch={item.prefetch}
    >
      <NavigationIcon active={active} href={item.href} icon={getNavigationItemIcon(item)} />
      {collapsed ? null : <span className="min-w-0 flex-1">{item.label}</span>}
      <NavigationCount action={action} active={active} collapsed={collapsed} />
      <NavigationPendingHint />
    </Link>
  );
}

/** The sidebar has room for the number; every other surface keeps ActionRequiredDot. */
function NavigationCount({ action, active, collapsed }: {
  action: PendingAction | undefined;
  active: boolean;
  collapsed: boolean;
}): React.JSX.Element | null {
  if (!action || action.count <= 0) return null;

  return (
    <>
      <span
        aria-hidden="true"
        className={classNames(
          "flex shrink-0 items-center justify-center rounded-pill font-bold tabular-nums",
          // On the rail the count is out of the flow, so the icon stays in the centre of its link.
          collapsed
            ? "absolute bottom-1/2 left-1/2 h-4 min-w-4 px-0.5 text-[0.625rem] leading-4"
            : "h-5 min-w-5 px-1.5 text-xs leading-5",
          active ? "bg-brand text-white" : "bg-brand-bright text-brand-deep",
        )}
        data-navigation-count=""
      >
        {action.count > 99 ? "99+" : action.count}
      </span>
      {/* The rail link carries the same words in its aria-label. */}
      {collapsed ? null : <span className="sr-only">{pendingActionLabel(action)}</span>}
    </>
  );
}

/** Navigation links are not prefetched, so the destination's loading UI cannot appear until the server answers. */
export function NavigationPendingHint(): React.JSX.Element | null {
  const { pending } = useLinkStatus();

  if (!pending) {
    return null;
  }

  return (
    <>
      <LoadingSpinner className="ml-2 shrink-0" />
      <span className="sr-only">กำลังเปิดหน้า</span>
    </>
  );
}
