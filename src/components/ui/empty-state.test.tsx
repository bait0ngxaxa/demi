// @vitest-environment jsdom

import Link from "next/link";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EmptyState } from "./empty-state";

function renderBox(props: React.ComponentProps<typeof EmptyState>): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = renderToStaticMarkup(<EmptyState {...props} />);
  const box = root.firstElementChild;
  if (!(box instanceof HTMLElement) || root.childElementCount !== 1) throw new Error("Expected one box");
  return box;
}

describe("EmptyState", () => {
  it("shows only its title when there is nothing else to say", () => {
    for (const children of [undefined, null, false, ""]) {
      const box = renderBox({ title: "ยังไม่มีนัดหมาย", children, action: null });
      expect([...box.children].map(({ tagName, textContent }) => [tagName, textContent])).toEqual([["P", "ยังไม่มีนัดหมาย"]]);
    }
  });

  it("puts the description, which may hold a link, under the title", () => {
    const box = renderBox({ title: "ยังไม่มีผู้ป่วย", children: <>ลอง<Link href="/app">เลือกโรงพยาบาลอื่น</Link></> });
    expect([...box.children].map(({ textContent }) => textContent)).toEqual(["ยังไม่มีผู้ป่วย", "ลองเลือกโรงพยาบาลอื่น"]);
    expect(box.querySelector("a")?.getAttribute("href")).toBe("/app");
  });

  it("puts the action last, with or without a description", () => {
    const action = <Link href="/app/services">ล้างตัวกรอง</Link>;
    expect([...renderBox({ title: "ไม่พบผู้ป่วย", children: "ลองเปลี่ยนคำค้นหา", action }).children].map(({ textContent }) => textContent))
      .toEqual(["ไม่พบผู้ป่วย", "ลองเปลี่ยนคำค้นหา", "ล้างตัวกรอง"]);
    expect([...renderBox({ title: "ไม่พบผู้ป่วย", action }).children].map(({ textContent }) => textContent)).toEqual(["ไม่พบผู้ป่วย", "ล้างตัวกรอง"]);
  });

  it("adds no heading, live region or icon of its own", () => {
    const box = renderBox({ title: "ยังไม่มีนัดหมาย", children: "รายการจะแสดงที่นี่" });
    expect(box.querySelector("h1, h2, h3, h4, h5, h6, [role], svg, img")).toBeNull();
    expect(box.hasAttribute("role")).toBe(false);
  });
});

describe("layout contract — DESIGN.md EMPTY-STATE", () => {
  it("has one calm, left-aligned look and takes only spacing from its parent", () => {
    const box = renderBox({ className: "mt-4", title: "ยังไม่มีนัดหมาย", children: "รายการจะแสดงที่นี่", action: <Link href="/app">เพิ่ม</Link> });
    const [title, description, action] = box.children;
    expect(box.className).toBe("rounded-panel border border-dashed border-border bg-surface px-5 py-6 sm:px-7 mt-4");
    expect(title?.className).toBe("font-semibold text-text");
    expect(description?.className).toBe("mt-2 text-sm leading-6 text-text-muted");
    expect(action?.className).toBe("mt-3");
  });
});
