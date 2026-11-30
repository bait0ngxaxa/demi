"use client";

import { useMobileScreen } from "@/components/app-shell/mobile-screen-provider";

import { Skeleton } from "./skeleton";

/** Placeholder of the MobileTopBar while a stack or flow page streams, so the page does not jump (ADR-0036). */
export function MobileTopBarSkeleton(): React.JSX.Element | null {
  const { kind } = useMobileScreen();
  if (kind === "root") return null;

  return (
    <div aria-hidden="true" className="app-mobile-top-bar sticky top-0 z-30 mb-4 flex items-center gap-1 border-b border-border bg-surface lg:hidden">
      <span className="size-11 shrink-0" />
      <Skeleton className="h-4 w-40 max-w-full" />
    </div>
  );
}
