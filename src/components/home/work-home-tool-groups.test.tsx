import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { WorkHomeToolGroups } from "./work-home-tool-groups";

vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: React.ComponentProps<"a"> & { prefetch: boolean }) => (
    <a {...props} data-prefetch={String(prefetch)} />
  ),
}));

const groups = [{
  id: "reports-info" as const,
  label: "รายงานและข้อมูล",
  tools: [
    { href: "/app/hospitals/reporting?scope=network&hospitalId=h", icon: "more" as const, label: "ข้อความทดสอบ", description: "รายละเอียดรายงาน", prefetch: true },
    { href: "/app/admin/reporting", icon: "more" as const, label: "รายงานระบบ" },
  ],
}];

describe("Work Home tool groups", () => {
  describe("layout contract — Work Home tool group columns", () => {
    it("keeps the existing home-main container query", () => {
      const markup = renderToStaticMarkup(<WorkHomeToolGroups groups={groups} showArtwork />);
      expect(markup).toContain("@2xl/home-main:grid-cols-2");
    });
  });

  it("adds decorative art inside the existing row and leaves the labels, grouping and link options intact", () => {
    const markup = renderToStaticMarkup(<WorkHomeToolGroups groups={groups} showArtwork />);
    expect(markup).toMatch(/<h3[^>]*>รายงานและข้อมูล<\/h3><ul/u);
    const links = markup.match(/<a\b[^>]*>.*?<\/a>/gu);
    expect(links).toHaveLength(2);
    expect(links?.[0]).toContain('href="/app/hospitals/reporting?scope=network&amp;hospitalId=h"');
    expect(links?.[0]).toContain('data-prefetch="true"');
    expect(links?.[0]).toContain('<img alt="" aria-hidden="true"');
    expect(links?.[0]).toContain('src="/assets/artwork/hospital-network-reporting.svg" width="32" height="32"');
    expect(links?.[0]).toContain("ข้อความทดสอบ");
    expect(links?.[0]).toContain("รายละเอียดรายงาน");
    expect(links?.[1]).toContain('href="/app/admin/reporting" data-prefetch="false"');
    expect(links?.[1]).toContain("รายงานระบบ");
    expect(links?.[1]).not.toContain("<img");
  });

  it("leaves system tool rows text-only even if given a route with an artwork identity", () => {
    const markup = renderToStaticMarkup(<WorkHomeToolGroups groups={groups} showArtwork={false} />);
    expect(markup).not.toContain("<img");
    expect(markup).toContain("รายละเอียดรายงาน");
    expect(markup).toContain("รายงานระบบ");
  });
});
