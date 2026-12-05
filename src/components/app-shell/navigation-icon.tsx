import { CompactNavigationArtwork } from "@/components/artwork/compact-navigation-artwork";
import { resolveNavigationArtwork } from "@/components/artwork/navigation-artwork";

import { MobileNavigationGlyph } from "./mobile-navigation-glyph";
import type { MobileNavigationIcon } from "./mobile-tab-projection";

/**
 * Phase VI.8 Hybrid Navigation icon slot. The active destination shows its compact artwork when it has one; inactive,
 * utility, governance and unmapped destinations keep their line glyph. `active` comes from the existing resolvers and
 * `href` is the projected destination (never a pending-action override), so the artwork decides nothing itself.
 */
export function NavigationIcon({
  active,
  href,
  icon,
}: {
  active: boolean;
  href: string | null;
  icon: MobileNavigationIcon;
}): React.JSX.Element {
  const artwork = active ? resolveNavigationArtwork(href) : undefined;
  return artwork ? <CompactNavigationArtwork artwork={artwork} /> : <MobileNavigationGlyph icon={icon} />;
}
