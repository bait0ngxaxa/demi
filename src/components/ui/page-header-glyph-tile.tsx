"use client";

import { usePathname } from "next/navigation";

import { getMoreNavigationIcon, MobileNavigationGlyph } from "@/components/app-shell/mobile-navigation-glyph";
import type { MobileNavigationIcon } from "@/components/app-shell/mobile-tab-projection";
import { PAGE_HEADER_GLYPH_TILE } from "@/components/artwork/header-artwork-size";

import { HeaderTile } from "./header-depth";

/**
 * The module's line glyph for a header without artwork. The pathname alone decides: reading the search params would
 * force client rendering, so `?scope=network` shows the reports glyph. A page no module claims shows no tile.
 */
export function PageHeaderGlyphTile({ icon }: { icon?: MobileNavigationIcon }): React.JSX.Element | null {
  const pathname = usePathname();
  const resolved = icon ?? getMoreNavigationIcon(pathname ?? "");
  if (resolved === "default") return null;

  return (
    <HeaderTile className={PAGE_HEADER_GLYPH_TILE.tileClassName}>
      <span className={PAGE_HEADER_GLYPH_TILE.className}><MobileNavigationGlyph icon={resolved} /></span>
    </HeaderTile>
  );
}
