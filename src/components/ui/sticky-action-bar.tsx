import type { ReactNode } from "react";

import { classNames } from "./class-names";

export type StickyActionBarProps = {
  /** The page's actions, primary last; each at least 44px tall (`Button` and the link buttons already are). */
  children: ReactNode;
  /** Short state on the left of the bar below `lg`, e.g. "เลือกแล้ว 3 คน". */
  summary?: ReactNode;
  /** Layout from `lg` up, where the bar has no position, surface or spacing of its own. */
  className?: string;
};

/**
 * DESIGN.md StickyActionBar: keeps a long form's or selection's primary action on screen below `lg`, floating
 * 0.5rem above the bottom tabs (stack screens) or the bottom safe area (flow screens), as
 * `--app-mobile-bottom-navigation-content-inset` resolves per ADR-0036. One pinned at a time: one per
 * page, or one per form when a page repeats a form (each bar is contained by its own <form>).
 *
 * Sticky positioning is contained by the nearest block ancestor: render the bar as the last descendant of the
 * element whose whole height it should stick across (for a form, the `<form>`). Wrappers between that element
 * and the bar must not be block boxes below `lg`; a wrapper column can use `contents lg:block`.
 *
 * From `lg` up the bar and its inner wrappers add nothing (`display: contents` inside), so `className` lays out
 * the summary and the actions as if they were its direct children and a desktop layout can stay as it is.
 */
export function StickyActionBar({ children, summary, className }: StickyActionBarProps): React.JSX.Element {
  return (
    <div
      className={classNames(
        "app-sticky-action-bar",
        "max-lg:sticky max-lg:bottom-[calc(var(--app-mobile-bottom-navigation-content-inset)+0.5rem)] max-lg:z-20",
        "max-lg:rounded-panel max-lg:border max-lg:border-border max-lg:bg-surface max-lg:px-4 max-lg:py-3 max-lg:shadow-surface",
        className,
      )}
    >
      <div className="max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:justify-between max-lg:gap-3 lg:contents">
        {summary !== null && summary !== undefined ? (
          <div className="min-w-0 text-sm max-lg:truncate" data-sticky-action-bar-summary="">
            {summary}
          </div>
        ) : null}
        <div
          className={classNames(
            "max-lg:flex max-lg:gap-3 lg:contents",
            summary !== null && summary !== undefined ? "max-lg:shrink-0" : "max-lg:w-full max-lg:*:flex-auto",
          )}
          data-sticky-action-bar-actions=""
        >
          {children}
        </div>
      </div>
    </div>
  );
}
