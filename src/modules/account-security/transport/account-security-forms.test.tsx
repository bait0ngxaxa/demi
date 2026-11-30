import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mockedUseActionState = vi.hoisted(() => vi.fn());

vi.mock("react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("react")>();

  return { ...actual, useActionState: mockedUseActionState };
});
vi.mock("@/modules/account-security/transport/server-actions", () => ({
  changeAuthenticatedPasswordAction: vi.fn(),
  issuePatientAccountRecoveryAction: vi.fn(),
  checkPatientAccountRecoveryAction: vi.fn(),
  completePatientAccountRecoveryAction: vi.fn(),
  checkMediatedPasswordResetAction: vi.fn(),
  completeMediatedPasswordResetAction: vi.fn(),
}));
vi.mock("@/modules/patient-hospital-profile/transport/server-actions", () => ({
  updateOwnPatientHospitalProfileAction: vi.fn(),
}));

import { PasswordChangeForm } from "../../../../app/app/personal/password/password-change-form";
import { PatientAccountRecoveryPanel } from "../../../../app/app/patients/[relationshipId]/account-recovery-panel";
import { PatientHospitalProfileEditor } from "../../../../app/app/personal/profile/[relationshipId]/profile-editor";
import { PublicAccountRecoveryForm } from "../../../../app/recover/public-account-recovery-form";

const profile = {
  relationshipId: "11111111-1111-4111-8111-111111111111",
  hospitalName: "โรงพยาบาล ตัวอย่างชื่อยาวสำหรับตรวจการตัดบรรทัด",
  person: { givenName: "สมชาย", familyName: "ใจดี" },
  profile: {
    gender: "ชาย",
    phoneNumber: "0812345678",
    addressText: "99 ถนนสุขุมวิท",
    emergencyContactName: "สมหญิง",
    emergencyContactPhone: "0898765432",
    occupation: "เกษตรกร",
    educationLevel: "มัธยมศึกษา",
  },
  emergencyContactRelationship: null,
  source: "LEGACY_FALLBACK" as const,
  version: 0,
};

describe("account security form presentation", () => {
  beforeEach(() => {
    mockedUseActionState.mockReturnValue([{ status: "IDLE" }, vi.fn(), false]);
  });

  it("renders only the approved Hospital-local profile fields and a legacy notice", () => {
    const markup = renderToStaticMarkup(createElement(PatientHospitalProfileEditor, { profile }));

    for (const field of [
      "gender",
      "phoneNumber",
      "addressText",
      "emergencyContactName",
      "emergencyContactPhone",
      "occupation",
      "educationLevel",
    ]) {
      expect(markup).toContain(`name="${field}"`);
    }
    // COPY-DISTILL F8: only the legacy-fallback line remains.
    expect(markup).toContain("ข้อมูลนี้มาจากโปรไฟล์เดิม กดบันทึกเพื่อใช้กับโรงพยาบาลนี้");
    expect(markup).not.toContain("ไม่ได้ให้สิทธิ์ดูแล");
    expect(markup).toContain('name="expectedVersion"');
    expect(markup).not.toContain("nationalId");
    expect(markup).not.toContain("วันเกิด");
    expect(markup).not.toContain("HN-001");
  });

  it("renders password change inputs without a target User or provider identity field", () => {
    const markup = renderToStaticMarkup(createElement(PasswordChangeForm));

    expect(markup).toContain('name="currentPassword"');
    expect(markup).toContain('name="newPassword"');
    expect(markup).toContain('name="passwordConfirmation"');
    expect(markup).toContain('minLength="8"');
    expect(markup).toContain("รหัสผ่านอย่างน้อย 8 ตัวอักษร ใช้ตัวอักษร ตัวเลข หรือภาษาไทยก็ได้");
    expect(markup).not.toContain("authSubject");
    expect(markup).not.toContain("providerAlias");
    expect(markup).not.toContain("targetUserId");
  });

  it("shows an uncertain password change as a warning and does not offer a retry", () => {
    const message = "ยังยืนยันผลการเปลี่ยนรหัสผ่านไม่ได้ กรุณาอย่าทำรายการซ้ำ และติดต่อผู้ดูแลระบบเพื่อตรวจสอบสถานะบัญชี";
    mockedUseActionState.mockReturnValue([{ status: "OUTCOME_UNCERTAIN", message }, vi.fn(), false]);
    const markup = renderToStaticMarkup(createElement(PasswordChangeForm));
    mockedUseActionState.mockReturnValue([{ status: "ERROR", message: "ยังไม่ได้เปลี่ยนรหัสผ่าน" }, vi.fn(), false]);
    const failure = renderToStaticMarkup(createElement(PasswordChangeForm));
    const alertClass = (html: string): string | undefined => /<\w+\b[^>]*\bclass="([^"]*)"[^>]*\brole="alert"/u.exec(html)?.[1];

    expect(markup).toContain(message);
    // The uncertain outcome is announced in a different tone from a definite failure.
    expect(alertClass(markup)).toBeDefined();
    expect(alertClass(failure)).toBeDefined();
    expect(alertClass(markup)).not.toBe(alertClass(failure));
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*type="submit"|<button[^>]*type="submit"[^>]*disabled=""/);
  });

  it("keeps a definite password change failure retryable", () => {
    mockedUseActionState.mockReturnValue([{ status: "ERROR", message: "ยังไม่ได้เปลี่ยนรหัสผ่าน" }, vi.fn(), false]);
    const markup = renderToStaticMarkup(createElement(PasswordChangeForm));

    expect(markup).toContain('role="alert">ยังไม่ได้เปลี่ยนรหัสผ่าน<');
    expect(markup).not.toMatch(/<button[^>]*disabled=""/);
  });

  it("routes account support to the mediated reset entry point without issuer controls", () => {
    const markup = renderToStaticMarkup(
      createElement(PatientAccountRecoveryPanel, {
        relationshipId: profile.relationshipId,
      }),
    );

    expect(markup).toContain("ยืนยันตัวตน");
    expect(markup).not.toContain('name="nationalId"');
    expect(markup).not.toContain('name="nationalIdConfirmation"');
    expect(markup).not.toContain("<form");
    expect(markup).toContain("/app/users/patient/");
    expect(markup).not.toContain("อีเมล");
    expect(markup).not.toContain("SMS");
    expect(markup).not.toContain("LINE");
  });

  it("shows the hospital recovery instructions when no reset token is present", () => {
    const markup = renderToStaticMarkup(createElement(PublicAccountRecoveryForm, { lineRecoveryAvailable: false }));

    expect(markup).toContain("ติดต่อโรงพยาบาลที่ดูแลเพื่อขอความช่วยเหลือและยืนยันตัวตน");
    expect(markup).toContain("หากเป็นแอดมินโรงพยาบาลเพียงคนเดียวและไม่มีแอดมินคนอื่นช่วยได้");
    expect(markup).toContain("ผู้ดูแลระบบ DEMI อีกคนช่วยกู้คืนบัญชี");
    expect(markup).not.toContain("<form");
    expect(markup).not.toContain('name="newPassword"');
    expect(markup).not.toContain("providerAlias");
  });
});
