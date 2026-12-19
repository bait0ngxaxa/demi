// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HOME_HERO_ARTWORK, PAGE_HEADER_ARTWORK, PAGE_HEADER_GLYPH_TILE } from "@/components/artwork/header-artwork-size";

import { DirectorySkeleton, FormSkeleton, HomeHeroSkeleton, PageHeaderSkeleton } from "./loading-skeletons";

function render(element: React.JSX.Element): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(element);
  return root;
}

/** jsdom's selector engine cannot parse escaped Tailwind variants, so match the class list directly. */
function findSlot(root: HTMLElement, className: string): Element | null {
  const names = className.split(" ");
  return Array.from(root.querySelectorAll("*")).find((element) => names.every((name) => element.classList.contains(name))) ?? null;
}

const pageArtworkSlot = PAGE_HEADER_ARTWORK.tileClassName;
const heroArtworkSlot = HOME_HERO_ARTWORK.tileClassName;
const glyphSlot = PAGE_HEADER_GLYPH_TILE.tileClassName;

describe("header skeleton tile (HEADER-H1)", () => {
  it("reserves the glyph tile by default, and the larger artwork tile only where it is asked for", () => {
    for (const root of [render(<PageHeaderSkeleton />), render(<DirectorySkeleton />), render(<FormSkeleton />)]) {
      expect(findSlot(root, pageArtworkSlot)).toBeNull();
      const slot = findSlot(root, glyphSlot);
      expect(slot?.closest("header")?.getAttribute("aria-hidden")).toBe("true");
      expect(slot?.nextElementSibling?.classList).toContain("flex-1");
    }
    expect(findSlot(render(<PageHeaderSkeleton artwork />), glyphSlot)).toBeNull();
    expect(findSlot(render(<HomeHeroSkeleton appointment />), heroArtworkSlot)).toBeNull();
  });

  it("reserves the same tile as the real header without showing an identity", () => {
    for (const root of [
      render(<PageHeaderSkeleton artwork />),
      render(<DirectorySkeleton artwork />),
      render(<FormSkeleton artwork />),
    ]) {
      const slot = findSlot(root, pageArtworkSlot);
      expect(slot?.closest("header")?.getAttribute("aria-hidden")).toBe("true");
      expect(root.querySelector("img")).toBeNull();
      expect(slot?.nextElementSibling?.classList).toContain("flex-1");
    }
    const hero = render(<HomeHeroSkeleton artwork />);
    expect(findSlot(hero, heroArtworkSlot)?.closest("header")?.getAttribute("aria-hidden")).toBe("true");
    expect(hero.querySelector("img")).toBeNull();
  });

  it.each([[false, PAGE_HEADER_GLYPH_TILE], [true, PAGE_HEADER_ARTWORK]] as const)("aligns the tile and the title bar like the real header (artwork: %s)", (artwork, sizes) => {
    const slot = findSlot(render(<PageHeaderSkeleton artwork={artwork} />), sizes.tileClassName);
    expect(slot?.hasAttribute("data-header-tile")).toBe(true);
    expect(slot?.parentElement?.classList).toContain("items-start");
    for (const name of ["h-8", "leading-8", "sm:h-9", "sm:leading-9", ...sizes.titleClassName.split(" ")]) expect(slot?.nextElementSibling?.classList).toContain(name);
  });

  it("keeps the loading announcement and mobile top bar placeholder", () => {
    const root = render(<DirectorySkeleton artwork label="กำลังโหลดรายชื่อผู้ป่วย..." />);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("กำลังโหลดรายชื่อผู้ป่วย...");
    expect(root.querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});
