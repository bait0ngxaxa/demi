import type { ArtworkKey } from "@/lib/artwork/registry";

const homeArtwork: Readonly<Partial<Record<string, ArtworkKey>>> = {
  "/app/personal/appointments?tab=history": "patient-appointment-history",
  "/app/family": "family-care",
  "/app/personal/medications": "patient-medication-review",
  "/app/personal/wellness": "patient-wellness-recording",
  "/app/personal#personal-hospital-contact": "hospital-contact",
  "/app/appointments": "patient-appointment-history",
  "/app/appointments/new": "appointment-create",
  "/app/patients": "hospital-patient-directory",
  "/app/services": "osm-workflow-coordination",
  "/app/users": "hospital-user-permissions",
  "/app/hospitals/settings": "hospital-operations",
  "/app/hospitals/content": "hospital-reading",
  "/app/hospitals/contacts": "hospital-contact",
  "/app/patients/provision": "hospital-patient-import",
  "/app/hospitals/knowledge": "hospital-publishing",
  "/app/hospitals/reporting": "hospital-reporting",
  "/app/hospitals/reporting?scope=network": "hospital-network-reporting",
  "/app/hospitals/network": "hospital-network-management",
};

/** Resolve the meaning of a projected Home link without altering its locator or href. */
export function resolveHomeArtwork(href: string): ArtworkKey | undefined {
  if (!href.startsWith("/app/")) return undefined;
  const [destination, fragment] = href.split("#", 2);
  const [path = "", query] = destination?.split("?", 2) ?? [];
  const params = new URLSearchParams(query);
  const task = params.get("task");
  // Keep legacy service redirects distinct from the directory. Other task modes retain their glyph.
  if (task !== null) {
    if ((path === "/app/patients" && task === "service") ||
      (path === "/app/patients/assigned" && (task === "followup" || task === "screening"))) {
      return homeArtwork["/app/services"];
    }
    return undefined;
  }
  if (path === "/app/personal") return homeArtwork[`${path}#${fragment ?? ""}`];
  if (path === "/app/personal/appointments") return homeArtwork[`${path}?tab=${params.get("tab") ?? ""}`];
  if (path === "/app/hospitals/reporting" && params.get("scope") === "network") {
    return homeArtwork[`${path}?scope=network`];
  }
  return homeArtwork[path];
}
