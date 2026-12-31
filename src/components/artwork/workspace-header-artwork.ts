import type { ApplicationWorkspaceContext } from "@/components/app-shell/navigation-types";
import type { WorkHomeScope } from "@/components/home/work-home-projection";
import type { ArtworkKey } from "@/lib/artwork/registry";

/**
 * Workspace and module header artwork. Every choice reads trusted presentation state that the page already projected; none of
 * it grants, implies or re-derives authority, and none of it reads displayed copy or pathnames.
 */

/** The personal healthcare workspace as a place, not an individual Patient's medical status. */
export const PERSONAL_WORKSPACE_ARTWORK = "patient-workspace" satisfies ArtworkKey;

/** The generic DEMI application identity: no person, check mark, lock or facility, so it implies no access. */
export const NEUTRAL_WORKSPACE_ARTWORK = "workspace-entry" satisfies ArtworkKey;

/** Same workspace identities as the LINE Rich Menu's Hospital and OSM work menus. */
const HOSPITAL_WORKSPACE_ARTWORK = "hospital-operations" satisfies ArtworkKey;
const OSM_WORKSPACE_ARTWORK = "osm-workflow-coordination" satisfies ArtworkKey;

/**
 * Work Home hero artwork, or `undefined` to keep the original header.
 *
 * - `system`: Platform governance keeps its existing presentation.
 * - `none`: no selectable work area (restricted, unavailable or only shared work), so the neutral identity.
 * - `hospital`: a selectable area is an active direct Hospital membership or an active OSM relationship
 *   (ADR-0013 STAFF-04). Not an active OSM there means a Hospital membership. An OSM context carries only care
 *   actions; an OSM context that also carries a Hospital-only action is a conflicting record (Hospital roles and OSM
 *   are mutually exclusive), so it stays neutral rather than guessing.
 */
export function resolveWorkHomeArtwork(
  scope: WorkHomeScope,
  activeOsmHospitalIds: readonly string[],
): ArtworkKey | undefined {
  if (scope.kind === "system") return undefined;
  if (scope.kind === "none") return NEUTRAL_WORKSPACE_ARTWORK;
  if (!activeOsmHospitalIds.includes(scope.hospital.hospitalId)) return HOSPITAL_WORKSPACE_ARTWORK;
  return scope.hospital.actions.every(({ category }) => category === "care") ? OSM_WORKSPACE_ARTWORK : NEUTRAL_WORKSPACE_ARTWORK;
}

/**
 * Mobile root `AppHeader` brand artwork. The client workspace context cannot tell Platform governance from
 * operational work, so only the Personal workspace shows it; `work` and an unresolved context keep the original bar.
 */
export function resolveShellHeaderArtwork(context: ApplicationWorkspaceContext | null): ArtworkKey | undefined {
  return context === "personal" ? NEUTRAL_WORKSPACE_ARTWORK : undefined;
}

/**
 * Primary module landing headers. Each entry reuses the drawing its Home shortcut or LINE action already uses for the
 * same destination; callers opt in explicitly by semantic module, and descendant, detail and transactional screens
 * keep the plain header.
 */
export const MODULE_HEADER_ARTWORK = {
  patientAppointments: "patient-appointment-history",
  patientWellness: "patient-wellness-recording",
  patientMedications: "patient-medication-review",
  patientCare: "patient-care-guidance",
  family: "family-care",
  osmAssignedPatients: "osm-community-workspace",
  workAppointments: "patient-appointment-history",
  serviceCoordination: "osm-workflow-coordination",
  hospitalPatientDirectory: "hospital-patient-directory",
  hospitalReporting: "hospital-reporting",
  hospitalNetworkReporting: "hospital-network-reporting",
  hospitalUsers: "hospital-user-permissions",
  hospitalPublishing: "hospital-publishing",
  hospitalReading: "hospital-reading",
  hospitalNetworkManagement: "hospital-network-management",
  hospitalPatientImport: "hospital-patient-import",
} as const satisfies Record<string, ArtworkKey>;

export type ModuleHeaderArtwork = keyof typeof MODULE_HEADER_ARTWORK;
