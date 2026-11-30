// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { readVisualViewportInset, useVisualViewportInset } from "./use-visual-viewport-inset";

class FakeVisualViewport extends EventTarget {
  height = 844;
  offsetTop = 0;
}

let viewport: FakeVisualViewport;
let container: HTMLDivElement | null = null;
let root: Root | null = null;
const frames: FrameRequestCallback[] = [];
const seen: number[] = [];

function Probe({ enabled }: { enabled: boolean }): null {
  seen.push(useVisualViewportInset(enabled));
  return null;
}

function render(enabled: boolean): void {
  act(() => root?.render(createElement(Probe, { enabled })));
}

function flushFrames(): void {
  act(() => {
    for (const frame of frames.splice(0)) frame(0);
  });
}

beforeAll(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  viewport = new FakeVisualViewport();
  Object.defineProperty(window, "visualViewport", { configurable: true, value: viewport });
  Object.defineProperty(window, "innerHeight", { configurable: true, value: 844 });
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => undefined);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  container?.remove();
  container = null;
  frames.length = 0;
  seen.length = 0;
  vi.restoreAllMocks();
  Reflect.deleteProperty(window, "visualViewport");
});

describe("readVisualViewportInset", () => {
  it("is the layout viewport height hidden below the visual viewport, rounded and never negative", () => {
    expect(readVisualViewportInset({ innerHeight: 844, visualViewport: { height: 507.6, offsetTop: 0 } })).toBe(336);
    expect(readVisualViewportInset({ innerHeight: 844, visualViewport: { height: 500, offsetTop: 40 } })).toBe(304);
    expect(readVisualViewportInset({ innerHeight: 844, visualViewport: { height: 900, offsetTop: 0 } })).toBe(0);
  });

  it("is 0 without visualViewport", () => {
    expect(readVisualViewportInset({ innerHeight: 844, visualViewport: null })).toBe(0);
    expect(readVisualViewportInset({ innerHeight: 844 })).toBe(0);
  });
});

describe("useVisualViewportInset", () => {
  it("follows the keyboard on resize and scroll, once per animation frame", () => {
    render(true);
    flushFrames();
    expect(seen.at(-1)).toBe(0);

    viewport.height = 500;
    viewport.dispatchEvent(new Event("resize"));
    viewport.dispatchEvent(new Event("resize"));
    expect(frames).toHaveLength(1);
    flushFrames();
    expect(seen.at(-1)).toBe(344);

    viewport.offsetTop = 24;
    viewport.dispatchEvent(new Event("scroll"));
    flushFrames();
    expect(seen.at(-1)).toBe(320);
  });

  it("returns 0 and listens to nothing while disabled", () => {
    const addEventListener = vi.spyOn(viewport, "addEventListener");
    viewport.height = 500;
    render(false);
    flushFrames();

    expect(seen.at(-1)).toBe(0);
    expect(addEventListener).not.toHaveBeenCalled();
  });

  it("returns 0 without visualViewport", () => {
    Reflect.deleteProperty(window, "visualViewport");
    render(true);
    flushFrames();

    expect(seen.at(-1)).toBe(0);
  });

  it("removes its listeners on unmount", () => {
    const removeEventListener = vi.spyOn(viewport, "removeEventListener");
    render(true);
    flushFrames();
    act(() => root?.unmount());
    root = null;

    expect(removeEventListener).toHaveBeenCalledWith("resize", expect.any(Function));
    expect(removeEventListener).toHaveBeenCalledWith("scroll", expect.any(Function));
    viewport.height = 400;
    viewport.dispatchEvent(new Event("resize"));
    expect(frames).toHaveLength(0);
  });
});
