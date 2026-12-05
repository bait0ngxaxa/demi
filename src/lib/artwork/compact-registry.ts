import { getArtwork, type ArtworkKey } from "./registry";

/**
 * Phase VI.8 compact navigation variants. A compact drawing is a presentation variant of one canonical semantic
 * identity, not a new identity: it keeps the canonical key and file name, redrawn on a 32-unit grid with reduced detail
 * and flat colours taken from the canonical drawing. Only identities with a navigation consumer have a variant.
 */
const compactArtworkKeys = [
  "patient-workspace",
  "patient-appointment-history",
  "patient-care-guidance",
  "patient-wellness-recording",
  "patient-medication-review",
  "family-care",
  "hospital-contact",
  "osm-community-workspace",
  "hospital-patient-directory",
  "osm-workflow-coordination",
  "appointment-create",
  "hospital-patient-import",
  "hospital-reporting",
  "hospital-user-permissions",
  "hospital-publishing",
  "hospital-reading",
  "hospital-network-management",
] as const satisfies readonly ArtworkKey[];

export type CompactArtworkKey = (typeof compactArtworkKeys)[number];

export const COMPACT_ARTWORK_SIZE = 32;
export const COMPACT_ARTWORK_DIRECTORY = "/assets/artwork-compact";
export const COMPACT_ARTWORK_KEYS: readonly CompactArtworkKey[] = compactArtworkKeys;

export type CompactArtwork = Readonly<{
  key: CompactArtworkKey;
  path: `${typeof COMPACT_ARTWORK_DIRECTORY}/${string}.svg`;
  size: typeof COMPACT_ARTWORK_SIZE;
}>;

export function hasCompactArtwork(key: ArtworkKey): key is CompactArtworkKey {
  return (compactArtworkKeys as readonly ArtworkKey[]).includes(key);
}

export function getCompactArtwork(key: CompactArtworkKey): CompactArtwork {
  if (!hasCompactArtwork(key)) throw new Error(`Unknown DEMI compact artwork: ${key}`);
  // Same file name as the canonical drawing, so the two variants cannot drift apart in naming.
  const file = getArtwork(key).path.split("/").pop();
  return { key, path: `${COMPACT_ARTWORK_DIRECTORY}/${file}` as CompactArtwork["path"], size: COMPACT_ARTWORK_SIZE };
}
