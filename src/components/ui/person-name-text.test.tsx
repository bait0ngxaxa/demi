// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PersonNameText } from "./person-name-text";

function render(name: string): HTMLElement {
  const root = document.createElement("h1");
  root.innerHTML = renderToStaticMarkup(<PersonNameText name={name} />);
  return root;
}

function parts(root: HTMLElement): string[] {
  return Array.from(root.querySelectorAll("[data-person-name-part]"), (part) => part.textContent ?? "");
}

describe("PersonNameText", () => {
  it("keeps a Thai given name and family name as two whole parts", () => {
    const root = render("สุรชัย ทองอยู่");
    expect(parts(root)).toEqual(["สุรชัย", "ทองอยู่"]);
    expect(root.textContent).toBe("สุรชัย ทองอยู่");
  });

  it("keeps a title, given name and family name as three parts", () => {
    expect(parts(render("นาย สมชาย ใจดี"))).toEqual(["นาย", "สมชาย", "ใจดี"]);
  });

  it("collapses extra whitespace to single spaces", () => {
    const root = render("  สมหญิง   \t ใจดี  ");
    expect(parts(root)).toEqual(["สมหญิง", "ใจดี"]);
    expect(root.textContent).toBe("สมหญิง ใจดี");
  });

  it("renders nothing for an empty name", () => {
    expect(render("").innerHTML).toBe("");
    expect(render("   ").innerHTML).toBe("");
  });

  it("renders each part as an inline-block no wider than its line, with no hidden or added text", () => {
    const root = render("สุรชัย ทองอยู่");
    for (const part of root.querySelectorAll("[data-person-name-part]")) {
      expect(part.classList).toContain("inline-block");
      expect(part.classList).toContain("max-w-full");
      expect(part.hasAttribute("aria-hidden")).toBe(false);
    }
  });
});
