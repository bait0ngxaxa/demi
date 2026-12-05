// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HOME_HERO_ARTWORK, PAGE_HEADER_ARTWORK } from "@/components/artwork/header-artwork-size";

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

const pageArtworkSlot = PAGE_HEADER_ARTWORK.className;
const heroArtworkSlot = HOME_HERO_ARTWORK.className;

describe("header skeleton artwork slot (Phase VI.7)", () => {
  it("is opt-in, so unrelated loading screens keep their header", () => {
    expect(findSlot(render(<PageHeaderSkeleton />), pageArtworkSlot)).toBeNull();
    expect(findSlot(render(<DirectorySkeleton />), pageArtworkSlot)).toBeNull();
    expect(findSlot(render(<FormSkeleton />), pageArtworkSlot)).toBeNull();
    expect(findSlot(render(<HomeHeroSkeleton appointment />), heroArtworkSlot)).toBeNull();
  });

  it("reserves the same square as the real header without showing an identity", () => {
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

  it("keeps the loading announcement and mobile top bar placeholder", () => {
    const root = render(<DirectorySkeleton artwork label="กำลังโหลดรายชื่อผู้ป่วย..." />);
    expect(root.querySelector('[role="status"]')?.textContent).toBe("กำลังโหลดรายชื่อผู้ป่วย...");
    expect(root.querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});
