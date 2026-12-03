import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { vi } from "vitest";

type Layout = { clientWidth: number; overflowX: string; scrollWidth: number };
type Observer = {
  measure: () => void;
  observe: ReturnType<typeof vi.fn>;
  disconnect: ReturnType<typeof vi.fn>;
};

export function mockScrollRegionLayout({
  clientWidth = 100,
  overflowX = "auto",
  scrollWidth = 200,
}: Partial<Layout> = {}): { layout: Layout; observers: Observer[] } {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const layout = { clientWidth, overflowX, scrollWidth };
  const observers: Observer[] = [];
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(() => layout.clientWidth);
  vi.spyOn(Element.prototype, "scrollWidth", "get").mockImplementation(() => layout.scrollWidth);
  const getComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((element, pseudoElement) => {
    const style = getComputedStyle(element, pseudoElement);
    style.overflowX = layout.overflowX;
    return style;
  });
  vi.stubGlobal("ResizeObserver", class {
    observe = vi.fn();
    disconnect = vi.fn();
    constructor(measure: () => void) {
      observers.push({ measure, observe: this.observe, disconnect: this.disconnect });
    }
  });
  return { layout, observers };
}

export function withOverflowingScrollRegions(view: ReactNode, check: (host: HTMLElement) => void): void {
  mockScrollRegionLayout();
  const host = document.createElement("div");
  const root = createRoot(host);
  try {
    act(() => root.render(view));
    check(host);
  } finally {
    act(() => root.unmount());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  }
}
