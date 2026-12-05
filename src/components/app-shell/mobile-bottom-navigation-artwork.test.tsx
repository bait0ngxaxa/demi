// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

const location = vi.hoisted(() => ({ href: "/app/personal" }));
const linkStatus = vi.hoisted(() => ({ pending: false }));

vi.mock("next/navigation", () => ({
  usePathname: () => location.href.split("?")[0],
  useSearchParams: () => new URLSearchParams(location.href.split("?")[1] ?? ""),
  useRouter: () => ({ push: () => undefined }),
}));
vi.mock("next/link", () => ({
  default: ({ prefetch, onNavigate, ...props }: { prefetch?: boolean; onNavigate?: unknown }) => {
    void prefetch;
    void onNavigate;
    return <a {...props} />;
  },
  useLinkStatus: () => linkStatus,
}));

import { CUSTOMER_PRIMARY_MENU } from "./customer-navigation";
import { MobileBottomNavigation } from "./mobile-bottom-navigation";
import { projectMobileNavigation } from "./mobile-tab-projection";
import { NavigationWorkspaceProvider } from "./navigation-workspace-provider";
import type { ApplicationNavigationGroup } from "./navigation-types";

const customerHrefs = {
  home: "/app/personal", health: "/app/personal/health", appointments: "/app/personal/appointments",
  followup: "/app/personal/care", profile: "/app/more",
} as const;

// The shape projectApplicationNavigation writes: the Patient customer menu, then Work sections of an OSM.
const navigation: readonly ApplicationNavigationGroup[] = [
  { id: "primary", label: "เมนูหลัก", workspace: "personal", items: CUSTOMER_PRIMARY_MENU.map(({ id, label }) => ({
    href: customerHrefs[id], label, match: id === "home" || id === "profile" ? "exact" : "prefix", menuId: id,
  })) },
  { id: "home", label: null, workspace: "work", items: [{ href: "/app", label: "หน้าหลัก", match: "exact" }] },
  { id: "care", label: "ดูแลผู้ป่วย", workspace: "work", items: [
    { href: "/app/appointments", label: "รายการนัดหมาย", match: "prefix" },
    { href: "/app/patients/assigned", label: "ผู้ป่วยที่ดูแล", match: "exact",
      pendingAction: { count: 2, label: "รอรับผู้ป่วย", href: "/app/patients/assigned?task=acceptance" } },
    { href: "/app/services", label: "จัดบริการ", match: "exact" },
  ] },
  { id: "account", label: "บัญชี", workspace: "work", items: [{ href: "/app/settings", label: "ตั้งค่า", match: "prefix" }] },
];
const projection = projectMobileNavigation(navigation);

function render(href: string): HTMLElement {
  location.href = href;
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <NavigationWorkspaceProvider availableWorkspaces={projection.availableWorkspaces}>
      <MobileBottomNavigation projection={projection} />
    </NavigationWorkspaceProvider>,
  );
  return root;
}
const tabImages = (root: HTMLElement): string[] =>
  Array.from(root.querySelectorAll("nav[aria-label='เมนูหลักบนมือถือ'] img"), (image) => image.getAttribute("src") ?? "");
const current = (root: HTMLElement): Element | null => root.querySelector('a[aria-current="page"]');

describe("Phase VI.8 Hybrid Navigation in the mobile bottom navigation", () => {
  it("keeps the five Patient customer tabs, their order, wording and links (More carries the workspace for a multi-workspace actor)", () => {
    const root = render("/app/personal/care");
    expect(Array.from(root.querySelectorAll("nav a"), (link) => [link.getAttribute("aria-label"), link.getAttribute("href")])).toEqual([
      ["หน้าหลัก", "/app/personal"], ["ข้อมูลสุขภาพ", "/app/personal/health"], ["นัดหมาย", "/app/personal/appointments"],
      ["บริการ", "/app/personal/care"], ["โปรไฟล์", "/app/more?workspace=personal"],
    ]);
  });

  it.each([
    ["/app/personal", "หน้าหลัก", "patient-workspace.svg"],
    ["/app/personal/appointments", "นัดหมาย", "appointment-history.svg"],
    ["/app/personal/care", "บริการ", "patient-care.svg"],
  ])("shows compact artwork on the active supported Patient tab at %s", (href, label, file) => {
    const root = render(href);
    expect(current(root)?.getAttribute("aria-label")).toBe(label);
    expect(tabImages(root)).toEqual([`/assets/artwork-compact/${file}`]);
    expect(current(root)?.querySelector("img")?.getAttribute("alt")).toBe("");
    // Every inactive tab keeps its line glyph.
    expect(root.querySelectorAll("nav a:not([aria-current]) svg")).toHaveLength(4);
  });

  it.each([
    ["/app/personal/health", "ข้อมูลสุขภาพ"],
    ["/app/more?workspace=personal", "โปรไฟล์"],
  ])("keeps the glyph on the active %s tab (no compact identity, or a utility)", (href, label) => {
    const root = render(href);
    expect(current(root)?.getAttribute("aria-label")).toBe(label);
    expect(tabImages(root)).toEqual([]);
  });

  it("separates the OSM assigned-patient tab and keeps its pending dot and destination override", () => {
    const root = render("/app/patients/assigned");
    const link = current(root);
    expect(link?.getAttribute("href")).toBe("/app/patients/assigned?task=acceptance");
    expect(link?.getAttribute("aria-label")).toBe("ผู้ป่วยที่ดูแล · รอรับผู้ป่วย 2 รายการ");
    expect(tabImages(root)).toEqual(["/assets/artwork-compact/osm-patients.svg"]);
    const slot = link?.querySelector("img")?.parentElement;
    expect(Array.from(slot?.children ?? [], (child) => child.tagName)).toEqual(["IMG", "SPAN"]);
    expect(slot?.querySelector(".sr-only")?.textContent).toBe("รอรับผู้ป่วย 2 รายการ");
  });

  it("keeps the glyph on the active Work Home and More tabs", () => {
    expect(tabImages(render("/app"))).toEqual([]);
    const more = render("/app/more?workspace=work");
    expect(current(more)?.getAttribute("aria-label")).toBe("เปิดเมนูเพิ่มเติม");
    expect(tabImages(more)).toEqual([]);
  });

  it("keeps the established spinner, not the artwork, while a tab link is pending", () => {
    linkStatus.pending = true;
    try {
      const root = render("/app/services");
      expect(tabImages(root)).toEqual([]);
      expect(current(root)?.querySelector('[role="status"]')?.textContent).toBe("กำลังเปิดจัดบริการผู้ป่วย");
    } finally {
      linkStatus.pending = false;
    }
  });
});
