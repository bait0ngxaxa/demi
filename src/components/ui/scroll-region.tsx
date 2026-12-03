"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { classNames } from "./class-names";

/**
 * Makes a horizontal scroller with non-focusable items keyboard reachable while it overflows.
 * Rows of links, buttons, or tabs can use a plain scroller because focusing an item brings it into view.
 */
export function ScrollRegion({
  children,
  className,
  label,
}: {
  children: ReactNode;
  className: string;
  label: string;
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);

  useEffect(() => {
    const region = ref.current;
    if (!region) return;

    const measure = (): void => {
      const { overflowX } = getComputedStyle(region);
      setScrollable((overflowX === "auto" || overflowX === "scroll") && region.scrollWidth > region.clientWidth + 1);
    };

    measure();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    if (observer) {
      observer.observe(region);
      for (const child of region.children) observer.observe(child);
    }
    // Breakpoint styles can change even when the observed boxes keep their dimensions.
    window.addEventListener("resize", measure);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [children, className]);

  return (
    <div
      aria-label={scrollable ? label : undefined}
      className={classNames("relative", className, scrollable && "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring")}
      ref={ref}
      role={scrollable ? "region" : undefined}
      tabIndex={scrollable ? 0 : undefined}
    >
      {children}
    </div>
  );
}
