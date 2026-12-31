"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { LinkCheckFailed } from "@/components/public-form/link-check-failed";
import { PublicFormShell, PublicFormStatus, PublicFormTitle, publicFormLinkClassName } from "@/components/public-form/public-form-shell";
import { Button, buttonClassName } from "@/components/ui/button";
import { Input, inputClassName } from "@/components/ui/input";
import { ListRow, ListSection } from "@/components/ui/list-row";
import { submitPreservingInput, useMutationActionState } from "@/components/ui/mutation-action-state";
import {
  initialAccountRecoveryCompletionActionState,
  type AccountRecoveryCompletionActionState,
} from "@/modules/account-security/transport/action-state";
import {
  checkMediatedPasswordResetAction,
  completeMediatedPasswordResetAction,
} from "@/modules/account-security/transport/server-actions";
import { PasswordInput } from "@/components/ui/password-input";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/modules/auth/domain/password-policy";
import { PASSWORD_POLICY_HINT } from "@/modules/auth/domain/password-policy-copy";

/** Other pages link to `/recover#recover-hospital`; every other fragment of this page is a one-time reset token. */
const HOSPITAL_SECTION_ID = "recover-hospital";

type Availability = "READY" | "INVALID" | "UNAVAILABLE";
type ConfirmationKind = "THAI_NATIONAL_ID" | "PLATFORM_ADMIN_IDENTIFIER";

function recoveryShell(content: ReactNode): React.JSX.Element {
  return <PublicFormShell artwork="account-linking" title="กู้คืนรหัสผ่าน">{content}</PublicFormShell>;
}

