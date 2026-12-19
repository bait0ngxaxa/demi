// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HomeHero } from "./home-hero";

const single: React.ComponentProps<typeof HomeHero>["hospital"] = {
  action: "/app",
  fieldName: "hospitalId",
  groups: [{ label: null, options: [{ value: "h1", label: "โรงพยาบาลเดมิ" }] }],
  selectId: "home-hospital",
  selectedLabel: "โรงพยาบาลเดมิ",
  selectedValue: "h1",
};
const none = { ...single, emptyLabel: "ระบบ DEMI ทั้งหมด", groups: [], selectedLabel: null, selectedValue: null };
// Two groups of one: "several" counts the options across groups.
const several = { ...single, groups: [...single.groups, { label: "เครือข่ายเดมิ", options: [{ value: "h2", label: "รพ.สต. บ้านใหม่" }] }] };

function renderHero(props: Partial<React.ComponentProps<typeof HomeHero>> = {}): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(
    <HomeHero headingId="home-heading" hospital={single} name="สมหญิง" title="สวัสดี" {...props}>
      <article data-child="">นัดถัดไป</article>
    </HomeHero>,
  );
  return root;
}

describe("HomeHero", () => {
  it.each([["one Hospital", single, "โรงพยาบาลเดมิ"], ["no Hospital", none, "ระบบ DEMI ทั้งหมด"]] as const)(
    "puts %s directly under the heading in the heading's own column, with or without artwork", (_case, hospital, text) => {
      for (const artwork of [undefined, "patient-workspace"] as const) {
        const root = renderHero({ artwork, hospital });
        const column = root.querySelector("h1")?.parentElement;
        expect(Array.from(column?.children ?? [], (child) => child.tagName)).toEqual(["H1", "P"]);
        expect(column?.lastElementChild?.textContent).toBe(text);
        expect(root.querySelector("form, select")).toBeNull();
        expect(root.querySelectorAll("img")).toHaveLength(artwork ? 1 : 0);
      }
    });

  it("gives several Hospitals a row of their own after the artwork and title", () => {
    const root = renderHero({ artwork: "patient-workspace", hospital: several });
    const column = root.querySelector("h1")?.parentElement;
    expect(Array.from(column?.children ?? [], (child) => child.tagName)).toEqual(["H1"]);
    expect(column?.parentElement?.nextElementSibling?.querySelector("form select")?.id).toBe("home-hospital");
    expect(root.querySelector("section")?.lastElementChild?.hasAttribute("data-child")).toBe(true);
  });

  it("places decorative workspace artwork beside the heading column and leaves the content in place", () => {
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
    // The artwork is centred on the heading column (title and subtitle); the card follows the title row.
    const group = image?.parentElement;
    expect(Array.from(group?.children ?? [], (child) => child.tagName)).toEqual(["IMG", "DIV"]);
    expect(group?.classList).toContain("items-center");
    expect(group?.lastElementChild).toBe(root.querySelector("h1")?.parentElement);
    expect(section?.lastElementChild?.hasAttribute("data-child")).toBe(true);
  });

  describe("person name in the title — Thai names never break inside a word", () => {
    it("renders the greeting, a comma, then each name part as one whole inline-block", () => {
      const heading = renderHero({ artwork: "patient-workspace", name: "สุรชัย ทองอยู่" }).querySelector("h1");
      expect(heading?.textContent).toBe("สวัสดี, สุรชัย ทองอยู่");
      const parts = Array.from(heading?.querySelectorAll("[data-person-name-part]") ?? []);
      expect(parts.map((part) => part.textContent)).toEqual(["สุรชัย", "ทองอยู่"]);
      expect(parts.every((part) => part.classList.contains("inline-block"))).toBe(true);
    });

    it("does not balance the heading, which would move the break into the name, and keeps break-words as overflow fallback", () => {
      const heading = renderHero({ name: "สุรชัย ทองอยู่" }).querySelector("h1");
      expect(heading?.classList).not.toContain("text-balance");
      expect(heading?.classList).toContain("break-words");
    });

    it("shows the greeting alone without a name", () => {
      expect(renderHero({ name: null }).querySelector("h1")?.textContent).toBe("สวัสดี");
      expect(renderHero({ name: "  " }).querySelector("h1")?.textContent).toBe("สวัสดี");
      expect(renderHero({ name: undefined, title: "พื้นที่ทำงาน" }).querySelector("h1")?.textContent).toBe("พื้นที่ทำงาน");
    });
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
