import type { CompactArtworkKey } from "@/lib/artwork/compact-registry";

/**
 * Phase VI.8 Hybrid Navigation: the compact identity of a projected navigation destination, shown only while that
 * destination is active. Keys are destination hrefs as the navigation projection writes them, never labels, glyphs or
 * permissions, and the href itself is never changed. Utility destinations (More, profile, settings, support), Platform
 * governance (`/app/admin/*`) and the Work Home are deliberately absent: the Work Home is also the Platform governance
 * Home, and the client cannot tell the two apart (the same rule as the Phase VI.7 `AppHeader`).
 */
const navigationArtwork: Readonly<Partial<Record<string, CompactArtworkKey>>> = {
  "/app/personal": "patient-workspace",
  "/app/personal#personal-hospital-contact": "hospital-contact",
  "/app/personal/appointments": "patient-appointment-history",
  "/app/personal/appointments?tab=history": "patient-appointment-history",
  "/app/personal/care": "patient-care-guidance",
  "/app/personal/wellness": "patient-wellness-recording",
  "/app/personal/medications": "patient-medication-review",
  "/app/family": "family-care",
  "/app/appointments": "patient-appointment-history",
  "/app/appointments/new": "appointment-create",
  "/app/patients/assigned": "osm-community-workspace",
  "/app/patients": "hospital-patient-directory",
  "/app/services": "osm-workflow-coordination",
  "/app/patients/provision": "hospital-patient-import",
  "/app/hospitals/reporting": "hospital-reporting",
  "/app/users": "hospital-user-permissions",
  "/app/hospitals/knowledge": "hospital-publishing",
  "/app/hospitals/content": "hospital-reading",
  "/app/hospitals/network": "hospital-network-management",
  "/app/hospitals/contacts": "hospital-contact",
};

/**
 * Resolves the compact identity of a navigation item or tab href, or `undefined` to keep its existing glyph.
 *
 * - A fragment is part of the identity only on `/app/personal` (the Hospital contact section of the Personal Home).
 * - `/app/personal/appointments` keeps its `tab` (the hub and its history tab); any other tab keeps the glyph.
 * - `/app/hospitals/reporting?scope=network` is network reporting, which has no navigation entry, so it keeps the glyph
 *   rather than borrowing the Hospital report's identity.
 * - Legacy `task` modes keep the glyph, except the service redirects of the directory and assigned list.
 * - Other parameters, such as a Hospital locator, do not change the destination's identity.
 */
export function resolveNavigationArtwork(href: string | null | undefined): CompactArtworkKey | undefined {
  if (!href?.startsWith("/app/")) return undefined;
  const [destination = "", fragment] = href.split("#", 2);
  const [rawPath = "", query] = destination.split("?", 2);
  const path = rawPath.replace(/\/+$/u, "");
  const params = new URLSearchParams(query);
  if (fragment !== undefined) return path === "/app/personal" ? navigationArtwork[`${path}#${fragment}`] : undefined;
  const task = params.get("task");
  if (task !== null) {
    return (path === "/app/patients" && task === "service") ||
      (path === "/app/patients/assigned" && (task === "followup" || task === "screening"))
      ? navigationArtwork["/app/services"]
      : undefined;
  }
  if (path === "/app/personal/appointments") {
    const tab = params.get("tab");
    return tab === null ? navigationArtwork[path] : navigationArtwork[`${path}?tab=${tab}`];
  }
  if (path === "/app/hospitals/reporting" && params.has("scope")) return undefined;
  return navigationArtwork[path];
}
