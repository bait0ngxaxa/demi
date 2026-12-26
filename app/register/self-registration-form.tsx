"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { z } from "zod";

import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { Input, inputClassName } from "@/components/ui/input";
import {
  PublicFormShell, PublicFormStatus, PublicFormTitle, publicFormLabelClassName, publicFormLinkClassName, type PublicFormStep,
} from "@/components/public-form/public-form-shell";
import { thaiNationalIdFormatSchema } from "@/modules/identity/schemas/identity-schemas";
import { PasswordInput } from "@/components/ui/password-input";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, passwordLengthIssue } from "@/modules/auth/domain/password-policy";
import { PASSWORD_POLICY_HINT, passwordPolicyMessage } from "@/modules/auth/domain/password-policy-copy";
import { LegalAcceptanceFields } from "@/components/legal/legal-acceptance-fields";
import { LEGAL_ACCEPTANCE_REQUIRED_MESSAGE, LEGAL_VERSION_CHANGED_MESSAGE } from "@/modules/legal/domain/legal-documents";
import { LEGAL_FORM_FIELDS } from "@/modules/legal/domain/legal-form-fields";
import type { AccountCreationLegalView } from "@/modules/legal/domain/legal-views";

const lookupValidationErrorSchema = z.object({
  message: z.literal("กรุณากรอกเลขบัตรประชาชน 13 หลักให้ถูกต้อง"),
}).strict();

const lookupResponseSchema = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("FOUND"), capability: z.string().min(1), maskedName: z.string() }).strict(),
  z.object({ outcome: z.literal("NOT_FOUND"), message: z.string() }).strict(),
  z.object({ outcome: z.literal("ALREADY_ACTIVE"), message: z.string() }).strict(),
  z.object({ outcome: z.literal("RETRY"), message: z.string() }).strict(),
]);

const completionResponseSchema = z.object({
  status: z.enum(["SUCCESS", "ERROR"]),
  code: z.enum(["LEGAL_VERSION_CHANGED", "LEGAL_ACCEPTANCE_REQUIRED", "PASSWORD_POLICY_REJECTED"]).optional(),
  message: z.string().optional(),
}).strict();

type LookupOutcome = z.infer<typeof lookupResponseSchema>;
type RegistrationField = "nationalId" | "nameConfirmed" | "password" | "passwordConfirmation" | "acceptLegal";
type CompletionStatus = "IDLE" | "SUCCESS" | "UNCONFIRMED" | "REJECTED";

const retryLookupOutcome: LookupOutcome = {
  outcome: "RETRY",
  message: "ระบบยังไม่พร้อมตรวจสอบข้อมูลในขณะนี้ กรุณารอสักครู่แล้วลองอีกครั้ง",
};

const REGISTRATION_STEPS: readonly PublicFormStep[] = [
  { label: "ตรวจสอบข้อมูล" },
  { label: "ตั้งรหัสผ่าน" },
  { label: "เข้าสู่ระบบ" },
];

/** `currentStep` is left out where the account's real step is not known (unconfirmed, rejected, already active). */
function registrationShell(content: ReactNode, currentStep?: 1 | 2 | 3): React.JSX.Element {
  return (
    <PublicFormShell artwork="account-linking" currentStep={currentStep} steps={currentStep ? REGISTRATION_STEPS : undefined} title="ลงทะเบียนครั้งแรก">
      {content}
    </PublicFormShell>
  );
}

function responseMessage(outcome: LookupOutcome): string | null {
  switch (outcome.outcome) {
    case "NOT_FOUND":
    case "RETRY":
      return outcome.message;
    case "FOUND":
    case "ALREADY_ACTIVE":
      return null;
  }
}

