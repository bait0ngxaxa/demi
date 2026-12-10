// @vitest-environment jsdom

import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";

import { useDirectorySearchReset } from "./directory-draft-reset";
import { DirectoryFilters, DirectoryFilterSelect } from "./directory-filters";

vi.mock("next/link", () => ({
  default: ({ children, href, onNavigate, "aria-label": label }: ComponentProps<"a"> & { onNavigate: () => void }) => (
    <a aria-label={label} href={href} onClick={(event) => { event.preventDefault(); onNavigate(); }}>{children}</a>
  ),
}));

function SearchResetProbe(): React.JSX.Element {
  return <output aria-label="search reset">{useDirectorySearchReset()}</output>;
}

it("keeps mounted drafts independent of applied summaries and reconciles them on commit, reset, and history", () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const submissions: FormData[] = [];
  const notice = "ยังไม่ได้ใช้ตัวกรอง";

  function render(status: string, appliedSearch = "", scopeKey = "hospital"): void {
    act(() => root.render(
      <DirectoryFilters
        applied={status === "RISK" ? [{ label: "กลุ่มเสี่ยง", removeHref: "/directory" }] : []}
        appliedValues={{ status }}
        clearAllHref="/directory"
        clearFiltersHref="/directory"
        scopeKey={scopeKey}
        search={<SearchResetProbe />}
      >
        <form onSubmit={(event) => { event.preventDefault(); submissions.push(new FormData(event.currentTarget)); }}>
          <input name="search" type="hidden" value={appliedSearch} />
          <label>สถานะ<DirectoryFilterSelect name="status"><option>RISK</option><option>ALL</option></DirectoryFilterSelect></label>
        </form>
      </DirectoryFilters>,
    ));
  }

  try {
    render("RISK");
    const toggle = container.querySelector("button");
    if (!toggle) throw new Error("Missing filter toggle");
    const region = document.getElementById(toggle.getAttribute("aria-controls") ?? "");
    const select = region?.querySelector("select");
    if (!region || !select) throw new Error("Missing filter controls");
    const link = (text: string): HTMLAnchorElement | undefined =>
      [...container.querySelectorAll("a")].find((element) => element.textContent === text);
    const selectStatus = (value: string): void => {
      act(() => {
        select.value = value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      });
    };

    expect(toggle.type).toBe("button");
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(region.hidden).toBe(true);
    expect(container.textContent).not.toContain(notice);
    expect(container.querySelector('[aria-label="เอาตัวกรอง กลุ่มเสี่ยง ออก"]')).not.toBeNull();

    act(() => toggle.click());
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(region.hidden).toBe(false);
    selectStatus("ALL");
    expect(container.textContent).toContain(notice);
    act(() => toggle.click());
    expect(region.hidden).toBe(true);
    expect(container.textContent).toContain(notice);
    expect(toggle.textContent).toBe("ตัวกรอง (1)");
    expect(submissions).toHaveLength(0);

    render("RISK", "สมชาย");
    act(() => toggle.click());
    expect(select.value).toBe("ALL");
    selectStatus("RISK");
    expect(container.textContent).not.toContain(notice);
    selectStatus("ALL");
    act(() => select.form?.requestSubmit());
    expect(Object.fromEntries(submissions[0] ?? [])).toEqual({ search: "สมชาย", status: "ALL" });
    expect(container.textContent).toContain(notice);
    render("ALL", "สมชาย");
    expect(container.textContent).not.toContain(notice);
    expect(toggle.textContent).toBe("ตัวกรอง");
    act(() => select.form?.requestSubmit());
    expect(container.textContent).not.toContain(notice);

    selectStatus("RISK");
    act(() => link("ล้างตัวกรอง")?.click());
    expect(select.value).toBe("ALL");
    expect(document.activeElement).toBe(toggle);
    expect(container.querySelector("output")?.textContent).toBe("0:0");

    selectStatus("RISK");
    act(() => link("ล้างทั้งหมด")?.click());
    expect(select.value).toBe("ALL");
    expect(container.querySelector("output")?.textContent).toBe("1:0");

    selectStatus("RISK");
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));
    expect(select.value).toBe("ALL");
    expect(container.textContent).not.toContain(notice);
    selectStatus("RISK");
    render("ALL", "สมชาย", "another-hospital");
    expect(select.value).toBe("ALL");
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});
