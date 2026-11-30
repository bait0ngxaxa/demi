// @vitest-environment jsdom

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ListRow, ListSection, type ListRowTone } from "./list-row";

function parse(markup: string): Document {
  return new DOMParser().parseFromString(markup, "text/html");
}

function Icon(): React.JSX.Element {
  return <svg aria-hidden="true" data-icon="" />;
}

function renderSection(): Document {
  return parse(renderToStaticMarkup(
    <ListSection title="สิ่งที่ต้องทำวันนี้" titleId="today-heading">
      <ListRow href="/app/personal/appointments/r/a" leading={<Icon />} meta="ยังไม่ได้รับทราบ" title="รับทราบนัดหมาย 3 ธ.ค." tone="warning" />
      <ListRow href="/app/personal/medications" title="ยามื้อถัดไป 12:00" />
    </ListSection>,
  ));
}

describe("ListSection and ListRow", () => {
  it("renders a titled list whose items are one link each", () => {
    const document = renderSection();
    const section = document.querySelector("section");
    const heading = section?.querySelector("h2");

    expect(heading?.textContent).toBe("สิ่งที่ต้องทำวันนี้");
    expect(section?.getAttribute("aria-labelledby")).toBe(heading?.id);
    const items = [...document.querySelectorAll("ul > li")];
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.querySelectorAll("a").length)).toEqual([1, 1]);
    expect(items.map((item) => item.querySelector("a")?.getAttribute("href"))).toEqual([
      "/app/personal/appointments/r/a",
      "/app/personal/medications",
    ]);
  });

  it("names each link by its title and meta, with decoration hidden", () => {
    const [first, second] = [...renderSection().querySelectorAll("a")];

    expect(first?.hasAttribute("aria-label")).toBe(false);
    expect(first?.textContent?.replace(/\s+/gu, " ").trim()).toBe("รับทราบนัดหมาย 3 ธ.ค. ยังไม่ได้รับทราบ");
    expect(second?.textContent?.trim()).toBe("ยามื้อถัดไป 12:00");
    for (const link of [first, second]) {
      const visibleSvgs = [...(link?.querySelectorAll("svg") ?? [])].filter((svg) => svg.closest("[aria-hidden=\"true\"]") === null);
      expect(visibleSvgs).toEqual([]);
    }
  });

  it("nests no interactive content inside a row", () => {
    const document = renderSection();

    expect(document.querySelectorAll("a a, a button, a input, a select, a [tabindex]")).toHaveLength(0);
  });

  it("renders an untitled list without a section heading", () => {
    const document = parse(renderToStaticMarkup(
      <ListSection><ListRow href="/x" title="แถว" /></ListSection>,
    ));

    expect(document.querySelector("h2")).toBeNull();
    expect(document.querySelectorAll("ul > li > a")).toHaveLength(1);
  });

  describe("layout contract — DESIGN.md ListRow", () => {
    it.each<[ListRowTone, string[]]>([
      ["brand", ["bg-brand-soft", "text-brand-strong"]],
      ["warning", ["bg-warning-soft", "text-warning"]],
      ["info", ["bg-info-soft", "text-info"]],
      ["neutral", ["bg-surface-muted", "text-text-muted"]],
    ])("tints the %s leading tile with its token pair", (tone, classes) => {
      const document = parse(renderToStaticMarkup(
        <ListSection><ListRow href="/x" leading={<Icon />} title="แถว" tone={tone} /></ListSection>,
      ));
      const tile = document.querySelector("[data-list-row-tone]");

      expect(tile?.getAttribute("data-list-row-tone")).toBe(tone);
      expect(tile?.className.split(" ")).toEqual(expect.arrayContaining(["size-10", "rounded-control", ...classes]));
    });

    it("makes the whole row a link at least 64px tall with an inset focus ring", () => {
      const link = renderSection().querySelector("a");

      expect(link?.className.split(" ")).toEqual(expect.arrayContaining(["min-h-[64px]", "px-4", "py-3", "focus-visible:ring-inset"]));
    });
  });
});
