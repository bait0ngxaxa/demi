import { HospitalStatus, MembershipStatus, MembershipType, Profession, Role } from "@prisma/client";
import { describe, expect, it } from "vitest";

import { projectApplicationNavigation } from "@/components/app-shell/application-navigation";
import { projectApplicationWorkspace } from "@/components/app-shell/application-workspace";
import { resolveHomeArtwork } from "@/components/home/home-artwork";
import { projectActiveOsmHospitalIds, projectWorkHome } from "@/components/home/work-home-projection";
import { ARTWORK_KEYS } from "@/lib/artwork/registry";
import type { ActorHospitalWorkspace } from "@/modules/auth/services/actor-workspace-service";
import type { ActorContext } from "@/modules/auth/types/actor-context";

import {
  MODULE_HEADER_ARTWORK,
  NEUTRAL_WORKSPACE_ARTWORK,
  PERSONAL_WORKSPACE_ARTWORK,
  resolveShellHeaderArtwork,
  resolveWorkHomeArtwork,
} from "./workspace-header-artwork";

const hospitalA = "11111111-1111-4111-8111-111111111111";
const hospitalB = "44444444-4444-4444-8444-444444444444";

function actor(overrides: Partial<ActorContext>): ActorContext {
  return {
    userId: "22222222-2222-4222-8222-222222222222",
    personId: "33333333-3333-4333-8333-333333333333",
    roles: [],
    hospitalMemberships: [],
    osmHospitalRelationships: [],
    ...overrides,
  };
}

function membership(hospitalId: string, membershipType: MembershipType, status: MembershipStatus = MembershipStatus.ACTIVE): ActorContext["hospitalMemberships"][number] {
  return { hospitalId, membershipType, profession: Profession.NURSE, status, hospitalStatus: HospitalStatus.ACTIVE };
}

function osm(hospitalId: string, status: MembershipStatus = MembershipStatus.ACTIVE): ActorContext["osmHospitalRelationships"][number] {
  return { hospitalId, status, hospitalStatus: HospitalStatus.ACTIVE };
}

function workspace(hospitalId: string): ActorHospitalWorkspace {
  return {
    hospitalId,
    hospitalCode: hospitalId,
    hospitalName: `โรงพยาบาล ${hospitalId.slice(0, 4)}`,
    hospitalStatus: HospitalStatus.ACTIVE,
    network: { hospitalId, name: `เครือข่าย ${hospitalId.slice(0, 4)}` },
    networkRole: null,
    hasActiveDirectChildren: false,
  };
}

/** The Work Home page's own projection chain, so the artwork follows the scope the page really renders. */
function workHomeArtwork(subject: ActorContext, workspaces: readonly ActorHospitalWorkspace[], requested?: string) {
  const navigation = projectApplicationNavigation(subject, workspaces, 0);
  const projection = projectApplicationWorkspace(subject, workspaces, navigation);
  const activeOsmHospitalIds = projectActiveOsmHospitalIds(subject);
  const home = projectWorkHome(projection, navigation, activeOsmHospitalIds, requested);
  return { scope: home.scope.kind, artwork: resolveWorkHomeArtwork(home.scope, activeOsmHospitalIds) };
}

