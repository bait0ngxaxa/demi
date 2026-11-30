import Link from "next/link";
import type { ReactNode } from "react";

import { classNames } from "./class-names";
import { ChevronGlyph } from "./glyphs";

export type ListRowTone = "brand" | "warning" | "info" | "neutral";

/** Icon tile tints; every pair keeps the icon at least 3:1 on its tile (DESIGN.md ListRow). */
const LEADING_TONE_CLASS: Readonly<Record<ListRowTone, string>> = {
  brand: "bg-brand-soft text-brand-strong",
  warning: "bg-warning-soft text-warning",
  info: "bg-info-soft text-info",
  neutral: "bg-surface-muted text-text-muted",
};

/**
 * DESIGN.md ListRow: a bordered list of navigation rows. Each row is one link, so the list reads as
 * "list, N items" and every row is a single tab stop.
 */
export function ListSection({
  title,
  titleId,
  children,
  className,
}: {
  title?: string;
  /** Labels the section when a title is given. */
  titleId?: string;
  children: ReactNode;
  className?: string;
}): React.JSX.Element {
  const list = (
    <ul className={classNames("divide-y divide-border overflow-hidden rounded-panel border border-border bg-surface", title ? "mt-3" : undefined)}>
      {children}
    </ul>
  );
  if (!title) return <div className={classNames("min-w-0", className)}>{list}</div>;
  return (
    <section aria-labelledby={titleId} className={classNames("min-w-0", className)}>
      <h2 className="text-lg font-semibold text-text" id={titleId}>{title}</h2>
      {list}
    </section>
  );
}

/**
 * One row of a `ListSection`. The whole row is the link; its accessible name is the title followed by the
 * meta line. Put no other interactive content inside: `trailing` is decoration only.
 */
export function ListRow({
  href,
  title,
  meta,
  leading,
  tone = "neutral",
  trailing,
}: {
  href: string;
  title: ReactNode;
  meta?: ReactNode;
  /** A 20px icon (aria-hidden), shown on a 40×40 tile tinted by `tone`. */
  leading?: ReactNode;
  tone?: ListRowTone;
  /** Defaults to a right chevron. */
  trailing?: ReactNode;
}): React.JSX.Element {
  return (
    <li>
      <Link
        className="flex min-h-[64px] items-center gap-3 px-4 py-3 text-text transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-focus-ring motion-reduce:transition-none"
        href={href}
      >
        {leading ? (
          <span aria-hidden="true" className={classNames("flex size-10 shrink-0 items-center justify-center rounded-control", LEADING_TONE_CLASS[tone])} data-list-row-tone={tone}>
            {leading}
          </span>
        ) : null}
        <span className="min-w-0 flex-1">
          <span className="block break-words text-[15px] font-semibold leading-6">{title}</span>
          {/* The space keeps title and meta apart in the link's text alternative. */}
          {meta ? <>{" "}<span className="block break-words text-sm leading-5 text-text-muted">{meta}</span></> : null}
        </span>
        <span aria-hidden="true" className="shrink-0 text-text-muted">
          {trailing ?? <ChevronGlyph direction="right" />}
        </span>
      </Link>
    </li>
  );
}