export function SelfRegistrationForm({ legal }: { legal: AccountCreationLegalView }): React.JSX.Element {
  const router = useRouter();
  const [nationalId, setNationalId] = useState("");
  const [capability, setCapability] = useState<string | null>(null);
  const [maskedName, setMaskedName] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<LookupOutcome | null>(null);
  const [nameConfirmed, setNameConfirmed] = useState(false);
  const [password, setPassword] = useState("");
  const [passwordConfirmation, setPasswordConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [completionStatus, setCompletionStatus] = useState<CompletionStatus>("IDLE");
  const [completionMessage, setCompletionMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<RegistrationField, string>>>({});
  const lookupInputRef = useRef<HTMLInputElement>(null);
  const completionFormRef = useRef<HTMLFormElement>(null);
  const terminalStatusRef = useRef<HTMLDivElement>(null);
  const completionErrorRef = useRef<HTMLDivElement>(null);
  const focusErrorsRef = useRef(false);
  const stepTitleRef = useRef<HTMLHeadingElement>(null);
  const focusStepTitleRef = useRef(false);

  // The button that changed the step is gone, so focus continues at the new step's title.
  useEffect(() => {
    if (!focusStepTitleRef.current) return;
    focusStepTitleRef.current = false;
    stepTitleRef.current?.focus();
  }, [capability, completionStatus, outcome]);

  useEffect(() => {
    if (!focusErrorsRef.current) {
      return;
    }
    focusErrorsRef.current = false;

    if (fieldErrors.nationalId) {
      lookupInputRef.current?.focus();
      return;
    }

    completionFormRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [fieldErrors]);

  useEffect(() => {
    if (
      completionStatus === "SUCCESS" ||
      completionStatus === "REJECTED" ||
      (completionStatus === "IDLE" && outcome?.outcome === "ALREADY_ACTIVE")
    ) {
      terminalStatusRef.current?.focus();
    }
  }, [completionStatus, outcome]);

  useEffect(() => {
    if (completionStatus === "IDLE" && completionMessage) {
      completionErrorRef.current?.focus();
    }
  }, [completionMessage, completionStatus]);

  function clearCompletionData(): void {
    setNationalId("");
    setCapability(null);
    setMaskedName(null);
    setOutcome(null);
    setNameConfirmed(false);
    setPassword("");
    setPasswordConfirmation("");
    setFieldErrors({});
  }

  async function lookupNationalId(): Promise<void> {
    const parsedNationalId = thaiNationalIdFormatSchema.safeParse(nationalId);
    if (!parsedNationalId.success) {
      focusErrorsRef.current = true;
      setFieldErrors({ nationalId: "กรุณากรอกเลขบัตรประชาชน 13 หลักให้ถูกต้อง" });
      return;
    }

    setBusy(true);
    setFieldErrors({});
    setOutcome(null);
    setCapability(null);
    setMaskedName(null);
    setNameConfirmed(false);
    setPassword("");
    setPasswordConfirmation("");
    setCompletionMessage(null);
    setCompletionStatus("IDLE");
    try {
      const response = await fetch("/api/v1/self-registration/lookup", {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nationalId: parsedNationalId.data }),
      });

      if (response.status === 429 || response.status >= 500 || !response.ok) {
        if (response.status === 400) {
          const body: unknown = await response.json();
          const validationError = lookupValidationErrorSchema.safeParse(body);
          if (validationError.success) {
            focusErrorsRef.current = true;
            setFieldErrors({ nationalId: validationError.data.message });
            return;
          }
        }
        setOutcome(retryLookupOutcome);
        return;
      }

      const body: unknown = await response.json();
      const parsed = lookupResponseSchema.safeParse(body);
      if (!parsed.success) {
        setOutcome(retryLookupOutcome);
        return;
      }

      if (parsed.data.outcome === "RETRY") {
        setOutcome(retryLookupOutcome);
        return;
      }

      setOutcome(parsed.data);
      if (parsed.data.outcome === "FOUND") {
        focusStepTitleRef.current = true;
        setCapability(parsed.data.capability);
        setMaskedName(parsed.data.maskedName);
      }
    } catch {
      setOutcome(retryLookupOutcome);
    } finally {
      setBusy(false);
    }
  }

  async function checkNationalId(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    await lookupNationalId();
  }

  async function completeRegistration(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const nextErrors: Partial<Record<RegistrationField, string>> = {};

    if (!capability || !maskedName || !nameConfirmed) {
      nextErrors.nameConfirmed = "กรุณายืนยันว่าชื่อที่แสดงเป็นชื่อของคุณ";
    }
    // Length only on the client; the blocklist and personal-information checks run on the server (ADR-0030).
    const passwordIssue = passwordLengthIssue(password);
    if (passwordIssue) {
      nextErrors.password = passwordPolicyMessage(passwordIssue);
    }
    if (password !== passwordConfirmation) {
      nextErrors.passwordConfirmation = "รหัสผ่านไม่ตรงกัน กรุณากรอกให้ตรงกัน";
    }
    // LG-D4: the required box carries the exact versions shown; ADR-0028: /register offers no consents.
    const legalFields = new FormData(event.currentTarget);
    const accepted = legalFields.get(LEGAL_FORM_FIELDS.accept) === "on";
    if (!accepted) {
      nextErrors.acceptLegal = LEGAL_ACCEPTANCE_REQUIRED_MESSAGE;
    }
    if (Object.keys(nextErrors).length > 0) {
      focusErrorsRef.current = true;
      setFieldErrors(nextErrors);
      setCompletionMessage(null);
      return;
    }

    setBusy(true);
    setFieldErrors({});
    setCompletionMessage(null);
    try {
      const response = await fetch("/api/v1/self-registration/complete", {
        method: "POST",
        cache: "no-store",
        credentials: "omit",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token: capability,
          nationalId,
          password,
          passwordConfirmation,
          nameConfirmed,
          acceptLegal: { termsVersionId: legal.terms.id, privacyVersionId: legal.privacy.id },
        }),
      });

      let body: unknown;
      try {
        body = await response.json();
      } catch {
        clearCompletionData();
        setCompletionStatus("UNCONFIRMED");
        return;
      }

      const parsed = completionResponseSchema.safeParse(body);
      if (response.ok && parsed.success && parsed.data.status === "SUCCESS") {
        clearCompletionData();
        setCompletionStatus("SUCCESS");
        return;
      }

      // A newer Terms/Privacy version was published meanwhile: keep the capability, reload the versions, ask again.
      if (parsed.success && parsed.data.code === "LEGAL_VERSION_CHANGED") {
        setCompletionMessage(LEGAL_VERSION_CHANGED_MESSAGE);
        router.refresh();
        return;
      }
      if (parsed.success && parsed.data.code === "LEGAL_ACCEPTANCE_REQUIRED") {
        setFieldErrors({ acceptLegal: LEGAL_ACCEPTANCE_REQUIRED_MESSAGE });
        return;
      }
      // The server refused the password and said why; keep the capability so the person can choose another one.
      if (parsed.success && parsed.data.code === "PASSWORD_POLICY_REJECTED" && parsed.data.message) {
        focusErrorsRef.current = true;
        setFieldErrors({ password: parsed.data.message });
        return;
      }

      if (response.status >= 500 || !parsed.success || response.ok) {
        clearCompletionData();
        setCompletionStatus("UNCONFIRMED");
        return;
      }

      if (parsed.data.status === "ERROR" && response.status === 400) {
        setCompletionMessage("ข้อมูลที่ส่งไม่ถูกต้อง กรุณาตรวจสอบข้อมูลที่กรอกแล้วลองอีกครั้ง");
        return;
      }

      if (response.status === 400) {
        clearCompletionData();
        setCompletionStatus("UNCONFIRMED");
        return;
      }

      clearCompletionData();
      setCompletionMessage(
        "ไม่สามารถลงทะเบียนได้ กรุณาเริ่มตรวจสอบใหม่ หรือเข้าสู่ระบบหากบัญชีเปิดใช้งานแล้ว",
      );
      setCompletionStatus("REJECTED");
    } catch {
      clearCompletionData();
      setCompletionStatus("UNCONFIRMED");
    } finally {
      setBusy(false);
    }
  }

  function startOver(): void {
    focusStepTitleRef.current = true;
    clearCompletionData();
    setCompletionStatus("IDLE");
    setCompletionMessage(null);
  }

  if (completionStatus === "SUCCESS") {
    return registrationShell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="registration-success" role="status" statusRef={terminalStatusRef} title="ตั้งรหัสผ่านสำเร็จแล้ว" tone="success">
          <p>บัญชีของคุณพร้อมใช้งานแล้ว สามารถเข้าสู่ระบบด้วยเลขบัตรประชาชนและรหัสผ่านที่ตั้งไว้</p>
        </PublicFormStatus>
        <Link className={buttonClassName({ className: "w-full" })} href="/login">
          ไปหน้าเข้าสู่ระบบ
        </Link>
      </div>,
      3,
    );
  }

  if (completionStatus === "UNCONFIRMED") {
    return registrationShell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="registration-unconfirmed" role="alert" title="ยังยืนยันผลการลงทะเบียนไม่ได้" tone="warning">
          <p>
            กรุณาอย่าส่งข้อมูลซ้ำ หากตั้งรหัสผ่านแล้วให้ลองเข้าสู่ระบบ หากเข้าไม่ได้ให้ติดต่อโรงพยาบาลที่ดูแล
          </p>
        </PublicFormStatus>
        <Link className={buttonClassName({ className: "w-full" })} href="/login">
          ไปหน้าเข้าสู่ระบบ
        </Link>
        <p className="text-center text-sm">
          <Link className={publicFormLinkClassName} href="/recover">ดูแนวทางกู้คืนบัญชี</Link>
        </p>
      </div>,
    );
  }

  if (completionStatus === "REJECTED") {
    return registrationShell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="registration-rejected" role="alert" statusRef={terminalStatusRef} title="ไม่สามารถลงทะเบียนได้" tone="danger">
          <p>{completionMessage}</p>
        </PublicFormStatus>
        <Button className="w-full" onClick={startOver} variant="secondary">
          เริ่มตรวจสอบใหม่
        </Button>
        <p className="text-center text-sm">
          <Link className={publicFormLinkClassName} href="/login">ไปหน้าเข้าสู่ระบบ</Link>
        </p>
      </div>,
    );
  }

  if (outcome?.outcome === "ALREADY_ACTIVE") {
    return registrationShell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="already-active" role="status" statusRef={terminalStatusRef} title="บัญชีนี้เปิดใช้งานแล้ว" tone="info">
          <p>
            กรุณาเข้าสู่ระบบ หากลืมรหัสผ่านหรือต้องการตรวจสอบบัญชี ให้ติดต่อโรงพยาบาลที่ดูแลเพื่อยืนยันตัวตนและขอรีเซ็ตรหัสผ่าน
          </p>
        </PublicFormStatus>
        <Link className={buttonClassName({ className: "w-full" })} href="/login">
          เข้าสู่ระบบ
        </Link>
        <div className="flex flex-wrap items-center justify-center gap-x-6 text-sm">
          <Link className={publicFormLinkClassName} href="/recover">ดูแนวทางกู้คืนบัญชี</Link>
          <button className={publicFormLinkClassName} onClick={startOver} type="button">
            ตรวจสอบเลขบัตรอื่น
          </button>
        </div>
      </div>,
    );
  }

  if (!capability || !maskedName) {
    return registrationShell(
      <form className="space-y-5" key="lookup" noValidate onSubmit={checkNationalId}>
        <PublicFormTitle ref={stepTitleRef} tabIndex={-1}>ตรวจสอบข้อมูล</PublicFormTitle>
        <div className="space-y-2">
          <label className={publicFormLabelClassName} htmlFor="registration-national-id">
            เลขบัตรประชาชน 13 หลัก
          </label>
          <Input
            aria-describedby={fieldErrors.nationalId ? "registration-national-id-error" : "registration-national-id-hint"}
            aria-invalid={fieldErrors.nationalId ? true : undefined}
            autoComplete="off"
            autoCapitalize="off"
            disabled={busy}
            id="registration-national-id"
            inputMode="numeric"
            maxLength={13}
            onChange={(event) => {
              setNationalId(event.target.value.replace(/\D/g, "").slice(0, 13));
              setOutcome(null);
              setFieldErrors({});
              setCompletionMessage(null);
            }}
            pattern="[0-9]{13}"
            ref={lookupInputRef}
            required
            value={nationalId}
          />
          {fieldErrors.nationalId ? (
            <p className="text-sm leading-6 text-danger" id="registration-national-id-error">
              {fieldErrors.nationalId}
            </p>
          ) : (
            <p className="text-sm leading-6 text-text-muted" id="registration-national-id-hint">
              กรอกตัวเลข 13 หลักที่โรงพยาบาลใช้จัดเตรียมบัญชีของคุณ
            </p>
          )}
        </div>

        {outcome?.outcome === "NOT_FOUND" ? (
          <Alert variant="info">
            <p className="font-semibold">ยังไม่พบข้อมูลสำหรับลงทะเบียน</p>
            <p className="mt-1">{responseMessage(outcome)}</p>
            <p className="mt-1">หากคิดว่าควรลงทะเบียนได้ กรุณาติดต่อโรงพยาบาลที่ดูแลคุณ</p>
          </Alert>
        ) : null}
        {outcome?.outcome === "RETRY" ? (
          <Alert variant="warning">
            <p>{responseMessage(outcome)}</p>
            <Button className="mt-3" disabled={busy} onClick={() => void lookupNationalId()} size="compact" variant="secondary">
              ลองตรวจสอบอีกครั้ง
            </Button>
          </Alert>
        ) : null}

        <Button className="w-full" loading={busy} type="submit">
          {busy ? "กำลังตรวจสอบข้อมูล..." : "ตรวจสอบข้อมูล"}
        </Button>
        <p className="text-center text-sm text-text-muted">
          มีบัญชีแล้ว?{" "}
          <Link className={publicFormLinkClassName} href="/login">เข้าสู่ระบบ</Link>
        </p>
      </form>,
      1,
    );
  }

  return registrationShell(
    <form className="space-y-5" key="password" noValidate onSubmit={completeRegistration} ref={completionFormRef}>
      <PublicFormTitle ref={stepTitleRef} tabIndex={-1}>ตั้งรหัสผ่าน</PublicFormTitle>
      <Alert>
        <p>ชื่อที่พบ</p>
        <p className="break-words text-lg font-semibold leading-7">{maskedName}</p>
        <p className="mt-1">ถ้าไม่ใช่ชื่อของคุณ อย่าตั้งรหัสผ่าน และติดต่อโรงพยาบาลที่ดูแลคุณ</p>
      </Alert>

      <div className="space-y-2">
        <label className="flex min-h-11 items-start gap-3 py-2.5 text-sm leading-6 text-text" htmlFor="registration-name-confirmed">
          <input
            aria-describedby={fieldErrors.nameConfirmed ? "registration-name-confirmed-error" : undefined}
            aria-invalid={fieldErrors.nameConfirmed ? true : undefined}
            checked={nameConfirmed}
            className="mt-0.5 size-5 shrink-0 accent-action-primary"
            disabled={busy}
            id="registration-name-confirmed"
            onChange={(event) => {
              setNameConfirmed(event.target.checked);
              setFieldErrors((errors) => ({ ...errors, nameConfirmed: undefined }));
              setCompletionMessage(null);
            }}
            required
            type="checkbox"
          />
          <span>ยืนยันว่าชื่อที่แสดงเป็นชื่อของฉัน</span>
        </label>
        {fieldErrors.nameConfirmed ? (
          <p className="text-sm leading-6 text-danger" id="registration-name-confirmed-error">
            {fieldErrors.nameConfirmed}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="registration-password">ตั้งรหัสผ่าน</label>
        <PasswordInput
          aria-describedby={fieldErrors.password ? "registration-password-error" : "registration-password-hint"}
          aria-invalid={fieldErrors.password ? true : undefined}
          autoComplete="new-password"
          className={inputClassName}
          disabled={busy}
          id="registration-password"
          maxLength={PASSWORD_MAX_LENGTH}
          minLength={PASSWORD_MIN_LENGTH}
          onChange={(event) => {
            setPassword(event.target.value);
            setFieldErrors((errors) => ({ ...errors, password: undefined }));
            setCompletionMessage(null);
          }}
          required
          value={password}
        />
        {fieldErrors.password ? (
          <p className="text-sm leading-6 text-danger" id="registration-password-error">
            {fieldErrors.password}
          </p>
        ) : (
          <p className="text-sm leading-6 text-text-muted" id="registration-password-hint">
            {PASSWORD_POLICY_HINT}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="registration-password-confirmation">ยืนยันรหัสผ่าน</label>
        <PasswordInput
          aria-describedby={fieldErrors.passwordConfirmation ? "registration-password-confirmation-error" : undefined}
          aria-invalid={fieldErrors.passwordConfirmation ? true : undefined}
          autoComplete="new-password"
          className={inputClassName}
          disabled={busy}
          id="registration-password-confirmation"
          maxLength={PASSWORD_MAX_LENGTH}
          minLength={PASSWORD_MIN_LENGTH}
          onChange={(event) => {
            setPasswordConfirmation(event.target.value);
            setFieldErrors((errors) => ({ ...errors, passwordConfirmation: undefined }));
            setCompletionMessage(null);
          }}
          required
          value={passwordConfirmation}
        />
        {fieldErrors.passwordConfirmation ? (
          <p className="text-sm leading-6 text-danger" id="registration-password-confirmation-error">
            {fieldErrors.passwordConfirmation}
          </p>
        ) : null}
      </div>

      <LegalAcceptanceFields
        disabled={busy}
        error={fieldErrors.acceptLegal}
        idPrefix="registration"
        key={`${legal.terms.id}:${legal.privacy.id}`}
        legal={legal}
      />

      {completionMessage ? (
        <div
          aria-describedby="registration-completion-error-description"
          aria-live="off"
          aria-labelledby="registration-completion-error-title"
          className="rounded-panel focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
          ref={completionErrorRef}
          role="alert"
          tabIndex={-1}
        >
          <Alert role="none" variant="danger">
            <h2 className="font-semibold" id="registration-completion-error-title">
              ตรวจสอบข้อมูลก่อนส่งอีกครั้ง
            </h2>
            <p className="mt-1" id="registration-completion-error-description">
              {completionMessage}
            </p>
          </Alert>
        </div>
      ) : null}

      <Button className="w-full" loading={busy} type="submit">
        {busy ? "กำลังลงทะเบียน..." : "ตั้งรหัสผ่านและลงทะเบียน"}
      </Button>
      <p className="text-center text-sm">
        <button className={publicFormLinkClassName} disabled={busy} onClick={startOver} type="button">
          เริ่มตรวจสอบใหม่
        </button>
      </p>
    </form>,
    2,
  );
}
