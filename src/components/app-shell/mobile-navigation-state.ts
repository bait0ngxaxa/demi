import type { MobileNavigationTab } from "./mobile-tab-projection";
import { resolvePatientDetailDestination, type PatientDetailDestination } from "./navigation-state";

const assignedPatientPath = "/app/patients/assigned";
const patientDirectoryPath = "/app/patients";

function normalizePathname(pathname: string): string {
  if (pathname === "/") {
    return pathname;
  }

  return pathname.replace(/\/+$/, "");
}

function isPathWithin(pathname: string, basePath: string): boolean {
  return pathname === basePath || pathname.startsWith(`${basePath}/`);
}

function findTabById(
  tabs: readonly MobileNavigationTab[],
  id: string,
): MobileNavigationTab | undefined {
  return tabs.find((tab) => tab.id === id && tab.href !== null);
}

const patientDetailTabIds: Readonly<Record<PatientDetailDestination, string>> = {
  "/app/appointments": "appointments",
  "/app/services": "service",
  "/app/patients/assigned": "patients",
  "/app/patients": "patients",
};

function resolvePatientDetailTab(
  pathname: string,
  tabs: readonly MobileNavigationTab[],
): string | null {
  const destination = resolvePatientDetailDestination(pathname, (href) => Boolean(findTabById(tabs, patientDetailTabIds[href])));
  return destination && patientDetailTabIds[destination];
}

function resolveNavigationItemTab(
  pathname: string,
  tabs: readonly MobileNavigationTab[],
): string | null {
  const matchingTabs = tabs.filter(
    (tab) =>
      tab.href !== null &&
      tab.activeRoute === "navigation-item" &&
      (tab.match === "exact"
        ? pathname === tab.href
        : isPathWithin(pathname, tab.href)),
  );
  matchingTabs.sort((left, right) => (right.href?.length ?? 0) - (left.href?.length ?? 0));

  return matchingTabs[0]?.id ?? null;
}

export function resolveActiveMobileTabId(
  requestedPathname: string,
  tabs: readonly MobileNavigationTab[],
): string | null {
  const pathname = normalizePathname(requestedPathname);
  const moreTab = tabs.find((tab) => tab.id === "more");
  if (moreTab?.href && isPathWithin(pathname, moreTab.href)) {
    return moreTab.id;
  }

  if (pathname === assignedPatientPath) {
    return findTabById(tabs, "patients")?.id ?? null;
  }

  const personalHome = tabs.find(
    (tab) => tab.href === "/app/personal" && tab.activeRoute === "personal-home",
  );
  if (pathname === "/app/personal" && personalHome) {
    return personalHome.id;
  }

  const patientDirectoryTab = findTabById(tabs, "patients");
  if (pathname === patientDirectoryPath) {
    return patientDirectoryTab?.activeRoute === "patient-detail" ? patientDirectoryTab.id : null;
  }

  const patientDetailTab = resolvePatientDetailTab(pathname, tabs);
  if (patientDetailTab) {
    return patientDetailTab;
  }

  return resolveNavigationItemTab(pathname, tabs);
}
