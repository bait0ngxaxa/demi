// @vitest-environment jsdom
// Feedback, confirmations and recovery of a Hospital file belong to that file only.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  HospitalBulkRegistrationActionState,
  HospitalBulkRegistrationPreviewRowState,
} from "@/modules/hospital-service-areas/transport/action-state";

import { clickButton, clickElement, findButton, installFormContractEnvironment, settleForm, submitForm } from "../../../../tests/support/form-contract";

type BulkAction = (previous: HospitalBulkRegistrationActionState, formData: FormData) => Promise<HospitalBulkRegistrationActionState>;

const mocks = vi.hoisted(() => ({
  check: vi.fn<BulkAction>(),
  register: vi.fn<BulkAction>(),
  refresh: vi.fn(),
  notify: { success: vi.fn(), warning: vi.fn(), error: vi.fn(), info: vi.fn() },
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }), unstable_rethrow: vi.fn() }));
vi.mock("@/components/ui/notify", () => ({ notify: mocks.notify }));
vi.mock("@/modules/hospital-service-areas/transport/server-actions", () => ({
  previewHospitalBulkRegistrationAction: mocks.check,
  applyHospitalBulkRegistrationAction: mocks.register,
}));

import { HospitalBulkRegistration } from "./hospital-bulk-registration";

const firstNonce = "11111111-1111-4111-8111-111111111111";
const secondNonce = "22222222-2222-4222-8222-222222222222";
const unknownHeading = "ยังยืนยันผลรายการนี้ไม่ได้";
const successText = "แห่งแล้ว ผู้รับผิดชอบสมัครใช้งาน";

const okRow = (name: string): HospitalBulkRegistrationPreviewRowState => ({ rowNumber: 2, name, status: "OK", similarTo: [] });
const similarRow = (name: string, match: string, rowNumber = 2): HospitalBulkRegistrationPreviewRowState => ({
  rowNumber, name, status: "SIMILAR_NAME", similarTo: [{ source: "EXISTING", name: match, hospitalCode: null, status: null }],
});
const previewOf = (
  csvText: string,
  rows: HospitalBulkRegistrationPreviewRowState[],
  options: { nonce?: string; message?: string } = {},
): HospitalBulkRegistrationActionState => ({
  status: "PREVIEW", csvText, submissionNonce: options.nonce ?? firstNonce, rows, message: options.message ?? null,
});
const appliedWith = (nonce: string, count: number, replayed = false): HospitalBulkRegistrationActionState => ({
  status: "APPLIED", submissionNonce: nonce, count, replayed, completedAt: 1,
});

const fileA = previewOf("name\nโรงพยาบาล ก\n", [okRow("โรงพยาบาล ก")]);
const fileB = previewOf("name\nโรงพยาบาล ข\n", [okRow("โรงพยาบาล ข")]);

let container: HTMLDivElement;
let root: Root;

beforeAll(() => installFormContractEnvironment());
beforeEach(() => {
  mocks.check.mockReset();
  mocks.register.mockReset();
  mocks.refresh.mockReset();
  for (const mock of Object.values(mocks.notify)) mock.mockReset();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function render(nonce = firstNonce): void {
  act(() => root.render(<HospitalBulkRegistration submissionNonce={nonce} />));
}
function fileInput(): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>("#bulk-hospital-file");
  if (!input) throw new Error("Missing the file input");
  return input;
}
/** jsdom cannot pick a file, so the change event stands for the choice and `required` is not what is tested. */
function chooseFile(): void {
  act(() => fileInput().dispatchEvent(new Event("change", { bubbles: true })));
}
async function checkFile(): Promise<void> {
  const input = fileInput();
  input.required = false;
  submitForm(input.form, input.form?.querySelector<HTMLButtonElement>('button[type="submit"]'));
  await settleForm();
}
async function chooseAndCheck(answer: HospitalBulkRegistrationActionState): Promise<void> {
  mocks.check.mockResolvedValueOnce(answer);
  chooseFile();
  await checkFile();
}
const registerForm = (): HTMLFormElement | null => container.querySelector<HTMLInputElement>('input[name="csvText"]')?.form ?? null;
async function register(): Promise<void> {
  const form = registerForm();
  submitForm(form, form?.querySelector<HTMLButtonElement>('button[type="submit"]'));
  await settleForm();
}
const confirmation = (): HTMLInputElement | null => container.querySelector<HTMLInputElement>('input[name="confirmRow"]');
const sent = (call: number): [string, FormDataEntryValue][] => [...(mocks.register.mock.calls[call]?.[1].entries() ?? [])];

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (reason: unknown) => void } {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject; });
  return { promise, resolve, reject };
}

