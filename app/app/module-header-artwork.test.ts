import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

import { MODULE_HEADER_ARTWORK, type ModuleHeaderArtwork } from "@/components/artwork/workspace-header-artwork";
import { resolveMobileScreenKind } from "@/components/app-shell/mobile-screen-kind";

/**
 * Phase VI.7 module header inventory: primary module landing pages opt in explicitly, and every other header stays
 * plain. A new artwork-enabled header fails here until it is added on purpose with its route.
 */
const MODULE_HEADERS: Readonly<Record<string, { route: string; module: ModuleHeaderArtwork; headers: number }>> = {
  "app/app/personal/appointments/personal-appointment-hub.tsx": { route: "/app/personal/appointments", module: "patientAppointments", headers: 1 },
  // The re-verification state and the hub share one route and title.
  "app/app/personal/wellness/personal-wellness-workspace.tsx": { route: "/app/personal/wellness", module: "patientWellness", headers: 2 },
  "app/app/personal/medications/personal-medication-workspace.tsx": { route: "/app/personal/medications", module: "patientMedications", headers: 1 },
  "app/app/personal/care/page.tsx": { route: "/app/personal/care", module: "patientCare", headers: 1 },
  "app/app/family/family-management-workspace.tsx": { route: "/app/family", module: "family", headers: 1 },
  "app/app/patients/assigned/assigned-patient-directory-view.tsx": { route: "/app/patients/assigned", module: "osmAssignedPatients", headers: 1 },
  "app/app/appointments/work-appointment-view.tsx": { route: "/app/appointments", module: "workAppointments", headers: 1 },
  "app/app/services/care-tracking-workspace-view.tsx": { route: "/app/services", module: "serviceCoordination", headers: 1 },
  "app/app/patients/patient-directory-view.tsx": { route: "/app/patients", module: "hospitalPatientDirectory", headers: 1 },
  "app/app/hospitals/reporting/hospital-report-workspace.tsx": { route: "/app/hospitals/reporting", module: "hospitalReporting", headers: 1 },
  "app/app/hospitals/reporting/network-report-workspace.tsx": { route: "/app/hospitals/reporting", module: "hospitalNetworkReporting", headers: 1 },
  "app/app/users/users-directory.tsx": { route: "/app/users", module: "hospitalUsers", headers: 1 },
  "app/app/hospitals/knowledge/hospital-content-list-workspace.tsx": { route: "/app/hospitals/knowledge", module: "hospitalPublishing", headers: 1 },
  "app/app/hospitals/content/page.tsx": { route: "/app/hospitals/content", module: "hospitalReading", headers: 1 },
  "app/app/hospitals/network/page.tsx": { route: "/app/hospitals/network", module: "hospitalNetworkManagement", headers: 1 },
  // The no-Hospital notice and the import workspace are both the landing page; import steps live in its dialog.
  "app/app/patients/provision/page.tsx": { route: "/app/patients/provision", module: "hospitalPatientImport", headers: 1 },
  "app/app/patients/provision/patient-provisioning-workspace.tsx": { route: "/app/patients/provision", module: "hospitalPatientImport", headers: 1 },
};

/**
 * Loading screens that reserve the artwork tile: each serves artwork-enabled pages. Work Home's hero has artwork for
 * every account except Platform governance, which keeps the plain hero.
 */
const ARTWORK_SKELETONS = [
  "app/app/loading.tsx",
  "app/app/appointments/loading.tsx",
  "app/app/patients/assigned/loading.tsx",
  "app/app/patients/loading.tsx",
  "app/app/patients/provision/loading.tsx",
  "app/app/personal/appointments/loading.tsx",
  "app/app/personal/care/loading.tsx",
  "app/app/personal/loading.tsx",
  "app/app/personal/medications/loading.tsx",
  "app/app/services/loading.tsx",
  "app/app/users/loading.tsx",
];

function sources(): { path: string; source: string; name: string }[] {
  return readdirSync(join(process.cwd(), "app", "app"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/u.test(entry.name) && !/\.(?:test|spec)\./u.test(entry.name))
    .map((entry) => {
      const file = join(entry.parentPath, entry.name);
      return { path: relative(process.cwd(), file).replaceAll("\\", "/"), source: readFileSync(file, "utf8"), name: entry.name };
    });
}

describe("module header artwork inventory", () => {
  it("decorates exactly the declared primary module headers with their semantic key", () => {
    const found = Object.fromEntries(sources().flatMap(({ path, source }) => {
      const keys = [...source.matchAll(/<PageHeader\s+artwork=\{MODULE_HEADER_ARTWORK\.(\w+)\}/gu)].map((match) => match[1]);
      const other = /<PageHeader[^>]*\bartwork=(?!\{MODULE_HEADER_ARTWORK\.)/u.test(source);
      return keys.length > 0 || other ? [[path, { keys, other }]] : [];
    }));

    expect(Object.keys(found).sort()).toEqual(Object.keys(MODULE_HEADERS).sort());
    for (const [path, { module, headers }] of Object.entries(MODULE_HEADERS)) {
      expect(found[path]?.other, path).toBe(false);
      expect(found[path]?.keys, path).toEqual(Array.from({ length: headers }, () => module));
      expect(MODULE_HEADER_ARTWORK[module]).toBeDefined();
    }
  });

  it("never decorates a flow screen, and keeps landing pages on their existing screen kind", () => {
    // Tabs make a page root; without tabs a landing page resolves to its non-root kind, which must not be flow.
    for (const { route } of Object.values(MODULE_HEADERS)) {
      expect(resolveMobileScreenKind(route, []), route).not.toBe("flow");
    }
  });

  it("reserves the skeleton artwork square only on loading screens of artwork-enabled pages", () => {
    const optedIn = sources()
      .filter(({ name, source }) => name === "loading.tsx" && /<(?:PageHeaderSkeleton|DirectorySkeleton|FormSkeleton|HomeHeroSkeleton)\b[^>]*\bartwork\b/u.test(source))
      .map(({ path }) => path)
      .sort();
    expect(optedIn).toEqual([...ARTWORK_SKELETONS].sort());
  });
});
