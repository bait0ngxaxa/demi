import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ entry: vi.fn() }));
vi.mock("next/server", () => ({ connection: async () => undefined }));
vi.mock("@/modules/legal/transport/legal-page-context", async () => ({
  getAccountCreationLegalView: async () => (await import("../../tests/support/legal-fixtures")).accountCreationLegalViewFixture(),
}));
vi.mock("@/modules/line/services/line-deep-link-builder", () => ({ getPublicLineAccountEntryUrl: mocks.entry }));
vi.mock("./patient/patient-activation-form", () => ({ PatientActivationForm: ({ lineAccountUrl }: { lineAccountUrl: string | null }) => <div data-entry={lineAccountUrl} /> }));
vi.mock("./workforce/workforce-activation-form", () => ({ WorkforceActivationForm: ({ lineAccountUrl }: { lineAccountUrl: string | null }) => <div data-entry={lineAccountUrl} /> }));

import PatientPage from "./patient/page";
import WorkforcePage from "./workforce/page";
import { ActivationSuccess } from "@/components/activation/activation-onboarding";

describe("server-configured activation entry", () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([PatientPage, WorkforcePage])("passes only the configured public destination to the activation form", async (page) => {
    mocks.entry.mockReturnValue("https://liff.line.me/1234567890-Test");
    const markup = renderToStaticMarkup(await page());
    expect(markup).toContain('data-entry="https://liff.line.me/1234567890-Test"');
    expect(mocks.entry).toHaveBeenCalledOnce();
    expect(markup).not.toContain('href="https://liff.line.me/');
  });

  it.each([PatientPage, WorkforcePage])("still renders the form when LINE is not configured", async (page) => {
    mocks.entry.mockReturnValue(null);
    expect(renderToStaticMarkup(await page())).not.toContain("data-entry");
  });

  it("says that one more sign-in follows when the LINE button is shown", () => {
    const markup = renderToStaticMarkup(<ActivationSuccess statusRef={null} lineAccountUrl="https://liff.line.me/1234567890-Test" />);
    expect(markup).toContain("กด “เชื่อมบัญชี LINE” แล้วเข้าสู่ระบบด้วยเลขบัตรประชาชนและรหัสผ่านที่เพิ่งตั้งอีกหนึ่งครั้ง หรือเข้าสู่ระบบผ่านเว็บไซต์");
    expect(markup).toContain('href="https://liff.line.me/1234567890-Test"');
  });

  it("offers actionable web access instead of an empty LINE button when configuration is missing", () => {
    const markup = renderToStaticMarkup(<ActivationSuccess statusRef={null} lineAccountUrl={null} />);
    expect(markup).toContain("ขณะนี้ยังเชื่อมบัญชี LINE ไม่ได้");
    expect(markup).toContain('href="/login"');
    expect(markup).toContain("เข้าสู่ระบบ");
    expect(markup).not.toContain("เชื่อมบัญชี LINE</a>");
  });
});
