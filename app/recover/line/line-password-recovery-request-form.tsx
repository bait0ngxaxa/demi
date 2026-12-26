"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE } from "@/modules/line/domain/line-password-recovery-copy";

export function LinePasswordRecoveryRequestForm(): React.JSX.Element {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(formData: FormData): Promise<void> {
    if (pending) return;
    setPending(true);
    setMessage("");
    try {
      await fetch("/api/account-recovery/line/request", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nationalId: formData.get("nationalId") }),
      });
    } catch {
      // The public response intentionally does not reveal account or delivery state.
    } finally {
      setMessage(LINE_PASSWORD_RECOVERY_REQUEST_RESPONSE);
      setPending(false);
    }
  }

  return (
    <form action={submit} className="mt-6 space-y-5" aria-busy={pending}>
      <label className="grid gap-2 text-sm font-semibold text-text" htmlFor="line-recovery-national-id">
        เลขบัตรประชาชน
        <Input
          autoComplete="off"
          id="line-recovery-national-id"
          inputMode="numeric"
          maxLength={13}
          minLength={13}
          name="nationalId"
          pattern="[0-9]{13}"
          required
        />
      </label>
      <p className="text-sm leading-6 text-text-muted">กรอกเลขบัตรประชาชนของเจ้าของบัญชี ระบบจะไม่แจ้งว่าพบหรือไม่พบบัญชี</p>
      <Button className="w-full" loading={pending} type="submit">
        {pending ? "กำลังส่งคำขอ…" : "ขอลิงก์ตั้งรหัสผ่านใหม่"}
      </Button>
      {message ? <p className="text-sm leading-6 text-text" role="status" aria-live="polite">{message}</p> : null}
    </form>
  );
}
