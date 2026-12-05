// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const location = vi.hoisted(() => ({ pathname: "/app/personal" }));
vi.mock("next/navigation", () => ({
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("next/link", () => ({
  default: ({ prefetch, onNavigate, ...props }: { prefetch?: boolean; onNavigate?: unknown }) => {
    void prefetch;
    void onNavigate;
    return <a {...props} />;
  },
  useLinkStatus: () => ({ pending: false }),
}));
vi.mock("./logout-button", () => ({ LogoutButton: () => <button aria-label="ออกจากระบบ" type="submit" /> }));

import { AppSidebar } from "./app-sidebar";
import { NavigationWorkspaceProvider } from "./navigation-workspace-provider";
import type { ApplicationNavigationGroup, ApplicationWorkspaceContext } from "./navigation-types";

const patientAndOwner: ApplicationNavigationGroup[] = [
  { id: "primary", label: "เมนูหลัก", workspace: "personal", items: [
    { href: "/app/personal", label: "หน้าหลัก", match: "exact", menuId: "home" },
    { href: "/app/personal/health", label: "ข้อมูลสุขภาพ", match: "prefix", menuId: "health" },
  ] },
  { id: "home", label: null, workspace: "work", items: [{ href: "/app", label: "หน้าหลัก", match: "exact" }] },
  { id: "care", label: "ดูแลผู้ป่วย", workspace: "work", items: [{ href: "/app/patients", label: "รายชื่อผู้ป่วย", match: "exact" }] },
];
const platformAdmin: ApplicationNavigationGroup[] = [
  { id: "home", label: null, workspace: "work", items: [{ href: "/app", label: "หน้าหลัก", match: "exact" }] },
  { id: "administration", label: "บริหารระบบ", workspace: "work", items: [
    { href: "/app/admin/hospitals", label: "โรงพยาบาลทั้งหมด", match: "prefix" },
    { href: "/app/admin/reporting", label: "รายงานระบบ", match: "prefix" },
  ] },
];

/** Server render: the expanded sidebar (DEFAULT_DESKTOP_SIDEBAR_STATE) before any stored preference applies. */
function render(pathname: string, navigation: ApplicationNavigationGroup[], availableWorkspaces: ApplicationWorkspaceContext[]): HTMLElement {
  location.pathname = pathname;
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <NavigationWorkspaceProvider availableWorkspaces={availableWorkspaces}>
      <AppSidebar availableWorkspaces={availableWorkspaces} displayName="สมใจ ใจดี" navigation={navigation} roleLabels={["ผู้ป่วย"]} />
    </NavigationWorkspaceProvider>,
  );
  return root;
}
const brandRow = (root: HTMLElement): Element | null => root.querySelector("aside > div");
const navImages = (root: HTMLElement): string[] =>
  Array.from(root.querySelectorAll("#desktop-application-navigation img"), (image) => image.getAttribute("src") ?? "");

describe("Phase VI.8 desktop sidebar identity", () => {
  it("adds the neutral workspace-entry mark beside the wordmark in the Personal workspace only", () => {
    const personal = render("/app/personal", patientAndOwner, ["personal", "work"]);
    const mark = brandRow(personal)?.querySelector("img");
    expect(mark?.getAttribute("src")).toBe("/assets/artwork/workspace-entry.svg");
    expect(mark?.getAttribute("alt")).toBe("");
    expect(mark?.getAttribute("width")).toBe("32");
    expect(brandRow(personal)?.textContent).toContain("DEMIระบบบริการสุขภาพ");
    expect(brandRow(personal)?.querySelector("button")).not.toBeNull();

    expect(brandRow(render("/app", patientAndOwner, ["personal", "work"]))?.querySelector("img")).toBeNull();
  });

  it("keeps the Platform governance sidebar exactly as before: no brand mark and no artwork on any item", () => {
    for (const pathname of ["/app", "/app/admin/hospitals", "/app/admin/reporting"]) {
      const root = render(pathname, platformAdmin, ["work"]);
      expect(root.querySelectorAll("img"), pathname).toHaveLength(0);
      expect(root.querySelectorAll('a[aria-current="page"]'), pathname).toHaveLength(1);
    }
  });

  it("shows the active module's compact artwork in the expanded list and leaves the workspace switch on glyphs", () => {
    const work = render("/app/patients", patientAndOwner, ["personal", "work"]);
    expect(navImages(work)).toEqual(["/assets/artwork-compact/hospital-patient-directory.svg"]);
    expect(work.querySelectorAll('nav[aria-label="พื้นที่ใช้งาน"] img')).toHaveLength(0);
    expect(work.querySelector('nav[aria-label="พื้นที่ใช้งาน"] a[aria-current="location"]')?.textContent).toBe("งาน");

    const personal = render("/app/personal", patientAndOwner, ["personal", "work"]);
    expect(navImages(personal)).toEqual(["/assets/artwork-compact/patient-workspace.svg"]);
    expect(navImages(render("/app/personal/health", patientAndOwner, ["personal", "work"]))).toEqual([]);
  });
});
