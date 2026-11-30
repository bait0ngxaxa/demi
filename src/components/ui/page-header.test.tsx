// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PageHeader } from "./page-header";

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

    it("shows the breadcrumb trail from lg only", () => {
      const nav = renderHeader({ title: "รายละเอียดผู้ป่วย", breadcrumbs }).querySelector('nav[aria-label="ลำดับหน้า"]');
      expect(nav?.classList).toContain("hidden");
      expect(nav?.classList).toContain("lg:block");
      expect(nav?.querySelector("ol")?.classList).toContain("lg:flex");
    });
  });
});
