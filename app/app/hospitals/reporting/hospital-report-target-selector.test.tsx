// @vitest-environment jsdom

import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/form", () => ({ default: ({ children, ...props }: ComponentProps<"form">) => <form {...props}>{children}</form> }));

import { HospitalReportTargetSelector } from "./hospital-report-target-selector";

const hospitals = [
  { id: "11111111-1111-4111-8111-111111111111", name: "โรงพยาบาลหนึ่ง", hospitalCode: "ONE", status: "ACTIVE" as const },
  { id: "22222222-2222-4222-8222-222222222222", name: "โรงพยาบาลสอง", hospitalCode: "TWO", status: "ACTIVE" as const },
];

type Selector = ComponentProps<typeof HospitalReportTargetSelector>;

async function withPicker(props: Partial<Selector>, run: (picker: {
  container: HTMLElement;
  select: HTMLSelectElement;
  submissions: [string, FormDataEntryValue][][];
  change: (value: string) => Promise<void>;
  press: (key: string) => Promise<void>;
  blur: () => Promise<void>;
}) => Promise<void>): Promise<void> {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const submissions: [string, FormDataEntryValue][][] = [];
  const requestSubmit = vi.spyOn(HTMLFormElement.prototype, "requestSubmit").mockImplementation(function (this: HTMLFormElement) {
    submissions.push([...new FormData(this)]);
  });
  try {
    await act(async () => root.render(<HospitalReportTargetSelector hospitals={hospitals} parentGroups={[]}
      routeBase="/app/hospitals/reporting" selection={{ kind: "DIRECT_OWNER", hospitalId: hospitals[0].id }} {...props} />));
    const select = container.querySelector<HTMLSelectElement>("#hospital-report-target");
    if (!select) throw new Error("Expected an own-hospital picker");
    select.focus();
    await run({
      container,
      select,
      submissions,
      change: (value) => act(async () => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }),
      press: (key) => act(async () => { select.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })); }),
      blur: () => act(async () => select.blur()),
    });
  } finally {
    await act(async () => root.unmount());
    requestSubmit.mockRestore();
    container.remove();
  }
}

describe("accessible own-hospital report picker", () => {
  it.each([
    ["service", [["view", "service"], ["hospitalId", hospitals[1].id]]],
    [undefined, [["hospitalId", hospitals[1].id]]],
  ] as const)("opens the chosen Hospital's report at once and keeps the view (%s)", (view, expected) =>
    withPicker({ view }, async ({ select, submissions, change, blur }) => {
      expect(select.form?.getAttribute("action")).toBe("/app/hospitals/reporting");
      await change(hospitals[1].id);
      await blur();
      expect(submissions).toEqual([expected]);
    }));

  it.each(["Enter", "blur"])("waits for %s after a key changes the closed select", (commit) =>
    withPicker({}, async ({ submissions, change, press, blur }) => {
      await press("ArrowDown");
      await change(hospitals[1].id);
      expect(submissions).toEqual([]);
      await (commit === "blur" ? blur() : press(commit));
      expect(submissions).toEqual([[["hospitalId", hospitals[1].id]]]);
    }));

  it("restores the open report's Hospital on Escape", () =>
    withPicker({}, async ({ select, submissions, change, press, blur }) => {
      await press("ArrowDown");
      await change(hospitals[1].id);
      await press("Escape");
      expect(select.value).toBe(hospitals[0].id);
      await blur();
      expect(submissions).toEqual([]);
    }));

  it("is named by its hidden label, with a submit button only without JavaScript", () =>
    withPicker({}, async ({ container, select }) => {
      expect([...select.labels].map((label) => [label.textContent, label.classList.contains("sr-only")])).toEqual([["เปลี่ยนโรงพยาบาล", true]]);
      expect(container.querySelector("button")).toBeNull();
      expect(container.textContent).not.toContain("เปิดรายงาน");
      expect(container.textContent).not.toContain("โรงพยาบาลของฉัน");
    }));

  it("is one white field that the select fills, with no padding outside the select", () =>
    withPicker({}, async ({ container, select }) => {
      const boxes = container.querySelectorAll(".bg-surface");
      expect(boxes).toHaveLength(1);
      expect(boxes[0]).toBe(select.parentElement);
      for (const name of ["relative", "border", "px-4", "has-[select:focus-visible]:ring-4"]) expect(boxes[0]?.classList).toContain(name);
      for (const name of ["absolute", "inset-0", "size-full"]) expect(select.classList).toContain(name);
    }));

  it("sits below the scope switch of a parent Hospital", () =>
    withPicker({ parentGroups: [{ parent: hospitals[0], children: [{ id: "child", name: "ลูกข่าย" }] }] as unknown as Selector["parentGroups"] }, async ({ container, select }) => {
      const nav = container.querySelector('nav[aria-label="ขอบเขตรายงาน"]');
      expect(nav).not.toBeNull();
      expect(nav!.compareDocumentPosition(select) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }));

  it("is absent for one Hospital", () => {
    expect(renderToStaticMarkup(<HospitalReportTargetSelector hospitals={hospitals.slice(0, 1)} parentGroups={[]}
      routeBase="/app/hospitals/reporting" selection={{ kind: "DIRECT_OWNER", hospitalId: hospitals[0].id }} />)).toBe("");
  });
});
