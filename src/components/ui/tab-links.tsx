import Link from "next/link";
import type { ReactNode } from "react";

import { classNames } from "./class-names";
import { HorizontalTabNav } from "./horizontal-tab-nav";
import { localNavigationClassName, localNavigationItemClassName } from "./local-navigation";

type TabLinkItem = {
  key: string;
  label: ReactNode;
  href: string;
  current: boolean;
};

type TabLinksProps = {
  /** The accessible name of the `<nav>`. */
  label: string;
  items: readonly TabLinkItem[];
  className?: string;
  prefetch?: boolean;
} & (
  | {
      /** Sections of one page. */
      variant: "underline";
      /** Two short tabs only: a full-width segmented control below `lg`, underline from `lg` (MOB-M4B-1). */
      segmentedBelowLg?: boolean;
      fillBelowLg?: never;
    }
  | {
      /** A view or scope switch with two or three choices. */
      variant: "segmented";
      /** Below `lg`, stretch to the full width with equal segments. */
      fillBelowLg?: boolean;
      segmentedBelowLg?: never;
    }
);

const UNDERLINE_ITEM = "inline-flex min-h-12 items-center border-b-2 px-4 text-sm font-semibold whitespace-nowrap focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring";

/** The ring is inset wherever the item touches the edge of the scroll container, which would clip an outer ring. */
function underlineItemClassName(current: boolean, segmentedBelowLg: boolean): string {
  return classNames(
    UNDERLINE_ITEM,
    segmentedBelowLg
      ? "max-lg:min-h-11 max-lg:w-full max-lg:justify-center max-lg:rounded-control max-lg:border-b-0 lg:rounded-t-control lg:focus-visible:ring-inset"
      : "rounded-t-control max-lg:px-3 focus-visible:ring-inset",
    current ? "border-action-primary text-brand-strong" : "border-transparent text-text-muted hover:text-text",
    current && segmentedBelowLg && "max-lg:bg-surface max-lg:shadow-surface",
  );
}

/**
 * Tabs whose items are links, because each one has its own URL. Tabs that only change client state use
 * `LocalNavigation`; buttons are never styled as tabs (DESIGN.md → Local Navigation).
 */
export function TabLinks({
  className,
  fillBelowLg = false,
  items,
  label,
  prefetch = false,
  segmentedBelowLg = false,
  variant,
}: TabLinksProps): React.JSX.Element {
  const links = (itemClassName: string | undefined, linkClassName: (current: boolean) => string): React.JSX.Element[] =>
    items.map(({ current, href, key, label: itemLabel }) => (
      <li className={itemClassName} key={key}>
        <Link aria-current={current ? "page" : undefined} className={linkClassName(current)} href={href} prefetch={prefetch}>
          {itemLabel}
        </Link>
      </li>
    ));

  if (variant === "segmented") {
    return (
      <nav aria-label={label} className={className}>
        <ul className={localNavigationClassName({ fillBelowLg })}>
          {links(classNames("flex", fillBelowLg && "max-lg:flex-1"), (current) => classNames(
            "inline-flex items-center justify-center text-center no-underline",
            localNavigationItemClassName({ fillBelowLg, selected: current }),
          ))}
        </ul>
      </nav>
    );
  }

  return (
    <HorizontalTabNav
      className={classNames("overflow-x-auto border-b border-border", segmentedBelowLg && "max-lg:border-b-0", className)}
      label={label}
    >
      <ul
        className={classNames(
          "flex min-w-max gap-2",
          segmentedBelowLg && "max-lg:min-w-0 max-lg:gap-1 max-lg:rounded-panel max-lg:bg-surface-muted max-lg:p-1",
        )}
      >
        {links(segmentedBelowLg ? "max-lg:flex-1" : undefined, (current) => underlineItemClassName(current, segmentedBelowLg))}
      </ul>
    </HorizontalTabNav>
  );
}
