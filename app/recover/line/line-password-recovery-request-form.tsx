"use client";

import { useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { connectionFailureMessage } from "@/components/ui/mutation-action-state";
import { thaiNationalIdFormatSchema } from "@/modules/identity/schemas/identity-schemas";
import { LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE } from "@/modules/line/domain/line-password-recovery-copy";

export function LinePasswordRecoveryRequestForm(): React.JSX.Element {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");
  const [fieldError, setFieldError] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  async function submit(formData: FormData): Promise<void> {
    if (pending) return;
    const nationalId = formData.get("nationalId");
    setMessage("");
    setFailure("");
    if (!thaiNationalIdFormatSchema.safeParse(nationalId).success) {
      setFieldError("กรุณากรอกเลขบัตรประชาชน 13 หลักให้ถูกต้อง");
      inputRef.current?.focus();
      return;
    }
    setFieldError("");
    setPending(true);
    try {
      const response = await fetch("/api/account-recovery/line/request", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nationalId }),
      });
      if (!response.ok) {
        setFailure(connectionFailureMessage);
        return;
      }
      // Every answer of the server gets the same message: it never reveals account or delivery state.
      if (inputRef.current) inputRef.current.value = "";
      setMessage(LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE);
    } catch {
      setFailure(connectionFailureMessage);
    } finally {
      setPending(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    void submit(new FormData(event.currentTarget));
  }

  return (
    <form action={submit} className="mt-6 space-y-5" aria-busy={pending} noValidate onSubmit={handleSubmit}>
      <label className="grid gap-2 text-sm font-semibold text-text" htmlFor="line-recovery-national-id">
        เลขบัตรประชาชน
        <Input
          aria-describedby={fieldError ? "line-recovery-national-id-error" : undefined}
          aria-invalid={fieldError ? true : undefined}
          autoComplete="off"
          id="line-recovery-national-id"
          inputMode="numeric"
          maxLength={13}
          minLength={13}
          name="nationalId"
          pattern="[0-9]{13}"
          ref={inputRef}
          required
        />
        {fieldError ? <span className="text-sm font-normal text-danger" id="line-recovery-national-id-error">{fieldError}</span> : null}
      </label>
      <p className="text-sm leading-6 text-text-muted">กรอกเลขบัตรประชาชนของเจ้าของบัญชี ระบบจะไม่แจ้งว่าพบหรือไม่พบบัญชี</p>
      <Button className="w-full" loading={pending} type="submit">
        {pending ? "กำลังส่งคำขอ…" : "ขอลิงก์ตั้งรหัสผ่านใหม่"}
      </Button>
      {failure ? <p className="text-sm leading-6 text-danger" role="alert">{failure}</p> : null}
      {message ? <p className="text-sm leading-6 text-text" role="status" aria-live="polite">{message}</p> : null}
    </form>
  );
}
