// @vitest-environment jsdom

import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PatientLookupForm } from "./patient-lookup-form";

vi.mock("next/form", () => ({
  default: ({ children, action, ref, onSubmit, hidden, "aria-label": label }: ComponentProps<"form">) => (
    <form action={action} aria-label={label} hidden={hidden} onSubmit={onSubmit} ref={ref}>{children}</form>
  ),
}));

describe("patient lookup draft and applied state", () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let submissions: FormData[];

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    submissions = [];
    host.addEventListener("submit", (event) => {
      event.preventDefault();
      if (event.target instanceof HTMLFormElement) submissions.push(new FormData(event.target));
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  function render({ value = "", lookupType = "NAME", scopeKey = "synthetic-hospital", invalid = false }: {
    value?: string;
    lookupType?: "NAME" | "HOSPITAL_NUMBER";
    scopeKey?: string;
    invalid?: boolean;
  } = {}): HTMLInputElement {
    act(() => root.render(
      <PatientLookupForm action="/app/patients" invalid={invalid} scopeKey={scopeKey} lookupType={lookupType} value={value}>
        <input name="hospitalId" type="hidden" value={scopeKey} />
        <input name="classification" type="hidden" value="RISK" />
      </PatientLookupForm>,
    ));
    const input = host.querySelector<HTMLInputElement>('input[type="search"]');
    if (!input) throw new Error("Missing search input");
    return input;
  }

  function switchMode(value: "NAME" | "HOSPITAL_NUMBER"): void {
    const radio = host.querySelector<HTMLInputElement>(`input[type="radio"][value="${value}"]`);
    if (!radio) throw new Error("Missing lookup mode");
    act(() => radio.click());
  }

  it("updates the accessible label, hint and limits immediately and restores an applied term when switching back", () => {
    const input = render({ value: "สมชาย" });
    expect(input.labels?.[0]?.textContent).toBe("ชื่อผู้ป่วย");
    expect(input.placeholder).toBe("ชื่อหรือนามสกุล");
    expect(input.maxLength).toBe(120);

    switchMode("HOSPITAL_NUMBER");
    expect(input.labels?.[0]?.textContent).toBe("HN");
    expect(input.placeholder).toBe("เช่น HN-001");
    expect(input.maxLength).toBe(64);
    expect(input.inputMode).not.toBe("numeric");
    expect(input.value).toBe("");
    const description = input.getAttribute("aria-describedby")?.split(" ").map((id) => document.getElementById(id)?.textContent);
    expect(description?.join(" ")).toContain("HN ต้องตรงทั้งหมด");
    expect(host.textContent).toContain("ผลลัพธ์ยังอ้างอิงการค้นหาก่อนหน้า");
    expect(submissions).toHaveLength(0);

    switchMode("NAME");
    expect(input.value).toBe("สมชาย");
    expect(host.textContent).not.toContain("ผลลัพธ์ยังอ้างอิงการค้นหาก่อนหน้า");
    expect(submissions).toHaveLength(0);
  });

  function typeTerm(input: HTMLInputElement, value: string): void {
    act(() => {
      input.value = value;
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  it("shows meaningful unapplied changes before the first search, including mode alone", () => {
    const input = render();
    const notice = "กดค้นหาเพื่อใช้เงื่อนไขใหม่";
    expect(host.textContent).not.toContain(notice);
    switchMode("HOSPITAL_NUMBER");
    expect(host.textContent).toContain(notice);
    switchMode("NAME");
    expect(host.textContent).not.toContain(notice);
    typeTerm(input, "สม");
    expect(host.textContent).toContain(notice);
    expect(submissions).toHaveLength(0);
    act(() => input.form?.requestSubmit());
    expect(submissions[0]?.get("value")).toBe("สม");
    expect(host.textContent).toContain(notice);
    render({ value: "สม" });
    expect(host.textContent).not.toContain(notice);
  });

  it("tracks edits and manual clears and reconciles unchanged or whitespace-only submissions", () => {
    const input = render({ value: "สมชาย" });
    const notice = "ผลลัพธ์ยังอ้างอิงการค้นหาก่อนหน้า";
    for (const value of ["สมหญิง", ""]) {
      typeTerm(input, value);
      expect(host.textContent).toContain(notice);
    }
    for (const value of ["สมชาย", "  สมชาย  "]) {
      typeTerm(input, value);
      expect(host.textContent).not.toContain(notice);
      act(() => input.form?.requestSubmit());
      expect(input.value).toBe("สมชาย");
    }
    render();
    typeTerm(input, "   ");
    act(() => input.form?.requestSubmit());
    expect(input.value).toBe("");
    expect(host.textContent).not.toContain("กดค้นหาเพื่อใช้เงื่อนไขใหม่");
  });

  it("reconciles drafts on same-criteria history entries and after a Hospital change", () => {
    const input = render({ value: "สมชาย" });
    typeTerm(input, "ร่าง");
    act(() => window.dispatchEvent(new PopStateEvent("popstate")));
    expect(input.value).toBe("สมชาย");
    typeTerm(input, "ร่าง");
    render({ scopeKey: "another-hospital" });
    expect(input.value).toBe("");
    expect(submissions).toHaveLength(0);
  });

  it("keeps validation recovery editable without implying results were applied", () => {
    const input = render({ value: "สมชาย" });
    typeTerm(input, "ร่างที่ไม่ผ่าน");
    act(() => input.form?.requestSubmit());
    render({ value: "ร่างที่ไม่ผ่าน", invalid: true });
    expect(input.value).toBe("ร่างที่ไม่ผ่าน");
    typeTerm(input, "คำค้นที่แก้ไข");
    expect(host.textContent).toContain("กดค้นหาเพื่อใช้เงื่อนไขใหม่");
    expect(host.textContent).not.toContain("ผลลัพธ์ยังอ้างอิงการค้นหาก่อนหน้า");
    act(() => input.form?.requestSubmit());
    expect(submissions.at(-1)?.get("value")).toBe("คำค้นที่แก้ไข");
  });

  it("clears only the applied term and keeps focus, Hospital, mode and applied filters", () => {
    const input = render({ lookupType: "HOSPITAL_NUMBER", value: "HN-A11" });
    const clear = host.querySelector<HTMLButtonElement>('button[aria-label="ล้างคำค้นหา"]');
    if (!clear) throw new Error("Missing clear button");
    act(() => clear.click());
    expect(submissions.map((submission) => Object.fromEntries(submission))).toEqual([
      { hospitalId: "synthetic-hospital", classification: "RISK", lookupType: "HOSPITAL_NUMBER" },
    ]);
    expect(input.value).toBe("");
    expect(document.activeElement).toBe(input);
    expect(render({ lookupType: "HOSPITAL_NUMBER" })).toBe(input);
    expect(document.activeElement).toBe(input);
  });

  it("can remove the applied search even while the draft is in another mode", () => {
    render({ value: "สมชาย" });
    switchMode("HOSPITAL_NUMBER");
    const clear = [...host.querySelectorAll("button")].find((button) => button.textContent === "ล้างคำค้นหาที่ใช้");
    if (!clear) throw new Error("Missing applied search reset");
    act(() => clear.click());
    expect(submissions[0]?.get("lookupType")).toBe("NAME");
    expect(submissions[0]?.has("value")).toBe(false);
  });

  it("restores a different server snapshot on the same input element", () => {
    const input = render({ lookupType: "HOSPITAL_NUMBER", value: "HN-A11" });
    input.focus();
    expect(render({ lookupType: "NAME", value: "สม ชาย" })).toBe(input);
    expect(input.value).toBe("สม ชาย");
    expect(input.labels?.[0]?.textContent).toBe("ชื่อผู้ป่วย");
    expect(document.activeElement).toBe(input);
  });
});