describe("Work Home hero artwork", () => {
  it("shows the Hospital workspace for a Hospital Member and Owner", () => {
    for (const membershipType of [MembershipType.MEMBER, MembershipType.OWNER]) {
      expect(workHomeArtwork(actor({ roles: [Role.HOSPITAL], hospitalMemberships: [membership(hospitalA, membershipType)] }), [workspace(hospitalA)]))
        .toEqual({ scope: "hospital", artwork: "hospital-operations" });
    }
  });

  it("shows the OSM workspace only where the selected context is an active OSM relationship", () => {
    expect(workHomeArtwork(actor({ roles: [Role.OSM], osmHospitalRelationships: [osm(hospitalA)] }), [workspace(hospitalA)]))
      .toEqual({ scope: "hospital", artwork: "osm-workflow-coordination" });
  });

  it("follows the selected Hospital rather than the account's roles", () => {
    // A conflicting record (Hospital roles and OSM are exclusive) still selects by context, never by `roles[0]`.
    const subject = actor({
      roles: [Role.OSM, Role.HOSPITAL],
      hospitalMemberships: [membership(hospitalB, MembershipType.MEMBER)],
      osmHospitalRelationships: [osm(hospitalA)],
    });
    const workspaces = [workspace(hospitalA), workspace(hospitalB)];
    expect(workHomeArtwork(subject, workspaces, hospitalA).artwork).toBe("osm-workflow-coordination");
    expect(workHomeArtwork(subject, workspaces, hospitalB).artwork).toBe("hospital-operations");
  });

  it("stays neutral when one selected Hospital carries both an OSM relationship and a Hospital membership", () => {
    const subject = actor({
      roles: [Role.OSM, Role.HOSPITAL],
      hospitalMemberships: [membership(hospitalA, MembershipType.MEMBER)],
      osmHospitalRelationships: [osm(hospitalA)],
    });
    expect(workHomeArtwork(subject, [workspace(hospitalA)]).artwork).toBe(NEUTRAL_WORKSPACE_ARTWORK);
  });

  it("stays neutral without a selectable work area (restricted or unavailable Hospital)", () => {
    expect(workHomeArtwork(actor({ roles: [Role.OSM], osmHospitalRelationships: [osm(hospitalA, MembershipStatus.SUSPENDED)] }), [workspace(hospitalA)]))
      .toEqual({ scope: "none", artwork: NEUTRAL_WORKSPACE_ARTWORK });
    expect(workHomeArtwork(actor({ roles: [Role.HOSPITAL], hospitalMemberships: [membership(hospitalA, MembershipType.MEMBER, MembershipStatus.INVITED)] }), [workspace(hospitalA)]))
      .toEqual({ scope: "none", artwork: NEUTRAL_WORKSPACE_ARTWORK });
  });

  it("keeps the Platform governance hero unchanged", () => {
    expect(workHomeArtwork(actor({ roles: [Role.ADMIN] }), [])).toEqual({ scope: "system", artwork: undefined });
    expect(workHomeArtwork(actor({ roles: [Role.PATIENT, Role.ADMIN] }), [])).toEqual({ scope: "system", artwork: undefined });
  });
});

describe("shell header artwork", () => {
  it("shows the neutral DEMI identity in the Personal workspace only", () => {
    expect(resolveShellHeaderArtwork("personal")).toBe(NEUTRAL_WORKSPACE_ARTWORK);
    // `work` cannot be told apart from Platform governance in the client context.
    expect(resolveShellHeaderArtwork("work")).toBeUndefined();
    expect(resolveShellHeaderArtwork(null)).toBeUndefined();
  });
});

describe("header artwork inventory", () => {
  it("reuses registered drawings only", () => {
    for (const key of [PERSONAL_WORKSPACE_ARTWORK, NEUTRAL_WORKSPACE_ARTWORK, ...Object.values(MODULE_HEADER_ARTWORK)]) {
      expect(ARTWORK_KEYS).toContain(key);
    }
  });

  it("gives each module header the drawing its Home shortcut already uses", () => {
    const homeDestinations: Partial<Record<keyof typeof MODULE_HEADER_ARTWORK, string>> = {
      patientAppointments: "/app/personal/appointments?tab=history",
      patientWellness: "/app/personal/wellness",
      patientMedications: "/app/personal/medications",
      family: "/app/family",
      workAppointments: "/app/appointments",
      serviceCoordination: "/app/services",
      hospitalPatientDirectory: "/app/patients",
      hospitalReporting: "/app/hospitals/reporting",
      hospitalNetworkReporting: "/app/hospitals/reporting?scope=network",
      hospitalUsers: "/app/users",
      hospitalPublishing: "/app/hospitals/knowledge",
      hospitalReading: "/app/hospitals/content",
      hospitalNetworkManagement: "/app/hospitals/network",
      hospitalPatientImport: "/app/patients/provision",
    };
    for (const [module, href] of Object.entries(homeDestinations)) {
      expect(MODULE_HEADER_ARTWORK[module as keyof typeof MODULE_HEADER_ARTWORK], module).toBe(resolveHomeArtwork(href));
    }
    // No Home tile: the LINE Patient care and OSM assigned-patient actions use these.
    expect(MODULE_HEADER_ARTWORK.patientCare).toBe("patient-care-guidance");
    expect(MODULE_HEADER_ARTWORK.osmAssignedPatients).toBe("osm-community-workspace");
  });
});
