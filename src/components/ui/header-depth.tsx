import type { ReactNode } from "react";

import { classNames } from "./class-names";

/**
 * HEADER-H1: two quiet circles in the top-right corner of a header panel. The parent panel and the content painted
 * over them are `relative`. Only this layer clips: some header actions open a list that extends below the panel, so the
 * panel itself must neither hide overflow nor isolate its stacking.
 */
export function HeaderBackdrop(): React.JSX.Element {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden rounded-[15px]" data-header-backdrop="">
      <span className="absolute -right-14 -top-18 size-45 rounded-full bg-brand-pale" />
      <span className="absolute -top-11 right-9 size-23 rounded-full bg-surface/45" />
    </div>
  );
}

/** The raised white tile that anchors a header's title; `className` sets its size (header-artwork-size.ts). */
export function HeaderTile({ children, className }: { children: ReactNode; className: string }): React.JSX.Element {
  return (
    <span aria-hidden="true" className={classNames("inline-flex items-center justify-center rounded-panel bg-surface shadow-raised", className)} data-header-tile="">
      {children}
    </span>
  );
}
