// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CollapsibleBelowLg } from "./collapsible-below-lg";

describe("CollapsibleBelowLg", () => {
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
  });

  function render(props: { activeCount?: number; defaultOpen?: boolean } = {}): { toggle: HTMLButtonElement; region: HTMLElement } {
    act(() => root.render(
      <CollapsibleBelowLg id="filters" regionClassName="region-base" {...props}>
        <form>
          <input aria-label="ค้นหา" name="q" />
        </form>
      </CollapsibleBelowLg>,
    ));
    return {
      toggle: container.querySelector<HTMLButtonElement>("button[aria-controls]") as HTMLButtonElement,
      region: container.querySelector<HTMLElement>("#filters") as HTMLElement,
    };
  }

  it("names the region it controls and reports whether it is expanded", () => {
    const { toggle, region } = render();

    expect(toggle.getAttribute("type")).toBe("button");
    expect(toggle.getAttribute("aria-controls")).toBe("filters");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(toggle.textContent).toBe("ตัวกรอง");
    expect(region.hasAttribute("hidden")).toBe(false);

    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
  });

  it("keeps the children mounted across toggles, so a typed value survives", () => {
    const { toggle } = render({ defaultOpen: true });
    const input = container.querySelector<HTMLInputElement>('input[name="q"]') as HTMLInputElement;
    input.value = "สมชาย";

    act(() => toggle.click());
    act(() => toggle.click());

    expect(container.querySelector('input[name="q"]')).toBe(input);
    expect(input.value).toBe("สมชาย");
    expect(container.querySelectorAll("form")).toHaveLength(1);
  });

  it("starts open with defaultOpen, and shows the active count in the label", () => {
    const { toggle } = render({ activeCount: 2, defaultOpen: true });

    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(toggle.textContent).toBe("ตัวกรอง (2)");
  });

  describe("layout contract — CollapsibleBelowLg", () => {
    it("collapsing adds only max-lg:hidden to the region, and the toggle is gone from lg", () => {
      const { toggle, region } = render();
      const collapsed = [...region.classList];

      act(() => toggle.click());
      const expanded = [...region.classList];

      expect(expanded).toEqual(["region-base"]);
      expect(collapsed).toEqual(["region-base", "max-lg:hidden"]);
      expect(toggle.classList.contains("lg:hidden")).toBe(true);
      expect(toggle.classList.contains("w-full")).toBe(true);
    });
  });
});
