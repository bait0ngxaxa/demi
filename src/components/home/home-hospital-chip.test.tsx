// @vitest-environment jsdom

import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/form", () => ({ default: (props: ComponentProps<"form">) => <form {...props} /> }));

import { MobileNavigationGlyph } from "@/components/app-shell/mobile-navigation-glyph";
import { HomeHospitalChip } from "./home-hospital-chip";
import { HomeHospitalSwitcher } from "./home-hospital-switcher";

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

describe("HomeHospitalSwitcher options", () => {
  function renderSwitcher(props: Partial<React.ComponentProps<typeof HomeHospitalSwitcher>> = {}): HTMLFormElement {
    const root = document.createElement("div");
    root.innerHTML = renderToStaticMarkup(<HomeHospitalSwitcher {...context} {...several} {...props} />);
    const form = root.querySelector("form");
    if (!form) throw new Error("Expected a hospital selection form");
    return form;
  }

  it("submits hidden fields with the Hospital, and has none by default", () => {
    const form = renderSwitcher({ hiddenFields: { view: "service" } });
    expect([...form.querySelectorAll("input")].map(({ name, type, value }) => [name, type, value])).toEqual([["view", "hidden", "service"]]);
    expect([...new FormData(form)]).toEqual([["view", "service"], ["hospitalId", "id-2"]]);
    expect([...new FormData(renderSwitcher())]).toEqual([["hospitalId", "id-2"]]);
  });

  describe("layout contract — DESIGN.md UI-POLISH presentation", () => {
    it.each([undefined, "row"] as const)("is an unboxed row on the header for presentation=%s", (presentation) => {
      const form = renderSwitcher({ presentation });
      const row = form.querySelector("select")?.parentElement;
      for (const name of ["relative", "min-h-12", "has-[select:focus-visible]:ring-offset-header-surface"]) expect(row?.classList).toContain(name);
      expect(row?.className).not.toMatch(/(?:^| )(?:border|bg-|p[xy]?-|max-w-)/u);
      expect(form.querySelector("noscript")?.textContent).toContain('focus-visible:ring-offset-header-surface"');
    });

    it("puts the white field on the select's own row, so the select and the focus ring cover all of it", () => {
      const form = renderSwitcher({ presentation: "field" });
      const select = form.querySelector("select");
      const field = select?.parentElement;
      for (const name of ["absolute", "inset-0", "size-full"]) expect(select?.classList).toContain(name);
      for (const name of ["relative", "rounded-control", "border", "border-border-strong", "bg-surface", "px-4", "py-1.5", "has-[select:focus-visible]:ring-4", "has-[select:focus-visible]:ring-offset-surface"]) {
        expect(field?.classList).toContain(name);
      }
      expect(field?.className).not.toContain("header-surface");
      expect(form.querySelector("noscript")?.textContent).toContain('focus-visible:ring-offset-canvas"');
    });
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
    expect(select.labels?.[0]?.textContent).toBe("เปลี่ยนโรงพยาบาล");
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
  const [other, current] = several.groups.flatMap(({ options }) => options);
  if (!other || !current) throw new Error("Expected two Hospitals");

  async function withSwitcher(run: (switcher: {
    select: HTMLSelectElement;
    submitted: (FormDataEntryValue | null)[];
    visibleName: () => string | null | undefined;
    render: (selected: { value: string; label: string }) => Promise<void>;
    change: (value: string) => Promise<void>;
    press: (key: string, init?: KeyboardEventInit) => Promise<void>;
    blur: () => Promise<void>;
  }) => Promise<void>): Promise<void> {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const submitted: (FormDataEntryValue | null)[] = [];
    const requestSubmit = vi.spyOn(HTMLFormElement.prototype, "requestSubmit").mockImplementation(function (this: HTMLFormElement) {
      submitted.push(new FormData(this).get("hospitalId"));
    });
    const render = (selected: { value: string; label: string }) => act(async () => root.render(
      <HomeHospitalChip {...context} {...several} selectedLabel={selected.label} selectedValue={selected.value} />,
    ));

    try {
      await render(current);
      const select = container.querySelector("select");
      if (!select) throw new Error("Expected a Hospital select");
      select.focus();
      await run({
        select,
        submitted,
        visibleName: () => container.querySelector('form [aria-hidden="true"]')?.textContent,
        render,
        change: (value) => act(async () => {
          select.value = value;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        }),
        press: (key, init) => act(async () => {
          select.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
        }),
        blur: () => act(async () => select.blur()),
      });
    } finally {
      await act(async () => root.unmount());
      requestSubmit.mockRestore();
      container.remove();
    }
  }

  it("submits a picked Hospital at once, shows its name, and follows the URL afterwards without losing focus", () =>
    withSwitcher(async ({ select, submitted, visibleName, render, change, blur }) => {
      expect(visibleName()).toBe(current.label);
      await change(other.value);
      expect(submitted).toEqual([other.value]);
      expect(visibleName()).toBe(other.label);

      // The navigation lands on the choice, then Back returns to the earlier Hospital.
      await render(other);
      expect(visibleName()).toBe(other.label);
      await render(current);
      expect(visibleName()).toBe(current.label);
      expect(select.value).toBe(current.value);
      expect(document.activeElement).toBe(select);
      await blur();
      expect(submitted).toHaveLength(1);
    }));

  it.each(["ArrowDown", "Home", "PageDown", "ร"])("%s on the closed select only updates the name; Enter then submits once, also after blur", (key) =>
    withSwitcher(async ({ submitted, visibleName, change, press, blur }) => {
      await press(key);
      await change(other.value);
      expect(submitted).toEqual([]);
      expect(visibleName()).toBe(other.label);

      await press("Enter");
      await blur();
      expect(submitted).toEqual([other.value]);
    }));

  it("submits a pending keyboard change once on blur", () =>
    withSwitcher(async ({ submitted, change, press, blur }) => {
      await press("ArrowDown");
      await change(other.value);
      await blur();
      expect(submitted).toEqual([other.value]);
    }));

  it("restores the rendered Hospital on Escape without submitting, then or on blur", () =>
    withSwitcher(async ({ select, submitted, visibleName, change, press, blur }) => {
      await press("ArrowDown");
      await change(other.value);
      await press("Escape");
      expect(select.value).toBe(current.value);
      expect(visibleName()).toBe(current.label);
      await blur();
      expect(submitted).toEqual([]);
    }));

  it("does not submit on blur when the keys end on the rendered Hospital", () =>
    withSwitcher(async ({ submitted, change, press, blur }) => {
      await press("ArrowUp");
      await change(other.value);
      await press("ArrowDown");
      await change(current.value);
      await blur();
      expect(submitted).toEqual([]);
    }));

  it.each([["ArrowDown", { altKey: true }], ["F4", {}], [" ", {}]] as const)("submits at once after %j opened the list, even after an earlier key", (key, init) =>
    withSwitcher(async ({ submitted, change, press }) => {
      await press("End");
      await press("Alt");
      await press(key, init);
      await change(other.value);
      expect(submitted).toEqual([other.value]);
    }));

  it("treats a pointer press as opening the list after an earlier key", () =>
    withSwitcher(async ({ select, submitted, change, press }) => {
      await press("End");
      await act(async () => { select.dispatchEvent(new Event("pointerdown", { bubbles: true })); });
      await change(other.value);
      expect(submitted).toEqual([other.value]);
    }));

  it("keeps waiting when a space is part of a typed name", () =>
    withSwitcher(async ({ submitted, change, press }) => {
      await press("ร");
      await press(" ");
      await change(other.value);
      expect(submitted).toEqual([]);
    }));

  it("treats plain arrows as opening the list on macOS", () =>
    withSwitcher(async ({ submitted, change, press }) => {
      const userAgent = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)");
      try {
        await press("ArrowDown");
        await change(other.value);
        expect(submitted).toEqual([other.value]);
      } finally {
        userAgent.mockRestore();
      }
    }));
});
