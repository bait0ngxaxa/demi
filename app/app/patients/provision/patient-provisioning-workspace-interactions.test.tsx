// @vitest-environment jsdom

import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  confirmImport: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  downloadFailedRows: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  notifyError: vi.fn<(message: string) => void>(),
  notifyInfo: vi.fn<(message: string) => void>(),
  notifySuccess: vi.fn<(message: string) => void>(),
  notifyWarning: vi.fn<(message: string) => void>(),
  previewImport: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  provision: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  push: vi.fn<(href: string) => void>(),
}));

vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: mocks.push, refresh: vi.fn() }),
}));
vi.mock("@/modules/patient-provisioning/transport/server-actions", () => ({
  confirmPatientImportAction: mocks.confirmImport,
  previewPatientImportAction: mocks.previewImport,
  provisionPatientAction: mocks.provision,
}));
vi.mock("@/modules/patient-provisioning/transport/patient-import-failed-rows-client", () => ({
  downloadPatientImportFailedRows: mocks.downloadFailedRows,
}));
vi.mock("@/components/ui/notify", () => ({
  notify: {
    error: mocks.notifyError,
    info: mocks.notifyInfo,
    success: mocks.notifySuccess,
    warning: mocks.notifyWarning,
  },
}));

import { PATIENT_IMPORT_CONTRACT_VERSION } from "@/modules/patient-provisioning/import/patient-import-contract";
import type {
  PatientImportActionState,
  PatientImportPreviewBinding,
} from "@/modules/patient-provisioning/transport/action-state";
import type {
  PatientImportPreviewRow,
  PatientImportResultSummary,
} from "@/modules/patient-provisioning/services/patient-roster-import-types";
import { SESSION_EXPIRED_MESSAGE } from "@/shared/errors/session-expired";

import { PatientProvisioningWorkspace } from "./patient-provisioning-workspace";

const hospitalId = "33333333-3333-4333-8333-333333333333";
const scope = {
  hospitalId,
  hospitalCode: "TEST-HOSPITAL",
  hospitalName: "โรงพยาบาลทดสอบ",
  canBulkImport: true,
};

function previewRow(
  rowNumber: number,
  classification: PatientImportPreviewRow["classification"],
): PatientImportPreviewRow {
  return {
    rowNumber,
    sourceSequenceNumber: String(rowNumber - 1),
    identityDisplay: `000000000000${rowNumber}`,
    givenName: rowNumber === 2 ? "สมชาย" : "สมหญิง",
    familyName: "ผู้ป่วยทดสอบ",
    hospitalNumber: null,
    classification,
    reason: classification === "READY" ? null : "เลขบัตรประชาชนไม่ถูกต้อง",
    baselineStatus: "NOT_APPLICABLE",
    requirementGatedFields: [],
    diagnosticCodes: [],
    patientClassification: { status: "NOT_APPLICABLE", sourceClassification: null },
  };
}

const readyRow = previewRow(2, "READY");
const invalidRow = previewRow(3, "INVALID");
const preview: PatientImportPreviewBinding = {
  targetHospitalId: hospitalId,
  effectiveDate: null,
  importContractVersion: PATIENT_IMPORT_CONTRACT_VERSION,
  baselineDateRequired: false,
  rows: [readyRow, invalidRow],
  file: null,
  fileFingerprint: "a".repeat(64),
  previewBinding: "preview-binding",
};

const importSummary: PatientImportResultSummary = {
  targetHospitalId: hospitalId,
  imported: 1,
  alreadyExists: 0,
  duplicateInFile: 0,
  invalid: 0,
  conflict: 0,
  failed: 1,
  baselineCreated: 0,
  classificationCreated: 0,
  rows: [
    { ...readyRow, result: "IMPORTED" },
    { ...invalidRow, result: "FAILED" },
  ],
  file: null,
};

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
} {
  let resolvePromise: ((value: T) => void) | null = null;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });

  return {
    promise,
    resolve(value) {
      if (!resolvePromise) {
        throw new Error("Deferred promise has not initialized");
      }
      resolvePromise(value);
    },
  };
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = Array.from(container.querySelectorAll("button")).find(
    (candidate) => candidate.textContent?.replace(/\s+/gu, " ").trim() === label,
  );
  if (!(found instanceof HTMLButtonElement)) {
    throw new Error(`Missing button: ${label}`);
  }
  return found;
}

function currentDialog(container: HTMLElement): HTMLDialogElement {
  const found = container.querySelector("dialog");
  if (!(found instanceof HTMLDialogElement) || !found.open) {
    throw new Error("Expected the import dialog to be open");
  }
  return found;
}

let root: Root | null = null;
let container: HTMLDivElement | null = null;
let originalShowModal: PropertyDescriptor | undefined;
let originalClose: PropertyDescriptor | undefined;
let originalScrollTo: PropertyDescriptor | undefined;
let previousActEnvironment: boolean | undefined;

beforeAll(() => {
  const globalWithActFlag = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  };
  previousActEnvironment = globalWithActFlag.IS_REACT_ACT_ENVIRONMENT;
  globalWithActFlag.IS_REACT_ACT_ENVIRONMENT = true;

  originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "showModal");
  originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, "close");
  originalScrollTo = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");

  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.setAttribute("open", "");
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
});

afterAll(() => {
  const globalWithActFlag = globalThis as typeof globalThis & {
    IS_REACT_ACT_ENVIRONMENT?: boolean;
  };
  if (previousActEnvironment === undefined) {
    Reflect.deleteProperty(globalWithActFlag, "IS_REACT_ACT_ENVIRONMENT");
  } else {
    globalWithActFlag.IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
  }

  for (const [prototype, key, descriptor] of [
    [HTMLDialogElement.prototype, "showModal", originalShowModal],
    [HTMLDialogElement.prototype, "close", originalClose],
    [HTMLElement.prototype, "scrollTo", originalScrollTo],
  ] as const) {
    if (descriptor) {
      Object.defineProperty(prototype, key, descriptor);
    } else {
      Reflect.deleteProperty(prototype, key);
    }
  }
});

