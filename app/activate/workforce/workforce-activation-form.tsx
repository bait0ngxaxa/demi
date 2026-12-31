"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { ActivationChecking, ActivationDetails, ActivationShell, ActivationSuccess } from "@/components/activation/activation-onboarding";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { submitPreservingInput, useMutationActionState } from "@/components/ui/mutation-action-state";
import { Input, inputClassName } from "@/components/ui/input";
import { PublicFormStatus, PublicFormTitle, publicFormLabelClassName, publicFormLinkClassName } from "@/components/public-form/public-form-shell";
import {
  initialWorkforceCompletionActionState,
  type WorkforceActivationPreviewState,
  type WorkforceCompletionActionState,
} from "@/modules/workforce/transport/action-state";
import {
  completeWorkforceActivationAction,
  previewWorkforceActivationAction,
} from "@/modules/workforce/transport/server-actions";
import { PasswordInput } from "@/components/ui/password-input";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/modules/auth/domain/password-policy";
import { PASSWORD_POLICY_HINT } from "@/modules/auth/domain/password-policy-copy";
import { LegalAcceptanceFields } from "@/components/legal/legal-acceptance-fields";
import type { AccountCreationLegalView } from "@/modules/legal/domain/legal-views";

type ActivationTokenStore = {
  getSnapshot: () => string | null;
  getServerSnapshot: () => null;
  subscribe: (listener: () => void) => () => void;
  hydrate: () => void;
  clear: () => void;
};