describe("choosing another Hospital file", () => {
  it("removes the checked rows at once, and only the new file can be registered", async () => {
    render();
    await chooseAndCheck(fileA);
    expect(container.textContent).toContain("โรงพยาบาล ก");

    chooseFile();
    expect(registerForm()).toBeNull();
    expect(container.textContent).not.toContain("โรงพยาบาล ก");

    mocks.check.mockResolvedValueOnce(fileB);
    await checkFile();
    mocks.register.mockResolvedValue(appliedWith(firstNonce, 1));
    await register();
    expect(sent(0)).toEqual([["csvText", "name\nโรงพยาบาล ข\n"], ["submissionNonce", firstNonce]]);
  });

  it("does not show the refusal of the first file under the second", async () => {
    render();
    await chooseAndCheck(fileA);
    mocks.register.mockResolvedValueOnce({ status: "ERROR", message: "เพิ่มไฟล์แรกไม่ได้" });
    await register();
    expect(container.textContent).toContain("เพิ่มไฟล์แรกไม่ได้");

    await chooseAndCheck(fileB);
    expect(container.textContent).toContain("โรงพยาบาล ข");
    expect(container.textContent).not.toContain("เพิ่มไฟล์แรกไม่ได้");
  });

  it("clears the confirmations, also for the same names in another file with the same filename", async () => {
    const original = FormData.prototype.get;
    vi.spyOn(FormData.prototype, "get").mockImplementation(function get(this: FormData, name: string) {
      return name === "file" ? new File(["name\n"], "hospitals.csv") : original.call(this, name);
    });
    const row = similarRow("โรงพยาบาล ค", "โรงพยาบาล ง");
    render();
    await chooseAndCheck(previewOf("a", [row]));
    expect(container.textContent).toContain("hospitals.csv");
    clickElement(confirmation());

    await chooseAndCheck(previewOf("b", [row, okRow("โรงพยาบาล จ")]));
    expect(container.textContent).toContain("hospitals.csv");
    expect(container.textContent).toContain("เพิ่ม 2 แห่ง");
    expect(confirmation()?.checked).toBe(false);
  });

  it("hides the error of the previous file check", async () => {
    render();
    await chooseAndCheck({ status: "ERROR", message: "อ่านไฟล์ไม่ได้" });
    expect(container.textContent).toContain("อ่านไฟล์ไม่ได้");
    chooseFile();
    expect(container.textContent).not.toContain("อ่านไฟล์ไม่ได้");
  });
});

describe("a running request keeps the file it was sent with", () => {
  it("a file check blocks another check, another file and the registration", async () => {
    const answer = deferred<HospitalBulkRegistrationActionState>();
    render();
    await chooseAndCheck(fileA);
    mocks.check.mockReturnValueOnce(answer.promise);
    await checkFile();

    expect(fileInput().disabled).toBe(true);
    expect(findButton(container, "กำลังตรวจสอบ...").disabled).toBe(true);
    await checkFile();
    await register();
    expect(mocks.check).toHaveBeenCalledTimes(2);
    expect(mocks.register).not.toHaveBeenCalled();

    answer.resolve(fileB);
    await settleForm();
    expect(container.textContent).toContain("โรงพยาบาล ข");
    expect(fileInput().disabled).toBe(false);
  });

  it("a registration blocks the file, the check, the confirmations and a second registration", async () => {
    const answer = deferred<HospitalBulkRegistrationActionState>();
    render();
    await chooseAndCheck(previewOf("a", [similarRow("โรงพยาบาล ค", "โรงพยาบาล ง")]));
    clickElement(confirmation());
    mocks.register.mockReturnValueOnce(answer.promise);
    const form = registerForm();
    // Two submits in one event loop turn: the second comes before React renders the pending state.
    submitForm(form, form?.querySelector<HTMLButtonElement>('button[type="submit"]'));
    submitForm(form, form?.querySelector<HTMLButtonElement>('button[type="submit"]'));
    await settleForm();

    expect(mocks.register).toHaveBeenCalledOnce();
    expect(fileInput().disabled).toBe(true);
    expect(confirmation()?.matches(":disabled")).toBe(true);
    expect(confirmation()?.checked).toBe(true);
    await checkFile();
    expect(mocks.check).toHaveBeenCalledOnce();

    answer.resolve({ status: "ERROR", message: "เพิ่มไม่ได้" });
    await settleForm();
    expect(confirmation()?.matches(":disabled")).toBe(false);
    expect(confirmation()?.checked).toBe(true);
  });
});