beforeEach(() => {
  mocks.confirmImport.mockReset();
  mocks.downloadFailedRows.mockReset().mockResolvedValue({ status: "SUCCESS" });
  mocks.previewImport.mockReset().mockResolvedValue({ status: "SUCCESS", preview });
  mocks.provision.mockReset();
  mocks.notifyError.mockReset();
  mocks.notifyInfo.mockReset();
  mocks.notifySuccess.mockReset();
  mocks.notifyWarning.mockReset();
  mocks.push.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  act(() => {
    root?.render(
      createElement(PatientProvisioningWorkspace, {
        key: hospitalId,
        scopes: [scope],
        selectedHospitalId: hospitalId,
        selectedScope: scope,
      }),
    );
  });
});

afterEach(() => {
  if (root) {
    act(() => root?.unmount());
    root = null;
  }
  container?.remove();
  container = null;
});

async function openReviewDialog(): Promise<HTMLDivElement> {
  const mounted = container;
  if (!mounted) {
    throw new Error("Workspace is not mounted");
  }

  if (mounted.querySelector("[inert]")) {
    acknowledgePolicy(mounted);
  }

  const fileInput = mounted.querySelector<HTMLInputElement>("#patient-import-file");
  if (!fileInput) {
    throw new Error("Missing patient import file input");
  }
  const file = new File(["patient import"], "patients.xlsx", {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
  const files = {
    0: file,
    length: 1,
    item: (index: number) => (index === 0 ? file : null),
  } as unknown as FileList;
  Object.defineProperty(fileInput, "files", { configurable: true, value: files });
  await act(async () => {
    fileInput.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    const form = mounted.querySelector<HTMLFormElement>('form[enctype="multipart/form-data"]');
    if (!form) {
      throw new Error("Missing patient import preview form");
    }
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  return mounted;
}

describe("Patient import review dialog interactions", () => {
  it("blocks failed-row download and Escape while importing, then preserves the result and focus on reopen", async () => {
    const mounted = await openReviewDialog();
    const returnFocusButton = button(mounted, "ตรวจสอบและแสดงตัวอย่าง");
    const initialDialog = currentDialog(mounted);

    expect(initialDialog.querySelector("h2")?.textContent).toBe("ตรวจสอบก่อนนำเข้า");
    expect(document.activeElement).toBe(initialDialog.querySelector("h2"));

    const pendingImport = deferred<PatientImportActionState>();
    mocks.confirmImport.mockReturnValue(pendingImport.promise);
    act(() => {
      button(mounted, "ยืนยันนำเข้า 1 รายการ").click();
    });

    const downloadButton = button(mounted, "ดาวน์โหลดแถวที่ต้องแก้ไข");
    expect(downloadButton.disabled).toBe(true);
    await act(async () => {
      downloadButton.click();
    });
    expect(mocks.downloadFailedRows).not.toHaveBeenCalled();

    const cancelEvent = new Event("cancel", { cancelable: true });
    await act(async () => {
      currentDialog(mounted).dispatchEvent(cancelEvent);
    });
    expect(cancelEvent.defaultPrevented).toBe(true);
    expect(currentDialog(mounted)).toBe(initialDialog);
    expect(button(mounted, "ยกเลิก").disabled).toBe(true);

    await act(async () => {
      pendingImport.resolve({ status: "SUCCESS", summary: importSummary });
      await pendingImport.promise;
    });

    const resultDialog = currentDialog(mounted);
    expect(resultDialog.querySelector("h2")?.textContent).toBe("ผลการนำเข้าผู้ป่วย");
    expect(resultDialog.textContent).toContain("นำเข้าผู้ป่วยใหม่แล้ว");
    expect(resultDialog.textContent).toContain("สมหญิง");
    expect(document.activeElement).toBe(resultDialog.querySelector("h2"));

    await act(async () => {
      button(mounted, "ปิด").click();
    });
    expect(mounted.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(returnFocusButton);

    await act(async () => {
      button(mounted, "ดูผลการนำเข้า").click();
    });
    const reopenedDialog = currentDialog(mounted);
    expect(reopenedDialog.querySelector("h2")?.textContent).toBe("ผลการนำเข้าผู้ป่วย");
    expect(reopenedDialog.textContent).toContain("นำเข้าผู้ป่วยใหม่แล้ว");
    expect(reopenedDialog.textContent).toContain("สมหญิง");
    expect(document.activeElement).toBe(reopenedDialog.querySelector("h2"));
  });

  it("keeps an import with a lost response unconfirmed and blocks a second confirmation", async () => {
    const mounted = await openReviewDialog();
    mocks.confirmImport.mockRejectedValue(new TypeError("Failed to fetch"));

    await act(async () => {
      button(mounted, "ยืนยันนำเข้า 1 รายการ").click();
    });

    const dialog = currentDialog(mounted);
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("ยังยืนยันผลการนำเข้าผู้ป่วยไม่ได้");
    expect(dialog.textContent).not.toContain("นำเข้าผู้ป่วยใหม่แล้ว");
    const confirmButton = button(mounted, "ยืนยันนำเข้า 1 รายการ");
    expect(confirmButton.disabled).toBe(true);
    await act(async () => {
      confirmButton.click();
    });
    expect(mocks.confirmImport).toHaveBeenCalledTimes(1);
  });

  it("shows a retryable preview failure when the preview request cannot reach the server", async () => {
    mocks.previewImport.mockReset().mockRejectedValue(new TypeError("Failed to fetch"));
    const mounted = await openReviewDialog();

    expect(mounted.querySelector("dialog")).toBeNull();
    expect(mounted.textContent).toContain("เชื่อมต่อระบบไม่สำเร็จ");
    expect(button(mounted, "ตรวจสอบและแสดงตัวอย่าง").disabled).toBe(false);
  });

});

const otherHospitalId = "55555555-5555-4555-8555-555555555555";
const otherScope = { ...scope, hospitalId: otherHospitalId, hospitalName: "โรงพยาบาลอื่น" };

/** Keyed by Hospital like `page.tsx`, so a Hospital change remounts the Workspace. */
function renderWorkspace(selectedHospitalId: string, canBulkImport = true): void {
  act(() => {
    root?.render(
      createElement(StrictMode, null, createElement(PatientProvisioningWorkspace, {
        key: selectedHospitalId,
        scopes: [scope, otherScope],
        selectedHospitalId,
        selectedScope: { ...(selectedHospitalId === hospitalId ? scope : otherScope), canBulkImport },
      })),
    );
  });
}

function policyCheckbox(dialog: HTMLDialogElement): HTMLInputElement {
  const checkbox = dialog.querySelector('input[type="checkbox"]');
  if (!(checkbox instanceof HTMLInputElement)) {
    throw new Error("Expected the policy acknowledgement checkbox");
  }
  return checkbox;
}

function acknowledgePolicy(mounted: HTMLElement): void {
  const dialog = currentDialog(mounted);
  act(() => policyCheckbox(dialog).click());
  act(() => button(dialog, "รับทราบและเริ่มนำเข้า").click());
}

function templateLink(mounted: HTMLElement): HTMLAnchorElement | null {
  return mounted.querySelector<HTMLAnchorElement>("a[download]");
}

describe("Patient import policy acknowledgement", () => {
  it("opens one mandatory dialog under Strict Mode and requires a checked box and explicit confirmation", async () => {
    renderWorkspace(hospitalId);
    const mounted = container as HTMLDivElement;
    const dialog = currentDialog(mounted);
    const title = dialog.querySelector("h2");
    const checkbox = policyCheckbox(dialog);
    const proceed = button(dialog, "รับทราบและเริ่มนำเข้า");

    expect(title?.textContent).toBe("ข้อควรรู้ก่อนนำเข้าผู้ป่วย");
    expect(dialog.getAttribute("aria-labelledby")).toBe(title?.id);
    expect(document.activeElement).toBe(title);
    expect(mounted.querySelectorAll("dialog[open]")).toHaveLength(1);
    expect(templateLink(mounted)?.closest("[inert]")).not.toBeNull();
    expect(checkbox.labels?.[0].textContent).toBe("ฉันอ่านและเข้าใจข้อกำหนดการนำเข้าไฟล์ของระบบแล้ว");
    expect(checkbox.checked).toBe(false);
    expect(proceed.disabled).toBe(true);

    const cancel = new Event("cancel", { cancelable: true });
    act(() => {
      dialog.dispatchEvent(cancel);
      dialog.click(); // jsdom has no native backdrop or hit testing.
      dialog.querySelector<HTMLButtonElement>('button[aria-label="ปิดหน้าต่าง"]')?.click();
    });
    expect(cancel.defaultPrevented).toBe(true);
    expect(currentDialog(mounted)).toBe(dialog);
    expect(dialog.querySelector("footer a")?.getAttribute("href")).toBe(`/app?hospitalId=${hospitalId}`);

    act(() => checkbox.click());
    expect(proceed.disabled).toBe(false);
    expect(currentDialog(mounted)).toBe(dialog);
    act(() => checkbox.click());
    expect(proceed.disabled).toBe(true);

    await act(async () => acknowledgePolicy(mounted));
    expect(mounted.querySelector("dialog")).toBeNull();
    expect(templateLink(mounted)?.closest("[inert]")).toBeNull();
    expect(document.activeElement).toBe(templateLink(mounted));
    expect(mocks.previewImport).not.toHaveBeenCalled();
    expect(mocks.confirmImport).not.toHaveBeenCalled();

    renderWorkspace(hospitalId);
    expect(mounted.querySelector("dialog")).toBeNull();
  });

  it("omits the policy and download when the current scope cannot bulk import", () => {
    renderWorkspace(otherHospitalId, false);
    const mounted = container as HTMLDivElement;
    expect(mounted.querySelector("dialog")).toBeNull();
    expect(templateLink(mounted)).toBeNull();
  });

  it("asks again on return and when the keyed Hospital workspace changes", () => {
    renderWorkspace(hospitalId);
    const mounted = container as HTMLDivElement;
    acknowledgePolicy(mounted);
    expect(templateLink(mounted)?.getAttribute("href")).toBe(`/api/v1/hospital/patient-import/template?hospitalId=${hospitalId}`);

    act(() => root?.render(null));
    renderWorkspace(hospitalId);
    expect(policyCheckbox(currentDialog(mounted)).checked).toBe(false);
    acknowledgePolicy(mounted);
    renderWorkspace(otherHospitalId);
    expect(policyCheckbox(currentDialog(mounted)).checked).toBe(false);
    expect(templateLink(mounted)?.getAttribute("href")).toBe(`/api/v1/hospital/patient-import/template?hospitalId=${otherHospitalId}`);
  });

  it("opens help without acknowledgement and returns to the same file, effective date and review", async () => {
    const mounted = await openReviewDialog();
    expect(mounted.querySelectorAll("dialog[open]")).toHaveLength(1);
    act(() => button(currentDialog(mounted), "ยกเลิก").click());
    act(() => setInputValue(effectiveDateInput(mounted), "2026-11-12"));
    mocks.previewImport.mockResolvedValue({
      status: "SUCCESS",
      preview: { ...preview, effectiveDate: "2026-11-12" },
    });
    await submitPreview(mounted);
    act(() => button(currentDialog(mounted), "ยกเลิก").click());

    const help = button(mounted, "วิธีเตรียมไฟล์และข้อกำหนด");
    help.focus();
    act(() => help.click());
    const dialog = currentDialog(mounted);
    expect(mounted.querySelectorAll("dialog[open]")).toHaveLength(1);
    expect(dialog.querySelector('input[type="checkbox"]')).toBeNull();
    act(() => dialog.dispatchEvent(new Event("cancel", { cancelable: true })));
    expect(mounted.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(help);
    expect(effectiveDateInput(mounted).value).toBe("2026-11-12");
    expect(mounted.textContent).toContain("patients.xlsx");
    expect(mocks.previewImport).toHaveBeenCalledTimes(2);
    act(() => button(mounted, "เปิดหน้าตรวจสอบ").click());
    expect(mounted.querySelectorAll("dialog[open]")).toHaveLength(1);
    expect(confirmButton(mounted).disabled).toBe(false);
  });
});

function allNotifications(): number {
  return (
    mocks.notifySuccess.mock.calls.length +
    mocks.notifyWarning.mock.calls.length +
    mocks.notifyError.mock.calls.length +
    mocks.notifyInfo.mock.calls.length
  );
}

const unconfirmedText = "ยังยืนยันผลการนำเข้าผู้ป่วยไม่ได้";

function importPreview(
  classifications: readonly PatientImportPreviewRow["classification"][],
  binding = "preview-binding",
): PatientImportPreviewBinding {
  return {
    ...preview,
    rows: classifications.map((classification, index) => previewRow(index + 2, classification)),
    previewBinding: binding,
  };
}

/** A summary whose counts are derived from its rows, as the import service builds it. */
type ImportRowResult = PatientImportResultSummary["rows"][number]["result"];

function importResult(
  results: readonly ImportRowResult[],
  overrides: Partial<PatientImportResultSummary> = {},
): PatientImportActionState {
  const rows = results.map((result, index) => ({
    ...previewRow(index + 2, result === "IMPORTED" || result === "FAILED" ? "READY" : result),
    result,
  }));
  const count = (result: ImportRowResult) => rows.filter((row) => row.result === result).length;

  return {
    status: "SUCCESS",
    summary: {
      targetHospitalId: hospitalId,
      imported: count("IMPORTED"),
      alreadyExists: count("ALREADY_EXISTS"),
      duplicateInFile: count("DUPLICATE_IN_FILE"),
      invalid: count("INVALID"),
      conflict: count("CONFLICT"),
      failed: count("FAILED"),
      baselineCreated: 0,
      classificationCreated: 0,
      rows,
      file: null,
      ...overrides,
    },
  };
}

function confirmButton(mounted: HTMLElement): HTMLButtonElement {
  const found = Array.from(currentDialog(mounted).querySelectorAll("button")).find((candidate) =>
    candidate.textContent?.startsWith("ยืนยันนำเข้า"),
  );
  if (!(found instanceof HTMLButtonElement)) {
    throw new Error("Missing import confirmation button");
  }
  return found;
}

async function confirmImport(mounted: HTMLElement): Promise<void> {
  await act(async () => {
    confirmButton(mounted).click();
  });
}

/** The value shown under a summary label such as "นำเข้าผู้ป่วยใหม่". */
function summaryCount(mounted: HTMLElement, label: string): string | null {
  const term = Array.from(currentDialog(mounted).querySelectorAll("dt")).find(
    (candidate) => candidate.textContent === label,
  );
  return term?.nextElementSibling?.textContent ?? null;
}

function effectiveDateInput(mounted: HTMLElement): HTMLInputElement {
  const found = mounted.querySelector<HTMLInputElement>("#patient-import-effective-date");
  if (!found) {
    throw new Error("Missing effective date input");
  }
  return found;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function submitPreview(mounted: HTMLElement): Promise<void> {
  await act(async () => {
    const form = mounted.querySelector<HTMLFormElement>('form[enctype="multipart/form-data"]');
    if (!form) {
      throw new Error("Missing patient import preview form");
    }
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
}

function confirmCall(index: number): FormData {
  const formData = mocks.confirmImport.mock.calls[index]?.[0];
  if (!(formData instanceof FormData)) {
    throw new Error(`Missing import confirmation call ${index}`);
  }
  return formData;
}

const importFailureHeading = "นำเข้าไม่สำเร็จ";
const importForbiddenToast = "ไม่มีสิทธิ์นำเข้าผู้ป่วยของโรงพยาบาลนี้";

describe("Excel Patient import form errors", () => {
  const field = (id: string): HTMLInputElement => {
    const found = container?.querySelector<HTMLInputElement>(`#${id}`);
    if (!found) throw new Error(`Missing ${id}`);
    return found;
  };
  const errorAt = (id: string): string[] => (field(id).getAttribute("aria-describedby") ?? "").split(" ")
    .flatMap((describedBy) => container?.querySelector(`[id="${describedBy}"].text-danger`)?.textContent ?? []);

  it("names a future date and a missing file in Thai, once each, and sends nothing", async () => {
    const mounted = container;
    if (!mounted) throw new Error("Workspace is not mounted");
    acknowledgePolicy(mounted);
    const date = field("patient-import-effective-date");
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(date, "2999-01-01");
      date.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button(mounted, "ตรวจสอบและแสดงตัวอย่าง").click());

    expect(mocks.previewImport).not.toHaveBeenCalled();
    expect(errorAt("patient-import-effective-date")).toEqual(["วันที่ข้อมูลตั้งต้นต้องไม่เป็นวันในอนาคต"]);
    expect(errorAt("patient-import-file")).toEqual(["กรุณาเลือกไฟล์ Excel ก่อนตรวจสอบ"]);
    expect(mounted.textContent?.split("กรุณาเลือกไฟล์ Excel ก่อนตรวจสอบ")).toHaveLength(2);
    expect(mounted.querySelector("form [role='alert']")).toBeNull();
  });
});

describe("Excel Patient import preview feedback", () => {
  it("opens the review dialog for a preview without a Toast", async () => {
    const mounted = await openReviewDialog();

    expect(currentDialog(mounted).querySelector("h2")?.textContent).toBe("ตรวจสอบก่อนนำเข้า");
    expect(allNotifications()).toBe(0);
    expect(mocks.confirmImport).not.toHaveBeenCalled();
  });

  it("keeps preview validation inline without a Toast", async () => {
    mocks.previewImport.mockReset().mockResolvedValue({
      status: "ERROR",
      code: "INVALID_INPUT",
      message: "ไฟล์ไม่ตรงกับไฟล์ตัวอย่างของโรงพยาบาลนี้",
    });
    const mounted = await openReviewDialog();

    expect(mounted.querySelector("dialog")).toBeNull();
    expect(mounted.textContent).toContain("ไฟล์ไม่ตรงกับไฟล์ตัวอย่างของโรงพยาบาลนี้");
    expect(mounted.textContent).toContain("patients.xlsx");
    expect(allNotifications()).toBe(0);
  });

  it("maps a confirmed preview FORBIDDEN to its static error Toast and keeps the inline message", async () => {
    mocks.previewImport.mockReset().mockResolvedValue({
      status: "ERROR",
      code: "FORBIDDEN",
      message: "บัญชีนี้ไม่มีสิทธิ์เพิ่มผู้ป่วยในโรงพยาบาลนี้",
    });
    const mounted = await openReviewDialog();

    expect(mocks.notifyError).toHaveBeenCalledTimes(1);
    expect(mocks.notifyError).toHaveBeenCalledWith("ไม่มีสิทธิ์ตรวจสอบไฟล์ผู้ป่วยของโรงพยาบาลนี้");
    expect(allNotifications()).toBe(1);
    expect(mounted.textContent).toContain("บัญชีนี้ไม่มีสิทธิ์เพิ่มผู้ป่วยในโรงพยาบาลนี้");
    expect(mounted.querySelector("dialog")).toBeNull();
  });

  it.each([
    ["returned UNAVAILABLE", () => mocks.previewImport.mockResolvedValue({ status: "ERROR", code: "UNAVAILABLE", message: "ระบบไม่พร้อมดำเนินการในขณะนี้ กรุณาลองใหม่อีกครั้ง" })],
    ["thrown request", () => mocks.previewImport.mockRejectedValue(new TypeError("Failed to fetch"))],
  ] as const)("keeps a %s preview retryable without a Toast", async (_label, arrange) => {
    mocks.previewImport.mockReset();
    arrange();
    const mounted = await openReviewDialog();

    expect(allNotifications()).toBe(0);
    expect(mounted.querySelector("dialog")).toBeNull();
    expect(mounted.textContent).toContain("patients.xlsx");
    expect(button(mounted, "ตรวจสอบและแสดงตัวอย่าง").disabled).toBe(false);
  });

  it("invalidates a checked preview when the effective date changes, without a Toast", async () => {
    const mounted = await openReviewDialog();
    await act(async () => {
      button(mounted, "ยกเลิก").click();
    });
    expect(button(mounted, "เปิดหน้าตรวจสอบ")).toBeDefined();

    act(() => setInputValue(effectiveDateInput(mounted), "2026-01-15"));

    expect(effectiveDateInput(mounted).value).toBe("2026-01-15");
    expect(mounted.textContent).not.toContain("เปิดหน้าตรวจสอบ");
    expect(mounted.querySelector("dialog")).toBeNull();
    expect(mounted.textContent).toContain("patients.xlsx");
    expect(allNotifications()).toBe(0);
  });

  it("discards a preview that settles after the Hospital key remounts the Workspace", async () => {
    renderWorkspace(hospitalId);
    const pending = deferred<unknown>();
    mocks.previewImport.mockReset().mockReturnValue(pending.promise);
    const mounted = await openReviewDialog();

    renderWorkspace(otherHospitalId);
    await act(async () => {
      pending.resolve({ status: "ERROR", code: "FORBIDDEN", message: "บัญชีนี้ไม่มีสิทธิ์" });
      await pending.promise;
    });

    expect(allNotifications()).toBe(0);
    expect(policyCheckbox(currentDialog(mounted)).checked).toBe(false);
    expect(mounted.textContent).not.toContain("บัญชีนี้ไม่มีสิทธิ์");
  });
});

describe("Excel Patient import confirmation Toast feedback", () => {
  it.each([
    {
      name: "all new rows imported",
      preview: ["READY", "READY"],
      results: ["IMPORTED", "IMPORTED"],
      level: "success",
      toast: "นำเข้าข้อมูลผู้ป่วยแล้ว",
      heading: "นำเข้าผู้ป่วยใหม่แล้ว",
      imported: "2",
    },
    {
      name: "new rows imported with attention rows",
      preview: ["READY", "INVALID"],
      results: ["IMPORTED", "INVALID"],
      level: "warning",
      toast: "นำเข้าได้บางรายการ กรุณาตรวจสอบผลรายแถว",
      heading: "นำเข้าผู้ป่วยใหม่แล้ว และยังมีบางรายการที่ต้องแก้ไข",
      imported: "1",
    },
    {
      name: "only existing Patients",
      preview: ["READY", "ALREADY_EXISTS"],
      results: ["ALREADY_EXISTS", "ALREADY_EXISTS"],
      level: null,
      toast: null,
      heading: "ไม่มีผู้ป่วยใหม่ในไฟล์นี้",
      imported: "0",
    },
    {
      name: "no new rows with attention rows",
      preview: ["READY", "INVALID"],
      results: ["FAILED", "INVALID"],
      level: "warning",
      toast: "ยังไม่มีผู้ป่วยใหม่ที่นำเข้าได้ กรุณาตรวจสอบผลรายแถว",
      heading: "ยังไม่มีรายการที่บันทึกได้",
      imported: "0",
    },
    {
      name: "existing Patients mixed with attention rows",
      preview: ["READY", "READY"],
      results: ["ALREADY_EXISTS", "FAILED"],
      level: "warning",
      toast: "ยังไม่มีผู้ป่วยใหม่ที่นำเข้าได้ กรุณาตรวจสอบผลรายแถว",
      heading: "ยังไม่มีรายการที่บันทึกได้",
      imported: "0",
    },
  ] as const)("classifies $name from the final rows", async (scenario) => {
    mocks.previewImport.mockReset().mockResolvedValue({ status: "SUCCESS", preview: importPreview(scenario.preview) });
    mocks.confirmImport.mockResolvedValue(importResult(scenario.results));
    const mounted = await openReviewDialog();

    await confirmImport(mounted);

    const dialog = currentDialog(mounted);
    expect(dialog.querySelector("h2")?.textContent).toBe("ผลการนำเข้าผู้ป่วย");
    expect(dialog.textContent).toContain(scenario.heading);
    expect(summaryCount(mounted, "นำเข้าผู้ป่วยใหม่")).toBe(scenario.imported);
    if (scenario.imported === "0") {
      expect(dialog.textContent).not.toContain("นำเข้าผู้ป่วยใหม่แล้ว");
    }
    if (scenario.level === null) {
      expect(allNotifications()).toBe(0);
    } else {
      const channel = scenario.level === "success" ? mocks.notifySuccess : mocks.notifyWarning;
      expect(channel).toHaveBeenCalledTimes(1);
      expect(channel).toHaveBeenCalledWith(scenario.toast);
      expect(allNotifications()).toBe(1);
    }
  });

  it("counts neither FAILED rows nor baseline and classification records as imported Patients", async () => {
    mocks.previewImport.mockReset().mockResolvedValue({ status: "SUCCESS", preview: importPreview(["READY", "READY"]) });
    mocks.confirmImport.mockResolvedValue(
      importResult(["IMPORTED", "FAILED"], { baselineCreated: 1, classificationCreated: 1 }),
    );
    const mounted = await openReviewDialog();

    await confirmImport(mounted);

    expect(summaryCount(mounted, "นำเข้าผู้ป่วยใหม่")).toBe("1");
    expect(summaryCount(mounted, "บันทึกไม่สำเร็จ")).toBe("1");
    expect(mocks.notifyWarning).toHaveBeenCalledWith("นำเข้าได้บางรายการ กรุณาตรวจสอบผลรายแถว");
    expect(mocks.notifySuccess).not.toHaveBeenCalled();
    expect(currentDialog(mounted).textContent).toContain("สมหญิง");

    await act(async () => {
      button(mounted, "ดาวน์โหลดแถวที่ต้องแก้ไข").click();
    });
    expect(mocks.downloadFailedRows).toHaveBeenCalledWith(expect.objectContaining({ failedRowNumbers: [3] }));
    expect(currentDialog(mounted).querySelector('a[href^="/app/patients?hospitalId="]')).not.toBeNull();
  });

  it("maps a confirmed import FORBIDDEN to its error Toast without claiming nothing was saved", async () => {
    mocks.confirmImport.mockResolvedValue({
      status: "ERROR",
      code: "FORBIDDEN",
      message: "บัญชีนี้ไม่มีสิทธิ์เพิ่มผู้ป่วยในโรงพยาบาลนี้",
    });
    const mounted = await openReviewDialog();

    await confirmImport(mounted);

    expect(mocks.notifyError).toHaveBeenCalledTimes(1);
    expect(mocks.notifyError).toHaveBeenCalledWith(importForbiddenToast);
    expect(allNotifications()).toBe(1);
    const dialog = currentDialog(mounted);
    expect(dialog.textContent).toContain(importForbiddenToast);
    expect(dialog.textContent).toContain("บางรายการอาจถูกบันทึกไปแล้ว");
    expect(dialog.textContent).not.toContain(importFailureHeading);
    expect(confirmButton(mounted).disabled).toBe(true);
    await act(async () => {
      confirmButton(mounted).click();
    });
    expect(mocks.confirmImport).toHaveBeenCalledTimes(1);
  });

  it("an expired session at the confirm step is named in the dialog, without a permission Toast", async () => {
    mocks.confirmImport.mockResolvedValue({ status: "ERROR", code: "FORBIDDEN", message: SESSION_EXPIRED_MESSAGE });
    const mounted = await openReviewDialog();

    await confirmImport(mounted);

    expect(allNotifications()).toBe(0);
    const dialog = currentDialog(mounted);
    expect(dialog.textContent).toContain("หมดเวลาเข้าสู่ระบบ");
    expect(dialog.textContent).toContain("บางรายการอาจถูกบันทึกไปแล้ว");
    expect(dialog.textContent).not.toContain(importForbiddenToast);
  });

  it("keeps a confirmation INVALID_INPUT inline with the file and preview retained", async () => {
    mocks.confirmImport.mockResolvedValue({
      status: "ERROR",
      code: "INVALID_INPUT",
      message: "ไฟล์ โรงพยาบาล วันที่ข้อมูลตั้งต้น หรือรูปแบบนำเข้าเปลี่ยนแปลงแล้ว กรุณาตรวจสอบใหม่ก่อนยืนยันนำเข้า",
    });
    const mounted = await openReviewDialog();

    await confirmImport(mounted);

    expect(allNotifications()).toBe(0);
    const dialog = currentDialog(mounted);
    expect(dialog.textContent).toContain(importFailureHeading);
    expect(dialog.textContent).toContain("กรุณาตรวจสอบใหม่ก่อนยืนยันนำเข้า");
    expect(dialog.textContent).toContain("patients.xlsx");
    expect(dialog.querySelector("table")).not.toBeNull();
    expect(dialog.textContent).not.toContain(unconfirmedText);
    expect(confirmButton(mounted).disabled).toBe(true);
    await act(async () => {
      confirmButton(mounted).click();
    });
    expect(mocks.confirmImport).toHaveBeenCalledTimes(1);

    await act(async () => {
      button(mounted, "ยกเลิก").click();
    });
    mocks.previewImport.mockResolvedValueOnce({ status: "SUCCESS", preview: importPreview(["READY", "INVALID"], "fresh-binding") });
    mocks.confirmImport.mockResolvedValue(importResult(["IMPORTED", "INVALID"]));
    await submitPreview(mounted);
    expect(confirmButton(mounted).disabled).toBe(false);
    await confirmImport(mounted);

    expect(confirmCall(1).get("previewBinding")).toBe("fresh-binding");
    expect(mocks.notifyWarning).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["counts that disagree with the rows", importResult(["IMPORTED", "INVALID"], { imported: 2 })],
    ["a summary for another Hospital", importResult(["IMPORTED", "INVALID"], { targetHospitalId: otherHospitalId })],
    ["rows that do not match the preview", importResult(["IMPORTED"])],
    ["baseline records beyond the imported Patients", importResult(["IMPORTED", "INVALID"], { baselineCreated: 2 })],
    ["a null summary", { status: "SUCCESS", summary: null }],
    ["a null row", (() => {
      const response = importResult(["IMPORTED", "INVALID"]);
      return response.status === "SUCCESS"
        ? { ...response, summary: { ...response.summary, rows: [response.summary.rows[0], null] } }
        : response;
    })()],
    ["a row without a result", (() => {
      const response = importResult(["IMPORTED", "INVALID"]);
      return response.status === "SUCCESS"
        ? { ...response, summary: { ...response.summary, rows: [response.summary.rows[0], {}] } }
        : response;
    })()],
    ["a non-numeric count", importResult(["IMPORTED", "INVALID"], { failed: Number.NaN })],
    ["a row without its Patient classification", (() => {
      const response = importResult(["IMPORTED", "INVALID"]);
      return response.status === "SUCCESS"
        ? {
            ...response,
            summary: {
              ...response.summary,
              rows: [response.summary.rows[0], { ...response.summary.rows[1], patientClassification: undefined }],
            },
          }
        : response;
    })()],
    ["a row with only a result", (() => {
      const response = importResult(["IMPORTED", "INVALID"]);
      return response.status === "SUCCESS"
        ? { ...response, summary: { ...response.summary, rows: [response.summary.rows[0], { result: "INVALID" }] } }
        : response;
    })()],
    ["a file without its gated fields", importResult(["IMPORTED", "INVALID"], { file: {} as PatientImportResultSummary["file"] })],
  ] as const)("treats a success with %s as unconfirmed without a Toast", async (_label, response) => {
    mocks.confirmImport.mockResolvedValue(response);
    const mounted = await openReviewDialog();

    await confirmImport(mounted);

    expect(allNotifications()).toBe(0);
    const dialog = currentDialog(mounted);
    expect(dialog.querySelector("h2")?.textContent).toBe("ตรวจสอบก่อนนำเข้า");
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain(unconfirmedText);
    expect(confirmButton(mounted).disabled).toBe(true);
  });
});

describe("Excel Patient import unconfirmed outcome", () => {
  it.each([
    ["returned UNAVAILABLE", () => mocks.confirmImport.mockResolvedValue({ status: "ERROR", code: "UNAVAILABLE", message: "ระบบไม่พร้อมดำเนินการในขณะนี้ กรุณาลองใหม่อีกครั้ง" })],
    ["thrown request", () => mocks.confirmImport.mockRejectedValue(new TypeError("Failed to fetch"))],
    ["returned IDLE", () => mocks.confirmImport.mockResolvedValue({ status: "IDLE" })],
  ] as const)("keeps a %s unconfirmed without a Toast or a failure claim", async (_label, arrange) => {
    arrange();
    const mounted = await openReviewDialog();

    await confirmImport(mounted);

    expect(allNotifications()).toBe(0);
    const dialog = currentDialog(mounted);
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain(unconfirmedText);
    expect(dialog.textContent).toContain("บางรายการอาจถูกบันทึกไปแล้ว");
    expect(dialog.textContent).not.toContain(importFailureHeading);
    expect(dialog.textContent).not.toContain("ระบบไม่พร้อมดำเนินการในขณะนี้");
    expect(dialog.textContent).toContain("patients.xlsx");
    expect(confirmButton(mounted).disabled).toBe(true);
    await act(async () => {
      confirmButton(mounted).click();
    });
    expect(mocks.confirmImport).toHaveBeenCalledTimes(1);
  });

  it("locks file, date, mode and Hospital until a fresh preview of the same file, then allows a new confirmation", async () => {
    renderWorkspace(hospitalId);
    mocks.confirmImport.mockResolvedValueOnce({ status: "ERROR", code: "UNAVAILABLE", message: "ระบบไม่พร้อมดำเนินการในขณะนี้" });
    const mounted = await openReviewDialog();

    await confirmImport(mounted);
    await act(async () => {
      button(mounted, "ยกเลิก").click();
    });

    expect(mounted.querySelector("dialog")).toBeNull();
    expect(mounted.textContent).toContain(unconfirmedText);
    expect(mounted.textContent).toContain("บางรายการอาจถูกบันทึกไปแล้ว");
    expect(mounted.textContent).not.toContain("ปิดหน้าต่างนี้");
    expect(mounted.textContent).not.toContain("ยังไม่ได้นำเข้า");
    expect(mounted.querySelector<HTMLInputElement>("#patient-import-file")?.disabled).toBe(true);
    expect(effectiveDateInput(mounted).disabled).toBe(true);
    expect(button(mounted, "ล้างไฟล์").disabled).toBe(true);
    const selector = mounted.querySelector<HTMLSelectElement>("#targetHospitalId")!;
    expect(selector.disabled).toBe(true);
    await act(async () => {
      selector.value = otherHospitalId;
      selector.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(mocks.push).not.toHaveBeenCalled();
    expect(mounted.textContent).toContain("patients.xlsx");

    mocks.previewImport.mockResolvedValueOnce({ status: "ERROR", code: "UNAVAILABLE", message: "ระบบไม่พร้อมดำเนินการในขณะนี้" });
    await submitPreview(mounted);
    expect(mounted.textContent).toContain(unconfirmedText);
    expect(effectiveDateInput(mounted).disabled).toBe(true);

    mocks.previewImport.mockResolvedValueOnce({
      status: "SUCCESS",
      preview: importPreview(["ALREADY_EXISTS", "READY"], "fresh-binding"),
    });
    await submitPreview(mounted);

    const recheckDialog = currentDialog(mounted);
    expect(recheckDialog.textContent).toContain("ไฟล์นี้อาจถูกนำเข้าไปแล้วบางส่วนจากคำขอก่อนหน้า");
    expect(recheckDialog.textContent).not.toContain(unconfirmedText);
    expect(mocks.confirmImport).toHaveBeenCalledTimes(1);
    const recheckRequest = mocks.previewImport.mock.calls.at(-1)?.[0];
    expect(recheckRequest).toBeInstanceOf(FormData);
    for (const field of ["targetHospitalId", "effectiveDate"]) {
      expect((recheckRequest as FormData).get(field)).toBe(confirmCall(0).get(field));
    }
    expect(((recheckRequest as FormData).get("file") as File).name).toBe((confirmCall(0).get("file") as File).name);
    // The fresh preview resolved the unconfirmed state, so the switches are released.
    expect(selector.disabled).toBe(false);

    mocks.confirmImport.mockResolvedValueOnce(importResult(["ALREADY_EXISTS", "IMPORTED"]));
    await confirmImport(mounted);

    expect(confirmCall(1).get("previewBinding")).toBe("fresh-binding");
    expect(mocks.notifySuccess).toHaveBeenCalledTimes(1);
    expect(mocks.notifySuccess).toHaveBeenCalledWith("นำเข้าข้อมูลผู้ป่วยแล้ว");
    expect(selector.disabled).toBe(false);
  });
});

describe("Excel Patient import concurrency and context", () => {
  it("sends one confirmation for a rapid double click", async () => {
    const pending = deferred<PatientImportActionState>();
    mocks.confirmImport.mockReturnValue(pending.promise);
    const mounted = await openReviewDialog();
    const confirm = confirmButton(mounted);

    act(() => {
      confirm.click();
      confirm.click();
    });
    expect(mocks.confirmImport).toHaveBeenCalledTimes(1);

    await act(async () => {
      pending.resolve(importResult(["IMPORTED", "INVALID"]));
      await pending.promise;
    });
    expect(mocks.confirmImport).toHaveBeenCalledTimes(1);
    expect(mocks.notifyWarning).toHaveBeenCalledTimes(1);
  });

  it("discards a confirmation that settles after the Hospital key remounts the Workspace", async () => {
    renderWorkspace(hospitalId);
    const pending = deferred<PatientImportActionState>();
    mocks.confirmImport.mockReturnValue(pending.promise);
    const mounted = await openReviewDialog();

    act(() => {
      confirmButton(mounted).click();
    });
    renderWorkspace(otherHospitalId);
    await act(async () => {
      pending.resolve(importResult(["IMPORTED", "INVALID"]));
      await pending.promise;
    });

    expect(allNotifications()).toBe(0);
    expect(policyCheckbox(currentDialog(mounted)).checked).toBe(false);
    renderWorkspace(hospitalId);
    expect(policyCheckbox(currentDialog(mounted)).checked).toBe(false);
    expect(mounted.textContent).not.toContain("นำเข้าผู้ป่วยใหม่แล้ว");
    expect(allNotifications()).toBe(0);
  });

  it("suppresses feedback for a confirmation that settles after unmount", async () => {
    const pending = deferred<PatientImportActionState>();
    mocks.confirmImport.mockReturnValue(pending.promise);
    const mounted = await openReviewDialog();

    act(() => {
      confirmButton(mounted).click();
    });
    act(() => root?.unmount());
    root = null;

    await act(async () => {
      pending.resolve(importResult(["IMPORTED", "INVALID"]));
      await pending.promise;
    });
    expect(allNotifications()).toBe(0);
  });

  it("does not replay a Toast on rerender or result reopen, and gives a new explicit import its own Toast", async () => {
    mocks.confirmImport.mockResolvedValue(importResult(["IMPORTED", "INVALID"]));
    const mounted = await openReviewDialog();

    await confirmImport(mounted);
    expect(mocks.notifyWarning).toHaveBeenCalledTimes(1);

    act(() => {
      root?.render(
        createElement(PatientProvisioningWorkspace, {
          key: hospitalId,
          scopes: [scope],
          selectedHospitalId: hospitalId,
          selectedScope: scope,
        }),
      );
    });
    await act(async () => {
      button(mounted, "ปิด").click();
    });
    await act(async () => {
      button(mounted, "ดูผลการนำเข้า").click();
    });
    expect(currentDialog(mounted).querySelector("h2")?.textContent).toBe("ผลการนำเข้าผู้ป่วย");
    expect(allNotifications()).toBe(1);

    await act(async () => {
      button(mounted, "นำเข้าไฟล์ใหม่").click();
    });
    expect(mounted.querySelector("dialog")).toBeNull();
    expect(mounted.textContent).not.toContain("patients.xlsx");

    mocks.confirmImport.mockResolvedValue(importResult(["IMPORTED", "INVALID"]));
    await openReviewDialog();
    await confirmImport(mounted);

    expect(mocks.confirmImport).toHaveBeenCalledTimes(2);
    expect(mocks.notifyWarning).toHaveBeenCalledTimes(2);
  });
});
