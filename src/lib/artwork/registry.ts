const artworkFiles = {
  "patient-appointment-consultation": "appointment-check.svg",
  "patient-appointment-history": "appointment-history.svg",
  "patient-wellness-recording": "wellness.svg",
  "patient-medication-review": "medication.svg",
  "patient-care-guidance": "patient-care.svg",
  "patient-workspace": "patient-workspace.svg",
  "osm-community-workspace": "osm-patients.svg",
  "osm-home-visit": "osm-service.svg",
  "osm-workflow-coordination": "osm-workspace.svg",
  "hospital-operations": "hospital-workspace.svg",
  "account-linking": "account-link.svg",
  "family-care": "family-care.svg",
  "hospital-contact": "hospital-contact.svg",
  "appointment-create": "appointment-create.svg",
  "hospital-patient-directory": "hospital-patient-directory.svg",
  "hospital-reporting": "hospital-reporting.svg",
  "hospital-network-reporting": "hospital-network-reporting.svg",
  "hospital-user-permissions": "hospital-user-permissions.svg",
  "hospital-publishing": "hospital-publishing.svg",
  "hospital-patient-import": "hospital-patient-import.svg",
  "hospital-network-management": "hospital-network-management.svg",
  "hospital-reading": "hospital-reading.svg",
  "workspace-entry": "workspace-entry.svg",
} as const;

export type ArtworkKey = keyof typeof artworkFiles;

export const ARTWORK_SIZE = 128;
export const ARTWORK_DIRECTORY = "/assets/artwork";
export const ARTWORK_KEYS: readonly ArtworkKey[] = Object.keys(artworkFiles) as ArtworkKey[];

export type Artwork = Readonly<{ key: ArtworkKey; path: `${typeof ARTWORK_DIRECTORY}/${string}.svg`; size: typeof ARTWORK_SIZE }>;

export function getArtwork(key: ArtworkKey): Artwork {
  if (!Object.hasOwn(artworkFiles, key)) throw new Error(`Unknown DEMI artwork: ${key}`);
  return { key, path: `${ARTWORK_DIRECTORY}/${artworkFiles[key]}`, size: ARTWORK_SIZE };
}
