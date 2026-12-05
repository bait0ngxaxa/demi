import { describe, expect, it } from "vitest";

import { COMPACT_ARTWORK_KEYS } from "@/lib/artwork/compact-registry";

import { resolveNavigationArtwork } from "./navigation-artwork";

describe("resolveNavigationArtwork (Phase VI.8 Hybrid Navigation)", () => {
  it.each([
    ["/app/personal", "patient-workspace"],
    ["/app/personal#personal-hospital-contact", "hospital-contact"],
    ["/app/personal/appointments", "patient-appointment-history"],
    ["/app/personal/appointments?tab=history", "patient-appointment-history"],
    ["/app/personal/care", "patient-care-guidance"],
    ["/app/personal/wellness", "patient-wellness-recording"],
    ["/app/personal/medications", "patient-medication-review"],
    ["/app/family", "family-care"],
    ["/app/appointments", "patient-appointment-history"],
    ["/app/appointments/new", "appointment-create"],
    ["/app/patients/assigned", "osm-community-workspace"],
    ["/app/patients", "hospital-patient-directory"],
    ["/app/services", "osm-workflow-coordination"],
    ["/app/patients/provision", "hospital-patient-import"],
    ["/app/hospitals/reporting", "hospital-reporting"],
    ["/app/users", "hospital-user-permissions"],
    ["/app/hospitals/knowledge", "hospital-publishing"],
    ["/app/hospitals/content", "hospital-reading"],
    ["/app/hospitals/network", "hospital-network-management"],
    ["/app/hospitals/contacts", "hospital-contact"],
  ])("maps the destination %s to %s", (href, artwork) => {
    expect(resolveNavigationArtwork(href)).toBe(artwork);
  });

  it("uses every compact variant: no registered drawing lacks a navigation consumer", () => {
    const hrefs = [
      "/app/personal", "/app/personal#personal-hospital-contact", "/app/personal/appointments", "/app/personal/care",
      "/app/personal/wellness", "/app/personal/medications", "/app/family", "/app/appointments/new",
      "/app/patients/assigned", "/app/patients", "/app/services", "/app/patients/provision", "/app/hospitals/reporting",
      "/app/users", "/app/hospitals/knowledge", "/app/hospitals/content", "/app/hospitals/network",
    ];
    expect(new Set(hrefs.map(resolveNavigationArtwork))).toEqual(new Set(COMPACT_ARTWORK_KEYS));
  });

  it("keeps the glyph of the Work Home, which is also the Platform governance Home", () => {
    expect(resolveNavigationArtwork("/app")).toBeUndefined();
    expect(resolveNavigationArtwork("/app/")).toBeUndefined();
  });

  it.each([
    "/app/admin/hospitals", "/app/admin/reporting", "/app/admin/hospital-onboarding", "/app/admin/recovery",
    "/app/admin/support",
  ])("keeps the Platform governance glyph for %s", (href) => {
    expect(resolveNavigationArtwork(href)).toBeUndefined();
  });

  it.each([
    "/app/more", "/app/settings", "/app/support", "/app/personal/profile", "/app/hospitals/settings",
    "/app/personal/health", "/app/personal/services", "/app/personal/measurements", "/app/personal/news",
    "/app/personal/knowledge", "/app/patients/assign-osm", "/app/patients/service-requests", "/app/workforce",
  ])("keeps the existing glyph for utility or unmapped destination %s", (href) => {
    expect(resolveNavigationArtwork(href)).toBeUndefined();
  });

  it("separates destinations that share a glyph, without reading labels", () => {
    // Same `care` glyph: Patient health information, the Patient services menu and Work service coordination.
    expect(resolveNavigationArtwork("/app/personal/health")).toBeUndefined();
    expect(resolveNavigationArtwork("/app/personal/care")).toBe("patient-care-guidance");
    expect(resolveNavigationArtwork("/app/services")).toBe("osm-workflow-coordination");
    // Same `patients` glyph: the OSM assigned list and the Hospital directory.
    expect(resolveNavigationArtwork("/app/patients/assigned")).toBe("osm-community-workspace");
    expect(resolveNavigationArtwork("/app/patients")).toBe("hospital-patient-directory");
    // Same `reports` glyph: Hospital reporting and Platform reporting.
    expect(resolveNavigationArtwork("/app/admin/reporting")).toBeUndefined();
    // Same `home` glyph: Personal Home and Work Home.
    expect(resolveNavigationArtwork("/app/personal")).toBe("patient-workspace");
    expect(resolveNavigationArtwork("/app")).toBeUndefined();
  });

  it("reads query-sensitive destinations exactly", () => {
    expect(resolveNavigationArtwork("/app/personal/appointments?tab=upcoming")).toBeUndefined();
    expect(resolveNavigationArtwork("/app/hospitals/reporting?scope=network")).toBeUndefined();
    expect(resolveNavigationArtwork("/app/hospitals/reporting?scope=hospital")).toBeUndefined();
    expect(resolveNavigationArtwork("/app/patients?task=service")).toBe("osm-workflow-coordination");
    expect(resolveNavigationArtwork("/app/patients/assigned?task=followup")).toBe("osm-workflow-coordination");
    expect(resolveNavigationArtwork("/app/patients/assigned?task=screening")).toBe("osm-workflow-coordination");
    expect(resolveNavigationArtwork("/app/patients/assigned?task=acceptance")).toBeUndefined();
    expect(resolveNavigationArtwork("/app/patients?hospitalId=H-1")).toBe("hospital-patient-directory");
    expect(resolveNavigationArtwork("/app/appointments?hospitalId=H-1")).toBe("patient-appointment-history");
    expect(resolveNavigationArtwork("/app/personal#other-section")).toBeUndefined();
    expect(resolveNavigationArtwork("/app/family#members")).toBeUndefined();
  });

  it("resolves only in-application paths and never prefix-matches a sibling", () => {
    for (const href of [null, undefined, "", "app/personal", "https://example.test/app/personal", "/apps/personal",
      "/app/personalx", "/app/patients/provisional", "/app/users-old"]) {
      expect(resolveNavigationArtwork(href), String(href)).toBeUndefined();
    }
  });
});
