import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { AppShell } from "./app-shell";
import { ProtectedApplicationShellSkeleton } from "./app-shell-skeleton";
import { DirectorySearchRow } from "../ui/directory-search-row";
import { PageHeader } from "../ui/page-header";
import { SearchInput } from "../ui/search-input";
import { HomeHeroSkeleton, PageHeaderSkeleton } from "../ui/loading-skeletons";

vi.mock("next/navigation", () => ({
  usePathname: () => "/app",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}));
vi.mock("./logout-button", () => ({ LogoutButton: () => <button>ออกจากระบบ</button> }));

function source(path: string): string {
  return readFileSync(path, "utf8");
}

describe("responsive shell contract", () => {
  it("states unavailable indicators quietly while keeping navigation and content", () => {
    const navigation = [{ id: "care" as const, label: "งาน", workspace: "work" as const, items: [{ href: "/app/appointments", label: "รายการนัดหมาย", match: "prefix" as const }] }];
    const unavailable = renderToStaticMarkup(<AppShell displayName="สมชาย" navigation={navigation} pendingActionsStatus="UNAVAILABLE" roleLabels={[]}>เนื้อหา</AppShell>);
    expect(unavailable).toContain('role="status"');
    expect(unavailable).toContain("ไม่สามารถตรวจสอบงานที่รอดำเนินการได้");
    expect(unavailable).toContain('href="/app/appointments"');
    expect(unavailable).toContain("เนื้อหา");
    expect(unavailable).not.toContain("0 รายการ");
    const ready = renderToStaticMarkup(<AppShell displayName="สมชาย" navigation={navigation} roleLabels={[]}>เนื้อหา</AppShell>);
    expect(ready).not.toContain("ไม่สามารถตรวจสอบงานที่รอดำเนินการได้");
  });

  it("provides one focusable main landmark and a skip destination without a stale sidebar offset", () => {
    const html = renderToStaticMarkup(<AppShell displayName="สมชาย ใจดี" navigation={[]} roleLabels={[]}><h1>พื้นที่ทำงาน</h1></AppShell>);
    expect(html.match(/<main\s/g)).toHaveLength(1);
    expect(html).toContain('href="#application-main-content"');
    expect(html).toMatch(/<main[^>]+id="application-main-content"[^>]+tabindex="-1"/);
    expect(html).toContain("@container/workspace");
    expect(html).toContain("min-w-0 flex-1");
    expect(source("src/components/app-shell/app-shell.tsx")).not.toMatch(/(?:ml|pl|left)-app-sidebar/);
  });

  it("scrolls only the desktop list, with the restore control and the action button above it", () => {
    const navigation = [{ id: "care" as const, label: "ดูแลผู้ป่วย", workspace: "work" as const, items: [
      { href: "/app/appointments", label: "รายการนัดหมาย", match: "prefix" as const },
      { href: "/app/appointments/new", label: "นัดหมายใหม่", match: "exact" as const, kind: "action" as const },
    ] }];
    const html = renderToStaticMarkup(<AppShell displayName="สมชาย ใจดี" navigation={navigation} roleLabels={[]}>เนื้อหา</AppShell>);
    const sidebar = html.match(/<aside[^>]*>[\s\S]*?<\/aside>/)?.[0] ?? "";
    expect(sidebar.match(/overflow-y-auto/g)).toHaveLength(1);
    expect(sidebar).toMatch(/^<aside[^>]+overflow-x-clip/);
    expect(sidebar).not.toMatch(/\binert\b/);
    const list = sidebar.indexOf('id="desktop-application-navigation"');
    expect(sidebar.indexOf('aria-controls="desktop-application-navigation"')).toBeLessThan(sidebar.indexOf("นัดหมายใหม่"));
    expect(sidebar.indexOf("นัดหมายใหม่")).toBeLessThan(list);
    expect(sidebar.indexOf("เมนูบัญชี")).toBeGreaterThan(list);
  });

  it("uses one mobile bottom navigation while retaining the desktop sidebar", () => {
    const navigation = [
      {
        id: "home" as const,
        label: null,
        workspace: "work" as const,
        items: [{ href: "/app", label: "หน้าหลัก", match: "exact" as const }],
      },
    ];
    const html = renderToStaticMarkup(
      <AppShell displayName="สมชาย ใจดี" navigation={navigation} roleLabels={["อสม."]}>เนื้อหา</AppShell>,
    );

    expect(html).toContain('aria-label="เมนูหลักบนมือถือ"');
    expect(html).toContain("app-mobile-bottom-navigation");
    expect(html.match(/<aside\b/gu)).toHaveLength(1);
    const header = html.match(/<header[^>]*>[\s\S]*?<\/header>/)?.[0] ?? "";
    const sidebar = html.match(/<aside[^>]*>[\s\S]*?<\/aside>/)?.[0] ?? "";
    // Logout is in the sidebar account menu, behind the name and roles (sidebar-account-menu.test.tsx).
    expect(header).not.toContain("ออกจากระบบ");
    expect(sidebar).toContain("เมนูบัญชี");
    expect(sidebar).toContain("สมชาย ใจดี");
    expect(sidebar).toContain("อสม.");
    expect(html).not.toContain("<dialog");
    expect(html).not.toContain('aria-label="เปิดเมนูหลัก"');
    expect(html).not.toContain('id="mobile-application-navigation"');
    expect(source("app/globals.css")).toContain("env(safe-area-inset-bottom, 0px)");
    expect(source("app/globals.css")).toContain("--app-mobile-bottom-navigation-height");
    expect(source("app/app/layout.tsx")).toContain('viewportFit: "cover"');
  });

  it("offers no individual patient provisioning mode", () => {
    expect(source("app/app/patients/provision/patient-provisioning-workspace.tsx")).not.toContain("เพิ่มผู้ป่วยรายบุคคล");
  });

  it("allows long breadcrumb text and header actions to wrap without changing exact return URLs", () => {
    const html = renderToStaticMarkup(<PageHeader title="รายละเอียดผู้ป่วย" description="ข้อมูลในโรงพยาบาลนี้" breadcrumbs={[
      { label: "โรงพยาบาลชื่อยาวสำหรับตรวจการตัดบรรทัด", href: "/app?hospitalId=H" },
      { label: "รายละเอียดผู้ป่วย" },
    ]} actions={<button>กลับไปยังโรงพยาบาล</button>} />);
    expect(html).toContain('href="/app?hospitalId=H"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("min-w-0 max-w-full");
    expect(html).toContain("flex-wrap items-end");
    expect(html).toContain(">กลับไปยังโรงพยาบาล</button>");
    expect(html).toContain("ring-offset-header-surface");
    expect(source("app/globals.css")).toContain(
      "scroll-padding-top: calc(var(--app-sticky-top) + env(safe-area-inset-top, 0px) + 1.5rem)",
    );
    // No sticky header at lg+, so anchors and toasts do not reserve its height there.
    expect(source("app/globals.css")).toMatch(/@media \(min-width: 64rem\) \{\s*:root \{\s*--app-sticky-top: 0px;/);
    expect(source("app/globals.css")).not.toContain("app-mobile-drawer-panel");
    expect(source("app/globals.css")).toContain("scrollbar-gutter: stable;");
  });

});

describe("layout contract — DESIGN.md Content Width and Responsive Layout", () => {
  it("keeps header and main gutters aligned during shell loading", () => {
    for (const html of [
      renderToStaticMarkup(<AppShell displayName="สมชาย ใจดี" navigation={[]} roleLabels={[]}>ข้อมูล</AppShell>),
      renderToStaticMarkup(<ProtectedApplicationShellSkeleton />),
    ]) {
      // UI-4.1: the content header is mobile/tablet only; the sidebar carries brand and identity at lg+.
      expect(html).toMatch(/<header[^>]+px-4 sm:px-6 lg:hidden/);
      expect(html).toMatch(/<main[^>]+px-4 py-8 sm:px-6 sm:py-10 lg:px-8/);
    }
  });

  it("shows the desktop sidebar only from lg (UI-4.1 desktop height budget)", () => {
    const html = renderToStaticMarkup(<AppShell displayName="สมชาย ใจดี" navigation={[]} roleLabels={[]}>เนื้อหา</AppShell>);
    expect(html).toContain("hidden h-svh shrink-0");
    expect(html).toContain("lg:flex lg:flex-col");
  });

  it("uses opt-in workspace/detail policies while preserving reading form constraints", () => {
    for (const path of ["app/app/page.tsx", "app/app/workforce/workforce-workspace.tsx", "app/app/patients/patient-directory-view.tsx", "app/app/hospitals/reporting/hospital-report-workspace.tsx"]) {
      expect(source(path)).toContain("content-workspace");
    }
    const detail = source("app/app/patients/[relationshipId]/page.tsx");
    expect(detail).toContain("content-detail");
    expect(detail).toContain("grid-cols-2");
    // TABS-1: the detail tabs scroll sideways through the shared underline bar.
    expect(detail).toMatch(/<TabLinks\b[\s\S]*?variant="underline"/u);
    const tabLinks = source("src/components/ui/tab-links.tsx");
    expect(tabLinks).toContain("overflow-x-auto");
    expect(tabLinks).toContain("min-w-max");
    const assigned = source("app/app/patients/assigned/assigned-patient-directory-view.tsx");
    expect(assigned).toContain("content-workspace");
    expect(assigned).toContain("<PatientLookupForm");
    expect(source("src/modules/patient-directory/presentation/patient-lookup-form.tsx")).toContain("<DirectorySearchRow>");

    const searchRow = renderToStaticMarkup(<DirectorySearchRow><SearchInput aria-label="ชื่อผู้ป่วย" /></DirectorySearchRow>);
    expect(searchRow).toContain("grid-cols-[minmax(0,1fr)_auto]");
    expect(searchRow).toContain("@lg/workspace:gap-3");
    expect(searchRow).not.toMatch(/\s(?:sm|md|lg|xl):grid-cols-/u);
  });
});

describe("layout contract — DESIGN.md HEADER-A", () => {
  it("keeps the soft-tint panel while page headers stream", () => {
    for (const skeleton of [<PageHeaderSkeleton key="page" />, <HomeHeroSkeleton key="work" />, <HomeHeroSkeleton key="personal" appointment />]) {
      const html = renderToStaticMarkup(skeleton);
      expect(html).toContain("rounded-[16px] border border-header-border bg-header-surface");
      expect(html).not.toMatch(/bg-brand-deep|text-white/u);
    }
  });
});
