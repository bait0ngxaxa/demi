// @vitest-environment jsdom

import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/form", () => ({ default: (props: ComponentProps<"form">) => <form {...props} /> }));

import { MobileNavigationGlyph } from "@/components/app-shell/mobile-navigation-glyph";
import { HomeHospitalChip } from "./home-hospital-chip";

function renderChip(props: React.ComponentProps<typeof HomeHospitalChip>): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(<HomeHospitalChip {...props} />);
  return root;
}

const context = { action: "/app", fieldName: "hospitalId", selectId: "work-home-hospital" };

const several = {
  groups: [
    { label: "เครือข่ายเดมิ", options: [{ value: "id-1", label: "โรงพยาบาลเดมิทดสอบ" }] },
    { label: null, options: [{ value: "id-2", label: "โรงพยาบาลส่งเสริมสุขภาพตำบลบ้านหนองแวงน้อย" }] },
  ],
  selectedValue: "id-2",
  selectedLabel: "โรงพยาบาลส่งเสริมสุขภาพตำบลบ้านหนองแวงน้อย",
};

describe("layout contract — DESIGN.md HOSPITAL-SUBTITLE-A", () => {
  it("shows one Hospital as unboxed subtitle text on the header surface", () => {
    const root = renderChip({ ...context, groups: [{ label: null, options: [{ value: "h1", label: "โรงพยาบาลเดมิทดสอบ" }] }], selectedValue: "h1", selectedLabel: "โรงพยาบาลเดมิทดสอบ" });

    expect(root.querySelector("p .text-brand-strong")?.textContent).toBe("โรงพยาบาลเดมิทดสอบ");
    expect(root.innerHTML).not.toMatch(/rounded|\bbg-|\bborder|shadow|truncate/u);
  });

  it("shows several Hospitals as a 48px row that wraps, with the focus ring on the visible row", () => {
    const root = renderChip({ ...context, ...several });
    const select = root.querySelector("select");
    const row = select?.parentElement;

    for (const name of ["absolute", "inset-0", "size-full", "opacity-0", "cursor-pointer"]) expect(select?.classList).toContain(name);
    for (const name of ["relative", "min-h-12", "has-[select:focus-visible]:ring-4", "has-[select:focus-visible]:ring-offset-header-surface"]) expect(row?.classList).toContain(name);
    expect(root.innerHTML).not.toMatch(/rounded-pill|bg-surface|truncate|text-white/u);
  });
});

describe("HomeHospitalChip", () => {
  it.each(["โรงพยาบาลเดมิทดสอบ", "รพ.สต. บ้านใหม่", "ศูนย์สุขภาพชุมชน"])("renders %s verbatim as text with a decorative hospital glyph", (name) => {
    const root = renderChip({ ...context, groups: [{ label: null, options: [{ value: "h1", label: name }] }], selectedValue: "h1", selectedLabel: name });

    expect(root.textContent).toBe(name);
    expect(root.querySelector("p")?.hasAttribute("aria-label")).toBe(false);
    expect(root.querySelector("form, select, button")).toBeNull();
    expect(root.querySelector("svg")?.outerHTML).toBe(renderToStaticMarkup(<MobileNavigationGlyph icon="hospital" />));
    expect(root.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it.each([
    context,
    { action: "/app/personal", fieldName: "hospital", selectId: "personal-home-hospital" },
    { action: "/app/personal/health", fieldName: "relationshipId", selectId: "health-hospital" },
  ])("preserves grouped selection and submitted values for $fieldName", (selector) => {
    const root = renderChip({ ...selector, ...several });
    const form = root.querySelector("form");
    const select = root.querySelector("select");
    if (!form || !select) throw new Error("Expected a hospital selection form");

    expect(form.getAttribute("action")).toBe(selector.action);
    expect(form.method).toBe("get");
    expect(select.labels?.[0]?.textContent).toBe("โรงพยาบาลปัจจุบัน");
    expect(select.labels?.[0]?.classList).toContain("sr-only");
    expect(select.parentElement?.querySelector('[aria-hidden="true"]')?.textContent).toBe(several.selectedLabel);
    expect(select.querySelector("optgroup")?.label).toBe("เครือข่ายเดมิ");
    expect([...select.options].map(({ value, text }) => [value, text])).toEqual([
      ["id-1", "โรงพยาบาลเดมิทดสอบ"], ["id-2", several.selectedLabel],
    ]);
    expect(new FormData(form).get(selector.fieldName)).toBe("id-2");
    select.value = "id-1";
    expect(new FormData(form).get(selector.fieldName)).toBe("id-1");
    // Only without JavaScript: choosing submits by itself otherwise.
    // jsdom runs scripts, so it keeps the noscript content as text.
    expect(root.querySelector("button")).toBeNull();
    expect(form.querySelector("noscript")?.textContent).toMatch(/^<button [^>]*type="submit">เปลี่ยน<\/button>$/u);
  });

  it.each([
    [null, null, undefined, "ยังไม่มีโรงพยาบาลที่พร้อมใช้งาน"],
    [null, null, "ระบบ DEMI ทั้งหมด", "ระบบ DEMI ทั้งหมด"],
    ["id-1", null, undefined, "ยังไม่มีโรงพยาบาลที่พร้อมใช้งาน"],
    [null, "ชื่อโรงพยาบาล", undefined, "ยังไม่มีโรงพยาบาลที่พร้อมใช้งาน"],
  ] as const)("shows plain fallback text when context is missing (%s, %s)", (selectedValue, selectedLabel, emptyLabel, expected) => {
    const root = renderChip({ ...context, groups: [], selectedValue, selectedLabel, emptyLabel });

    expect(root.textContent).toBe(expected);
    expect(root.querySelector("p")?.classList).toContain("text-header-muted");
    expect(root.querySelector("svg, form, select, button")).toBeNull();
  });
});

describe("HomeHospitalSwitcher", () => {
  it("submits the chosen Hospital at once, shows its name, and follows the URL afterwards without losing focus", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const submitted: (FormDataEntryValue | null)[] = [];
    const requestSubmit = vi.spyOn(HTMLFormElement.prototype, "requestSubmit").mockImplementation(function (this: HTMLFormElement) {
      submitted.push(new FormData(this).get("hospitalId"));
    });
    const [first, second] = several.groups.flatMap(({ options }) => options);
    if (!first || !second) throw new Error("Expected two Hospitals");
    const render = (selected: { value: string; label: string }) => act(async () => root.render(
      <HomeHospitalChip {...context} {...several} selectedLabel={selected.label} selectedValue={selected.value} />,
    ));
    const visibleName = () => container.querySelector('form [aria-hidden="true"]')?.textContent;

    try {
      await render(second);
      const select = container.querySelector("select");
      if (!select) throw new Error("Expected a Hospital select");
      select.focus();
      expect(visibleName()).toBe(second.label);

      await act(async () => {
        select.value = first.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
      expect(submitted).toEqual([first.value]);
      expect(visibleName()).toBe(first.label);

      // The navigation lands on the choice, then Back returns to the earlier Hospital.
      await render(first);
      expect(visibleName()).toBe(first.label);
      await render(second);
      expect(visibleName()).toBe(second.label);
      expect(select.value).toBe(second.value);
      expect(document.activeElement).toBe(select);
      expect(requestSubmit).toHaveBeenCalledTimes(1);
    } finally {
      await act(async () => root.unmount());
      requestSubmit.mockRestore();
      container.remove();
    }
  });
});
