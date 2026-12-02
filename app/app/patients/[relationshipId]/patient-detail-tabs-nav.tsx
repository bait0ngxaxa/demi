"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Moves the nav's own horizontal scroll so the `aria-current="page"` link is fully visible, centred when it can be.
 * It only writes `nav.scrollLeft` (never `scrollIntoView`, which may also scroll the page vertically), instantly, so
 * reduced-motion users see no animation. A link that is already visible leaves the scroll position untouched.
 */
export function revealActiveTab(nav: HTMLElement): void {
  const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
  if (!active) return;

  const navRect = nav.getBoundingClientRect();
  const activeRect = active.getBoundingClientRect();
  if (activeRect.left >= navRect.left && activeRect.right <= navRect.right) return;

  const activeLeft = activeRect.left - navRect.left + nav.scrollLeft;
  nav.scrollLeft = Math.max(0, activeLeft - (nav.clientWidth - activeRect.width) / 2);
}

/**
 * The Patient detail tab bar. Below lg the tabs scroll sideways, and on a narrow phone the active tab (for example
 * "จัดการ") could start off-screen; this reveals it once, on mount. The tab links stay server-rendered children.
 */
export function PatientDetailTabsNav({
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
    if (navRef.current) revealActiveTab(navRef.current);
  }, []);

  return (
    <nav aria-label={label} className={className} ref={navRef}>
      {children}
    </nav>
  );
}
