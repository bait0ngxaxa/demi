// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  record: vi.fn<(previous: unknown, formData: FormData) => Promise<unknown>>(),
  router: { push: vi.fn(), refresh: vi.fn() },
}));

vi.mock("next/navigation", () => ({ useRouter: () => mocks.router, unstable_rethrow: vi.fn() }));
vi.mock("@/modules/patient-program-rounds/transport/server-actions", () => ({
  recordPatientProgramRoundVitalsAction: mocks.record,
}));

import { RoundVitalsForm } from "./round-vitals-form";

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal ??= function showModal(this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function close(this: HTMLDialogElement) { this.open = false; };
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

function mount(props: Partial<Parameters<typeof RoundVitalsForm>[0]> = {}): void {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(RoundVitalsForm, {
    heightEditable: true,
    latestHeightCm: null,
    nextHref: "/next",
    occupation: "ค้าขาย",
    patientDisplayName: "สมชาย ผู้ป่วย",
    patientHospitalRelationshipId: "11111111-1111-4111-8111-111111111111",
    patientProgramId: "22222222-2222-4222-8222-222222222222",
    profile: null,
    roundNumber: 2,
    submissionNonce: "33333333-3333-4333-8333-333333333333",
    todayServiceDate: "2026-10-14",
    ...props,
  })));
}

function input(name: string): HTMLInputElement {
  const element = container.querySelector<HTMLInputElement>(`input[name="${name}"]`);
  if (!element) throw new Error(`Missing input ${name}`);
  return element;
}

