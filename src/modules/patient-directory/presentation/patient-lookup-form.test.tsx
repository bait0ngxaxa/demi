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

  function render({ value = "", lookupType = "NAME", page = 1 }: {
    value?: string;
    lookupType?: "NAME" | "HOSPITAL_NUMBER";
    page?: number;
  } = {}): HTMLInputElement {
    act(() => root.render(
      <PatientLookupForm action="/app/patients" appliedKey={`${lookupType}:${value}:${page}`} lookupType={lookupType} value={value}>
        <input name="hospitalId" type="hidden" value="synthetic-hospital" />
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
    expect(document.getElementById(input.getAttribute("aria-describedby") ?? "")?.textContent).toContain("HN ต้องตรงทั้งหมด");
    expect(submissions).toHaveLength(0);

    switchMode("NAME");
    expect(input.value).toBe("สมชาย");
    expect(submissions).toHaveLength(0);
  });

  it("clears only the applied term and keeps focus, Hospital, mode and applied filters", () => {
    const input = render({ lookupType: "HOSPITAL_NUMBER", value: "HN-A11", page: 2 });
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
    expect(render({ lookupType: "NAME", value: "สม ชาย", page: 3 })).toBe(input);
    expect(input.value).toBe("สม ชาย");
    expect(input.labels?.[0]?.textContent).toBe("ชื่อผู้ป่วย");
    expect(document.activeElement).toBe(input);
  });
});
