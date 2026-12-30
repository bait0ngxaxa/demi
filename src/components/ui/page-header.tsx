import type { MouseEventHandler, ReactNode } from "react";

import { CanonicalArtwork } from "@/components/artwork/canonical-artwork";
import type { BackFallback } from "@/components/app-shell/back-target";
import type { MobileNavigationIcon } from "@/components/app-shell/mobile-tab-projection";
import { PAGE_HEADER_ARTWORK, PAGE_HEADER_GLYPH_TILE } from "@/components/artwork/header-artwork-size";
import type { ArtworkKey } from "@/lib/artwork/registry";

import { BackBreadcrumbRow } from "./back-control";
import { BreadcrumbTrail, type PageHeaderBreadcrumb } from "./breadcrumb-trail";
import { classNames } from "./class-names";
import { HeaderBackdrop, HeaderTile } from "./header-depth";
import { MobileTopBar } from "./mobile-top-bar";
import { PageHeaderGlyphTile } from "./page-header-glyph-tile";
import { PersonNameText } from "./person-name-text";

type PageHeaderProps = {
  title: string;
  description?: string;
  breadcrumbs?: readonly PageHeaderBreadcrumb[];
  /**
   * Opts in to going back to the page this one was opened from, or to this fallback when that is unknown (ADR-0036):
   * the Up/Close target below lg and "‹ กลับไป…" before the breadcrumbs from lg.
   */
  back?: BackFallback;
  actions?: ReactNode;
  /** Hides `actions` below lg, for a badge that only repeats what the mobile tab already says. */
  hideActionsBelowLg?: boolean;
  context?: ReactNode;
  onBreadcrumbClick?: MouseEventHandler<HTMLAnchorElement>;
  /**
   * Decorative module identity on a raised tile beside the title (52px, 56px from lg). Only primary module landing pages opt in; it
   * never enters the MobileTopBar.
   */
  artwork?: ArtworkKey;
  /**
   * Line glyph on the tile of a header without artwork. Omit it to use the glyph of the module in the current
   * pathname; name one where no module matches, or pass `null` for no tile.
   */
  icon?: MobileNavigationIcon | null;
  /**
   * The title is a person's name: its parts wrap only between words and the heading is not balanced, which would
   * move the break into the name (DESIGN.md Typography). The mobile top bar keeps its one-line ellipsis.
   */
  titleIsPersonName?: boolean;
};

export function PageHeader({
  title,
  description,
  breadcrumbs,
  back,
  actions,
  hideActionsBelowLg = false,
  context,
  onBreadcrumbClick,
  artwork,
  icon,
  titleIsPersonName = false,
}: PageHeaderProps): React.JSX.Element {
  const upHref = breadcrumbs?.findLast(({ href }) => Boolean(href))?.href ?? null;
  const heading = (
    <h1 className={classNames(titleIsPersonName ? undefined : "text-balance", "min-w-0 flex-1 break-words text-2xl font-bold tracking-[-0.03em] text-brand-deep sm:text-3xl", (artwork ? PAGE_HEADER_ARTWORK : PAGE_HEADER_GLYPH_TILE).titleClassName)}>
      {titleIsPersonName ? <PersonNameText name={title} /> : title}
    </h1>
  );

  return (
    <>
      <MobileTopBar back={back} breadcrumbHref={upHref} onBreadcrumbClick={onBreadcrumbClick} title={title} />
      <header className="relative rounded-[16px] border border-header-border bg-header-surface px-5 pb-5 pt-5 sm:px-6 lg:px-7 lg:pb-6 lg:pt-5">
        <HeaderBackdrop />
        {back ? (
          <BackBreadcrumbRow back={back} breadcrumbs={breadcrumbs ?? []} onBreadcrumbClick={onBreadcrumbClick} />
        ) : breadcrumbs?.length ? (
          <nav aria-label="ลำดับหน้า" className="relative mb-4 hidden lg:block">
            <BreadcrumbTrail breadcrumbs={breadcrumbs} lastLinkIsUp onBreadcrumbClick={onBreadcrumbClick} />
          </nav>
        ) : null}
        <div className="relative flex min-w-0 flex-wrap items-end justify-between gap-5">
          <div className="min-w-0 basis-80 flex-1">
            {/* Only the title shares the row, so the description, context and actions keep their full width. */}
            <div className="flex min-w-0 items-start gap-3 lg:gap-4">
              {artwork ? (
                <HeaderTile className={PAGE_HEADER_ARTWORK.tileClassName}>
                  <CanonicalArtwork artwork={artwork} className={PAGE_HEADER_ARTWORK.className} size={PAGE_HEADER_ARTWORK.size} />
                </HeaderTile>
              ) : icon === null ? null : <PageHeaderGlyphTile icon={icon} />}
              {heading}
            </div>
            {description ? <p className="type-readable mt-1.5 break-words text-[15px] leading-6 text-header-muted sm:text-base sm:leading-7">{description}</p> : null}
            {context != null ? <div className="mt-3 min-w-0">{context}</div> : null}
          </div>
          {actions ? <div className={classNames("max-w-full shrink-0 sm:ml-auto", hideActionsBelowLg ? "max-lg:hidden" : undefined)}>{actions}</div> : null}
        </div>
      </header>
    </>
  );
}
