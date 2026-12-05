"use client";

import { CanonicalArtwork } from "@/components/artwork/canonical-artwork";
import { resolveShellHeaderArtwork } from "@/components/artwork/workspace-header-artwork";

import { MobileWorkspaceLabel } from "./mobile-workspace-label";
import { useMobileScreen } from "./mobile-screen-provider";
import { useNavigationWorkspaceContext } from "./navigation-workspace-provider";

/**
 * Mobile and tablet header of root screens (ADR-0036); stack and flow screens show the MobileTopBar instead. At lg+
 * the sidebar brand row and identity row carry this context (UI-4.1).
 */
export function AppHeader(): React.JSX.Element | null {
  const { kind } = useMobileScreen();
  const artwork = resolveShellHeaderArtwork(useNavigationWorkspaceContext());
  if (kind !== "root") return null;
  const brand = (
    <>
      <p className="text-lg font-bold tracking-[-0.03em] text-text">DEMI</p>
      <MobileWorkspaceLabel />
    </>
  );

  return (
    <header className="app-shell-header app-shell-horizontal-gutter sticky top-0 z-30 flex min-h-app-mobile-bar items-center justify-between gap-4 border-b border-border bg-surface px-4 sm:px-6 lg:hidden">
      {artwork ? (
        // 32px fits beside the two text lines inside the 56px bar, so the bar keeps its height.
        <div className="flex min-w-0 items-center gap-2.5">
          <CanonicalArtwork artwork={artwork} className="size-8 shrink-0" size={32} />
          <div className="min-w-0">{brand}</div>
        </div>
      ) : (
        <div className="min-w-0">{brand}</div>
      )}
    </header>
  );
}
