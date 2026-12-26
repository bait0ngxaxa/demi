// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NavigationList } from "./navigation-list";
import { resolvePrimaryNavigationSection } from "./navigation-sections";
import type { ApplicationNavigationGroup } from "./navigation-types";
import { useVisibleNavigation } from "./use-visible-navigation";
const location = vi.hoisted(() => ({ pathname: "/app/personal/knowledge", search: "" }));
vi.mock("next/navigation", () => ({
  usePathname: () => location.pathname,
  useSearchParams: () => new URLSearchParams(location.search),
}));
const linkStatus = vi.hoisted(() => ({ pending: false }));
vi.mock("next/link", () => ({
  default: ({ prefetch, ...props }: { prefetch?: boolean }) => <a data-prefetch={String(prefetch)} {...props} />,
  useLinkStatus: () => linkStatus,
}));

/** The list as the sidebar feeds it: the visible sections and the current item resolved from the route. */
function List({ collapsed, groups }: { collapsed?: boolean; groups: readonly ApplicationNavigationGroup[] }): React.JSX.Element {
  return <NavigationList {...useVisibleNavigation(groups)} collapsed={collapsed} />;
}

const workGroups: ApplicationNavigationGroup[] = [
  { id: "administration", label: "บริหารโรงพยาบาล", workspace: "work", items: [{ href: "/app/workforce", label: "บุคลากร", match: "prefix" }] },
  { id: "home", label: null, workspace: "work", items: [{ href: "/app", label: "หน้าหลัก", match: "exact" }] },
  { id: "care", label: "ดูแลผู้ป่วย", workspace: "work", items: [
    { href: "/app/patients/assigned", label: "ผู้ป่วยที่ดูแล", match: "exact", badgeCount: 4 },
    { href: "/app/patients/assigned?task=screening", label: "รอคัดกรอง", match: "exact" },
  ] },
];

describe("navigation protected prefetch projection", () => {
  it("passes false only for the requested private destination; existing defaults remain", () => {
    const html = renderToStaticMarkup(<List groups={[{ id: "reports-info", label: "ข่าวสารและความรู้", workspace: "personal", items: [
      { href: "/app/personal/wellness", label: "อาหารและออกกำลังกาย", match: "prefix" },
      { href: "/app/personal/knowledge", label: "สื่อความรู้", match: "prefix", prefetch: false },
    ] }]} />);
    expect(html).toMatch(/<a(?=[^>]*href="\/app\/personal\/knowledge")(?=[^>]*data-prefetch="false")(?=[^>]*aria-current="page")[^>]*>/u);
    expect(html).toMatch(/<a(?=[^>]*href="\/app\/personal\/wellness")(?=[^>]*data-prefetch="undefined")[^>]*>/u);
  });

  it("hides Work sections in Personal", () => {
    const html = renderToStaticMarkup(<List groups={[
      { id: "reports-info", label: "ข่าวสารและความรู้", workspace: "personal", items: [{ href: "/app/personal/knowledge", label: "สื่อความรู้", match: "prefix" }] },
      ...workGroups,
    ]} />);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).not.toContain("บุคลากร");
  });

  it("announces a pending navigation on the clicked link only while it is pending", () => {
    const groups: ApplicationNavigationGroup[] = [{ id: "reports-info", label: "ข่าวสารและความรู้", workspace: "personal", items: [
      { href: "/app/personal/knowledge", label: "สื่อความรู้", match: "prefix", prefetch: false },
    ] }];
    expect(renderToStaticMarkup(<List groups={groups} />)).not.toContain("กำลังเปิดหน้า");
    linkStatus.pending = true;
    try {
      const html = renderToStaticMarkup(<List groups={groups} />);
      expect(html).toContain('<span class="sr-only">กำลังเปิดหน้า</span>');
      expect(html).toContain('aria-hidden="true"');
    } finally {
      linkStatus.pending = false;
    }
  });
});

