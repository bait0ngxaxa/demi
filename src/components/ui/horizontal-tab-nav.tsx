"use client";

import { useEffect, useRef, type FocusEvent, type ReactNode } from "react";

/**
 * Moves the nav's own horizontal scroll so `tab` is fully visible, centred when it can be.
 * It only writes `nav.scrollLeft` (never `scrollIntoView`, which may also scroll the page vertically), instantly, so
 * reduced-motion users see no animation. A tab that is already visible leaves the scroll position untouched.
 */
export function revealTab(nav: HTMLElement, tab: Element): void {
  const navRect = nav.getBoundingClientRect();
  const tabRect = tab.getBoundingClientRect();
  if (tabRect.left >= navRect.left && tabRect.right <= navRect.right) return;

  const tabLeft = tabRect.left - navRect.left + nav.scrollLeft;
  nav.scrollLeft = Math.max(0, tabLeft - (nav.clientWidth - tabRect.width) / 2);
}

/** Keyboard focus only: scrolling on a mouse press would move the link away before the release and lose the click. */
function revealFocusedTab({ currentTarget, target }: FocusEvent<HTMLElement>): void {
  if (target.matches(":focus-visible")) revealTab(currentTarget, target);
}

/**
 * A tab bar of links that scrolls sideways below lg (Patient detail, the appointments work list). On a narrow phone the
 * active tab could start off-screen; this reveals it once, on mount, and then every tab that gets keyboard focus. The tab links stay server-rendered children, and
 * the caller keeps their `aria-current`, hrefs and classes.
 */
export function HorizontalTabNav({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className?: string;
  label: string;
}): React.JSX.Element {
  const navRef = useRef<HTMLElement>(null);

  useEffect(() => {
    const active = navRef.current?.querySelector('[aria-current="page"]');
    if (navRef.current && active) revealTab(navRef.current, active);
  }, []);

  return (
    <nav aria-label={label} className={className} onFocus={revealFocusedTab} ref={navRef}>
      {children}
    </nav>
  );
}
