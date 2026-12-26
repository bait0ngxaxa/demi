import { readdirSync } from "node:fs";
import { relative, resolve } from "node:path";

import { HospitalStatus, MembershipStatus, MembershipType, Profession, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import type { ActorContext } from "@/modules/auth/types/actor-context";

import { projectApplicationNavigation } from "./application-navigation";
import { MOBILE_FLOW_ROUTE_PATTERNS, matchesRoutePattern, resolveMobileScreenKind, type MobileScreenKind } from "./mobile-screen-kind";
import { projectMobileNavigation, type MobileNavigationTab } from "./mobile-tab-projection";
import { getWorkspaceContextForPathname } from "./navigation-state";

/*
 * Guard (ADR-0036): every page under app/app has an explicit mobile screen kind. A new page fails here until it is
 * added to this table on purpose; root entries are resolved with the tabs representative actors really get.
 */
const EXPECTED_KINDS: Readonly<Record<string, MobileScreenKind>> = {
  "/app": "root",
  // Any other address under /app: app/app/not-found.tsx inside the shell.
  "/app/[...missing]": "stack",
  "/app/admin/hospital-onboarding": "root",
  "/app/admin/hospital-onboarding/[id]": "stack",
  "/app/admin/hospitals": "root",
  "/app/admin/hospitals/[hospitalId]": "stack",
  "/app/admin/legal": "stack",
  "/app/admin/legal/[versionId]": "stack",
  "/app/admin/recovery": "stack",
  "/app/admin/reporting": "root",
  "/app/admin/reporting/hospitals/[hospitalId]": "stack",
  "/app/admin/support": "stack",
  "/app/admin/support/[reportId]": "stack",
  "/app/appointments": "root",
  "/app/appointments/new": "flow",
  "/app/family": "stack",
  "/app/family/grants/[grantId]/appointments": "stack",
  "/app/family/grants/[grantId]/appointments/[appointmentId]": "stack",
  "/app/family/members/[relationshipId]": "stack",
  "/app/hospitals/areas": "stack",
  "/app/hospitals/contact": "stack",
  "/app/hospitals/contacts": "stack",
  "/app/hospitals/content": "stack",
  "/app/hospitals/content/[contentId]": "stack",
  "/app/hospitals/knowledge": "stack",
  "/app/hospitals/knowledge/[contentId]": "stack",
  "/app/hospitals/knowledge/new": "flow",
  "/app/hospitals/network": "stack",
  "/app/hospitals/reporting": "stack",
  "/app/hospitals/reporting/export": "stack",
  "/app/hospitals/settings": "stack",
  "/app/line/account": "stack",
  "/app/more": "root",
  "/app/patients": "root",
  "/app/patients/[relationshipId]": "stack",
  "/app/patients/[relationshipId]/appointments": "stack",
  "/app/patients/[relationshipId]/appointments/[appointmentId]": "stack",
  "/app/patients/[relationshipId]/appointments/[appointmentId]/edit": "flow",
  "/app/patients/[relationshipId]/appointments/new": "flow",
  "/app/patients/[relationshipId]/assignment": "stack",
  "/app/patients/[relationshipId]/baseline": "flow",
  "/app/patients/[relationshipId]/evidence": "stack",
  "/app/patients/[relationshipId]/followups": "stack",
  "/app/patients/[relationshipId]/followups/[followupId]": "stack",
  "/app/patients/[relationshipId]/followups/new": "flow",
  "/app/patients/[relationshipId]/goals": "stack",
  "/app/patients/[relationshipId]/goals/[goalPlanId]": "stack",
  "/app/patients/[relationshipId]/goals/new": "flow",
  "/app/patients/[relationshipId]/profile": "stack",
  "/app/patients/[relationshipId]/programs/[programId]": "stack",
  "/app/patients/[relationshipId]/programs/[programId]/followups": "stack",
  "/app/patients/[relationshipId]/programs/[programId]/followups/[followupId]": "stack",
  "/app/patients/[relationshipId]/programs/[programId]/followups/new": "flow",
  "/app/patients/[relationshipId]/programs/[programId]/goals": "stack",
  "/app/patients/[relationshipId]/programs/[programId]/goals/[goalPlanId]": "stack",
  "/app/patients/[relationshipId]/programs/[programId]/goals/new": "flow",
  "/app/patients/[relationshipId]/programs/[programId]/report": "stack",
  "/app/patients/[relationshipId]/programs/[programId]/rounds": "stack",
  "/app/patients/[relationshipId]/programs/[programId]/rounds/[roundNumber]": "flow",
  "/app/patients/[relationshipId]/screenings": "stack",
  "/app/patients/[relationshipId]/screenings/[screeningId]": "stack",
  "/app/patients/[relationshipId]/screenings/new": "flow",
  "/app/patients/activation": "stack",
  "/app/patients/assign-osm": "stack",
  "/app/patients/assigned": "root",
  "/app/patients/provision": "stack",
  "/app/patients/service-requests": "stack",
  "/app/personal": "root",
  "/app/personal/appointments": "root",
  "/app/personal/appointments/[relationshipId]": "stack",
  "/app/personal/appointments/[relationshipId]/[appointmentId]": "stack",
  "/app/personal/care": "root",
  "/app/personal/care/[relationshipId]": "stack",
  "/app/personal/care/[relationshipId]/followups/[followupId]": "stack",
  "/app/personal/care/[relationshipId]/goal-plans/[goalPlanId]": "stack",
  "/app/personal/care/[relationshipId]/programs/[programId]": "stack",
  "/app/personal/care/[relationshipId]/programs/[programId]/rounds": "stack",
  "/app/personal/care/[relationshipId]/programs/[programId]/rounds/[roundNumber]/steps/[stepKey]": "flow",
  "/app/personal/health": "root",
  "/app/personal/knowledge": "stack",
  "/app/personal/knowledge/[contentId]": "stack",
  "/app/personal/measurements": "stack",
  "/app/personal/medications": "stack",
  "/app/personal/news": "stack",
  "/app/personal/password": "flow",
  "/app/personal/profile": "stack",
  "/app/personal/profile/[relationshipId]": "flow",
  "/app/personal/services": "stack",
  "/app/personal/wellness": "stack",
  "/app/services": "root",
  "/app/settings": "stack",
  "/app/settings/devices": "stack",
  "/app/settings/legal": "stack",
  "/app/support": "stack",
  "/app/support/reports": "stack",
  "/app/support/reports/[reportId]": "stack",
  "/app/users": "stack",
  "/app/users/[kind]/[relationshipId]": "stack",
  "/app/workforce": "stack",
  "/app/workforce/[kind]/[relationshipId]": "stack",
  "/app/workforce/import": "stack",
  "/app/workforce/new": "flow",
};

const hospitalId = "11111111-1111-4111-8111-111111111111";

function actor(roles: readonly Role[], membershipType: MembershipType = MembershipType.OWNER): ActorContext {
  return {
    userId: "22222222-2222-4222-8222-222222222222",
    personId: "33333333-3333-4333-8333-333333333333",
    roles: [...roles],
    hospitalMemberships: roles.includes(Role.HOSPITAL)
      ? [{ hospitalId, membershipType, profession: Profession.NURSE, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }]
      : [],
    osmHospitalRelationships: roles.includes(Role.OSM)
      ? [{ hospitalId, status: MembershipStatus.ACTIVE, hospitalStatus: HospitalStatus.ACTIVE }]
      : [],
  };
}

/** The tab sets of a Patient, an OSM, a Hospital OWNER and MEMBER, and a platform ADMIN, per workspace. */
const representativeTabs = (() => {
  const tabs: { personal: MobileNavigationTab[]; work: MobileNavigationTab[] } = { personal: [], work: [] };
  const actors = [
    actor([Role.PATIENT]),
    actor([Role.OSM]),
    actor([Role.HOSPITAL]),
    actor([Role.HOSPITAL], MembershipType.MEMBER),
    actor([Role.ADMIN]),
  ];
  for (const subject of actors) {
    const projection = projectMobileNavigation(projectApplicationNavigation(subject, []));
    tabs.personal.push(...projection.tabsByWorkspace.personal);
    tabs.work.push(...projection.tabsByWorkspace.work);
  }
  return tabs;
})();

function tabsFor(path: string): readonly MobileNavigationTab[] {
  const workspace = getWorkspaceContextForPathname(path);
  return workspace ? representativeTabs[workspace] : [...representativeTabs.personal, ...representativeTabs.work];
}

/** A concrete pathname for a route pattern: each `[param]` becomes a sample segment. */
function samplePath(pattern: string): string {
  return pattern.replace(/\[([^\]]+)\]/gu, (_match, name: string) => (name === "roundNumber" ? "1" : `sample-${name}`));
}

const appDirectory = resolve(process.cwd(), "app/app");
const pagePatterns = readdirSync(appDirectory, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name === "page.tsx")
  .map((entry) => {
    const folder = relative(appDirectory, entry.parentPath).replaceAll("\\", "/");
    return folder === "" ? "/app" : `/app/${folder}`;
  })
  .sort();

describe("mobile screen kind classification", () => {
  it("classifies every app/app page explicitly", () => {
    expect(pagePatterns).toEqual(Object.keys(EXPECTED_KINDS).sort());
  });

  it.each(Object.entries(EXPECTED_KINDS))("%s is a %s screen", (pattern, kind) => {
    expect(resolveMobileScreenKind(samplePath(pattern), tabsFor(samplePath(pattern)))).toBe(kind);
  });

  it.each(MOBILE_FLOW_ROUTE_PATTERNS)("flow pattern %s matches a real page", (flowPattern) => {
    expect(pagePatterns.some((page) => matchesRoutePattern(samplePath(page), flowPattern))).toBe(true);
  });
});
