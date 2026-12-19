// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { usePathname } from "next/navigation";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MobileNavigationGlyph } from "@/components/app-shell/mobile-navigation-glyph";
import { PAGE_HEADER_ARTWORK, PAGE_HEADER_GLYPH_TILE } from "@/components/artwork/header-artwork-size";
import { useMobileScreen } from "@/components/app-shell/mobile-screen-provider";

import { PageHeader } from "./page-header";

vi.mock("next/navigation", () => ({
  usePathname: vi.fn(),
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/components/app-shell/mobile-screen-provider", () => ({ useMobileScreen: vi.fn() }));

beforeEach(() => {
  vi.mocked(useMobileScreen).mockReturnValue({ kind: "root", activeTabHref: null, selectedWorkspace: null });
  vi.mocked(usePathname).mockReturnValue(null as never);
});

function renderHeader(props: React.ComponentProps<typeof PageHeader>): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(<PageHeader {...props} />);
  return root;
}

describe("PageHeader", () => {
  it("renders one heading, its description and context", () => {
    const root = renderHeader({
      title: "ข้อมูลสุขภาพ",
      description: "สรุปข้อมูลจากโรงพยาบาลที่เลือก",
      context: <span>โรงพยาบาลเดมิ</span>,
    });
    const header = root.querySelector("header");
    expect(root.querySelectorAll("h1")).toHaveLength(1);
    expect(header?.querySelector("h1")?.textContent).toBe("ข้อมูลสุขภาพ");
    expect(header?.querySelector("p")?.textContent).toBe("สรุปข้อมูลจากโรงพยาบาลที่เลือก");
    expect(header?.querySelector("p + div")?.textContent).toBe("โรงพยาบาลเดมิ");
    expect(header?.querySelector("nav")).toBeNull();
  });

  const breadcrumbs = [
    { label: "พื้นที่ทำงาน", href: "/app" },
    { label: "รายชื่อผู้ป่วย", href: "/app/patients?hospitalId=H" },
    { label: "รายละเอียดผู้ป่วย" },
  ];

  it("renders the full ordered trail and no in-content back link (ADR-0036: Up lives in the mobile top bar)", () => {
    const root = renderHeader({ title: "รายละเอียดผู้ป่วย", breadcrumbs });
    const nav = root.querySelector('nav[aria-label="ลำดับหน้า"]');
    expect(nav?.querySelector(":scope > a")).toBeNull();
    const trail = nav?.querySelector("ol");
    expect(Array.from(trail?.querySelectorAll("li") ?? [], (item) => item.textContent?.replace(/^\//u, "")))
      .toEqual(breadcrumbs.map(({ label }) => label));
    expect(trail?.querySelector('a[href="/app/patients?hospitalId=H"]')?.classList).toContain("min-h-11");
    expect(trail?.querySelector('[aria-current="page"]')?.textContent).toBe(breadcrumbs[2].label);
  });

  it("does not mark a linked parent breadcrumb as the current page", () => {
    const root = renderHeader({
      title: "รายละเอียดข่าวสาร",
      breadcrumbs: [{ label: "ข่าวสารและความรู้", href: "/app/hospitals/knowledge" }],
    });

    const desktopLink = root.querySelector("nav ol a");
    expect(desktopLink?.getAttribute("href")).toBe("/app/hospitals/knowledge");
    expect(root.querySelector("nav a[aria-current]")).toBeNull();
  });

  it("renders no mobile top bar outside the shell (a root screen by default)", () => {
    expect(renderHeader({ title: "รายละเอียดผู้ป่วย", breadcrumbs }).querySelector("[data-mobile-top-bar]")).toBeNull();
  });

  describe("layout contract — DESIGN.md HEADER-A / ADR-0036", () => {
    it("renders the soft-tint panel", () => {
      expect(renderHeader({ title: "ข้อมูลสุขภาพ" }).querySelector("header")?.classList).toContain("bg-header-surface");
    });

    it("paints decorative shapes under the content, and clips only them so an open list in the actions stays visible", () => {
      const header = renderHeader({ title: "ข้อมูลสุขภาพ", breadcrumbs }).querySelector("header");
      const shapes = header?.firstElementChild;
      expect(shapes?.hasAttribute("data-header-backdrop")).toBe(true);
      expect(shapes?.getAttribute("aria-hidden")).toBe("true");
      expect(shapes?.classList).toContain("pointer-events-none");
      expect(shapes?.classList).toContain("overflow-hidden");
      expect(header?.className).not.toMatch(/overflow-hidden|isolate/u);
      expect(Array.from(header?.children ?? []).slice(1).every((child) => child.classList.contains("relative"))).toBe(true);
    });

    it("shows the breadcrumb trail from lg only", () => {
      const nav = renderHeader({ title: "รายละเอียดผู้ป่วย", breadcrumbs }).querySelector('nav[aria-label="ลำดับหน้า"]');
      expect(nav?.classList).toContain("hidden");
      expect(nav?.classList).toContain("lg:block");
      expect(nav?.querySelector("ol")?.classList).toContain("lg:flex");
    });
  });

  describe("person-name title — Thai names never break inside a word", () => {
    it("keeps a balanced plain-text heading by default", () => {
      const heading = renderHeader({ title: "ข้อมูลสุขภาพ" }).querySelector("h1");
      expect(heading?.classList).toContain("text-balance");
      expect(heading?.querySelector("[data-person-name-part]")).toBeNull();
    });

    it("renders each name part whole and does not balance the heading", () => {
      const heading = renderHeader({ title: "นาย สุรชัย ทองอยู่", titleIsPersonName: true }).querySelector("h1");
      expect(heading?.textContent).toBe("นาย สุรชัย ทองอยู่");
      expect(Array.from(heading?.querySelectorAll("[data-person-name-part]") ?? [], (part) => part.textContent)).toEqual(["นาย", "สุรชัย", "ทองอยู่"]);
      expect(heading?.classList).not.toContain("text-balance");
      expect(heading?.classList).toContain("break-words");
    });
  });

  describe("module glyph tile (HEADER-H1)", () => {
    const glyph = (root: HTMLElement) => root.querySelector("[data-header-tile] svg")?.outerHTML;
    const line = (icon: React.ComponentProps<typeof MobileNavigationGlyph>["icon"]) => renderToStaticMarkup(<MobileNavigationGlyph icon={icon} />);

    it.each([
      ["/app/appointments/123", "appointments"],
      ["/app/patients/123/programs/456", "patients"],
      ["/app/hospitals/reporting", "reports"],
    ] as const)("shows the glyph of the module at %s beside the title", (pathname, icon) => {
      vi.mocked(usePathname).mockReturnValue(pathname);
      const root = renderHeader({ title: "รายละเอียด", breadcrumbs });
      expect(glyph(root)).toBe(line(icon));
      const tile = root.querySelector("[data-header-tile]");
      expect(tile?.getAttribute("aria-hidden")).toBe("true");
      expect(tile?.nextElementSibling).toBe(root.querySelector("header h1"));
      for (const name of ["size-11", "lg:size-12", "shadow-raised"]) expect(tile?.classList).toContain(name);
      expect(root.querySelectorAll("h1")).toHaveLength(1);
    });

    it("lets icon name another glyph, opt out with null, and lose to artwork", () => {
      vi.mocked(usePathname).mockReturnValue("/app/appointments");
      expect(glyph(renderHeader({ title: "นัดหมาย", icon: "care" }))).toBe(line("care"));
      expect(renderHeader({ title: "นัดหมาย", icon: null }).querySelector("[data-header-tile]")).toBeNull();
      const root = renderHeader({ title: "นัดหมาย", icon: "care", artwork: "hospital-reporting" });
      expect(root.querySelectorAll("[data-header-tile]")).toHaveLength(1);
      expect(root.querySelector("[data-header-tile] svg")).toBeNull();
      expect(root.querySelector("[data-header-tile] img")).not.toBeNull();
    });

    it.each(["/privacy", "/app/unknown", null])("shows no tile at %s, where no module matches", (pathname) => {
      vi.mocked(usePathname).mockReturnValue(pathname as never);
      expect(renderHeader({ title: "นโยบาย" }).querySelector("[data-header-tile]")).toBeNull();
    });

    it("never enters the mobile top bar of a stack screen", () => {
      vi.mocked(usePathname).mockReturnValue("/app/appointments/123");
      vi.mocked(useMobileScreen).mockReturnValue({ kind: "stack", activeTabHref: null, selectedWorkspace: null });
      const root = renderHeader({ title: "รายละเอียดนัด", breadcrumbs });
      expect(root.querySelector("[data-mobile-top-bar]")).not.toBeNull();
      expect(root.querySelector("[data-mobile-top-bar] [data-header-tile]")).toBeNull();
      expect(root.querySelector("header [data-header-tile]")).not.toBeNull();
    });
  });

  describe("optional module artwork (Phase VI.7)", () => {
    it("renders no artwork by default and keeps the heading at the start of the title column", () => {
      const root = renderHeader({ title: "รายชื่อผู้ป่วย", description: "ผู้ป่วยในโรงพยาบาลนี้" });
      expect(root.querySelector("img")).toBeNull();
      expect(root.querySelector("header h1")?.parentElement?.parentElement?.classList).toContain("basis-80");
    });

    it("renders the explicit artwork as a decorative square beside the title only", () => {
      const root = renderHeader({
        artwork: "hospital-patient-directory",
        title: "รายชื่อผู้ป่วยในโรงพยาบาลส่งเสริมสุขภาพตำบลบ้านหนองน้ำใสที่มีชื่อยาวมาก",
        description: "ผู้ป่วยในโรงพยาบาลนี้",
        context: <span>โรงพยาบาลเดมิ</span>,
        actions: <button type="button">นำเข้าผู้ป่วย</button>,
        breadcrumbs,
      });
      const images = root.querySelectorAll("img");
      expect(images).toHaveLength(1);
      const image = images[0];
      expect(image?.getAttribute("src")).toBe("/assets/artwork/hospital-patient-directory.svg");
      expect(image?.getAttribute("alt")).toBe("");
      expect(image?.getAttribute("aria-hidden")).toBe("true");
      expect(image?.getAttribute("width")).toBe("40");
      expect(image?.getAttribute("height")).toBe("40");
      expect(image?.closest("a, button, [tabindex]")).toBeNull();
      // The row holds only the tile and the heading; description, context and actions keep their full width.
      const tile = image?.parentElement;
      expect(tile?.hasAttribute("data-header-tile")).toBe(true);
      const row = tile?.parentElement;
      expect(Array.from(row?.children ?? [], (child) => child.tagName)).toEqual(["SPAN", "H1"]);
      expect(root.querySelectorAll("h1")).toHaveLength(1);
      expect(row?.nextElementSibling?.textContent).toBe("ผู้ป่วยในโรงพยาบาลนี้");
      expect(root.querySelector("header p + div")?.textContent).toBe("โรงพยาบาลเดมิ");
      expect(root.querySelector("header button")?.textContent).toBe("นำเข้าผู้ป่วย");
      expect(root.querySelectorAll('nav[aria-label="ลำดับหน้า"] li')).toHaveLength(breadcrumbs.length);
    });

    it("keeps the artwork inside the content header, never in a mobile top bar", () => {
      const root = renderHeader({ artwork: "hospital-reporting", title: "รายงานโรงพยาบาล", breadcrumbs });
      expect(root.querySelector("header img")).not.toBeNull();
      expect(root.querySelector("[data-mobile-top-bar] img")).toBeNull();
    });

    describe("layout contract — Phase VI.7 module artwork", () => {
      it("keeps the heading typography when no artwork is supplied", () => {
        expect(renderHeader({ title: "รายชื่อผู้ป่วย" }).querySelector("header h1")?.className)
          .toBe(`text-balance min-w-0 flex-1 break-words text-2xl font-bold tracking-[-0.03em] text-brand-deep sm:text-3xl ${PAGE_HEADER_GLYPH_TILE.titleClassName}`);
      });

      it("shows the artwork at 36px on a 52px tile, 40px on 56px from lg", () => {
        const image = renderHeader({ artwork: "hospital-reporting", title: "รายงานโรงพยาบาล" }).querySelector("header img");
        for (const name of ["size-9", "lg:size-10"]) expect(image?.classList).toContain(name);
        const tile = image?.parentElement;
        for (const name of ["size-13", "lg:size-14", "shrink-0", "shadow-raised", "bg-surface"]) expect(tile?.classList).toContain(name);
      });

      it.each([
        ["artwork", { artwork: "hospital-reporting" }, PAGE_HEADER_ARTWORK],
        ["glyph", { icon: "reports" }, PAGE_HEADER_GLYPH_TILE],
      ] as const)("centres the %s tile on the first line of the title, however many lines follow", (_, props, sizes) => {
        const root = renderHeader({ title: "รายงานโรงพยาบาล", ...props });
        const heading = root.querySelector("header h1");
        const tile = heading?.previousElementSibling;
        expect(tile?.hasAttribute("data-header-tile")).toBe(true);
        expect(heading?.parentElement?.classList).toContain("items-start");
        // The title's offset is half of (tile - one line), so it uses the tile's own size at both breakpoints.
        const [below, fromLg] = [/(?:^| )size-(\d+)/u, /lg:size-(\d+)/u].map((size) => size.exec(tile?.className ?? "")?.[1]);
        expect(sizes.titleClassName.split(" ")).toEqual([
          `[[data-header-tile]+&]:mt-[calc((--spacing(${below})_-_1lh)/2)]`,
          `lg:[[data-header-tile]+&]:mt-[calc((--spacing(${fromLg})_-_1lh)/2)]`,
        ]);
        for (const name of sizes.titleClassName.split(" ")) expect(heading?.classList).toContain(name);
      });
    });
  });
});
