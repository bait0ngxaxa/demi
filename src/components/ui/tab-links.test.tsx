// @vitest-environment jsdom
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { TabLinks } from "./tab-links";

vi.mock("next/link", () => ({
  default: ({ children, prefetch, ...props }: { children: ReactNode; href: string; prefetch?: boolean }) => (
    <a {...props} data-prefetch={String(prefetch)}>{children}</a>
  ),
}));
// Marks the nav that reveals its active tab on mount; horizontal-tab-nav.test.tsx covers the reveal itself.
vi.mock("./horizontal-tab-nav", () => ({
  HorizontalTabNav: ({ children, className, label }: { children: ReactNode; className?: string; label: string }) => (
    <nav aria-label={label} className={className} data-horizontal-tab-nav="">{children}</nav>
  ),
}));

const items = [
  { key: "staff", label: "เจ้าหน้าที่", href: "/app/workforce?tab=staff", current: false },
  { key: "pending", label: "รอเปิดใช้งาน (3)", href: "/app/workforce?tab=pending", current: true },
];

type Look = { variant: "underline"; segmentedBelowLg?: boolean } | { variant: "segmented"; fillBelowLg?: boolean };

function render(look: Look, extra: { className?: string; prefetch?: boolean } = {}) {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(<TabLinks items={items} label="ประเภทเจ้าหน้าที่" {...look} {...extra} />);
  const nav = root.querySelector<HTMLElement>('nav[aria-label="ประเภทเจ้าหน้าที่"]')!;
  const [other, current] = [...nav.querySelectorAll("a")];
  return { nav, list: nav.querySelector("ul")!, entries: [...nav.querySelectorAll("li")], other, current };
}

const has = (element: Element, ...names: string[]): boolean => names.every((name) => element.classList.contains(name));

describe("TabLinks", () => {
  it.each<Look>([{ variant: "underline" }, { variant: "underline", segmentedBelowLg: true }, { variant: "segmented" }])(
    "renders a labelled nav with a list of links and one current page (%o)",
    (look) => {
      const { nav, entries } = render(look);
      expect(entries).toHaveLength(2);
      expect([...nav.querySelectorAll("a")].map((link) => [link.textContent, link.getAttribute("href"), link.getAttribute("aria-current")])).toEqual([
        ["เจ้าหน้าที่", "/app/workforce?tab=staff", null],
        ["รอเปิดใช้งาน (3)", "/app/workforce?tab=pending", "page"],
      ]);
    },
  );

  it("reveals the active tab in underline bars only", () => {
    expect(render({ variant: "underline" }).nav.hasAttribute("data-horizontal-tab-nav")).toBe(true);
    expect(render({ variant: "segmented" }).nav.hasAttribute("data-horizontal-tab-nav")).toBe(false);
  });

  it("does not prefetch unless asked", () => {
    expect(render({ variant: "underline" }).current.dataset.prefetch).toBe("false");
    expect(render({ variant: "segmented" }, { prefetch: true }).current.dataset.prefetch).toBe("true");
  });

  it("shows a keyboard focus ring on every tab, inset where the scroll container would clip it", () => {
    for (const link of [render({ variant: "underline" }).other, render({ variant: "underline" }).current]) {
      expect(has(link, "focus-visible:ring-4", "focus-visible:ring-focus-ring", "focus-visible:ring-inset")).toBe(true);
    }
    const hybrid = render({ variant: "underline", segmentedBelowLg: true }).other;
    expect(has(hybrid, "focus-visible:ring-4", "lg:focus-visible:ring-inset")).toBe(true);
    const segmented = render({ variant: "segmented" }).other;
    expect(has(segmented, "focus-visible:ring-4", "focus-visible:ring-focus-ring")).toBe(true);
    expect(has(segmented, "focus-visible:ring-inset")).toBe(false);
  });
});

describe("layout contract — DESIGN.md TABS-1", () => {
  it("draws every underline bar to one spec", () => {
    const { nav, other, current } = render({ variant: "underline" }, { className: "mt-6" });
    expect(has(nav, "mt-6", "overflow-x-auto", "border-b", "border-border")).toBe(true);
    for (const link of [other, current]) {
      expect(has(link, "min-h-12", "border-b-2", "px-4", "max-lg:px-3", "whitespace-nowrap", "rounded-t-control")).toBe(true);
    }
    expect(has(current, "border-action-primary", "text-brand-strong")).toBe(true);
    expect(has(other, "border-transparent", "text-text-muted")).toBe(true);
    expect(has(other, "border-action-primary")).toBe(false);
  });

  it("uses the LocalNavigation look for segmented links and fills the width below lg on request", () => {
    const plain = render({ variant: "segmented" });
    expect(has(plain.list, "w-fit", "rounded-panel", "bg-surface-muted")).toBe(true);
    expect(has(plain.list, "max-lg:w-full")).toBe(false);
    expect(has(plain.current, "bg-surface", "shadow-surface")).toBe(true);
    expect(has(plain.other, "bg-surface")).toBe(false);

    const filled = render({ variant: "segmented", fillBelowLg: true });
    expect(has(filled.list, "max-lg:w-full")).toBe(true);
    expect(filled.entries.every((entry) => has(entry, "max-lg:flex-1"))).toBe(true);
  });

  it("turns underline tabs into a full-width segmented control below lg on request", () => {
    const { nav, list, entries, other, current } = render({ variant: "underline", segmentedBelowLg: true });
    expect(has(nav, "border-b", "max-lg:border-b-0")).toBe(true);
    expect(has(list, "max-lg:bg-surface-muted", "max-lg:rounded-panel")).toBe(true);
    expect(entries.every((entry) => has(entry, "max-lg:flex-1"))).toBe(true);
    expect(has(current, "border-action-primary", "max-lg:border-b-0", "max-lg:bg-surface", "max-lg:shadow-surface")).toBe(true);
    expect(has(other, "max-lg:bg-surface")).toBe(false);
  });
});