function setValue(name: string, value: string): void {
  const element = input(name);
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit(): Promise<void> {
  const button = container.querySelector<HTMLButtonElement>('button[type="submit"]');
  await act(async () => button?.click());
}

describe("Round vitals form clinical value limits", () => {
  it("shows a Thai field-level error for an out-of-range value and does not submit", async () => {
    mocks.record.mockResolvedValue({ status: "IDLE" });
    mount();
    setValue("diastolicBloodPressure", "250");

    await submit();

    const diastolic = input("diastolicBloodPressure");
    const errorId = diastolic.getAttribute("aria-describedby");
    expect(diastolic.min).toBe("20");
    expect(diastolic.max).toBe("200");
    expect(diastolic.getAttribute("aria-invalid")).toBe("true");
    expect(errorId ? document.getElementById(errorId)?.textContent : null).toBe(
      "ความดันตัวล่างต้องอยู่ระหว่าง 20–200 มม.ปรอท",
    );
    expect(document.activeElement).toBe(diastolic);
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it("bounds every vitals input by the shared clinical limits", () => {
    mount();

    expect([input("weight").min, input("weight").max]).toEqual(["1", "500"]);
    expect([input("heightCm").min, input("heightCm").max]).toEqual(["30", "250"]);
    expect([input("waistCircumference").min, input("waistCircumference").max]).toEqual(["20", "300"]);
    expect([input("systolicBloodPressure").min, input("systolicBloodPressure").max]).toEqual(["40", "300"]);
    expect([input("bloodSugar").min, input("bloodSugar").max]).toEqual(["10", "1000"]);
  });
});

describe("Round vitals form: confirm an unlikely service date", () => {
  const needsConfirmation = {
    status: "NEEDS_CONFIRMATION",
    warnings: [
      { code: "BEFORE_PREVIOUS_ROUND", serviceDate: "2025-10-14", previousServiceDate: "2026-10-01", previousRoundNumber: 1 },
      { code: "OLDER_THAN_30_DAYS", daysAgo: 365 },
    ],
  } as const;
  const success = { status: "SUCCESS", result: { operation: "RECORDED" } } as const;

  function clickButton(label: string): Promise<void> {
    const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find((node) => node.textContent === label);
    if (!button) throw new Error(`Missing button ${label}`);
    return act(async () => button.click());
  }

  const payload = (call: number): Record<string, unknown> =>
    Object.fromEntries(mocks.record.mock.calls[call]?.[1].entries() ?? []);

  async function submitUnlikelyDate(): Promise<void> {
    mount();
    setValue("serviceDate", "2025-10-14");
    setValue("weight", "68.5");
    await submit();
  }

  it("lists the warnings in one dialog without an error alert or a refresh", async () => {
    mocks.record.mockImplementation(async () => ({ ...needsConfirmation }));
    await submitUnlikelyDate();

    const dialogs = container.querySelectorAll("dialog");
    expect(dialogs).toHaveLength(1);
    expect(dialogs[0]?.textContent).toContain("วันที่ 14 ตุลาคม 2568 อยู่ก่อนครั้งที่ 1 (1 ตุลาคม 2569)");
    expect(dialogs[0]?.textContent).toContain("วันที่นี้ย้อนหลัง 365 วัน");
    expect(container.querySelector("form [role='alert']")).toBeNull();
    expect(mocks.router.refresh).not.toHaveBeenCalled();
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(payload(0)).not.toHaveProperty("confirmWarnings");
  });

  it("keeps every value after going back, focuses the date and checks a changed date again", async () => {
    mocks.record.mockImplementation(async () => ({ ...needsConfirmation }));
    await submitUnlikelyDate();
    await clickButton("กลับไปแก้ไข");

    expect(container.querySelector("dialog")).toBeNull();
    expect(input("weight").value).toBe("68.5");
    expect(input("serviceDate").value).toBe("2025-10-14");
    expect(document.activeElement).toBe(input("serviceDate"));

    setValue("serviceDate", "2025-10-15");
    await submit();
    expect(payload(1)).toMatchObject({ serviceDate: "2025-10-15", weight: "68.5" });
    expect(payload(1)).not.toHaveProperty("confirmWarnings");
    expect(container.querySelectorAll("dialog")).toHaveLength(1);
  });

  it("sends the same form with the same nonce and the confirmation", async () => {
    mocks.record.mockResolvedValueOnce(needsConfirmation).mockResolvedValueOnce(success);
    await submitUnlikelyDate();
    await clickButton("บันทึกด้วยวันที่นี้");

    expect(mocks.record).toHaveBeenCalledTimes(2);
    expect(payload(1)).toEqual({ ...payload(0), confirmWarnings: "true" });
    expect(container.querySelector("dialog")).toBeNull();
    expect(mocks.router.push).toHaveBeenCalledWith("/next");
  });

  it("repeats the confirmed payload when its outcome is unknown", async () => {
    mocks.record
      .mockResolvedValueOnce(needsConfirmation)
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValueOnce(success);
    await submitUnlikelyDate();
    await clickButton("บันทึกด้วยวันที่นี้");

    expect(container.querySelector("dialog")).toBeNull();
    await clickButton("ตรวจสอบผลของรายการ");
    expect(payload(2)).toEqual(payload(1));
    expect(payload(2)).toMatchObject({ confirmWarnings: "true" });
    expect(mocks.router.push).toHaveBeenCalledWith("/next");
  });
});

describe("Round vitals form field errors", () => {
  const errorAt = (name: string): string | null | undefined => {
    const errorId = input(name).getAttribute("aria-describedby");
    return errorId ? document.getElementById(errorId)?.textContent : null;
  };
  const alertText = (): string | undefined => container.querySelector("form [role='alert']")?.textContent;

  it.each([["staff", false], ["patient", true]])("%s: shows 80/120 at the systolic field and sends nothing", async (_mode, patientMode) => {
    mount({ patientMode });
    setValue("weight", "68.5");
    setValue("systolicBloodPressure", "80");
    setValue("diastolicBloodPressure", "120");
    await submit();

    expect(errorAt("systolicBloodPressure")).toBe("ความดันตัวบนต้องมากกว่าความดันตัวล่าง");
    expect(document.activeElement).toBe(input("systolicBloodPressure"));
    expect(mocks.record).not.toHaveBeenCalled();
    expect(input("weight").value).toBe("68.5");

    setValue("diastolicBloodPressure", "70");
    expect(errorAt("systolicBloodPressure")).toBeNull();
  });

  it("shows every wrong field at once and focuses the first one", async () => {
    mount();
    setValue("weight", "650");
    setValue("systolicBloodPressure", "80");
    setValue("diastolicBloodPressure", "120");
    setValue("serviceDate", "2026-10-15");
    await submit();

    expect(errorAt("serviceDate")).toBe("วันที่ต้องไม่เป็นวันในอนาคต");
    expect(errorAt("weight")).toBe("น้ำหนักต้องอยู่ระหว่าง 1–500 กก.");
    expect(errorAt("systolicBloodPressure")).toBe("ความดันตัวบนต้องมากกว่าความดันตัวล่าง");
    expect(document.activeElement).toBe(input("serviceDate"));
  });

  it("asks for at least one value in the summary until something is entered", async () => {
    mount();
    await submit();
    expect(alertText()).toBe("กรอกค่าอย่างน้อย 1 รายการ");
    expect(container.querySelector("[aria-invalid='true']")).toBeNull();
    expect(mocks.record).not.toHaveBeenCalled();

    setValue("weight", "68");
    expect(alertText()).toBeUndefined();
  });

  it("names a half-typed number and an empty date in Thai", async () => {
    mount();
    setValue("weight", "68");
    setValue("serviceDate", "");
    const sugar = input("bloodSugar");
    Object.defineProperty(sugar, "validity", { value: { valid: false, badInput: true } });
    await submit();
    expect(errorAt("serviceDate")).toBe("กรุณาเลือกวันที่ให้บริการ");
    expect(errorAt("bloodSugar")).toBe("น้ำตาลในเลือดต้องเป็นตัวเลข");
  });

  const supplement = { serviceDate: "2026-10-14", missing: ["diastolicBloodPressure"] } as const;

  it("supplement: shows a conflict with the recorded value at the field on the screen", async () => {
    const message = "ความดันตัวล่างต้องน้อยกว่าความดันตัวบนที่บันทึกไว้แล้ว";
    mocks.record.mockResolvedValue({
      status: "ERROR", code: "INVALID_INPUT", message: "ยังไม่ได้บันทึก กรุณาแก้ช่องที่แจ้งไว้",
      fieldErrors: { diastolicBloodPressure: message },
    });
    mount({ supplement });
    setValue("diastolicBloodPressure", "95");
    await submit();

    expect(errorAt("diastolicBloodPressure")).toBe(message);
    expect(document.activeElement).toBe(input("diastolicBloodPressure"));
    expect(alertText()).toBe("ยังไม่ได้บันทึก กรุณาแก้ช่องที่แจ้งไว้");
    expect(input("diastolicBloodPressure").value).toBe("95");
  });

  it("supplement: shows an error of a field that is not on the screen in the summary", async () => {
    mocks.record.mockResolvedValue({
      status: "ERROR", code: "INVALID_INPUT", message: "ยังไม่ได้บันทึก กรุณาแก้ช่องที่แจ้งไว้",
      fieldErrors: { systolicBloodPressure: "ความดันตัวบนต้องมากกว่าความดันตัวล่าง" },
    });
    mount({ supplement });
    setValue("diastolicBloodPressure", "95");
    await submit();
    expect(alertText()).toBe("ความดันตัวบนต้องมากกว่าความดันตัวล่าง");
  });
});
