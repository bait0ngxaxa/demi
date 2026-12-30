import Link from "next/link";
import type { MouseEventHandler } from "react";

import { classNames } from "./class-names";

export type PageHeaderBreadcrumb = {
  label: string;
  href?: string;
};

const breadcrumbFocus = "focus-visible:rounded-control focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-header-surface";

/** PageHeader's breadcrumb list, from lg only. */
export function BreadcrumbTrail({ breadcrumbs, onBreadcrumbClick }: {
  breadcrumbs: readonly PageHeaderBreadcrumb[];
  onBreadcrumbClick?: MouseEventHandler<HTMLAnchorElement>;
}): React.JSX.Element {
  return (
    <ol className="hidden flex-wrap items-center gap-2 text-sm leading-6 text-header-muted lg:flex">
      {breadcrumbs.map((breadcrumb, index) => (
        <li className="flex min-w-0 max-w-full items-start gap-2" key={`${breadcrumb.label}-${index}`}>
          {index > 0 ? <span aria-hidden="true" className="inline-flex min-h-11 shrink-0 items-center">/</span> : null}
          {breadcrumb.href ? (
            <Link
              className={classNames("inline-flex min-h-11 min-w-0 items-center break-words font-semibold text-brand-strong underline decoration-brand-pale underline-offset-4 hover:text-brand", breadcrumbFocus)}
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
