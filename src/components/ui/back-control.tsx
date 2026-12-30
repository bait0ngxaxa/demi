"use client";

import type { MouseEventHandler, ReactNode } from "react";
import Link from "next/link";

import type { BackFallback } from "@/components/app-shell/back-target";
import { pathnameOf } from "@/components/app-shell/mobile-screen-kind";
import { useBackTarget, useUpNavigation } from "@/components/app-shell/use-back-navigation";

import { BreadcrumbTrail, type PageHeaderBreadcrumb } from "./breadcrumb-trail";
import { buttonClassName, type ButtonSize } from "./button";
import { classNames } from "./class-names";
import { ChevronGlyph } from "./glyphs";

type BackButtonProps = BackFallback & {
  className?: string;
  size?: ButtonSize;
  /** Replaces the destination's name, for a form's "ยกเลิก". */
  label?: string;
};

/** The page's back control as a secondary button: the same target and guards as the header's (ADR-0036). */
export function BackButton({ fallbackHref, fallbackLabel, className, size, label }: BackButtonProps): React.JSX.Element {
  const target = useBackTarget({ fallbackHref, fallbackLabel });
  const { onClick, dialog } = useUpNavigation(target.href);

  return (
    <>
      <a
        className={buttonClassName({ variant: "secondary", size, className })}
        data-back-button=""
        data-up-navigation=""
        href={target.href}
        onClick={onClick}
      >
        {label ?? target.label}
      </a>
      {dialog}
    </>
  );
}

type OtherPageLinkProps = {
  /** The page's own `back`. */
  back: BackFallback;
  children: ReactNode;
  href: string;
};

/** A link next to `BackButton` that says what it opens. It is left out when the back button already goes there. */
export function OtherPageLink({ back, children, href }: OtherPageLinkProps): React.JSX.Element | null {
  const target = useBackTarget(back);
  if (pathnameOf(href) === pathnameOf(target.href)) return null;

  return (
    <Link className={buttonClassName({ variant: "secondary" })} href={href} prefetch={false}>
      {children}
    </Link>
  );
}

type BackBreadcrumbRowProps = {
  back: BackFallback;
  breadcrumbs: readonly PageHeaderBreadcrumb[];
  onBreadcrumbClick?: MouseEventHandler<HTMLAnchorElement>;
};

/** From lg: "‹ กลับไป…" before the breadcrumbs, without the breadcrumb that opens the same page. */
export function BackBreadcrumbRow({ back, breadcrumbs, onBreadcrumbClick }: BackBreadcrumbRowProps): React.JSX.Element {
  const target = useBackTarget(back);
  const { onClick, dialog } = useUpNavigation(target.href, onBreadcrumbClick);
  const others = breadcrumbs.filter(({ href }) => !href || pathnameOf(href) !== pathnameOf(target.href));

  return (
    <div className="relative mb-4 hidden flex-wrap items-center gap-x-4 text-sm leading-6 lg:flex">
      <a
        className={classNames(
          "inline-flex min-h-11 items-center gap-1 font-semibold text-brand-strong hover:text-brand",
          "focus-visible:rounded-control focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-header-surface",
        )}
        data-header-back=""
        data-up-navigation=""
        href={target.href}
        onClick={onClick}
      >
        <ChevronGlyph className="-ms-1 size-5 shrink-0" direction="left" />
        {target.label}
      </a>
      {others.length > 0 ? (
        <nav aria-label="ลำดับหน้า" className="min-w-0 border-s border-header-border ps-4">
          <BreadcrumbTrail breadcrumbs={others} onBreadcrumbClick={onBreadcrumbClick} />
        </nav>
      ) : null}
      {dialog}
    </div>
  );
}
