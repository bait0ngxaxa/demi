// @vitest-environment jsdom

import { afterEach, expect, it, vi } from "vitest";

import { measureContainment } from "./mobile-layout-containment.mjs";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

// jsdom computes the inline styles but does not lay out boxes or resolve their offset parents.
function mockLayout(id, offsetParent) {
  const element = document.getElementById(id);
  vi.spyOn(element, "offsetParent", "get").mockReturnValue(offsetParent);
  vi.spyOn(element, "getClientRects").mockReturnValue([{}]);
}

it.each(["auto", "scroll"])("reports absolute labels that escape overflow-x: %s even when content fits", (overflow) => {
  document.body.innerHTML = `
    <ol class="rounds" style="overflow-x: ${overflow}">
      <li><span id="label" class="sr-only" style="position: absolute"> รอบที่   1 </span></li>
    </ol>`;
  mockLayout("label", document.body);

  expect(measureContainment()).toEqual([{
    tag: "span", classPrefix: "sr-only", id: "label", text: "รอบที่ 1",
    scroller: { tag: "ol", classPrefix: "rounds" },
  }]);
});

it("accepts offset parents at or within the scroller and ignores fixed, unrendered and clipped elements", () => {
  document.body.innerHTML = `
    <div id="scroller" style="overflow-x: auto">
      <span id="local" style="position: absolute"></span>
      <div id="inside">
        <span id="nested" style="position: absolute"></span>
        <span id="fixed" style="position: fixed"></span>
        <span style="display: none; position: absolute"></span>
      </div>
    </div>
    <div style="overflow-x: hidden"><span id="hidden" style="position: absolute"></span></div>
    <div style="overflow-x: clip"><span id="clip" style="position: absolute"></span></div>`;
  mockLayout("local", document.getElementById("scroller"));
  mockLayout("nested", document.getElementById("inside"));
  mockLayout("fixed", document.body);
  mockLayout("hidden", document.body);
  mockLayout("clip", document.body);

  expect(measureContainment()).toEqual([]);
});
