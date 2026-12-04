import { describe, expect, it } from "vitest";

import { resolveHomeArtwork } from "./home-artwork";

describe("Home artwork", () => {
  it.each([
    ["/app/personal/appointments?tab=history", "patient-appointment-history"],
    ["/app/personal/appointments?subject=me&tab=history&hospital=a%26b", "patient-appointment-history"],
    ["/app/family", "family-care"],
    ["/app/personal/medications", "patient-medication-review"],
    ["/app/personal/wellness", "patient-wellness-recording"],
    ["/app/personal?hospital=a%26b#personal-hospital-contact", "hospital-contact"],
    ["/app/appointments?hospitalId=h", "patient-appointment-history"],
    ["/app/appointments/new?hospitalId=h", "appointment-create"],
    ["/app/patients?hospitalId=h", "hospital-patient-directory"],
    ["/app/services?hospitalId=h", "osm-workflow-coordination"],
    ["/app/patients?hospitalId=h&task=service", "osm-workflow-coordination"],
    ["/app/patients/assigned?task=followup&hospitalId=h", "osm-workflow-coordination"],
    ["/app/patients/assigned?hospitalId=h&task=screening", "osm-workflow-coordination"],
    ["/app/users?hospitalId=h", "hospital-user-permissions"],
    ["/app/hospitals/settings?hospitalId=h", "hospital-operations"],
    ["/app/hospitals/content?hospitalId=h", "hospital-reading"],
    ["/app/hospitals/contacts?hospitalId=h", "hospital-contact"],
    ["/app/patients/provision?hospitalId=h", "hospital-patient-import"],
    ["/app/hospitals/knowledge?hospitalId=h", "hospital-publishing"],
    ["/app/hospitals/reporting?hospitalId=h", "hospital-reporting"],
    ["/app/hospitals/reporting?hospitalId=h&scope=network", "hospital-network-reporting"],
    ["/app/hospitals/network?hospitalId=h", "hospital-network-management"],
  ])("resolves the destination %s", (href, artwork) => {
    expect(resolveHomeArtwork(href)).toBe(artwork);
  });

  it.each([
    "/app/more", "/app/settings", "/app/admin/reporting", "/app/personal",
    "/app/personal/appointments", "/app/patients?task=unknown", "/app/patients/assigned",
    "/app/patients/service-requests", "https://example.org/app/family",
  ])("leaves %s to its existing presentation", (href) => {
    expect(resolveHomeArtwork(href)).toBeUndefined();
  });
});
