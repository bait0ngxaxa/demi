import { getArtwork, type ArtworkKey } from "@/lib/artwork/registry";

/** Use next to visible destination text. Square dimensions reserve space before the SVG loads. */
export function CanonicalArtwork({
  artwork,
  className,
  size,
}: {
  artwork: ArtworkKey;
  className?: string;
  size: number;
}): React.JSX.Element {
  const { path } = getArtwork(artwork);
  // The bundled vector renders directly at its display size without an image optimizer or client script.
  // eslint-disable-next-line @next/next/no-img-element
  return <img alt="" aria-hidden="true" className={className} loading="lazy" src={path} width={size} height={size} />;
}
