// @vitest-environment jsdom

import { PatientProgramStatus } from "@prisma/client";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type { PatientFinalAssessmentProjection } from "@/modules/patient-final-assessment/services/patient-final-assessment-query-service";
import type { PatientProgramDetail } from "@/modules/patient-program/services/patient-program-query-service";

const mocks = vi.hoisted(() => ({
  create: vi.fn<(previous: unknown, formData: FormData) => Promise<unknown>>(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/modules/patient-final-assessment/transport/server-actions", () => ({
  createPatientFinalAssessmentAction: mocks.create,
}));

import { PatientProgramFinalAssessmentWorkspace } from "./final-assessment-workspace";

const relationshipId = "11111111-1111-4111-8111-111111111111";
const programId = "22222222-2222-4222-8222-222222222222";
const recordedAt = new Date("2026-08-22T05:00:00.000Z");

const detail = {
  programId,
  patientHospitalRelationshipId: relationshipId,
  status: PatientProgramStatus.ACTIVE,
  startedAt: recordedAt,
  completedAt: null,
  createdAt: recordedAt,
  createdBy: { id: "44444444-4444-4444-8444-444444444444", displayName: "ผู้เปิดโปรแกรม" },
  initialBaseline: null,
  patient: {
    patientHospitalRelationshipId: relationshipId,
    displayName: "สมชาย ผู้ป่วย",
    hospitalNumber: "HN-001",
    hospital: { id: "33333333-3333-4333-8333-333333333333", name: "โรงพยาบาล ก" },
  },
  canManage: true,
  roundTools: [],
} satisfies PatientProgramDetail;

const projection = {
  patientProgramId: programId,
  patientHospitalRelationshipId: relationshipId,
  programStatus: PatientProgramStatus.ACTIVE,
  finalAssessment: null,
} satisfies PatientFinalAssessmentProjection;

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

function mount(): void {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => root.render(createElement(PatientProgramFinalAssessmentWorkspace, {
    detail,
    finalAssessment: projection,
    todayServiceDate: "2026-08-21",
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

describe("Final Assessment form clinical value limits", () => {
  it("shows a Thai field-level error for an out-of-range value and does not submit", async () => {
    mocks.create.mockResolvedValue({ status: "IDLE" });
    mount();
    setValue("bloodSugar", "1200");

    await submit();

    const bloodSugar = input("bloodSugar");
    const describedBy = bloodSugar.getAttribute("aria-describedby")?.split(" ") ?? [];
    const errorText = describedBy.map((id) => document.getElementById(id)?.textContent);
    expect(bloodSugar.min).toBe("10");
    expect(bloodSugar.max).toBe("1000");
    expect(bloodSugar.getAttribute("aria-invalid")).toBe("true");
    expect(errorText).toContain("น้ำตาลในเลือดต้องอยู่ระหว่าง 10–1000 มก./ดล.");
    expect(errorText).toContain("เว้นว่างได้ หากไม่มีค่ารายการนี้");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("keeps the CVD risk score on its own 0–100 bounds", () => {
    mount();

    expect(input("cvdRiskScore").min).toBe("0");
    expect(input("cvdRiskScore").max).toBe("100");
  });
});

describe("Final Assessment form: confirm an unlikely service date", () => {
  it("asks once, keeps the values and sends the confirmed form", async () => {
    mocks.create
      .mockResolvedValueOnce({ status: "NEEDS_CONFIRMATION", warnings: [{ code: "OLDER_THAN_30_DAYS", daysAgo: 40 }] })
      .mockResolvedValueOnce({ status: "IDLE" });
    mount();
    const weight = input("weight");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(weight, "70");
      weight.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());

    const dialog = container.querySelector("dialog");
    expect(dialog?.textContent).toContain("วันที่นี้ย้อนหลัง 40 วัน");
    expect(container.querySelector("form [role='alert']")).toBeNull();
    const confirm = [...(dialog?.querySelectorAll("button") ?? [])].find((button) => button.textContent === "บันทึกด้วยวันที่นี้");
    await act(async () => confirm?.click());

    const [first, second] = mocks.create.mock.calls.map((call) => Object.fromEntries(call[1].entries()));
    expect(second).toEqual({ ...first, confirmWarnings: "true" });
    expect(first).toMatchObject({ weight: "70" });
    expect(container.querySelector("dialog")).toBeNull();
  });
});

describe("Final Assessment field errors", () => {
  const save = (): Promise<void> => act(async () => container.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());
  const errorAt = (name: string): string | undefined =>
    (input(name).getAttribute("aria-describedby") ?? "").split(" ")
      .map((errorId) => document.getElementById(errorId))
      .find((node) => node?.classList.contains("text-danger"))?.textContent ?? undefined;

  it("shows 80/120 at the systolic field, sends nothing and keeps the other values", async () => {
    mount();
    setValue("weight", "70");
    setValue("systolicBloodPressure", "80");
    setValue("diastolicBloodPressure", "120");
    await save();
    expect(errorAt("systolicBloodPressure")).toBe("ความดันตัวบนต้องมากกว่าความดันตัวล่าง");
    expect(input("weight").value).toBe("70");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("does not count HbA1c as a value", async () => {
    mount();
    setValue("hba1c", "6.5");
    await save();
    expect(container.querySelector("[role='alert']")?.textContent).toBe("กรอกน้ำหนัก รอบเอว ความดัน หรือน้ำตาลอย่างน้อย 1 รายการ (HbA1c และ CVD risk score ไม่นับ)");
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it("names a CVD risk score with two decimals", async () => {
    mount();
    setValue("weight", "70");
    setValue("cvdRiskScore", "12.34");
    await save();
    expect(errorAt("cvdRiskScore")).toBe("CVD risk score ต้องอยู่ระหว่าง 0–100% และมีทศนิยมไม่เกิน 1 ตำแหน่ง");
  });
});
