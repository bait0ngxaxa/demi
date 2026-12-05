import { HospitalStatus, MembershipStatus, MembershipType, Profession, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { resolveNavigationArtwork } from "@/components/artwork/navigation-artwork";
import type { ActorHospitalWorkspace } from "@/modules/auth/services/actor-workspace-service";
import type { ActorContext } from "@/modules/auth/types/actor-context";

import { projectApplicationNavigation } from "./application-navigation";
import { projectMobileNavigation } from "./mobile-tab-projection";

// Phase VI.8: compact artwork is applied after projection. These cases run the real navigation and mobile tab
// projections for representative actors and pin which projected destinations carry an identity. Every expected value
// is declared here from the approved mapping; none is read back from the resolver.
const hospitalId = "11111111-1111-4111-8111-111111111111";
const membership = (membershipType: MembershipType) => ({
  hospitalId, membershipType, profession: Profession.NURSE, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE,
});
const osm = { hospitalId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE };
const actor = (roles: Role[], overrides: Partial<ActorContext> = {}): ActorContext => ({
  userId: "22222222-2222-4222-8222-222222222222", personId: "33333333-3333-4333-8333-333333333333", roles,
  hospitalMemberships: [], osmHospitalRelationships: [], ...overrides,
});
const parentWorkspace: ActorHospitalWorkspace = {
  hospitalId, hospitalCode: "H", hospitalName: "โรงพยาบาลแม่ข่าย", hospitalStatus: HospitalStatus.ACTIVE,
  network: { hospitalId, name: "เครือข่าย" }, networkRole: "PARENT", hasActiveDirectChildren: true,
};

const PERSONAL = {
  "/app/personal": "patient-workspace",
  "/app/personal/appointments": "patient-appointment-history",
  "/app/personal/care": "patient-care-guidance",
  "/app/personal/appointments?tab=history": "patient-appointment-history",
  "/app/personal/medications": "patient-medication-review",
  "/app/personal/wellness": "patient-wellness-recording",
  "/app/personal#personal-hospital-contact": "hospital-contact",
};
const PERSONAL_TABS = { home: "patient-workspace", health: null, appointments: "patient-appointment-history", followup: "patient-care-guidance", more: null };
const OSM_WORK = {
  "/app/appointments": "patient-appointment-history", "/app/patients/assigned": "osm-community-workspace",
  "/app/services": "osm-workflow-coordination", "/app/hospitals/content": "hospital-reading", "/app/hospitals/contacts": "hospital-contact",
};
const HOSPITAL_WORK = {
  "/app/appointments": "patient-appointment-history", "/app/patients": "hospital-patient-directory",
  "/app/services": "osm-workflow-coordination", "/app/appointments/new": "appointment-create",
  "/app/hospitals/reporting": "hospital-reporting", "/app/hospitals/content": "hospital-reading", "/app/hospitals/contacts": "hospital-contact",
};
const OWNER_WORK = {
  ...HOSPITAL_WORK, "/app/patients/provision": "hospital-patient-import", "/app/users": "hospital-user-permissions",
  "/app/hospitals/knowledge": "hospital-publishing",
};
const WORK_TABS = (patients: string) => ({ home: null, appointments: "patient-appointment-history", patients, service: "osm-workflow-coordination", more: null });
const ADMIN_TABS = { home: null, "admin-hospitals": null, "admin-reports": null, "admin-review": null, more: null };

const cases: readonly {
  label: string;
  subject: ActorContext;
  workspaces?: readonly ActorHospitalWorkspace[];
  artwork: Record<string, string>;
  tabs: Partial<Record<"personal" | "work", Record<string, string | null>>>;
}[] = [
  { label: "Patient", subject: actor([Role.PATIENT]), artwork: { ...PERSONAL, "/app/family": "family-care" }, tabs: { personal: PERSONAL_TABS } },
  { label: "OSM", subject: actor([Role.OSM], { osmHospitalRelationships: [osm] }), artwork: { ...OSM_WORK, "/app/family": "family-care" },
    tabs: { work: WORK_TABS("osm-community-workspace") } },
  { label: "Hospital Member", subject: actor([Role.HOSPITAL], { hospitalMemberships: [membership(MembershipType.MEMBER)] }),
    artwork: { ...HOSPITAL_WORK, "/app/family": "family-care" }, tabs: { work: WORK_TABS("hospital-patient-directory") } },
  { label: "Hospital Owner", subject: actor([Role.HOSPITAL], { hospitalMemberships: [membership(MembershipType.OWNER)] }),
    artwork: { ...OWNER_WORK, "/app/family": "family-care" }, tabs: { work: WORK_TABS("hospital-patient-directory") } },
  { label: "Parent network Owner", subject: actor([Role.HOSPITAL], { hospitalMemberships: [membership(MembershipType.OWNER)] }),
    workspaces: [parentWorkspace], artwork: { ...OWNER_WORK, "/app/hospitals/network": "hospital-network-management", "/app/family": "family-care" },
    tabs: { work: WORK_TABS("hospital-patient-directory") } },
  { label: "Patient + OSM", subject: actor([Role.PATIENT, Role.OSM], { osmHospitalRelationships: [osm] }),
    artwork: { ...PERSONAL, ...OSM_WORK, "/app/family": "family-care" }, tabs: { personal: PERSONAL_TABS, work: WORK_TABS("osm-community-workspace") } },
  { label: "Patient + Hospital Member", subject: actor([Role.PATIENT, Role.HOSPITAL], { hospitalMemberships: [membership(MembershipType.MEMBER)] }),
    artwork: { ...PERSONAL, ...HOSPITAL_WORK, "/app/family": "family-care" }, tabs: { personal: PERSONAL_TABS, work: WORK_TABS("hospital-patient-directory") } },
  // Owner decision 2026-11-19: Family never shows for an account holding Role.ADMIN.
  { label: "Patient + Platform Admin", subject: actor([Role.PATIENT, Role.ADMIN]), artwork: PERSONAL,
    tabs: { personal: PERSONAL_TABS, work: ADMIN_TABS } },
  { label: "Platform Admin", subject: actor([Role.ADMIN]), artwork: {}, tabs: { work: ADMIN_TABS } },
];

describe("Phase VI.8 artwork over the real navigation projection", () => {
  it.each(cases)("$label: exactly the declared destinations carry compact artwork", ({ subject, workspaces = [], artwork }) => {
    const navigation = projectApplicationNavigation(subject, workspaces);
    const actual = Object.fromEntries(navigation.flatMap(({ items }) => items)
      .flatMap(({ href }) => {
        const key = resolveNavigationArtwork(href);
        return key ? [[href, key]] : [];
      }));
    expect(actual).toEqual(artwork);
  });

  it.each(cases)("$label: the bottom tabs carry the declared artwork", ({ subject, workspaces = [], tabs }) => {
    const { availableWorkspaces, tabsByWorkspace } = projectMobileNavigation(projectApplicationNavigation(subject, workspaces));
    expect([...availableWorkspaces].sort()).toEqual(Object.keys(tabs).sort());
    for (const workspace of availableWorkspaces) {
      expect(Object.fromEntries(tabsByWorkspace[workspace].map(({ id, href }) => [id, resolveNavigationArtwork(href) ?? null])), workspace)
        .toEqual(tabs[workspace]);
    }
  });

  it("never gives a Platform governance, utility or Work Home destination an identity, for any actor", () => {
    for (const { subject, workspaces = [] } of cases) {
      for (const { href } of projectApplicationNavigation(subject, workspaces).flatMap(({ items }) => items)) {
        if (href.startsWith("/app/admin") || href === "/app" || ["/app/more", "/app/settings", "/app/support", "/app/personal/profile"].includes(href)) {
          expect(resolveNavigationArtwork(href), href).toBeUndefined();
        }
      }
    }
  });
});
