// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { LegalSettingsView } from "@/modules/legal/transport/legal-settings-context";

import { accountCreationLegalViewFixture, HEALTH_CONSENT_VERSION_ID } from "../../../../tests/support/legal-fixtures";

const mocks = vi.hoisted(() => ({ accept: vi.fn(), decide: vi.fn(), refresh: vi.fn() }));

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: mocks.refresh }), unstable_rethrow: vi.fn() }));
vi.mock("@/components/ui/notify", () => ({ notify: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock("@/modules/legal/transport/server-actions", () => ({
  acceptCurrentLegalTermsAction: mocks.accept,
  recordConsentDecisionAction: mocks.decide,
}));

import { LegalSettings } from "./legal-settings";

const fixture = accountCreationLegalViewFixture({ includeConsents: true });
const [health, marketing] = fixture.consents;

function view(overrides: Partial<LegalSettingsView> = {}): LegalSettingsView {
  return {
    terms: fixture.terms,
    privacy: fixture.privacy,
    acceptance: { termsVersionLabel: "placeholder-1", privacyVersionLabel: "placeholder-1", acceptedAt: "2026-11-03T03:00:00.000Z" },
    needsAcceptance: false,
    consentsOffered: true,
    canManageDocuments: false,
    consents: [
      { kind: "HEALTH_DATA_DISCLOSURE_CONSENT", current: health ?? null, state: "NONE", decidedVersion: null, newVersionAvailable: false, history: [] },
      { kind: "MARKETING_CONSENT", current: marketing ?? null, state: "NONE", decidedVersion: null, newVersionAvailable: false, history: [] },
    ],
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
});
beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(legal: LegalSettingsView): void {
  act(() => root.render(createElement(LegalSettings, { legal })));
}

function button(text: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((candidate) => candidate.textContent?.includes(text));
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}

describe("settings → เงื่อนไขและการใช้งาน", () => {
  it.each(["GIVEN", "WITHDRAWN"] as const)("allows only historical actions for disabled marketing (%s)", (state) => {
    render(view({ consents: [{
      kind: "MARKETING_CONSENT", current: marketing ?? null, decidedVersion: marketing ?? null, state,
      newVersionAvailable: false, withdrawalOnly: true,
      history: [{ id: "event", decision: state, decidedAt: "2026-11-01T03:00:00.000Z", versionLabel: "v1", channel: "WEB" }],
    }] }));
    expect(container.textContent).not.toContain("ให้ความยินยอมตามฉบับ");
    expect(container.querySelector('a[href="/legal/marketing-consent/v1"]')).not.toBeNull();
    expect(container.querySelector('a[href="/legal/marketing-consent"]')).toBeNull();
    expect(Array.from(container.querySelectorAll("button")).some((item) => item.textContent === "ถอนความยินยอม")).toBe(state === "GIVEN");
  });

  it("lists Terms and Privacy with version and effective date and shows the recorded acceptance", () => {
    render(view());
    expect(container.textContent).toContain("ข้อกำหนดและเงื่อนไขการใช้บริการ");
    expect(container.textContent).toContain("นโยบายการคุ้มครองข้อมูลส่วนบุคคล");
    expect(container.textContent).toContain("ฉบับ placeholder-1");
    expect(container.textContent).toContain("คุณยอมรับฉบับ placeholder-1");
    expect(container.textContent).not.toContain("ยอมรับเวอร์ชันใหม่");
    expect(container.querySelector('a[href="/app/admin/legal"]')).toBeNull();
  });

  it("offers ยอมรับเวอร์ชันใหม่ for a newer version and records it for the shown pair (LG-D7)", async () => {
    mocks.accept.mockResolvedValue({ status: "SUCCESS" });
    render(view({ needsAcceptance: true }));
    expect(container.textContent).toContain("มีข้อกำหนดหรือนโยบายฉบับใหม่");
    expect(container.textContent).toContain("การใช้งานไม่ถูกจำกัด");
    await act(async () => button("ยอมรับเวอร์ชันใหม่").click());
    expect(mocks.accept).toHaveBeenCalledWith({ termsVersionId: fixture.terms.id, privacyVersionId: fixture.privacy.id });
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it("shows health disclosure guidance and a readable link before a decision", () => {
    render(view());
    expect(container.textContent).toContain("ก่อนตัดสินใจ โปรดอ่านเอกสารฉบับเต็มเพื่อดูว่าจะเปิดเผยข้อมูลสุขภาพอะไรบ้าง เพื่ออะไร และให้ใคร การให้ความยินยอมเป็นไปโดยสมัครใจ ท่านถอนได้ในการตั้งค่า");
    expect(container.querySelector('a[href="/legal/health-data-consent"]')?.textContent).toBe("อ่านฉบับเต็ม");
    expect(button("ให้ความยินยอมตามฉบับ").disabled).toBe(false);
    expect(mocks.decide).not.toHaveBeenCalled();
  });

  it("withdraws a health grant directly on one click", async () => {
    mocks.decide.mockResolvedValueOnce({ status: "SUCCESS" });
    render(view({ consents: [{
      kind: "HEALTH_DATA_DISCLOSURE_CONSENT", current: health ?? null, state: "GIVEN",
      decidedVersion: health ?? null, newVersionAvailable: false, history: [],
    }] }));
    await act(async () => button("ถอนความยินยอม").click());
    expect(mocks.decide).toHaveBeenCalledTimes(1);
    expect(mocks.decide).toHaveBeenCalledWith(expect.objectContaining({
      kind: "HEALTH_DATA_DISCLOSURE_CONSENT", documentVersionId: HEALTH_CONSENT_VERSION_ID, decision: "WITHDRAWN",
    }));
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it.each([
    ["a lost request", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["an UNAVAILABLE answer", () => Promise.resolve({ status: "ERROR", code: "UNAVAILABLE", message: "ลองใหม่" })],
  ])("terms: %s is an unknown outcome, and the same versions can be sent again", async (_name, answer) => {
    mocks.accept.mockImplementationOnce(answer).mockResolvedValueOnce({ status: "SUCCESS" });
    render(view({ needsAcceptance: true }));
    await act(async () => button("ยอมรับเวอร์ชันใหม่").click());
    expect(container.textContent).toContain("ยังยืนยันผลรายการนี้ไม่ได้");
    expect(container.textContent).not.toContain("Failed to fetch");
    expect(mocks.refresh).not.toHaveBeenCalled();

    await act(async () => button("ตรวจสอบผลของรายการ").click());
    expect(mocks.accept.mock.calls[1]).toEqual(mocks.accept.mock.calls[0]);
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it.each([
    ["a lost request", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["an UNAVAILABLE answer", () => Promise.resolve({ status: "ERROR", code: "UNAVAILABLE", message: "ลองใหม่" })],
  ])("gives a consent with a nonce for the current version; after %s the same decision is sent again", async (_name, answer) => {
    mocks.decide.mockImplementationOnce(answer).mockResolvedValueOnce({ status: "SUCCESS" });
    render(view());
    await act(async () => button("ให้ความยินยอมตามฉบับ").click());
    expect(container.textContent).toContain("ยังยืนยันผลรายการนี้ไม่ได้");
    expect(button("ให้ความยินยอมตามฉบับ").disabled).toBe(true);
    await act(async () => button("ตรวจสอบผลของรายการ").click());
    const [first, second] = mocks.decide.mock.calls.map(([input]) => input as { submissionNonce: string; kind: string; decision: string; documentVersionId: string });
    expect(first).toMatchObject({ kind: "HEALTH_DATA_DISCLOSURE_CONSENT", decision: "GIVEN", documentVersionId: HEALTH_CONSENT_VERSION_ID });
    expect(second?.submissionNonce).toBe(first?.submissionNonce);
  });

  it("shows given state, new-version flag, withdraw action and history", () => {
    render(view({
      consents: [
        {
          kind: "HEALTH_DATA_DISCLOSURE_CONSENT",
          current: health ?? null,
          state: "GIVEN",
          decidedVersion: { ...fixture.terms, id: "old", kind: "HEALTH_DATA_DISCLOSURE_CONSENT", versionLabel: "v0" },
          newVersionAvailable: true,
          history: [{ id: "e1", decision: "GIVEN", decidedAt: "2026-11-01T03:00:00.000Z", versionLabel: "v0", channel: "LIFF" }],
        },
        { kind: "MARKETING_CONSENT", current: marketing ?? null, state: "WITHDRAWN", decidedVersion: null, newVersionAvailable: false, history: [] },
      ],
    }));
    expect(container.textContent).toContain("ให้ความยินยอมแล้ว");
    expect(container.textContent).toContain("มีเวอร์ชันใหม่");
    expect(container.textContent).toContain("ให้ไว้ตามฉบับ v0");
    expect(container.textContent).toContain("ถอนความยินยอมแล้ว");
    expect(container.textContent).toContain("ประวัติ (1)");
    expect(container.textContent).toContain("LINE");
    expect(button("ถอนความยินยอม")).toBeTruthy();
  });

  it("shows Terms/Privacy only to an account without a PATIENT role (LG-D6) and the ADMIN management link", () => {
    render(view({ consentsOffered: false, canManageDocuments: true }));
    expect(container.textContent).not.toContain("ความยินยอมแต่ละรายการ");
    expect(container.textContent).not.toContain("ให้ความยินยอมตามฉบับ");
    expect(container.querySelector('a[href="/app/admin/legal"]')).not.toBeNull();
  });

  it("keeps a 380 px layout: wrapping rows and actions, no fixed widths", () => {
    render(view({ needsAcceptance: true }));
    expect(container.innerHTML).toContain("flex flex-wrap");
    expect(container.innerHTML).toContain("min-w-0");
    expect(container.innerHTML).not.toMatch(/\bw-\[(?:[4-9]\d\d|\d{4,})px\]/u);
  });
});