describe("UI-4 task sections and icon rail", () => {
  it("renders sections in the fixed taxonomy order with headings labelling their lists", () => {
    location.pathname = "/app";
    try {
      const html = renderToStaticMarkup(<List groups={workGroups} />);
      expect(html.indexOf('href="/app"')).toBeLessThan(html.indexOf("ดูแลผู้ป่วย"));
      expect(html.indexOf("ดูแลผู้ป่วย")).toBeLessThan(html.indexOf("บริหารโรงพยาบาล"));
      expect(html).toContain('id="navigation-section-desktop-care"');
      expect(html).toContain('aria-labelledby="navigation-section-desktop-care"');
      expect(html.match(/<svg aria-hidden="true"/g)).toHaveLength(4);
    } finally {
      location.pathname = "/app/personal/knowledge";
    }
  });

  it("marks the OSM task item, not its parent, as the current page", () => {
    location.pathname = "/app/patients/assigned";
    location.search = "task=screening";
    try {
      const html = renderToStaticMarkup(<List groups={workGroups} />);
      expect(html).toMatch(/<a(?=[^>]*href="\/app\/patients\/assigned\?task=screening")(?=[^>]*aria-current="page")[^>]*>/u);
      expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    } finally {
      location.pathname = "/app/personal/knowledge";
      location.search = "";
    }
  });

  it("keeps every item reachable in the collapsed rail with a name and a tooltip source", () => {
    const html = renderToStaticMarkup(<List collapsed groups={workGroups} />);
    const links = html.match(/<a\b[^>]*>/gu) ?? [];

    expect(links).toHaveLength(4);
    for (const label of ["หน้าหลัก", "รอคัดกรอง", "บุคลากร"]) {
      expect(html).toContain(`aria-label="${label}"`);
      expect(html).toContain(`data-navigation-tooltip="${label}"`);
    }
    expect(html).toContain('data-navigation-tooltip="ผู้ป่วยที่ดูแล"');
    expect(html).toContain('aria-label="ผู้ป่วยที่ดูแล · งานรอดำเนินการ 4 รายการ"');
    expect(html).toMatch(/<span aria-hidden="true"[^>]*data-navigation-count=""[^>]*>4<\/span>/u);
    // Headings stay for screen readers only; nothing in the rail is inert, hidden or removed from the tab order.
    expect(html).toContain('class="sr-only" id="navigation-section-desktop-care"');
    expect(html).not.toMatch(/inert|aria-hidden="true"[^>]*href|tabindex="-1"/u);
  });
});

describe("Phase VI.8 Hybrid Navigation (active artwork)", () => {
  const hybridGroups: ApplicationNavigationGroup[] = [
    { id: "home", label: null, workspace: "work", items: [{ href: "/app", label: "หน้าหลัก", match: "exact" }] },
    { id: "care", label: "ดูแลผู้ป่วย", workspace: "work", items: [
      { href: "/app/patients", label: "รายชื่อผู้ป่วย", match: "exact" },
      { href: "/app/services", label: "จัดบริการ", match: "exact",
        pendingAction: { count: 3, label: "รอจัดบริการ", href: "/app/services?hospitalId=H-1" } },
    ] },
    { id: "administration", label: "บริหาร", workspace: "work", items: [
      { href: "/app/admin/hospitals", label: "โรงพยาบาลทั้งหมด", match: "prefix" },
      { href: "/app/settings", label: "ตั้งค่าบัญชีส่วนตัว", match: "prefix" },
    ] },
  ];
  const at = (pathname: string, render: () => string): string => {
    location.pathname = pathname;
    try {
      return render();
    } finally {
      location.pathname = "/app/personal/knowledge";
    }
  };
  const images = (html: string): string[] => html.match(/<img\b[^>]*>/gu) ?? [];

  it("shows compact artwork for the active supported item only; inactive items keep their glyph", () => {
    const html = at("/app/patients", () => renderToStaticMarkup(<List groups={hybridGroups} />));
    expect(images(html)).toHaveLength(1);
    expect(html).toMatch(/<a(?=[^>]*href="\/app\/patients")(?=[^>]*aria-current="page")[^>]*><img alt="" aria-hidden="true"[^>]*src="\/assets\/artwork-compact\/hospital-patient-directory\.svg"/u);
    expect(html.match(/<svg aria-hidden="true"/gu)).toHaveLength(4);
    expect(html.match(/aria-current="page"/gu)).toHaveLength(1);
  });

  it("resolves the identity from the destination, not from its pending-action href, and keeps the count", () => {
    const html = at("/app/services", () => renderToStaticMarkup(<List groups={hybridGroups} />));
    expect(html).toContain('href="/app/services?hospitalId=H-1"');
    expect(images(html)).toEqual([expect.stringContaining("/assets/artwork-compact/osm-workspace.svg")]);
    expect(html).toContain("รอจัดบริการ 3 รายการ</span>");
  });

  it.each([
    ["/app", "the Work Home"],
    ["/app/admin/hospitals", "Platform governance"],
    ["/app/settings", "a utility destination"],
  ])("keeps the active glyph for %s (%s)", (pathname) => {
    const html = at(pathname, () => renderToStaticMarkup(<List groups={hybridGroups} />));
    expect(html.match(/aria-current="page"/gu)).toHaveLength(1);
    expect(images(html)).toEqual([]);
  });

  it("keeps the collapsed rail named, reachable and free of focusable artwork", () => {
    const html = at("/app/patients", () => renderToStaticMarkup(<List collapsed groups={hybridGroups} />));
    expect(html.match(/<a\b/gu)).toHaveLength(5);
    expect(html).toContain('aria-label="รายชื่อผู้ป่วย"');
    expect(html).toContain('data-navigation-tooltip="รายชื่อผู้ป่วย"');
    expect(images(html)).toHaveLength(1);
    expect(images(html)[0]).not.toMatch(/tabindex|role=/u);
    // The artwork adds no accessible name: the link keeps only its own label.
    expect(images(html)[0]).toContain('alt=""');
  });

  it("keeps the pending spinner beside the artwork without replacing it", () => {
    linkStatus.pending = true;
    try {
      const html = at("/app/patients", () => renderToStaticMarkup(<List groups={hybridGroups} />));
      expect(images(html)).toHaveLength(1);
      expect(html.match(/กำลังเปิดหน้า/gu)).toHaveLength(5);
    } finally {
      linkStatus.pending = false;
    }
  });
});

