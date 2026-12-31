"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { ActivationChecking, ActivationDetails, ActivationShell, ActivationSuccess } from "@/components/activation/activation-onboarding";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { submitPreservingInput, useMutationActionState } from "@/components/ui/mutation-action-state";
import { inputClassName } from "@/components/ui/input";
import { PublicFormStatus, PublicFormTitle, publicFormLabelClassName, publicFormLinkClassName } from "@/components/public-form/public-form-shell";
import {
  getPatientActivationDetailsAction,
  completePatientActivationAction,
} from "@/modules/patient-activation/transport/server-actions";
import {
  initialPatientActivationCompletionActionState,
  type PatientActivationDetailsActionState,
  type PatientActivationCompletionActionState,
} from "@/modules/patient-activation/transport/action-state";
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

function formatDate(date: string): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(date));
}

export function PatientActivationForm({ legal, lineAccountUrl = null }: { legal: AccountCreationLegalView; lineAccountUrl?: string | null }): React.JSX.Element {
  const router = useRouter();
  const store = useMemo(() => createActivationTokenStore(), []);
  const token = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getServerSnapshot);
  const [details, setDetails] = useState<Exclude<PatientActivationDetailsActionState, { status: "UNAVAILABLE" }> | null>(null);
  const [detailsToken, setDetailsToken] = useState<string | null>(null);
  const [detailsFailedToken, setDetailsFailedToken] = useState<string | null>(null);
  const [detailsAttempt, setDetailsAttempt] = useState(0);
  const formRef = useRef<HTMLFormElement>(null);
  const terminalStatusRef = useRef<HTMLDivElement>(null);
  const [state, formAction, pending, unknownOutcome] = useMutationActionState<
    PatientActivationCompletionActionState,
    FormData
  >(
    completePatientActivationAction.bind(null, token ?? ""),
    initialPatientActivationCompletionActionState,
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
      (state.status === "ERROR" && state.code === "CONFLICT")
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
    if (state.status === "SUCCESS" || (state.status === "ERROR" && state.code === "CONFLICT")) {
      terminalStatusRef.current?.focus();
    }
  }, [state]);

  useEffect(() => {
    if (detailsToken === token && details?.status === "INVALID") {
      terminalStatusRef.current?.focus();
    }
  }, [details, detailsToken, token]);

  useEffect(() => {
    if (!token) {
      return;
    }

    let active = true;

    getPatientActivationDetailsAction(token).then(
      (result) => {
        if (!active) return;
        if (result.status === "UNAVAILABLE") {
          setDetailsFailedToken(token);
          return;
        }
        setDetails(result);
        setDetailsToken(token);
      },
      () => {
        if (active) {
          setDetailsFailedToken(token);
        }
      },
    );

    return () => {
      active = false;
    };
  }, [token, detailsAttempt]);

  const fieldErrors = state.status === "ERROR" ? state.fieldErrors : undefined;
  const errorMessage = state.status === "ERROR" ? state.message : undefined;

  const shell = (content: ReactNode, currentStep?: 1 | 2): React.JSX.Element => (
    <ActivationShell artwork="patient-workspace" currentStep={currentStep}>{content}</ActivationShell>
  );

  if (state.status === "SUCCESS") {
    return shell(<ActivationSuccess lineAccountUrl={lineAccountUrl} statusRef={terminalStatusRef} />, 2);
  }

  if (outcomeUnconfirmed) {
    return shell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="patient-activation-unconfirmed" role="alert" title="ยังยืนยันผลการเปิดใช้งานไม่ได้" tone="warning">
          <p>ลองเข้าสู่ระบบด้วยรหัสผ่านที่ตั้งไว้ หากเข้าไม่ได้ กรุณาติดต่อโรงพยาบาลเพื่อขอลิงก์ใหม่</p>
        </PublicFormStatus>
        <Link className={buttonClassName({ variant: "secondary", className: "w-full" })} href="/login">
          ไปหน้าเข้าสู่ระบบ
        </Link>
      </div>,
    );
  }

  if (state.status === "ERROR" && state.code === "CONFLICT") {
    return shell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="patient-activation-terminal" role="status" statusRef={terminalStatusRef} title="ลิงก์นี้ใช้ไม่ได้แล้ว" tone="warning">
          <p>ลิงก์อาจหมดอายุหรือถูกใช้ไปแล้ว กรุณาติดต่อโรงพยาบาลเพื่อขอลิงก์ใหม่</p>
        </PublicFormStatus>
        <Link className={buttonClassName({ variant: "secondary", className: "w-full" })} href="/login">
          ไปหน้าเข้าสู่ระบบ
        </Link>
      </div>,
    );
  }

  if (!token) {
    return shell(
      <PublicFormStatus idPrefix="patient-link-missing" title="ไม่พบลิงก์เปิดใช้งาน" tone="warning">
        <p>ขอลิงก์ใหม่จากโรงพยาบาล แล้วเปิดลิงก์อีกครั้ง</p>
      </PublicFormStatus>,
    );
  }

  const visibleDetails = detailsToken === token ? details : null;

  if (!visibleDetails && detailsFailedToken === token) {
    return shell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="patient-link-unchecked" role="alert" title="ตรวจสอบลิงก์เปิดใช้งานไม่สำเร็จ" tone="warning">
          <p>เชื่อมต่อระบบไม่สำเร็จ กรุณาตรวจสอบการเชื่อมต่อแล้วลองอีกครั้ง</p>
        </PublicFormStatus>
        <Button
          className="w-full"
          onClick={() => {
            setDetailsFailedToken(null);
            setDetailsAttempt((attempt) => attempt + 1);
          }}
          variant="secondary"
        >
          ลองอีกครั้ง
        </Button>
      </div>,
    );
  }

  if (!visibleDetails) {
    return shell(<ActivationChecking>กำลังตรวจสอบลิงก์เปิดใช้งาน...</ActivationChecking>);
  }

  if (visibleDetails.status === "INVALID") {
    return shell(
      <div className="space-y-6">
        <PublicFormStatus idPrefix="patient-link-error" role="alert" statusRef={terminalStatusRef} title={visibleDetails.message} tone="warning">
          <p>ขอลิงก์ใหม่จากโรงพยาบาล แล้วเปิดลิงก์อีกครั้ง</p>
        </PublicFormStatus>
        <Link className={buttonClassName({ variant: "secondary", className: "w-full" })} href="/login">
          ไปหน้าเข้าสู่ระบบ
        </Link>
      </div>,
    );
  }

  return shell(
    <form action={formAction} className="space-y-5" onSubmit={submitPreservingInput(formAction)} ref={formRef}>
      <PublicFormTitle>ตั้งรหัสผ่าน</PublicFormTitle>
      <ActivationDetails
        rows={[
          ["ชื่อ", visibleDetails.displayName],
          ["โรงพยาบาล", visibleDetails.hospitalName],
          ["ลิงก์หมดอายุ", formatDate(visibleDetails.activationExpiresAt)],
        ]}
      />
      <p className="text-sm leading-6 text-text-muted">ลิงก์ใช้ได้ครั้งเดียว กรุณาเก็บรหัสผ่านเป็นความลับ</p>

      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="patient-password">
          รหัสผ่าน
        </label>
        <PasswordInput
          aria-describedby={fieldErrors?.password ? "patient-password-error" : "patient-password-hint"}
          aria-invalid={fieldErrors?.password ? true : undefined}
          autoComplete="new-password"
          className={inputClassName}
          disabled={pending}
          id="patient-password"
          maxLength={PASSWORD_MAX_LENGTH}
          minLength={PASSWORD_MIN_LENGTH}
          name="password"
          required
        />
        {fieldErrors?.password ? (
          <p className="text-sm leading-6 text-danger" id="patient-password-error">
            {fieldErrors.password}
          </p>
        ) : (
          <p className="text-sm leading-6 text-text-muted" id="patient-password-hint">
            {PASSWORD_POLICY_HINT}
          </p>
        )}
      </div>

      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="patient-password-confirmation">
          ยืนยันรหัสผ่าน
        </label>
        <PasswordInput
          aria-describedby={
            fieldErrors?.passwordConfirmation
              ? "patient-password-confirmation-error"
              : undefined
          }
          aria-invalid={fieldErrors?.passwordConfirmation ? true : undefined}
          autoComplete="new-password"
          className={inputClassName}
          disabled={pending}
          id="patient-password-confirmation"
          maxLength={PASSWORD_MAX_LENGTH}
          minLength={PASSWORD_MIN_LENGTH}
          name="passwordConfirmation"
          required
        />
        {fieldErrors?.passwordConfirmation ? (
          <p
            className="text-sm leading-6 text-danger"
            id="patient-password-confirmation-error"
          >
            {fieldErrors.passwordConfirmation}
          </p>
        ) : null}
      </div>

      <LegalAcceptanceFields
        disabled={pending}
        error={fieldErrors?.acceptLegal}
        idPrefix="patient-activation"
        key={`${legal.terms.id}:${legal.privacy.id}`}
        legal={legal}
      />

      {errorMessage && !fieldErrors ? <Alert variant={legalVersionChanged ? "warning" : "danger"}>{errorMessage}</Alert> : null}

      <Button className="w-full" loading={pending} type="submit">
        {pending ? "กำลังเปิดใช้งาน..." : "เปิดใช้งานบัญชี"}
      </Button>

      <p className="text-center text-sm text-text-muted">
        มีบัญชีที่เปิดใช้งานแล้ว?{" "}
        <Link className={publicFormLinkClassName} href="/login">เข้าสู่ระบบ</Link>
      </p>
    </form>,
    1,
  );
}
