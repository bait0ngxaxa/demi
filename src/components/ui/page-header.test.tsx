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
    expect(header?.querySelectorAll("h1")).toHaveLength(1);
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

  it("links back to the last linked breadcrumb and renders the full ordered trail", () => {
    const root = renderHeader({ title: "รายละเอียดผู้ป่วย", breadcrumbs });
    const nav = root.querySelector('nav[aria-label="ลำดับหน้า"]');
    const back = nav?.querySelector(":scope > a");
    expect(back?.classList).toContain("min-h-11");
    expect(back?.textContent).toBe(breadcrumbs[1].label);
    expect(back?.getAttribute("href")).toBe(breadcrumbs[1].href);
    expect(back?.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    const trail = nav?.querySelector("ol");
    expect(Array.from(trail?.querySelectorAll("li") ?? [], (item) => item.textContent?.replace(/^\//u, "")))
      .toEqual(breadcrumbs.map(({ label }) => label));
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

  describe("layout contract — DESIGN.md HEADER-A", () => {
    it("renders the soft-tint panel", () => {
      expect(renderHeader({ title: "ข้อมูลสุขภาพ" }).querySelector("header")?.classList).toContain("bg-header-surface");
    });

    it("collapses the breadcrumb to one back link below lg and shows the full trail from lg", () => {
      const nav = renderHeader({ title: "รายละเอียดผู้ป่วย", breadcrumbs }).querySelector('nav[aria-label="ลำดับหน้า"]');
      expect(nav?.querySelector(":scope > a")?.classList).toContain("lg:hidden");
      const trail = nav?.querySelector("ol");
      expect(trail?.classList).toContain("hidden");
      expect(trail?.classList).toContain("lg:flex");
    });
  });
});
