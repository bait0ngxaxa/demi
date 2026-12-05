import { getCompactArtwork, type CompactArtworkKey } from "@/lib/artwork/compact-registry";

/**
 * Decorative compact artwork for a navigation link that already has an accessible name. It is drawn larger than the
 * 20 px glyph slot it replaces and pulls itself back with negative margins, so the slot, the label and the pending dot
 * keep the exact positions they have with the glyph.
 */
export function CompactNavigationArtwork({ artwork }: { artwork: CompactArtworkKey }): React.JSX.Element {
  const { path } = getCompactArtwork(artwork);
  // Static local vector at its display size: no image optimizer, client script or layout shift.
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt="" aria-hidden="true" className="-m-0.5 size-6 max-w-none shrink-0" decoding="async" draggable={false} src={path} width={24} height={24} />;
}
