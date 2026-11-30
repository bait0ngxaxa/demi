"use client";

import { MobileWorkspaceLabel } from "./mobile-workspace-label";
import { useMobileScreen } from "./mobile-screen-provider";

/**
 * Mobile and tablet header of root screens (ADR-0036); stack and flow screens show the MobileTopBar instead. At lg+
 * the sidebar brand row and identity row carry this context (UI-4.1).
 */
export function AppHeader(): React.JSX.Element | null {
  const { kind } = useMobileScreen();
  if (kind !== "root") return null;

  return (
    <header className="app-shell-header app-shell-horizontal-gutter sticky top-0 z-30 flex min-h-app-mobile-bar items-center justify-between gap-4 border-b border-border bg-surface px-4 sm:px-6 lg:hidden">
      <div className="min-w-0">
        <p className="text-lg font-bold tracking-[-0.03em] text-text">DEMI</p>
        <MobileWorkspaceLabel />
      </div>
    </header>
  );
}
