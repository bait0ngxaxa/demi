import Link from "next/link";
import type { MouseEventHandler } from "react";

import { classNames } from "./class-names";
import { UpBreadcrumbLink } from "./up-breadcrumb-link";

export type PageHeaderBreadcrumb = {
  label: string;
  href?: string;
};

const breadcrumbFocus = "focus-visible:rounded-control focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-header-surface";
const breadcrumbLinkClassName = classNames("inline-flex min-h-11 min-w-0 items-center break-words font-semibold text-brand-strong underline decoration-brand-pale underline-offset-4 hover:text-brand", breadcrumbFocus);

/** PageHeader's breadcrumb list, from lg only. */
export function BreadcrumbTrail({ breadcrumbs, lastLinkIsUp = false, onBreadcrumbClick }: {
  breadcrumbs: readonly PageHeaderBreadcrumb[];
  /** The page has no `back`, so its last linked breadcrumb is the Up target (ADR-0036). */
  lastLinkIsUp?: boolean;
  onBreadcrumbClick?: MouseEventHandler<HTMLAnchorElement>;
}): React.JSX.Element {
  const upIndex = lastLinkIsUp ? breadcrumbs.findLastIndex(({ href }) => Boolean(href)) : -1;
  return (
    <ol className="hidden flex-wrap items-center gap-2 text-sm leading-6 text-header-muted lg:flex">
      {breadcrumbs.map((breadcrumb, index) => (
        <li className="flex min-w-0 max-w-full items-start gap-2" key={`${breadcrumb.label}-${index}`}>
          {index > 0 ? <span aria-hidden="true" className="inline-flex min-h-11 shrink-0 items-center">/</span> : null}
          {breadcrumb.href && index === upIndex ? (
            <UpBreadcrumbLink className={breadcrumbLinkClassName} href={breadcrumb.href} label={breadcrumb.label} onBreadcrumbClick={onBreadcrumbClick} />
          ) : breadcrumb.href ? (
            <Link
              className={breadcrumbLinkClassName}
              href={breadcrumb.href}
              onClick={onBreadcrumbClick}
            >
              {breadcrumb.label}
            </Link>
          ) : (
            <span aria-current={index === breadcrumbs.length - 1 ? "page" : undefined} className="inline-flex min-h-11 min-w-0 items-center break-words">{breadcrumb.label}</span>
          )}
        </li>
      ))}
    </ol>
  );
}