describe("a registration with an unknown outcome", () => {
  async function loseAnswer(): Promise<void> {
    render();
    await chooseAndCheck(previewOf("a", [similarRow("โรงพยาบาล ค", "โรงพยาบาล ง")]));
    clickElement(confirmation());
    mocks.register.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await register();
    expect(container.textContent).toContain(unknownHeading);
  }

  it("keeps its file and blocks every other operation", async () => {
    await loseAnswer();
    expect(container.textContent).toContain("โรงพยาบาล ค");
    expect(fileInput().disabled).toBe(true);
    expect(findButton(container, "ตรวจสอบไฟล์").disabled).toBe(true);
    await checkFile();
    await register();
    expect(mocks.check).toHaveBeenCalledOnce();
    expect(mocks.register).toHaveBeenCalledOnce();
  });

  it("stays on the page when another action renders it with a new nonce, and resends the original request", async () => {
    await loseAnswer();
    render(secondNonce);
    expect(container.textContent).toContain(unknownHeading);
    expect(fileInput().disabled).toBe(true);

    mocks.register.mockResolvedValueOnce(appliedWith(firstNonce, 1, true));
    clickButton(container, "ตรวจสอบผลของรายการ");
    await settleForm();
    expect(sent(1)).toEqual(sent(0));
    expect(sent(1)).toEqual([["csvText", "a"], ["submissionNonce", firstNonce], ["confirmRow", "2"]]);
    expect(container.textContent).not.toContain(unknownHeading);
    expect(container.textContent).toContain("ไฟล์นี้ถูกนำเข้าไปแล้ว ระบบไม่ได้เพิ่มซ้ำ");
    expect(container.textContent).not.toContain(successText);
    expect(fileInput().disabled).toBe(false);
  });

  it("covers an UNAVAILABLE answer, which does not prove that nothing was saved", async () => {
    render();
    await chooseAndCheck(fileA);
    mocks.register.mockResolvedValueOnce({ status: "ERROR", code: "UNAVAILABLE", message: "ข้อความจากระบบ" });
    await register();
    expect(container.textContent).toContain(unknownHeading);
    expect(container.textContent).not.toContain("ข้อความจากระบบ");
    expect(fileInput().disabled).toBe(true);
  });

  it("stays unknown when the resend meets an ended session, and says so", async () => {
    await loseAnswer();
    mocks.register.mockResolvedValueOnce({ status: "ERROR", code: "FORBIDDEN", message: "หมดเวลาเข้าสู่ระบบ" });
    clickButton(container, "ตรวจสอบผลของรายการ");
    await settleForm();
    expect(container.textContent).toContain("หมดเวลาเข้าสู่ระบบ");
    expect(container.textContent).toContain(unknownHeading);
    expect(fileInput().disabled).toBe(true);

    mocks.register.mockResolvedValueOnce(appliedWith(firstNonce, 1, true));
    clickButton(container, "ตรวจสอบผลของรายการ");
    await settleForm();
    expect(sent(2)).toEqual(sent(0));
    expect(container.textContent).not.toContain(unknownHeading);
  });

  it("does not repeat an earlier refusal next to the unknown outcome", async () => {
    render();
    await chooseAndCheck(fileA);
    mocks.register.mockResolvedValueOnce({ status: "ERROR", message: "เพิ่มไม่ได้" });
    await register();
    mocks.register.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await register();
    expect(container.textContent).toContain(unknownHeading);
    expect(container.textContent).not.toContain("เพิ่มไม่ได้");
  });
});

describe("a rejected registration", () => {
  it("shows the re-evaluated rows, and needs a confirmation of the new match", async () => {
    render();
    await chooseAndCheck(fileA);
    mocks.register.mockResolvedValueOnce(previewOf("name\nโรงพยาบาล ก\n", [similarRow("โรงพยาบาล ก", "โรงพยาบาล กอ")], { message: "ยังไม่ได้ยืนยัน" }));
    await register();
    expect(container.textContent).toContain("มีในระบบ: โรงพยาบาล กอ");
    expect(container.textContent).toContain("ยังไม่ได้ยืนยัน");
    expect(confirmation()?.checked).toBe(false);

    clickElement(confirmation());
    mocks.register.mockResolvedValueOnce(appliedWith(firstNonce, 1));
    await register();
    expect(sent(1)).toContainEqual(["confirmRow", "2"]);
    expect(container.textContent).toContain(successText);
  });

  it("gives way to a later check of the same file", async () => {
    render();
    await chooseAndCheck(fileA);
    mocks.register.mockResolvedValueOnce(previewOf("name\nโรงพยาบาล ก\n", [similarRow("โรงพยาบาล ก", "โรงพยาบาล กอ")], { message: "ยังไม่ได้ยืนยัน" }));
    await register();

    await chooseAndCheck({ ...fileA });
    expect(container.textContent).not.toContain("ยังไม่ได้ยืนยัน");
    expect(container.textContent).not.toContain("โรงพยาบาล กอ");
    expect(container.textContent).toContain("พร้อมเพิ่ม");
  });
});

