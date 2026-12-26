// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import Link from "next/link";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StickyActionBar } from "./sticky-action-bar";

function parse(markup: string): Document {
  return new DOMParser().parseFromString(markup, "text/html");
}

describe("StickyActionBar", () => {
  it("renders the summary next to the actions", () => {
    const document = parse(renderToStaticMarkup(
      <StickyActionBar summary={<p>เลือกแล้ว 3 คน</p>}>
        <button type="button">ตรวจสอบก่อนมอบหมาย</button>
      </StickyActionBar>,
    ));

    const bar = document.querySelector(".app-sticky-action-bar");
    expect(bar?.querySelector("[data-sticky-action-bar-summary]")?.textContent).toBe("เลือกแล้ว 3 คน");
    expect(bar?.querySelector("[data-sticky-action-bar-actions] button")?.textContent).toBe("ตรวจสอบก่อนมอบหมาย");
  });

  it("renders only the actions, in order, without a summary", () => {
    const document = parse(renderToStaticMarkup(
      <StickyActionBar>
        <Link href="/app/appointments">ยกเลิก</Link>
        <button type="submit">บันทึก</button>
      </StickyActionBar>,
    ));

    expect(document.querySelector("[data-sticky-action-bar-summary]")).toBeNull();
    expect([...document.querySelectorAll("[data-sticky-action-bar-actions] > *")].map((element) => element.textContent)).toEqual([
      "ยกเลิก",
      "บันทึก",
    ]);
  });

  describe("layout contract — DESIGN.md StickyActionBar", () => {
    it("sticks above the bottom inset below lg and adds nothing of its own from lg", () => {
      const document = parse(renderToStaticMarkup(
        <StickyActionBar className="lg:flex lg:gap-3" summary="เลือกแล้ว 1 คน">
          <button type="button">ตรวจสอบ</button>
        </StickyActionBar>,
      ));
      const bar = document.querySelector<HTMLElement>(".app-sticky-action-bar");
      const classes = bar?.className.split(" ") ?? [];

      expect(classes).toEqual(expect.arrayContaining([
        "max-lg:sticky",
        "max-lg:bottom-[calc(var(--app-mobile-bottom-navigation-content-inset)+0.5rem)]",
        "max-lg:z-20",
        "lg:flex",
        "lg:gap-3",
      ]));
      expect(classes.filter((name) => name.startsWith("lg:"))).toEqual(["lg:flex", "lg:gap-3"]);
      expect(bar?.firstElementChild?.className).toContain("lg:contents");
      expect(bar?.querySelector("[data-sticky-action-bar-actions]")?.className).toContain("lg:contents");
    });

    it("fills the width with the actions when there is no summary", () => {
      const document = parse(renderToStaticMarkup(<StickyActionBar><button type="submit">บันทึก</button></StickyActionBar>));

      expect(document.querySelector("[data-sticky-action-bar-actions]")?.className).toContain("max-lg:w-full max-lg:*:flex-auto");
    });

    it("keeps a focused field clear of the bar below lg (WCAG 2.4.11)", () => {
      const css = readFileSync(join(process.cwd(), "app", "globals.css"), "utf8");
      const mobile = css.slice(css.indexOf("@media not all and (min-width: 64rem) {"));

      expect(mobile).toMatch(
        /html:has\(\.app-sticky-action-bar\) \{\s*scroll-padding-bottom: calc\(var\(--app-mobile-bottom-navigation-content-inset\) \+ 6rem\);/u,
      );
      expect(mobile).toMatch(
        /html:has\(\[data-mobile-screen="flow"\] \.app-sticky-action-bar\) \{\s*scroll-padding-bottom: calc\(env\(safe-area-inset-bottom, 0px\) \+ 6rem\);/u,
      );
    });
  });
});
