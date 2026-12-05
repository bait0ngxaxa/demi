// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CompactNavigationArtwork } from "./compact-navigation-artwork";

function render(): HTMLImageElement | null {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(<CompactNavigationArtwork artwork="hospital-reporting" />);
  return root.querySelector("img");
}

describe("CompactNavigationArtwork", () => {
  it("renders the local compact drawing as a decorative, unfocusable image with explicit dimensions", () => {
    const image = render();
    expect(image?.getAttribute("src")).toBe("/assets/artwork-compact/hospital-reporting.svg");
    expect(image?.getAttribute("alt")).toBe("");
    expect(image?.getAttribute("aria-hidden")).toBe("true");
    expect(image?.getAttribute("width")).toBe("24");
    expect(image?.getAttribute("height")).toBe("24");
    expect(image?.getAttribute("draggable")).toBe("false");
    expect(image?.hasAttribute("tabindex")).toBe(false);
    expect(image?.hasAttribute("loading")).toBe(false);
  });

  describe("layout contract — Phase VI.8 compact navigation artwork", () => {
    it("draws 24 px inside the 20 px glyph slot", () => {
      const classes = render()?.classList;
      expect(classes).toContain("size-6");
      expect(classes).toContain("-m-0.5");
      expect(classes).toContain("shrink-0");
    });
  });
});
