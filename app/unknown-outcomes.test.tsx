// @vitest-environment jsdom
// V7: a lost request or an `UNAVAILABLE` answer of a mutation proves nothing, so the page keeps its data, locks the
// action and offers a reload. A lookup is safe to repeat, so it becomes an ordinary retryable error.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { clickButton, clickElement, findButton, installFormContractEnvironment, setFieldValue, settleForm, submitForm } from "../tests/support/form-contract";

const mocks = vi.hoisted(() => ({
  createDraft: vi.fn(), updateDraft: vi.fn(), publish: vi.fn(), lookup: vi.fn(),
  previewReopen: vi.fn(), reopen: vi.fn(), setting: vi.fn(), previewFile: vi.fn(),
  router: { push: vi.fn(), refresh: vi.fn() },
}));

vi.mock("next/navigation", () => ({ useRouter: () => mocks.router, unstable_rethrow: vi.fn() }));
vi.mock("@/components/ui/notify", () => ({ notify: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/modules/legal/transport/server-actions", () => ({
  createLegalDraftAction: mocks.createDraft,
  updateLegalDraftAction: mocks.updateDraft,
  publishLegalVersionAction: mocks.publish,
  lookupUserLegalHistoryAction: mocks.lookup,
}));
vi.mock("@/modules/patient-hospital-relationship/transport/reopen-actions", () => ({
  previewPatientCareReopenAction: mocks.previewReopen,
  reopenPatientCareAction: mocks.reopen,
}));
vi.mock("@/modules/hospital-settings/transport/server-actions", () => ({ setHospitalSelfRegistrationEnabledAction: mocks.setting }));
vi.mock("@/modules/hospital-service-areas/transport/server-actions", () => ({
  applyHospitalBulkRegistrationAction: vi.fn(),
  previewHospitalBulkRegistrationAction: mocks.previewFile,
}));

import { PatientCareReopenSection } from "./app/admin/hospitals/[hospitalId]/patient-care-reopen-section";
import { HospitalBulkRegistration } from "./app/admin/hospitals/hospital-bulk-registration";
import { LegalDraftCreateForm, LegalDraftEditor, UserLegalHistoryLookup } from "./app/admin/legal/legal-admin-forms";
import { HospitalSelfRegistrationSettings } from "./app/settings/hospital-self-registration-settings";

const id = "11111111-1111-4111-8111-111111111111";
const unknown = "ยังยืนยันผลรายการนี้ไม่ได้";
const connectionFailure = "เชื่อมต่อระบบไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง";
const unproven: readonly [string, () => Promise<unknown>][] = [
  ["a lost request", () => Promise.reject(new TypeError("Failed to fetch"))],
  ["an UNAVAILABLE answer", () => Promise.resolve({ status: "ERROR", code: "UNAVAILABLE", message: "ลองใหม่" })],
];

let container: HTMLDivElement;
let root: Root;