export function PublicAccountRecoveryForm({ lineRecoveryAvailable }: { lineRecoveryAvailable: boolean }): React.JSX.Element {
  const [token, setToken] = useState<string | null>(null);
  const [availability, setAvailability] = useState<{
    token: string;
    status: Availability;
    confirmationKind?: ConfirmationKind;
    expiresAt?: string;
    mode?: "IN_PERSON" | "ONLINE";
  } | null>(null);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const [completion, formAction, pending, unknownOutcome] = useMutationActionState<AccountRecoveryCompletionActionState, FormData>(
    completeMediatedPasswordResetAction,
    initialAccountRecoveryCompletionActionState,
  );

  useEffect(() => {
    const hash = window.location.hash;
    if (!hash) return;
    const rawToken = hash.slice(1);
    if (rawToken === HOSPITAL_SECTION_ID) {
      document.getElementById(HOSPITAL_SECTION_ID)?.scrollIntoView();
      return;
    }
    window.history.replaceState(null, document.title, `${window.location.pathname}${window.location.search}`);
    void Promise.resolve().then(() => {
      try {
        setToken(decodeURIComponent(rawToken) || null);
      } catch {
        setToken(null);
      }
    });
  }, []);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    void checkMediatedPasswordResetAction(token).then((result) => {
      if (cancelled) return;
      setAvailability(result.status === "READY"
        ? { token, status: "READY", confirmationKind: result.confirmationKind, expiresAt: result.expiresAt, mode: result.mode }
        : { token, status: result.status });
    }, () => {
      if (!cancelled) setAvailability({ token, status: "UNAVAILABLE" });
    });
    return () => { cancelled = true; };
  }, [checkAttempt, token]);

  useEffect(() => {
    if (completion.status === "ERROR" && completion.fieldErrors) {
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [completion]);

  const currentAvailability = token && availability?.token === token ? availability.status : "CHECKING";
  const currentReset = token && availability?.token === token && availability.status === "READY" ? availability : null;
  const isPlatformAdminReset = currentReset?.confirmationKind === "PLATFORM_ADMIN_IDENTIFIER";
  const fieldErrors = completion.status === "ERROR" ? completion.fieldErrors : undefined;
  const passwordError = fieldErrors?.newPassword;

  if (!token) {
    return recoveryShell(
      <>
        <PublicFormTitle>เลือกวิธีกู้คืน</PublicFormTitle>
        {lineRecoveryAvailable ? (
          <ListSection className="mt-6">
            <ListRow href="/recover/line" meta="สำหรับบัญชีที่เชื่อม LINE แล้ว" title="รับลิงก์ทาง LINE" />
          </ListSection>
        ) : (
          <section aria-labelledby="recover-line-heading" className="mt-6">
            <h2 className="text-lg font-semibold text-text" id="recover-line-heading">รับลิงก์ทาง LINE</h2>
            <p className="mt-1 text-sm leading-6 text-text-muted" role="status">ช่องทางนี้ยังไม่พร้อม กรุณาติดต่อโรงพยาบาล</p>
            <Link className={`${publicFormLinkClassName} text-sm`} href={`#${HOSPITAL_SECTION_ID}`}>ดูวิธีติดต่อโรงพยาบาล</Link>
          </section>
        )}
        <section aria-labelledby="recover-hospital-heading" className="mt-6 border-t border-border pt-6" id={HOSPITAL_SECTION_ID}>
          <h2 className="text-lg font-semibold text-text" id="recover-hospital-heading">ติดต่อโรงพยาบาล</h2>
          <p className="mt-1 break-words text-sm leading-6 text-text-muted">แจ้งโรงพยาบาลที่ดูแลเพื่อยืนยันตัวตนและตั้งรหัสผ่านใหม่</p>
        </section>
        <section aria-labelledby="recover-demi-heading" className="mt-6 border-t border-border pt-6">
          <h2 className="text-lg font-semibold text-text" id="recover-demi-heading">ติดต่อผู้ดูแลระบบ DEMI</h2>
          <p className="mt-1 break-words text-sm leading-6 text-text-muted">สำหรับแอดมินโรงพยาบาลที่ไม่มีแอดมินคนอื่น</p>
          <p className="mt-2 break-words text-sm leading-6 text-text-muted">ผู้ดูแลระบบ DEMI ให้ผู้ดูแลระบบ DEMI อีกคนช่วยกู้คืน หากทำไม่ได้ ให้ติดต่อผู้ปฏิบัติงานระบบ</p>
        </section>
        <Link className={buttonClassName({ variant: "secondary", className: "mt-8 w-full" })} href="/login">ไปหน้าเข้าสู่ระบบ</Link>
      </>,
    );
  }

  if (currentAvailability === "CHECKING") {
    return recoveryShell(<div role="status"><PublicFormTitle>กำลังตรวจสอบลิงก์…</PublicFormTitle></div>);
  }

  if (unknownOutcome || completion.status === "UNCONFIRMED") {
    return recoveryShell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="recover-unconfirmed" role="alert" title="ยังยืนยันผลการเปลี่ยนรหัสผ่านไม่ได้" tone="warning">
          <p>ลองเข้าสู่ระบบด้วยรหัสผ่านใหม่ หากเข้าไม่ได้ กรุณาติดต่อโรงพยาบาล</p>
        </PublicFormStatus>
        <Link className={buttonClassName({ className: "w-full" })} href="/login">ไปหน้าเข้าสู่ระบบ</Link>
      </div>,
    );
  }

  if (currentAvailability === "UNAVAILABLE") {
    return recoveryShell(
      <LinkCheckFailed
        idPrefix="recover-link-unchecked"
        onRetry={() => {
          setAvailability(null);
          setCheckAttempt((attempt) => attempt + 1);
        }}
      />,
    );
  }

  if (currentAvailability === "INVALID") {
    return recoveryShell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="recover-link-error" title="ลิงก์นี้ใช้ไม่ได้แล้ว" tone="warning">
          <p>ลิงก์อาจหมดอายุ ถูกยกเลิก หรือใช้ยืนยันตัวตนครบจำนวนครั้งแล้ว กรุณาติดต่อโรงพยาบาลที่ดูแลคุณเพื่อขอเริ่มขั้นตอนใหม่</p>
        </PublicFormStatus>
        <Link className={buttonClassName({ variant: "secondary", className: "w-full" })} href="/login">ไปหน้าเข้าสู่ระบบ</Link>
      </div>,
    );
  }

  if (completion.status === "COMPLETED") {
    return recoveryShell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="recover-completed" title="เปลี่ยนรหัสผ่านแล้ว" tone="success">
          <p>เข้าสู่ระบบด้วย{isPlatformAdminReset ? "รหัสเข้าสู่ระบบของผู้ดูแลระบบ DEMI" : "เลขบัตรประชาชน"}และรหัสผ่านใหม่</p>
        </PublicFormStatus>
        <Link className={buttonClassName({ className: "w-full" })} href="/login">ไปหน้าเข้าสู่ระบบ</Link>
      </div>,
    );
  }

  return recoveryShell(
    <>
      <PublicFormTitle>ตั้งรหัสผ่านใหม่</PublicFormTitle>
      <p className="mt-3 text-sm leading-6 text-text-muted">
        {isPlatformAdminReset
          ? "ผู้ดูแลระบบ DEMI อีกคนได้ตรวจสอบตัวตนของคุณและส่งลิงก์นี้ให้โดยตรง รหัสด้านล่างใช้ยืนยันว่าลิงก์ตรงกับบัญชีที่เลือก ไม่ใช้แทนการตรวจสอบตัวตน ลิงก์ใช้ได้ครั้งเดียว"
          : "กรอกเลขบัตรประชาชนของเจ้าของบัญชีเพื่อยืนยันตัวตน ลิงก์ใช้ได้ครั้งเดียว"}
      </p>
      {currentReset?.expiresAt ? (
        <p className="mt-2 text-sm text-text-muted" role="status">
          {currentReset.mode === "IN_PERSON" ? "ลิงก์สำหรับส่งต่อหน้าใช้ได้ 15 นาที" : "ลิงก์ออนไลน์ใช้ได้ 24 ชั่วโมง"} หมดอายุ {new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(new Date(currentReset.expiresAt))}
        </p>
      ) : null}
      <form action={formAction} className="mt-6 space-y-5" onSubmit={submitPreservingInput(formAction)} ref={formRef}>
        <input name="token" type="hidden" value={token} />
        {isPlatformAdminReset ? (
          <label className="grid gap-2 text-sm font-semibold text-text">
            รหัสเข้าสู่ระบบของผู้ดูแลระบบ DEMI ที่ลงทะเบียนไว้
            <Input
              aria-describedby={fieldErrors?.platformAdminIdentifier ? "recover-identity-error" : undefined}
              aria-invalid={fieldErrors?.platformAdminIdentifier ? true : undefined}
              autoComplete="username"
              maxLength={32}
              name="platformAdminIdentifier"
              required
            />
            {fieldErrors?.platformAdminIdentifier ? <span className="text-sm font-normal text-danger" id="recover-identity-error">{fieldErrors.platformAdminIdentifier}</span> : null}
          </label>
        ) : (
          <label className="grid gap-2 text-sm font-semibold text-text">
            เลขบัตรประชาชนของเจ้าของบัญชี
            <Input
              aria-describedby={fieldErrors?.nationalId ? "recover-identity-error" : undefined}
              aria-invalid={fieldErrors?.nationalId ? true : undefined}
              autoComplete="off"
              inputMode="numeric"
              maxLength={13}
              minLength={13}
              name="nationalId"
              pattern="[0-9]{13}"
              required
            />
            {fieldErrors?.nationalId ? <span className="text-sm font-normal text-danger" id="recover-identity-error">{fieldErrors.nationalId}</span> : null}
          </label>
        )}
        <label className="grid gap-2 text-sm font-semibold text-text">
          รหัสผ่านใหม่
          <PasswordInput
            aria-describedby={passwordError ? "recover-new-password-error" : "recover-new-password-hint"}
            aria-invalid={passwordError ? true : undefined}
            autoComplete="new-password"
            className={inputClassName}
            maxLength={PASSWORD_MAX_LENGTH}
            minLength={PASSWORD_MIN_LENGTH}
            name="newPassword"
            required
          />
          {passwordError
            ? <span className="text-sm font-normal text-danger" id="recover-new-password-error">{passwordError}</span>
            : <span className="text-sm font-normal text-text-muted" id="recover-new-password-hint">{PASSWORD_POLICY_HINT}</span>}
        </label>
        <label className="grid gap-2 text-sm font-semibold text-text">
          ยืนยันรหัสผ่านใหม่
          <PasswordInput
            aria-describedby={fieldErrors?.passwordConfirmation ? "recover-password-confirmation-error" : undefined}
            aria-invalid={fieldErrors?.passwordConfirmation ? true : undefined}
            autoComplete="new-password"
            className={inputClassName}
            maxLength={PASSWORD_MAX_LENGTH}
            minLength={PASSWORD_MIN_LENGTH}
            name="passwordConfirmation"
            required
          />
          {fieldErrors?.passwordConfirmation ? <span className="text-sm font-normal text-danger" id="recover-password-confirmation-error">{fieldErrors.passwordConfirmation}</span> : null}
        </label>
        {completion.status === "ERROR" ? <p className="text-sm text-danger" role="alert">{completion.message}</p> : null}
        <Button className="w-full" loading={pending} type="submit">
          {pending ? "กำลังเปลี่ยนรหัสผ่าน…" : "ยืนยันและตั้งรหัสผ่าน"}
        </Button>
      </form>
    </>,
  );
}
