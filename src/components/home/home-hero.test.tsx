// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HomeHero } from "./home-hero";

function renderHero(props: Partial<React.ComponentProps<typeof HomeHero>> = {}): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <HomeHero chip={<p data-chip="">โรงพยาบาลเดมิ</p>} headingId="home-heading" title="สวัสดี, สมหญิง" {...props}>
      <article data-child="">นัดถัดไป</article>
    </HomeHero>,
  );
  return root;
}

describe("HomeHero", () => {
  it("keeps the original title row without artwork", () => {
    const root = renderHero();
    const heading = root.querySelector("h1");
    expect(root.querySelector("img")).toBeNull();
    expect(heading?.parentElement?.lastElementChild?.hasAttribute("data-chip")).toBe(true);
    expect(heading?.parentElement?.firstElementChild).toBe(heading);
  });

  it("places decorative workspace artwork beside the title and leaves the chip and content in place", () => {
    const root = renderHero({ artwork: "patient-workspace" });
    const section = root.querySelector("section");
    const image = root.querySelector("img");
    expect(section?.getAttribute("aria-labelledby")).toBe("home-heading");
    expect(root.querySelectorAll("h1")).toHaveLength(1);
    expect(root.querySelector("h1")?.id).toBe("home-heading");
    expect(root.querySelector("h1")?.textContent).toBe("สวัสดี, สมหญิง");
    expect(image?.getAttribute("src")).toBe("/assets/artwork/patient-workspace.svg");
    expect(image?.getAttribute("alt")).toBe("");
    expect(image?.getAttribute("aria-hidden")).toBe("true");
    expect(image?.getAttribute("width")).toBe("56");
    // Artwork and title share one group; the Hospital chip remains the title row's sibling and the card follows it.
    const group = image?.parentElement;
    expect(Array.from(group?.children ?? [], (child) => child.tagName)).toEqual(["IMG", "H1"]);
    expect(group?.nextElementSibling?.hasAttribute("data-chip")).toBe(true);
    expect(section?.lastElementChild?.hasAttribute("data-child")).toBe(true);
  });

  describe("layout contract — Phase VI.7 workspace artwork", () => {
    it("shows the artwork at 48px on phones and 56px from sm", () => {
      const image = renderHero({ artwork: "hospital-operations" }).querySelector("img");
      expect(image?.classList).toContain("size-12");
      expect(image?.classList).toContain("sm:size-14");
      expect(image?.classList).toContain("shrink-0");
    });
  });
});
