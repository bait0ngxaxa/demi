"use client";

import { useActionState, useEffect, useMemo, useSyncExternalStore } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input, inputClassName } from "@/components/ui/input";
import { publicFormLabelClassName } from "@/components/public-form/public-form-shell";
import {
  connectionFailureMessage,
  submitPreservingInput,
  withConnectionFailure,
} from "@/components/ui/mutation-action-state";
import {
  initialLoginActionState,
  type LoginActionState,
} from "@/modules/auth/transport/action-state";
import { loginAction } from "@/modules/auth/transport/server-actions";
import {
  loginFamilyInvitationReturnToSchema,
  type LoginReturnTo,
} from "@/modules/auth/schemas/login-schema";
import { PasswordInput } from "@/components/ui/password-input";

type LoginFormProps = {
  applicationAccessDenied: boolean;
  safeReturnTo: LoginReturnTo | null;
};

function createFamilyInvitationReturnToStore(): {
  subscribe: (listener: () => void) => () => void;
  getSnapshot: () => string;
  getServerSnapshot: () => string;
  hydrate: () => void;
} {
  let destination = "";
  let hydrated = false;
  const listeners = new Set<() => void>();

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot() {
      return destination;
    },
    getServerSnapshot() {
      return "";
    },
    hydrate() {
      if (hydrated) {
        return;
      }
      hydrated = true;

      let fragment = "";
      try {
        fragment = decodeURIComponent(window.location.hash.slice(1));
      } catch {
        fragment = "";
      }

      const parsedDestination = loginFamilyInvitationReturnToSchema.safeParse(
        `/app/family/invitations#${fragment}`,
      );
      window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
      destination = parsedDestination.success ? parsedDestination.data : "";
      listeners.forEach((listener) => listener());
    },
  };
}

export function LoginForm({ applicationAccessDenied, safeReturnTo }: LoginFormProps) {
  const invitationReturnToStore = useMemo(() => createFamilyInvitationReturnToStore(), []);
  const familyInvitationReturnTo = useSyncExternalStore(
    invitationReturnToStore.subscribe,
    invitationReturnToStore.getSnapshot,
    invitationReturnToStore.getServerSnapshot,
  );
  const [state, formAction, pending] = useActionState<LoginActionState, FormData>(
    withConnectionFailure(loginAction, () => ({
      status: "ERROR",
      code: "AUTH_INFRASTRUCTURE_FAILURE",
      message: connectionFailureMessage,
    })),
    initialLoginActionState,
  );
  const errorMessage = state.status === "ERROR" ? state.message : undefined;
  const returnTo = familyInvitationReturnTo || safeReturnTo;

  useEffect(() => {
    invitationReturnToStore.hydrate();
  }, [invitationReturnToStore]);

  return (
    <form action={formAction} className="mt-6 space-y-5" onSubmit={submitPreservingInput(formAction)}>
      {returnTo ? (
        <input name="returnTo" type="hidden" value={returnTo} />
      ) : null}
      {applicationAccessDenied ? (
        <Alert variant="warning">
          บัญชีนี้ยังเข้าใช้งาน DEMI ไม่ได้
          กรุณาใช้บัญชีที่เปิดใช้งานแล้ว หรือติดต่อผู้ดูแลระบบ DEMI
        </Alert>
      ) : null}

      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="nationalId">
          เลขบัตรประชาชน หรือรหัสผู้ดูแลระบบ DEMI
        </label>
        <Input
          aria-describedby={errorMessage ? "login-error" : undefined}
          autoCapitalize="none"
          autoComplete="username"
          disabled={pending}
          id="nationalId"
          inputMode="text"
          maxLength={32}
          name="nationalId"
          required
          spellCheck={false}
          type="text"
        />
      </div>

      <div className="space-y-2">
        <label className={publicFormLabelClassName} htmlFor="password">
          รหัสผ่าน
        </label>
        <PasswordInput
          aria-describedby={errorMessage ? "login-error" : undefined}
          autoComplete="current-password"
          className={inputClassName}
          disabled={pending}
          id="password"
          maxLength={128}
          name="password"
          required
        />
      </div>

      <div aria-live="polite" className="min-h-6">
        {errorMessage ? (
          <p className="text-sm leading-6 text-danger" id="login-error" role="alert">
            {errorMessage}
          </p>
        ) : null}
      </div>

      <Button className="w-full" loading={pending} type="submit">
        {pending ? "กำลังเข้าสู่ระบบ..." : "เข้าสู่ระบบ"}
      </Button>
    </form>
  );
}
