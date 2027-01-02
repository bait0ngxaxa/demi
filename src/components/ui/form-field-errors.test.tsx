// @vitest-environment jsdom

import { act, useRef, type FormEvent } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { clickButton, setFieldValue } from "../../../tests/support/form-contract";

import { FormErrorSummary, useFieldErrors } from "./form-field-errors";

const IDLE = { status: "IDLE" } as const;
const AT_LEAST_ONE = "กรอกน้ำหนักหรือรอบเอว";
const send = vi.fn();

function TestForm(): React.JSX.Element {
  const formRef = useRef<HTMLFormElement>(null);
  const errors = useFieldErrors<"code" | "weight" | "person">({
    atLeastOne: ["weight"],
    atLeastOneMessage: AT_LEAST_ONE,
    check: () => ({ person: "เลือกคน" }),
    formRef,
    result: IDLE,
    rules: {
      code: { label: "รหัส", required: "กรอกรหัส", check: (value) => (value === "12345" ? null : "รหัสต้องเป็น 12345") },
      weight: { label: "น้ำหนัก" },
      person: { label: "คน" },
    },
  });

  function submit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (errors.validate(event.currentTarget)) send();
  }

  return (
    <form {...errors.formProps} noValidate onSubmit={submit} ref={formRef}>
      <input name="code" pattern="[0-9]{5}" {...errors.inputProps("code")} />
      {errors.renderError("code")}
      <input name="weight" {...errors.inputProps("weight")} />
      <input name="person" {...errors.inputProps("person")} />
      {errors.renderError("person")}
      <button onClick={() => errors.clear("person")} type="button">เลือกคนแล้ว</button>
      <FormErrorSummary errors={errors} />
      <button type="submit">บันทึก</button>
    </form>
  );
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(async () => {
  send.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<TestForm />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe("useFieldErrors", () => {
  it("asks for a missing value first, then gives the reason of the check instead of the general one", async () => {
    await clickButton(container, "บันทึก");
    expect(container.textContent).toContain("กรอกรหัส");

    await act(async () => setFieldValue(container.querySelector('input[name="code"]'), "12"));
    expect(container.textContent).not.toContain("กรอกรหัส");
    await clickButton(container, "บันทึก");
    expect(container.textContent).toContain("รหัสต้องเป็น 12345");
    expect(container.textContent).not.toContain("รหัสไม่ถูกต้อง");
    expect(send).not.toHaveBeenCalled();
  });

  it("shows the form's own sentence for a missing value and clears it with the next one", async () => {
    await clickButton(container, "บันทึก");
    expect(container.textContent).toContain(AT_LEAST_ONE);
    await act(async () => setFieldValue(container.querySelector('input[name="weight"]'), "70"));
    expect(container.textContent).not.toContain(AT_LEAST_ONE);
  });

  it("clears one field from code and leaves the others", async () => {
    await clickButton(container, "บันทึก");
    await clickButton(container, "เลือกคนแล้ว");
    expect(container.querySelector('input[name="person"]')?.getAttribute("aria-invalid")).toBeNull();
    expect(container.querySelector('input[name="code"]')?.getAttribute("aria-invalid")).toBe("true");
  });
});