beforeAll(() => installFormContractEnvironment());
beforeEach(() => {
  for (const mock of Object.values(mocks)) if (typeof mock === "function") mock.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render(node: ReactNode): Promise<void> {
  act(() => root.render(node));
  await settleForm();
}
async function submit(form: HTMLFormElement | null): Promise<void> {
  submitForm(form, form?.querySelector<HTMLButtonElement>('button[type="submit"]'));
  await settleForm();
}
function field<T extends HTMLElement = HTMLElement>(selector: string): T {
  const found = container.querySelector<T>(selector);
  if (!found) throw new Error(`Missing ${selector}`);
  return found;
}
function expectUnknown(button: HTMLButtonElement): void {
  expect(container.textContent).toContain(unknown);
  expect(container.textContent).not.toContain("ลองใหม่อีก");
  expect(container.textContent).not.toContain("Failed to fetch");
  expect(button.disabled).toBe(true);
}

const draft = {
  id, kind: "TERMS" as const, versionLabel: "2026-11", title: "ข้อกำหนด", body: "เดิม", isPlaceholder: false,
  status: "DRAFT" as const, publishedAt: null, updatedAt: "2026-11-03T05:00:00.000Z", isCurrent: false,
};

describe.each(unproven)("a mutation with %s", (_name, answer) => {
  it("legal draft create: unknown, and the text can still be copied", async () => {
    mocks.createDraft.mockImplementation(answer);
    await render(<LegalDraftCreateForm />);
    setFieldValue(field("#legal-version-label"), "2026-12");
    setFieldValue(field("#legal-title"), "ข้อกำหนด");
    setFieldValue(field("#legal-body"), "# ข้อ 1");
    await submit(field<HTMLFormElement>("form"));
    expectUnknown(findButton(container, "สร้างร่าง"));
    expect(field<HTMLTextAreaElement>("#legal-body").value).toBe("# ข้อ 1");
    expect(mocks.router.push).not.toHaveBeenCalled();
  });

  it("legal draft edit: unknown", async () => {
    mocks.updateDraft.mockImplementation(answer);
    await render(<LegalDraftEditor version={draft} />);
    setFieldValue(field("#legal-body"), "แก้ไขแล้ว");
    await submit(field<HTMLFormElement>("form"));
    expectUnknown(findButton(container, "บันทึกร่าง"));
    expect(field<HTMLTextAreaElement>("#legal-body").value).toBe("แก้ไขแล้ว");
  });

  it("legal publication: unknown, and the dialog closes", async () => {
    mocks.publish.mockImplementation(answer);
    await render(<LegalDraftEditor version={draft} />);
    clickButton(container, "ประกาศใช้ฉบับนี้");
    clickButton(field("dialog[open]"), "ประกาศใช้");
    await settleForm();
    expect(container.querySelector("dialog[open]")).toBeNull();
    expectUnknown(findButton(container, "ประกาศใช้ฉบับนี้"));
  });

  it("care reopen: unknown, and it cannot be sent again", async () => {
    mocks.previewReopen.mockResolvedValue({ status: "FOUND", maskedName: "ส***", endedAt: "2026-11-01T03:00:00.000Z" });
    mocks.reopen.mockImplementation(answer);
    await render(<PatientCareReopenSection hospitalId={id} />);
    setFieldValue(field('input[name="nationalId"]'), "1101700203450");
    setFieldValue(field('textarea[name="reopenReason"]'), "สิ้นสุดผิดราย");
    await submit(field<HTMLFormElement>("form"));
    clickButton(container, "ตรวจสอบก่อนเปิดการดูแล");
    await settleForm();
    const confirm = findButton(container, "ยืนยันเปิดการดูแลอีกครั้ง");
    await submit(confirm.form);
    expectUnknown(findButton(container, "ยืนยันเปิดการดูแลอีกครั้ง"));
  });

  it("self-registration setting: unknown, and the shown status does not change", async () => {
    mocks.setting.mockImplementation(answer);
    await render(<HospitalSelfRegistrationSettings hospitals={[{ hospitalId: id, hospitalName: "โรงพยาบาล ก", enabled: true }]} />);
    await submit(field<HTMLFormElement>("form"));
    expectUnknown(findButton(container, "ปิดการลงทะเบียนเอง"));
    expect(container.textContent).toContain("เปิดอยู่");
  });
});

describe("a lookup with a lost request can be sent again", () => {
  const lost = (): Promise<never> => Promise.reject(new TypeError("Failed to fetch"));

  it("legal history: keeps the number", async () => {
    mocks.lookup.mockImplementation(lost);
    await render(<UserLegalHistoryLookup />);
    setFieldValue(field("#legal-history-national-id"), "1101700203450");
    await submit(field<HTMLFormElement>("form"));
    expect(container.textContent).toContain(connectionFailure);
    expect(field<HTMLInputElement>("#legal-history-national-id").value).toBe("1101700203450");
    expect(findButton(container, "ค้นหา").disabled).toBe(false);
  });

  it("care reopen lookup", async () => {
    mocks.previewReopen.mockImplementation(lost);
    await render(<PatientCareReopenSection hospitalId={id} />);
    setFieldValue(field('input[name="nationalId"]'), "1101700203450");
    setFieldValue(field('textarea[name="reopenReason"]'), "สิ้นสุดผิดราย");
    await submit(field<HTMLFormElement>("form"));
    expect(container.textContent).toContain(connectionFailure);
    expect(field<HTMLInputElement>('input[name="nationalId"]').value).toBe("1101700203450");
  });

  it("Hospital file check", async () => {
    mocks.previewFile.mockImplementation(lost);
    await render(<HospitalBulkRegistration submissionNonce={id} />);
    field<HTMLInputElement>("#bulk-hospital-file").required = false;
    await submit(field<HTMLFormElement>("form"));
    expect(container.textContent).toContain(connectionFailure);
    expect(findButton(container, "ตรวจสอบไฟล์").disabled).toBe(false);
  });

  it("a new file or a new match starts unconfirmed; the same rows keep their confirmation", async () => {
    const row = (name: string, similar: string) => ({ rowNumber: 2, name, status: "SIMILAR_NAME", similarTo: [{ source: "EXISTING", name: similar }] });
    const answerWith = (rows: unknown[], csvText: string) => ({ status: "PREVIEW", rows, csvText, submissionNonce: id, message: null });
    mocks.previewFile.mockResolvedValueOnce(answerWith([row("โรงพยาบาล ข", "โรงพยาบาล ค")], "a"));
    mocks.previewFile.mockResolvedValueOnce(answerWith([row("โรงพยาบาล ข", "โรงพยาบาล ค")], "a"));
    mocks.previewFile.mockResolvedValueOnce(answerWith([row("โรงพยาบาล ง", "โรงพยาบาล จ")], "b"));
    await render(<HospitalBulkRegistration submissionNonce={id} />);
    const check = async (): Promise<void> => {
      field<HTMLInputElement>("#bulk-hospital-file").required = false;
      await submit(field<HTMLInputElement>("#bulk-hospital-file").form);
    };
    const confirmation = (): HTMLInputElement => field<HTMLInputElement>('input[name="confirmRow"]');
    await check();
    clickElement(confirmation());
    await check();
    expect(confirmation().checked).toBe(true);
    await check();
    expect(confirmation().checked).toBe(false);
  });
});
