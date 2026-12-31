"use client";

import { useEffect, useRef } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { submitPreservingInput, useMutationActionState } from "@/components/ui/mutation-action-state";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import { changeAuthenticatedPasswordAction } from "@/modules/account-security/transport/server-actions";
import {
  initialPasswordChangeActionState,
  type PasswordChangeActionState,
} from "@/modules/account-security/transport/action-state";
import { PasswordInput } from "@/components/ui/password-input";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/modules/auth/domain/password-policy";
import { PASSWORD_POLICY_HINT } from "@/modules/auth/domain/password-policy-copy";

export function PasswordChangeForm(): React.JSX.Element {
  const [state, formAction, pending, unknownOutcome] = useMutationActionState<PasswordChangeActionState, FormData>(
    changeAuthenticatedPasswordAction,
    initialPasswordChangeActionState,
  );

  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.status === "SUCCESS") formRef.current?.reset();
    else if (state.fieldErrors) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [state]);

  return (
    <form action={formAction} className="mt-6 grid min-w-0 gap-5" onSubmit={submitPreservingInput(formAction)} ref={formRef}>
      <div className="min-w-0">
        <label className="block text-sm font-semibold text-text" htmlFor="currentPassword">
          รหัสผ่านปัจจุบัน
        </label>
        <PasswordInput
          autoComplete="current-password"
          containerClassName="mt-2"
          className="block min-h-11 w-full rounded-control border border-border-strong bg-surface px-3 py-2 text-base text-text focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
          id="currentPassword"
          maxLength={128}
          name="currentPassword"
          required
          aria-invalid={Boolean(state.fieldErrors?.currentPassword)}
          aria-describedby={state.fieldErrors?.currentPassword ? "currentPassword-error" : undefined}
        />
        {state.fieldErrors?.currentPassword ? <p className="mt-1 text-sm leading-5 text-danger" id="currentPassword-error" role="alert">{state.fieldErrors.currentPassword}</p> : null}
      </div>
      <div className="min-w-0">
        <label className="block text-sm font-semibold text-text" htmlFor="newPassword">
          รหัสผ่านใหม่
        </label>
        <PasswordInput
          autoComplete="new-password"
          containerClassName="mt-2"
          className="block min-h-11 w-full rounded-control border border-border-strong bg-surface px-3 py-2 text-base text-text focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
          id="newPassword"
          maxLength={PASSWORD_MAX_LENGTH}
          minLength={PASSWORD_MIN_LENGTH}
          name="newPassword"
          required
          aria-invalid={Boolean(state.fieldErrors?.newPassword)}
          aria-describedby={state.fieldErrors?.newPassword ? "newPassword-error" : "newPassword-hint"}
        />
        {state.fieldErrors?.newPassword
          ? <p className="mt-1 text-sm leading-5 text-danger" id="newPassword-error" role="alert">{state.fieldErrors.newPassword}</p>
          : <p className="mt-1 text-sm leading-5 text-text-muted" id="newPassword-hint">{PASSWORD_POLICY_HINT}</p>}
      </div>
      <div className="min-w-0">
        <label className="block text-sm font-semibold text-text" htmlFor="passwordConfirmation">
          ยืนยันรหัสผ่านใหม่
        </label>
        <PasswordInput
          autoComplete="new-password"
          containerClassName="mt-2"
          className="block min-h-11 w-full rounded-control border border-border-strong bg-surface px-3 py-2 text-base text-text focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
          id="passwordConfirmation"
          maxLength={PASSWORD_MAX_LENGTH}
          minLength={PASSWORD_MIN_LENGTH}
          name="passwordConfirmation"
          required
          aria-invalid={Boolean(state.fieldErrors?.passwordConfirmation)}
          aria-describedby={state.fieldErrors?.passwordConfirmation ? "passwordConfirmation-error" : undefined}
        />
        {state.fieldErrors?.passwordConfirmation ? <p className="mt-1 text-sm leading-5 text-danger" id="passwordConfirmation-error" role="alert">{state.fieldErrors.passwordConfirmation}</p> : null}
      </div>

      {state.status === "OUTCOME_UNCERTAIN" ? (
        <Alert role="alert" variant="warning">
          <p>{state.message}</p>
        </Alert>
      ) : state.message ? (
        <p
          aria-live="polite"
          className={`break-words rounded-control border px-4 py-3 text-sm leading-6 ${
            state.status === "SUCCESS"
              ? "border-success/20 bg-success-soft text-success"
              : "border-danger/20 bg-danger-soft text-danger"
          }`}
          role={state.status === "ERROR" ? "alert" : "status"}
        >
          {state.message}
        </p>
      ) : null}

      <UnknownOutcomeAlert active={unknownOutcome} recovery={{ kind: "note", note: "ออกจากระบบแล้วเข้าสู่ระบบด้วยรหัสผ่านใหม่เพื่อตรวจสอบ หากเข้าไม่ได้ให้ใช้รหัสผ่านเดิม" }} />

      <Button className="w-full sm:w-fit" disabled={unknownOutcome || state.status === "OUTCOME_UNCERTAIN"} loading={pending} type="submit">
        {pending ? "กำลังเปลี่ยนรหัสผ่าน…" : "เปลี่ยนรหัสผ่าน"}
      </Button>
    </form>
  );
}
