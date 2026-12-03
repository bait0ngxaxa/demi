// @vitest-environment jsdom

import { act } from "react";
import { hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { mockScrollRegionLayout } from "../../../tests/support/mock-scroll-region-layout";
import { ScrollRegion } from "./scroll-region";

const label = "ตารางประวัติการเปลี่ยนสถานะ เลื่อนดูได้";
const component = <ScrollRegion className="overflow-x-auto" label={label}><table /><p>หมายเหตุ</p></ScrollRegion>;
let root: Root | undefined;

function serverMarkup(): HTMLDivElement {
  const host = document.createElement("div");
  host.innerHTML = renderToString(component);
  return host;
}

function hydrate(): Element | null {
  const host = serverMarkup();
  const onRecoverableError = vi.fn();
  act(() => {
    root = hydrateRoot(host, component, { onRecoverableError });
  });
  expect(onRecoverableError).not.toHaveBeenCalled();
  return host.firstElementChild;
}

function expectNoRegion(element: Element | null): void {
  expect(element?.tagName).toBe("DIV");
  for (const attribute of ["role", "tabindex", "aria-label"]) {
    expect(element?.hasAttribute(attribute)).toBe(false);
  }
}

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ScrollRegion", () => {
  it("renders no landmark or tab stop on the server even if the content will overflow", () => {
    mockScrollRegionLayout();
    expectNoRegion(serverMarkup().firstElementChild);
  });

  it.each(["auto", "scroll"])("adds a labelled tab stop after hydration with overflow-x %s", (overflowX) => {
    mockScrollRegionLayout({ overflowX });
    const region = hydrate();
    expect(region?.getAttribute("role")).toBe("region");
    expect(region?.getAttribute("aria-label")).toBe(label);
    expect(region?.getAttribute("tabindex")).toBe("0");
  });

  it.each([
    { overflowX: "auto", scrollWidth: 100 },
    { overflowX: "auto", scrollWidth: 101 },
    { overflowX: "visible", scrollWidth: 200 },
  ])("adds no landmark or tab stop with layout %j", (layout) => {
    mockScrollRegionLayout(layout);
    expectNoRegion(hydrate());
  });

  it("observes itself and its direct children, updates focusability, and disconnects on unmount", () => {
    const { layout, observers } = mockScrollRegionLayout({ scrollWidth: 100 });
    const region = hydrate();
    const [observer] = observers;
    expect(observer.observe.mock.calls).toEqual([[region], [region?.firstElementChild], [region?.lastElementChild]]);
    expectNoRegion(region);

    layout.scrollWidth = 200;
    act(observer.measure);
    expect(region?.getAttribute("role")).toBe("region");

    layout.overflowX = "visible";
    act(() => { window.dispatchEvent(new Event("resize")); });
    expectNoRegion(region);

    act(() => root?.unmount());
    root = undefined;
    expect(observer.disconnect).toHaveBeenCalledOnce();
  });

  it("measures on mount and resize when ResizeObserver is unavailable", () => {
    const { layout } = mockScrollRegionLayout();
    vi.stubGlobal("ResizeObserver", undefined);
    const region = hydrate();
    expect(region?.getAttribute("aria-label")).toBe(label);

    layout.scrollWidth = layout.clientWidth;
    act(() => { window.dispatchEvent(new Event("resize")); });
    expectNoRegion(region);
  });
});

describe("layout contract — MOB-M6-4 scroll containment and focus", () => {
  it("contains absolute descendants before and after hydration and shows the design-system focus ring", () => {
    mockScrollRegionLayout();
    expect(serverMarkup().firstElementChild?.classList.contains("relative")).toBe(true);
    const region = hydrate();
    for (const token of ["relative", "overflow-x-auto", "focus-visible:outline-none", "focus-visible:ring-4", "focus-visible:ring-focus-ring"]) {
      expect(region?.classList.contains(token)).toBe(true);
    }
  });
});
