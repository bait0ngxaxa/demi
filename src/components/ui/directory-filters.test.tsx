// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";

import { DirectoryFilters } from "./directory-filters";

it("discloses mounted drafts without submitting and summarizes only applied filters", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    act(() => root.render(
      <DirectoryFilters applied={[{ label: "กลุ่มเสี่ยง", removeHref: "/directory" }]}>
        <form><label>สถานะ<select defaultValue="RISK" name="status"><option>RISK</option><option>ALL</option></select></label></form>
      </DirectoryFilters>,
    ));
    const toggle = container.querySelector("button");
    if (!toggle) throw new Error("Missing filter toggle");
    const region = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    const select = region?.querySelector("select");
    if (!region || !select) throw new Error("Missing filter controls");
    expect(toggle.type).toBe("button");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(region.hidden).toBe(true);
    expect(container.querySelector('[aria-label="เอาตัวกรอง กลุ่มเสี่ยง ออก"]')).not.toBeNull();

    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(region.hidden).toBe(false);
    select.value = "ALL";
    act(() => toggle.click());
    act(() => toggle.click());

    expect(select.value).toBe("ALL");
    expect(toggle.textContent).toBe("ตัวกรอง (1)");
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