function createActivationTokenStore(): ActivationTokenStore {
  let token: string | null = null;
  const listeners = new Set<() => void>();

  return {
    getSnapshot: () => token,
    getServerSnapshot: () => null,
    clear() {
      token = null;
      listeners.forEach((listener) => listener());
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    hydrate() {
      const hash = window.location.hash;

      if (!hash) {
        return;
      }

      const rawToken = hash.slice(1);
      window.history.replaceState(
        null,
        document.title,
        `${window.location.pathname}${window.location.search}`,
      );

      try {
        token = decodeURIComponent(rawToken) || null;
      } catch {
        token = null;
      }

      for (const listener of listeners) {
        listener();
      }
    },
  };
}

export function WorkforceActivationForm({ legal, lineAccountUrl = null }: { legal: AccountCreationLegalView; lineAccountUrl?: string | null }): React.JSX.Element {
  const router = useRouter();
  const store = useMemo(() => createActivationTokenStore(), []);
  const token = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  const [preview, setPreview] = useState<Exclude<WorkforceActivationPreviewState, { status: "UNAVAILABLE" }> | null>(null);
  const [previewFailedToken, setPreviewFailedToken] = useState<string | null>(null);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const terminalStatusRef = useRef<HTMLDivElement>(null);
  const purpose = preview?.status === "SUCCESS" ? preview.purpose : "ACTIVATION";
  const [state, formAction, pending, unknownOutcome] = useMutationActionState<
    WorkforceCompletionActionState,
    FormData
  >(
    completeWorkforceActivationAction.bind(null, token ?? "", purpose),
    initialWorkforceCompletionActionState,
  );
  const outcomeUnconfirmed =
    unknownOutcome || (state.status === "ERROR" && state.code === "UNAVAILABLE");

  useEffect(() => {
    store.hydrate();
  }, [store]);

  // A newer Terms/Privacy version was published meanwhile: reload the versions; the link stays usable.
  const legalVersionChanged = state.status === "ERROR" && state.code === "LEGAL_VERSION_CHANGED";
  useEffect(() => {
    if (legalVersionChanged) router.refresh();
  }, [legalVersionChanged, router]);

  useEffect(() => {
    if (
      state.status === "SUCCESS" ||
      outcomeUnconfirmed ||
      (state.status === "ERROR" && (state.code === "CONFLICT" || state.code === "FORBIDDEN"))
    ) {
      store.clear();
    }
  }, [outcomeUnconfirmed, state, store]);

  useEffect(() => {
    if (state.status !== "ERROR" || !state.fieldErrors) {
      return;
    }

    formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state]);

  useEffect(() => {
    if (
      state.status === "SUCCESS" ||
      (state.status === "ERROR" && (state.code === "CONFLICT" || state.code === "FORBIDDEN"))
    ) {
      terminalStatusRef.current?.focus();
    }
  }, [state]);

  useEffect(() => {
    if (preview?.status === "ERROR") {
      terminalStatusRef.current?.focus();
    }
  }, [preview]);

  useEffect(() => {
    if (!token) {
      return;
    }

    let active = true;

    previewWorkforceActivationAction(token).then(
      (result) => {
        if (!active) return;
        if (result.status === "UNAVAILABLE") setPreviewFailedToken(token);
        else setPreview(result);
      },
      () => {
        if (active) {
          setPreviewFailedToken(token);
        }
      },
    );

    return () => {
      active = false;
    };
  }, [token, previewAttempt]);

  const fieldErrors = state.status === "ERROR" ? state.fieldErrors : undefined;
  const errorMessage = state.status === "ERROR" ? state.message : undefined;

  // Neutral until the link's purpose is known.
  const title = preview?.status !== "SUCCESS" ? "ตั้งรหัสผ่านบัญชี" : purpose === "RESET" ? "ตั้งรหัสผ่านใหม่" : "เปิดใช้งานบัญชี";
  const shell = (content: ReactNode, currentStep?: 1 | 2): React.JSX.Element => (
    <ActivationShell artwork="account-linking" currentStep={currentStep} title={title}>{content}</ActivationShell>
  );

  if (state.status === "SUCCESS") {
    if (purpose !== "RESET") {
      return shell(<ActivationSuccess lineAccountUrl={lineAccountUrl} statusRef={terminalStatusRef} />, 2);
    }

    return shell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="workforce-activation-success" role="status" statusRef={terminalStatusRef} title="ตั้งรหัสผ่านใหม่สำเร็จแล้ว" tone="success">
          <p>กรุณาเข้าสู่ระบบด้วยรหัสผ่านใหม่ของคุณ</p>
        </PublicFormStatus>
        <Link className={buttonClassName({ className: "w-full" })} href="/login">
          ไปหน้าเข้าสู่ระบบ
        </Link>
      </div>,
    );
  }

  if (outcomeUnconfirmed) {
    return shell(
      <div className="space-y-6">
        <PublicFormStatus
          idPrefix="workforce-activation-unconfirmed"
          role="alert"
          title={purpose === "RESET" ? "ยังยืนยันผลการเปลี่ยนรหัสผ่านไม่ได้" : "ยังยืนยันผลการเปิดใช้งานไม่ได้"}
          tone="warning"
        >
          <p>
            {purpose === "RESET"
              ? "ลองเข้าสู่ระบบด้วยรหัสผ่านใหม่ หากเข้าไม่ได้ กรุณาติดต่อโรงพยาบาลเพื่อขอความช่วยเหลือ"
              : "ลองเข้าสู่ระบบด้วยรหัสผ่านที่ตั้งไว้ หากเข้าไม่ได้ กรุณาติดต่อโรงพยาบาลเพื่อขอลิงก์ใหม่"}
          </p>
        </PublicFormStatus>
        <Link className={buttonClassName({ variant: "secondary", className: "w-full" })} href="/login">
          ไปหน้าเข้าสู่ระบบ
        </Link>
      </div>,
    );
  }

  if (
    state.status === "ERROR" &&
    (state.code === "CONFLICT" || state.code === "FORBIDDEN")
  ) {
    return shell(
      <div className="space-y-6">
        <PublicFormStatus
          idPrefix="workforce-activation-terminal"
          role="status"
          statusRef={terminalStatusRef}
          title={state.code === "CONFLICT" ? "ลิงก์นี้ใช้ไม่ได้แล้ว" : "ไม่สามารถใช้ลิงก์นี้ได้"}
          tone="warning"
        >
          <p>
            {state.code === "CONFLICT"
              ? "ลิงก์อาจหมดอายุหรือถูกใช้ไปแล้ว กรุณาติดต่อโรงพยาบาลเพื่อขอลิงก์ใหม่"
              : "ไม่สามารถดำเนินการผ่านลิงก์นี้ได้ กรุณาติดต่อโรงพยาบาลเพื่อขอความช่วยเหลือ"}
          </p>
        </PublicFormStatus>
        <Link className={buttonClassName({ variant: "secondary", className: "w-full" })} href="/login">
          ไปหน้าเข้าสู่ระบบ
        </Link>
      </div>,
    );
  }

  if (!token) {
    return shell(
      <PublicFormStatus idPrefix="workforce-link-missing" title="ไม่พบลิงก์เปิดใช้งาน" tone="warning">
        <p>
          ลิงก์เปิดใช้งานใช้ได้ครั้งเดียวต่อการเปิดลิงก์ หากกลับมาหน้านี้ให้เปิดลิงก์ต้นฉบับจากข้อความหรือสแกน QR อีกครั้ง หรือขอลิงก์ใหม่จากโรงพยาบาล
        </p>
      </PublicFormStatus>,
    );
  }

  if (!preview && previewFailedToken === token) {
    return shell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="workforce-link-unchecked" role="alert" title="ตรวจสอบลิงก์ไม่สำเร็จ" tone="warning">
          <p>เชื่อมต่อระบบไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง</p>
        </PublicFormStatus>
        <Button
          className="w-full"
          onClick={() => {
            setPreviewFailedToken(null);
            setPreviewAttempt((attempt) => attempt + 1);
          }}
          variant="secondary"
        >
          ลองอีกครั้ง
        </Button>
      </div>,
    );
  }

  if (!preview) {
    return shell(<ActivationChecking>กำลังตรวจสอบลิงก์...</ActivationChecking>);
  }

  if (preview.status === "ERROR") {
    return shell(
      <PublicFormStatus idPrefix="workforce-link-error" role="alert" statusRef={terminalStatusRef} title="ไม่สามารถใช้ลิงก์นี้ได้" tone="warning">
        <p>{preview.message}</p>
        <p>ขอลิงก์ใหม่จากแอดมินโรงพยาบาล แล้วเปิดลิงก์อีกครั้ง</p>
      </PublicFormStatus>,
    );
  }

  const ownerInvitation = purpose === "CHILD_OWNER_ONBOARDING" || purpose === "PARENT_OWNER_ONBOARDING";

  return shell(
    <form action={formAction} className="space-y-5" onSubmit={submitPreservingInput(formAction)} ref={formRef}>
      <PublicFormTitle>{purpose === "RESET" ? "ตั้งรหัสผ่านใหม่" : "ตั้งรหัสผ่าน"}</PublicFormTitle>
      <ActivationDetails
        rows={[
          ["ชื่อ", preview.maskedName],
          ["บทบาท", ownerInvitation ? "แอดมินโรงพยาบาล" : null],
          ["โรงพยาบาล", purpose === "PARENT_OWNER_ONBOARDING" ? preview.hospitalName : null],
        ]}
      >
        {purpose === "PARENT_OWNER_ONBOARDING" ? (
          <p className="mt-3 border-t border-border pt-3">คำเชิญจากผู้ดูแลระบบ DEMI เมื่อเปิดใช้งานบัญชี โรงพยาบาลจะเริ่มใช้งานได้ทันที</p>
        ) : null}
      </ActivationDetails>
      <p className="text-sm leading-6 text-text-muted">ลิงก์ใช้ได้ครั้งเดียว กรุณาเก็บรหัสผ่านเป็นความลับ</p>

      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="nationalId">
          เลขบัตรประชาชน 13 หลัก
        </label>
        <Input
          aria-describedby={fieldErrors?.nationalId ? "nationalId-error" : undefined}
          aria-invalid={fieldErrors?.nationalId ? true : undefined}
          autoComplete="off"
          disabled={pending}
          id="nationalId"
          inputMode="numeric"
          maxLength={13}
          name="nationalId"
          pattern="[0-9]{13}"
          required
          type="text"
        />
        {fieldErrors?.nationalId ? (
          <p className="text-sm leading-6 text-danger" id="nationalId-error">
            {fieldErrors.nationalId}
          </p>
        ) : null}
      </div>

      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="password">
          {purpose === "RESET" ? "รหัสผ่านใหม่" : "รหัสผ่าน"}
        </label>
        <PasswordInput
          aria-describedby={fieldErrors?.password ? "password-error" : "password-hint"}
          aria-invalid={fieldErrors?.password ? true : undefined}
          autoComplete="new-password"
          className={inputClassName}
          disabled={pending}
          id="password"
          maxLength={PASSWORD_MAX_LENGTH}
          minLength={PASSWORD_MIN_LENGTH}
          name="password"
          required
        />
        {fieldErrors?.password ? (
          <p className="text-sm leading-6 text-danger" id="password-error">
            {fieldErrors.password}
          </p>
        ) : (
          <p className="text-sm leading-6 text-text-muted" id="password-hint">
            {PASSWORD_POLICY_HINT}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="passwordConfirmation">
          {purpose === "RESET" ? "ยืนยันรหัสผ่านใหม่" : "ยืนยันรหัสผ่าน"}
        </label>
        <PasswordInput
          aria-describedby={
            fieldErrors?.passwordConfirmation ? "passwordConfirmation-error" : undefined
          }
          aria-invalid={fieldErrors?.passwordConfirmation ? true : undefined}
          autoComplete="new-password"
          className={inputClassName}
          disabled={pending}
          id="passwordConfirmation"
          maxLength={PASSWORD_MAX_LENGTH}
          minLength={PASSWORD_MIN_LENGTH}
          name="passwordConfirmation"
          required
        />
        {fieldErrors?.passwordConfirmation ? (
          <p className="text-sm leading-6 text-danger" id="passwordConfirmation-error">
            {fieldErrors.passwordConfirmation}
          </p>
        ) : null}
      </div>

      {purpose === "RESET" ? null : (
        <LegalAcceptanceFields
          disabled={pending}
          error={fieldErrors?.acceptLegal}
          idPrefix="workforce-activation"
          key={`${legal.terms.id}:${legal.privacy.id}`}
          legal={legal}
        />
      )}

      {errorMessage && !fieldErrors ? <Alert variant={legalVersionChanged ? "warning" : "danger"}>{errorMessage}</Alert> : null}

      <Button className="w-full" loading={pending} type="submit">
        {pending
          ? purpose === "RESET"
            ? "กำลังตั้งรหัสผ่าน..."
            : "กำลังเปิดใช้งานบัญชี..."
          : purpose === "RESET"
            ? "ตั้งรหัสผ่านใหม่"
            : "เปิดใช้งานบัญชี"}
      </Button>

      <p className="text-center text-sm text-text-muted">
        มีบัญชีที่เปิดใช้งานแล้ว?{" "}
        <Link className={publicFormLinkClassName} href="/login">เข้าสู่ระบบ</Link>
      </p>
    </form>,
    purpose === "RESET" ? undefined : 1,
  );
}