describe("primary and secondary groups", () => {
  const section = (id: ApplicationNavigationGroup["id"], label: string | null, href: string): ApplicationNavigationGroup =>
    ({ id, label, workspace: "work", items: [{ href, label: href, match: "exact" }] });
  const parse = (groups: readonly ApplicationNavigationGroup[], collapsed = false): HTMLElement => {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<List collapsed={collapsed} groups={groups} />);
    return root;
  };

  it.each([
    ["Personal", ["primary", "top-menu", "services-knowledge", "account"], "primary"],
    ["Hospital and อสม.", ["home", "care", "reports-info", "administration", "account"], "care"],
    ["ADMIN and OWNER", ["home", "care", "review-queue", "reports-info", "administration", "governance"], "care"],
    ["ADMIN", ["home", "review-queue", "governance"], "review-queue"],
    ["an account without any of them", ["home", "account"], null],
  ] as const)("%s: chooses the primary group by id", (_actor, ids, expected) => {
    expect(resolvePrimaryNavigationSection(ids.map((id) => ({ id })))).toBe(expected);
  });

  it.each([false, true])("puts only the primary group on the panel, with a line between the others (rail: %s)", (collapsed) => {
    const root = parse([
      section("home", null, "/app"), section("care", "ดูแลผู้ป่วย", "/app/services"), section("reports-info", "รายงาน", "/app/r"),
      section("administration", "บริหาร", "/app/users"), section("governance", "กำกับดูแล", "/app/g"),
    ], collapsed);
    const panels = root.querySelectorAll("[data-navigation-primary]");
    expect([...panels].map((panel) => panel.querySelector("p")?.textContent)).toEqual(["ดูแลผู้ป่วย"]);
    expect([...root.querySelectorAll("a")].map((link) => link.getAttribute("href"))).toEqual(["/app", "/app/services", "/app/r", "/app/users", "/app/g"]);
    expect(root.querySelectorAll(".border-t")).toHaveLength(2);
    expect([...root.querySelectorAll("p")].every((heading) => heading.classList.contains("sr-only") === collapsed)).toBe(true);
  });
});

describe("pending count", () => {
  const render = (count: number | undefined, { collapsed = false, pathname = "/app" } = {}): HTMLElement => {
    location.pathname = pathname;
    try {
      const root = document.createElement("div");
      root.innerHTML = renderToStaticMarkup(<List collapsed={collapsed} groups={[{ id: "care", label: "ดูแลผู้ป่วย", workspace: "work", items: [
        { href: "/app/services", label: "จัดบริการ", match: "exact",
          ...(count === undefined ? {} : { pendingAction: { count, label: "รอจัดบริการ", href: "/app/services?tab=PENDING", hospitalCount: 2 } }) },
      ] }]} />);
      return root;
    } finally {
      location.pathname = "/app/personal/knowledge";
    }
  };
  const pill = (root: HTMLElement): Element | null => root.querySelector("[data-navigation-count]");

  it.each([[1, "1"], [99, "99"], [100, "99+"], [1250, "99+"]])("shows %i as %s and keeps the full words and the queue link", (count, text) => {
    const root = render(count);
    expect(pill(root)?.textContent).toBe(text);
    expect(pill(root)?.getAttribute("aria-hidden")).toBe("true");
    expect(root.querySelector("a .sr-only")?.textContent).toBe(`รอจัดบริการ รวม ${count} รายการ จาก 2 โรงพยาบาล`);
    expect(root.querySelector("a")?.getAttribute("href")).toBe("/app/services?tab=PENDING");
  });

  it.each([0, -1, undefined])("shows nothing for %s", (count) => {
    const root = render(count);
    expect(pill(root)).toBeNull();
    expect(root.querySelector("a .sr-only")).toBeNull();
  });

  it("names the count once on the rail, inside the link and out of the icon's flow", () => {
    const link = render(7, { collapsed: true }).querySelector("a");
    expect(link?.getAttribute("aria-label")).toBe("จัดบริการ · รอจัดบริการ รวม 7 รายการ จาก 2 โรงพยาบาล");
    expect(link?.querySelector("[data-navigation-count]")?.classList.contains("absolute")).toBe(true);
    expect(link?.querySelector(".sr-only")).toBeNull();
  });

  it("inverts the pill on the current row", () => {
    expect(pill(render(7, { pathname: "/app/services" }))?.classList.contains("bg-brand")).toBe(true);
    expect(pill(render(7))?.classList.contains("bg-brand-bright")).toBe(true);
  });
});