describe("a finished registration", () => {
  it("cannot be sent again, and the next file waits for the nonce of the refreshed page", async () => {
    render();
    await chooseAndCheck(fileA);
    mocks.register.mockResolvedValueOnce(appliedWith(firstNonce, 1));
    await register();

    expect(registerForm()).toBeNull();
    expect(container.textContent).toContain(`เพิ่มโรงพยาบาลแม่ข่าย 1 ${successText}`);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.notify.success).toHaveBeenCalledOnce();
    expect(container.querySelector('[role="status"], [role="alert"]')).toBeNull();
    expect(fileInput().disabled).toBe(true);
    await checkFile();
    expect(mocks.check).toHaveBeenCalledOnce();

    render(secondNonce);
    expect(container.textContent).toContain(successText);
    expect(fileInput().disabled).toBe(false);

    chooseFile();
    expect(container.textContent).not.toContain(successText);
    mocks.check.mockResolvedValueOnce({ ...fileB, submissionNonce: secondNonce } as HospitalBulkRegistrationActionState);
    await checkFile();
    expect(mocks.check.mock.calls[1]?.[1].get("submissionNonce")).toBe(secondNonce);
    mocks.register.mockResolvedValueOnce(appliedWith(secondNonce, 1));
    await register();
    expect(sent(1)).toEqual([["csvText", "name\nโรงพยาบาล ข\n"], ["submissionNonce", secondNonce]]);
    expect(mocks.notify.success).toHaveBeenCalledTimes(2);
  });

  it("offers a refresh when the saved Hospitals could not be loaded", async () => {
    render();
    await chooseAndCheck(fileA);
    mocks.register.mockResolvedValueOnce({ ...appliedWith(firstNonce, 1), refreshFailed: true } as HospitalBulkRegistrationActionState);
    await register();
    expect(container.textContent).toContain(successText);
    expect(container.textContent).toContain("ยังโหลดข้อมูลล่าสุดไม่ได้");
    expect(fileInput().disabled).toBe(true);
    clickButton(container, "โหลดข้อมูลล่าสุด");
    expect(mocks.refresh).toHaveBeenCalledTimes(2);

    render(secondNonce);
    expect(container.textContent).not.toContain("ยังโหลดข้อมูลล่าสุดไม่ได้");
    expect(fileInput().disabled).toBe(false);
  });

  it("does not describe a later file that could not be read", async () => {
    render();
    await chooseAndCheck(fileA);
    mocks.register.mockResolvedValueOnce(appliedWith(firstNonce, 1));
    await register();
    render(secondNonce);
    await chooseAndCheck({ status: "ERROR", message: "อ่านไฟล์ไม่ได้" });
    expect(container.textContent).toContain("อ่านไฟล์ไม่ได้");
    expect(container.textContent).not.toContain(successText);
  });
});

describe("the size of a Hospital file", () => {
  it("shows the limit and the recommended size before a file is chosen", () => {
    render();
    expect(container.textContent).toContain("รองรับสูงสุด 200 แห่งต่อไฟล์");
    expect(container.textContent).toContain("แนะนำให้นำเข้าครั้งละไม่เกิน 30 แห่ง");
  });

  it("does not refuse a valid file above the recommended size", async () => {
    render();
    const rows = Array.from({ length: 31 }, (_, index) => ({ ...okRow(`โรงพยาบาล ${index + 1}`), rowNumber: index + 2 }));
    await chooseAndCheck(previewOf("31 rows", rows));
    expect(findButton(container, "เพิ่ม 31 แห่ง").disabled).toBe(false);
    mocks.register.mockResolvedValueOnce(appliedWith(firstNonce, 31));
    await register();
    expect(container.textContent).toContain(`31 ${successText}`);
  });
});
