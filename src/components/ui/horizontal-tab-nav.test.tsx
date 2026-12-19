// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { HorizontalTabNav, revealTab } from "./horizontal-tab-nav";

type Box = { left: number; width: number };

/** Lays out a 300px nav whose fourth tab ("จัดการ") starts off-screen, as on a 360px phone. */
function stubLayout(nav: HTMLElement, boxes: Record<string, Box>): void {
  Object.defineProperty(nav, "clientWidth", { configurable: true, value: 300 });
  // jsdom does no layout, so scrollLeft gets a plain backing value here.
  let scrollLeft = 0;
  Object.defineProperty(nav, "scrollLeft", { configurable: true, get: () => scrollLeft, set: (value: number) => { scrollLeft = value; } });
  nav.getBoundingClientRect = () => new DOMRect(0, 0, 300, 48);
  for (const link of nav.querySelectorAll<HTMLElement>("a")) {
    const box = boxes[link.textContent ?? ""];
    link.getBoundingClientRect = () => new DOMRect(box.left - nav.scrollLeft, 0, box.width, 48);
  }
}

const phoneBoxes: Record<string, Box> = {
  ภาพรวม: { left: 0, width: 80 },
  ประวัติ: { left: 88, width: 72 },
  ข้อมูลผู้ป่วย: { left: 168, width: 110 },
  จัดการ: { left: 286, width: 70 },
};

function tabs(active: string): string {
  return Object.keys(phoneBoxes)
    .map((label) => `<li><a href="/app/patients/r?tab=${label}"${label === active ? ' aria-current="page"' : ""}>${label}</a></li>`)
    .join("");
}

function activeTab(nav: HTMLElement): HTMLElement {
  const active = nav.querySelector<HTMLElement>('[aria-current="page"]');
  if (!active) throw new Error("Expected an active tab");
  return active;
}

describe("revealTab", () => {
  let scrollIntoView: ReturnType<typeof vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>>;
  let scrollTo: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    scrollIntoView = vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>();
    Element.prototype.scrollIntoView = scrollIntoView;
    scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
  });

  afterEach(() => {
    scrollTo.mockRestore();
  });

  it("scrolls only the nav, sideways, so an off-screen tab is fully visible", () => {
    const nav = document.createElement("nav");
    nav.innerHTML = `<ul>${tabs("จัดการ")}</ul>`;
    stubLayout(nav, phoneBoxes);

    const active = activeTab(nav);
    revealTab(nav, active);

    // Centred: 286 - (300 - 70) / 2.
    expect(nav.scrollLeft).toBe(171);
    expect(active.getBoundingClientRect().right).toBeLessThanOrEqual(300);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it("leaves the scroll position alone when the tab is already visible", () => {
    const nav = document.createElement("nav");
    nav.innerHTML = `<ul>${tabs("ประวัติ")}</ul>`;
    stubLayout(nav, phoneBoxes);
    const setScrollLeft = vi.spyOn(nav, "scrollLeft", "set");

    revealTab(nav, activeTab(nav));

    expect(setScrollLeft).not.toHaveBeenCalled();
  });
});

describe("HorizontalTabNav", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
  });

  it("keeps the label and aria-current links, and sets the nav's scrollLeft once on mount", () => {
    const setScrollLeft = vi.spyOn(Element.prototype, "scrollLeft", "set");
    const scrollIntoView = vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>();
    Element.prototype.scrollIntoView = scrollIntoView;
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    const realRect = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      if (this.tagName === "NAV") return new DOMRect(0, 0, 300, 48);
      const box = phoneBoxes[this.textContent ?? ""];
      return box ? new DOMRect(box.left, 0, box.width, 48) : realRect.call(this);
    });
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(300);
    const render = (): void => root.render(
      <HorizontalTabNav className="overflow-x-auto" label="แท็บรายละเอียดผู้ป่วย">
        <ul>
          {Object.keys(phoneBoxes).map((label) => (
            <li key={label}><a aria-current={label === "จัดการ" ? "page" : undefined} href={`/app/patients/r?tab=${label}`}>{label}</a></li>
          ))}
        </ul>
      </HorizontalTabNav>,
    );

    act(render);
    act(render);

    const nav = container.querySelector('nav[aria-label="แท็บรายละเอียดผู้ป่วย"]');
    expect(nav).not.toBeNull();
    expect(nav?.querySelector('[aria-current="page"]')?.textContent).toBe("จัดการ");
    expect(setScrollLeft).toHaveBeenCalledTimes(1);
    expect(setScrollLeft.mock.contexts[0]).toBe(nav);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  /** Renders the phone tabs with "ภาพรวม" current, focuses one, and returns the nav's scroll position. */
  function scrollLeftAfterFocus(label: string, { keyboard = true } = {}): number {
    const scrollIntoView = vi.fn<(arg?: boolean | ScrollIntoViewOptions) => void>();
    Element.prototype.scrollIntoView = scrollIntoView;
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
    act(() => root.render(
      <HorizontalTabNav label="แท็บรายละเอียดผู้ป่วย">
        <ul>
          {Object.keys(phoneBoxes).map((name) => (
            <li key={name}><a aria-current={name === "ภาพรวม" ? "page" : undefined} href={`/app/patients/r?tab=${name}`}>{name}</a></li>
          ))}
        </ul>
      </HorizontalTabNav>,
    ));
    const nav = container.querySelector("nav");
    const link = [...container.querySelectorAll("a")].find(({ textContent }) => textContent === label);
    if (!nav || !link) throw new Error("Expected the tab bar and the tab");
    stubLayout(nav, phoneBoxes);
    // jsdom does not track whether focus came from the keyboard or a pointer.
    const matches = link.matches.bind(link);
    link.matches = (selector: string) => selector === ":focus-visible" ? keyboard : matches(selector);

    act(() => link.focus());

    expect(document.activeElement).toBe(link);
    expect(scrollIntoView).not.toHaveBeenCalled();
    expect(scrollTo).not.toHaveBeenCalled();
    return nav.scrollLeft;
  }

  it("reveals a partly hidden tab fully when it gets keyboard focus", () => {
    // Its right edge is at 356 of 300; centred: 286 - (300 - 70) / 2.
    expect(scrollLeftAfterFocus("จัดการ")).toBe(171);
  });

  it("does not scroll when the focused tab is already fully visible", () => {
    expect(scrollLeftAfterFocus("ข้อมูลผู้ป่วย")).toBe(0);
  });

  it("does not move a tab under the pointer when a press focuses it", () => {
    expect(scrollLeftAfterFocus("จัดการ", { keyboard: false })).toBe(0);
  });
});
