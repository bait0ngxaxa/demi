import type { ReactNode } from "react";

import { classNames } from "./class-names";

/**
 * The one look of a section, list or search that has nothing to show (DESIGN.md EMPTY-STATE). A one-line "ยังไม่มี…"
 * inside a card that holds other content stays plain muted text.
 */
export function EmptyState({ action, children, className, title }: {
  /** One link or button, e.g. "ล้างตัวกรอง". */
  action?: ReactNode;
  /** Muted description; may contain links. */
  children?: ReactNode;
  /** Spacing from the parent only. */
  className?: string;
  title: string;
}): React.JSX.Element {
  return (
    <div className={classNames("rounded-panel border border-dashed border-border bg-surface px-5 py-6 sm:px-7", className)}>
      <p className="font-semibold text-text">{title}</p>
      {children ? <div className="mt-2 text-sm leading-6 text-text-muted">{children}</div> : null}
      {action ? <div className="mt-3">{action}</div> : null}
    </div>
  );
}
