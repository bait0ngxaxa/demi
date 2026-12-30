"use client";

import { useEffect, useRef, useState, type MouseEventHandler } from "react";
import { usePathname } from "next/navigation";

import type { BackFallback } from "@/components/app-shell/back-target";
import { useMobileScreen, type MobileScreen } from "@/components/app-shell/mobile-screen-provider";
import { resolveUpTarget } from "@/components/app-shell/up-navigation";
import { useBackTarget, useUpNavigation } from "@/components/app-shell/use-back-navigation";

import { classNames } from "./class-names";
import { ChevronGlyph, CloseGlyph } from "./glyphs";

type MobileTopBarProps = {
  title: string;
  /** Opts in to the page's opener, or this fallback, as the Up target instead of the breadcrumb. */
  back?: BackFallback;
  /** PageHeader's last breadcrumb with an href: the preferred Up target. */
  breadcrumbHref: string | null;
  /** A page-level exit guard (e.g. unsaved content) that already protects the breadcrumb links. */
  onBreadcrumbClick?: MouseEventHandler<HTMLAnchorElement>;
};

/** Whether the page heading has scrolled under the bar, so the bar shows the title instead (stack screens). */
function useHeadingCovered(bar: React.RefObject<HTMLDivElement | null>, observe: boolean): boolean {
  const [covered, setCovered] = useState(false);

  useEffect(() => {
    const element = bar.current;
    if (!observe || !element) return undefined;
    const next = element.nextElementSibling;
    const heading = next?.matches("h1") ? next : next?.querySelector("h1");
    if (!heading || typeof IntersectionObserver === "undefined") {
      // No page heading to hand over to (e.g. an error boundary), or no observer: the bar shows the title.
      let active = true;
      queueMicrotask(() => {
        if (active) setCovered(true);
      });
      return () => {
        active = false;
      };
    }
    const barHeight = Math.round(element.getBoundingClientRect().height);
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) setCovered(!entry.isIntersecting && entry.boundingClientRect.top < barHeight);
      },
      { rootMargin: `-${barHeight}px 0px 0px 0px` },
    );
    observer.observe(heading);
    return () => observer.disconnect();
  }, [bar, observe]);

  return covered;
}

/**
 * ADR-0036 mobile top bar for stack and flow screens (below lg): Up ("ย้อนกลับ") or Close ("ปิด") and the page title.
 * Root screens keep the DEMI header instead and render nothing here.
 */
export function MobileTopBar(props: MobileTopBarProps): React.JSX.Element | null {
  const { kind, activeTabHref, selectedWorkspace } = useMobileScreen();
  // Root screens (and renders outside the shell) have no bar, and need no router.
  if (kind === "root") return null;
  const { back, ...bar } = props;
  const screen = { kind, activeTabHref, selectedWorkspace };
  return back
    ? <BackMobileTopBar {...bar} back={back} screen={screen} />
    : <MobileTopBarContent {...bar} screen={screen} />;
}

type MobileTopBarContentProps = Omit<MobileTopBarProps, "back"> & {
  screen: Omit<MobileScreen, "kind"> & { kind: "stack" | "flow" };
};

function BackMobileTopBar({ back, ...props }: MobileTopBarContentProps & { back: BackFallback }): React.JSX.Element {
  const { href } = useBackTarget(back);
  return <MobileTopBarContent {...props} breadcrumbHref={href} />;
}

function MobileTopBarContent({
  title,
  breadcrumbHref,
  onBreadcrumbClick,
  screen,
}: MobileTopBarContentProps): React.JSX.Element {
  const { kind, activeTabHref, selectedWorkspace } = screen;
  const pathname = usePathname() ?? "";
  const bar = useRef<HTMLDivElement>(null);
  const headingCovered = useHeadingCovered(bar, kind === "stack");

  const target = resolveUpTarget({ kind, breadcrumbHref, activeTabHref, pathname, workspace: selectedWorkspace });
  const { onClick, dialog } = useUpNavigation(target, onBreadcrumbClick);
  const titleVisible = kind === "flow" || headingCovered;

  return (
    <div
      className="app-mobile-top-bar sticky top-0 z-30 mb-4 flex items-center gap-1 border-b border-border bg-surface lg:hidden"
      data-mobile-top-bar={kind}
      ref={bar}
    >
      {target ? (
        <a
          aria-label={kind === "flow" ? "ปิด" : "ย้อนกลับ"}
          className="inline-flex size-11 shrink-0 items-center justify-center rounded-control text-text transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-focus-ring motion-reduce:transition-none"
          data-up-navigation=""
          href={target}
          onClick={onClick}
        >
          {kind === "flow" ? <CloseGlyph className="size-6" /> : <ChevronGlyph className="size-6" direction="left" />}
        </a>
      ) : (
        <span aria-hidden="true" className="size-11 shrink-0" />
      )}
      <p
        aria-hidden={titleVisible ? undefined : true}
        className={classNames(
          "min-w-0 flex-1 truncate pe-2 text-base font-semibold text-text transition-opacity duration-150 motion-reduce:transition-none",
          titleVisible ? "opacity-100" : "opacity-0",
        )}
      >
        {title}
      </p>
      {dialog}
    </div>
  );
}
