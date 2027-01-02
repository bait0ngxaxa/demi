"use client";

import liff from "@line/liff";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { z } from "zod";

import { PublicFormShell, PublicFormStatus, PublicFormTitle, publicFormLabelClassName } from "@/components/public-form/public-form-shell";
import { LinkCheckFailed } from "@/components/public-form/link-check-failed";
import { Button, buttonClassName } from "@/components/ui/button";
import { inputClassName } from "@/components/ui/input";
import { isPasswordPolicyIssueCode, PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH, passwordLengthIssue } from "@/modules/auth/domain/password-policy";
import { PASSWORD_POLICY_HINT, PASSWORD_PROVIDER_POLICY_MESSAGE, passwordPolicyMessage } from "@/modules/auth/domain/password-policy-copy";
import { accountRecoveryTokenSchema } from "@/modules/account-security/schemas/account-recovery-token-schema";
import { initializeLineAccountLiff } from "../line-recovery-panel";
import { PasswordInput } from "@/components/ui/password-input";

const openResponseSchema = z.object({ status: z.enum(["READY", "EXPIRED", "OTHER_LINE", "INELIGIBLE", "UNAVAILABLE"]) });
const completeResponseSchema = z.object({
  status: z.enum(["COMPLETED", "ERROR"]),
  code: z.enum([
    "PASSWORD_POLICY_REJECTED",
    "PASSWORD_REJECTED",
    "LINK_UNAVAILABLE",
    "LINE_PROOF_INVALID",
    "RECONCILIATION_REQUIRED",
    "OUTCOME_UNCERTAIN",
  ]).optional(),
  passwordPolicyReason: z.string().refine(isPasswordPolicyIssueCode).optional(),
});
type RecoveryStatus = "LOADING" | "READY" | "EXPIRED" | "OTHER_LINE" | "INELIGIBLE" | "UNAVAILABLE" | "LINE_UNAVAILABLE" | "UNCERTAIN" | "COMPLETED";
type RecoveryLocator = { token: string } | { capabilityId: string };

function captureRecoveryLocatorAfterInit(): RecoveryLocator | null {
  const url = new URL(window.location.href);
  const queryParts = window.location.search.slice(1).split("&").filter(Boolean);
  const capabilityParts = queryParts.filter((part) => part.split("=", 1)[0] === "capability");
  const capabilityId = capabilityParts.length === 1 ? capabilityParts[0]?.slice("capability=".length) ?? null : null;
  const rawToken = url.hash.slice(1);
  let token: string | null = null;
  try { token = rawToken ? decodeURIComponent(rawToken) : null; } catch { token = null; }

  let locator: RecoveryLocator | null = null;
  if (capabilityParts.length === 1 && capabilityId && !rawToken && z.uuid().safeParse(capabilityId).success) {
    locator = { capabilityId };
  } else if (capabilityParts.length === 0 && accountRecoveryTokenSchema.safeParse(token).success && token) {
    locator = { token };
  }

  const remainingQuery = queryParts.filter((part) => part.split("=", 1)[0] !== "capability").join("&");
  const cleanedUrl = `${window.location.pathname}${remainingQuery ? `?${remainingQuery}` : ""}`;
  window.history.replaceState(window.history.state, document.title, cleanedUrl);
  return locator;
}

export function LinePasswordRecoveryClient({ liffId }: { liffId: string | null }): React.JSX.Element {
  const [locator, setLocator] = useState<RecoveryLocator | null>(null);
  const [status, setStatus] = useState<RecoveryStatus>("LOADING");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [newPasswordError, setNewPasswordError] = useState("");
  const [confirmationError, setConfirmationError] = useState("");
  const newPasswordRef = useRef<HTMLDivElement>(null);
  const confirmationRef = useRef<HTMLDivElement>(null);
  const running = useRef(false);
  const mountGeneration = useRef(0);
  /** Memory only: the address bar is cleaned on the first check, so a retry reads the link from here. */
  const checkedLocator = useRef<RecoveryLocator | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const generation = mountGeneration.current + 1;
    mountGeneration.current = generation;
    let active = true;

    async function verify(): Promise<void> {
      if (!liffId) {
        setStatus("UNAVAILABLE");
        return;
      }
      try {
        await initializeLineAccountLiff(liffId);
        if (!active) return;
        const recoveredLocator = checkedLocator.current ?? captureRecoveryLocatorAfterInit();
        checkedLocator.current = recoveredLocator;
        setLocator(recoveredLocator);
        if (!recoveredLocator) {
          setStatus("EXPIRED");
          return;
        }
        if (!liff.isLoggedIn()) {
          setStatus("LINE_UNAVAILABLE");
          return;
        }
        const idToken = liff.getIDToken();
        if (!idToken) throw new Error();
        const response = await fetch("/api/account-recovery/line/open", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...recoveredLocator, idToken }),
          signal: AbortSignal.timeout(25_000),
        });
        const result = openResponseSchema.safeParse(await response.json());
        if (!active) return;
        setStatus(result.success ? result.data.status : "UNAVAILABLE");
      } catch {
        // LIFF did not start, or the request failed: nothing is known about the link.
        if (active) setStatus("UNAVAILABLE");
      }
    }
    void verify();
    return () => {
      active = false;
      if (mountGeneration.current === generation) mountGeneration.current += 1;
    };
  }, [attempt, liffId]);

  async function complete(formData: FormData): Promise<void> {
    if (!locator || status !== "READY" || running.current || !liffId) return;
    const newPassword = formData.get("newPassword");
    const passwordConfirmation = formData.get("passwordConfirmation");
    // Length only on the client; the blocklist and personal-information checks run on the server (ADR-0030).
    const passwordIssue = typeof newPassword === "string" ? passwordLengthIssue(newPassword) : "PASSWORD_TOO_SHORT";
    setNewPasswordError(passwordIssue ? passwordPolicyMessage(passwordIssue) : "");
    const mismatch = typeof passwordConfirmation !== "string" || passwordConfirmation !== newPassword;
    setConfirmationError(mismatch ? "รหัสผ่านไม่ตรงกัน กรุณากรอกให้ตรงกัน" : "");
    setMessage("");
    if (passwordIssue || mismatch) {
      (passwordIssue ? newPasswordRef : confirmationRef).current?.querySelector("input")?.focus();
      return;
    }
    running.current = true;
    setBusy(true);
    const generation = mountGeneration.current;
    let completionRequestStarted = false;
    try {
      if (!liff.isLoggedIn()) {
        if (mountGeneration.current === generation) setStatus("LINE_UNAVAILABLE");
        return;
      }
      const idToken = liff.getIDToken();
      if (!idToken) {
        if (mountGeneration.current === generation) setStatus("LINE_UNAVAILABLE");
        return;
      }
      completionRequestStarted = true;
      const response = await fetch("/api/account-recovery/line/complete", {
        method: "POST",
        credentials: "same-origin",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          ...locator,
          idToken,
          newPassword,
          passwordConfirmation,
        }),
        signal: AbortSignal.timeout(30_000),
      });
      const result = completeResponseSchema.safeParse(await response.json());
      if (response.ok && result.success && result.data.status === "COMPLETED") {
        if (mountGeneration.current === generation) setStatus("COMPLETED");
      } else if (result.success && result.data.status === "ERROR") {
        const code = result.data.code ?? "OUTCOME_UNCERTAIN";
        if (mountGeneration.current !== generation) return;
        if (code === "PASSWORD_POLICY_REJECTED") {
          const reason = result.data.passwordPolicyReason;
          setNewPasswordError(reason && isPasswordPolicyIssueCode(reason) ? passwordPolicyMessage(reason) : PASSWORD_PROVIDER_POLICY_MESSAGE);
        } else if (code === "PASSWORD_REJECTED") {
          setNewPasswordError("ระบบไม่ยอมรับรหัสผ่านนี้ กรุณาเลือกรหัสผ่านใหม่แล้วลองอีกครั้ง");
        } else if (code === "LINK_UNAVAILABLE") {
          setStatus("EXPIRED");
        } else if (code === "LINE_PROOF_INVALID") {
          setStatus("OTHER_LINE");
        } else {
          setStatus("UNCERTAIN");
        }
      } else if (mountGeneration.current === generation) {
        setStatus("UNCERTAIN");
      }
    } catch {
      if (mountGeneration.current === generation) {
        if (completionRequestStarted) {
          setStatus("UNCERTAIN");
        } else {
          setMessage("ยืนยันบัญชี LINE ไม่สำเร็จ กรุณาเปิดลิงก์จาก LINE ที่ผูกกับบัญชีแล้วลองอีกครั้ง");
        }
      }
    } finally {
      running.current = false;
      if (mountGeneration.current === generation) setBusy(false);
    }
  }

  // One shell for every state, so it stays mounted when only the state changes.
  return <PublicFormShell artwork="account-linking" title="กู้คืนรหัสผ่าน">{recoveryState()}</PublicFormShell>;

  function recoveryState(): ReactNode {
    switch (status) {
      case "LOADING":
        return <div aria-live="polite" role="status"><PublicFormTitle>กำลังยืนยันบัญชี LINE…</PublicFormTitle></div>;
      case "LINE_UNAVAILABLE":
        return (
          <RecoveryResult
            action={liffId && locator ? (
              <a className={buttonClassName({ className: "w-full" })} href={
                "token" in locator
                  ? `https://liff.line.me/${liffId}/recover#${encodeURIComponent(locator.token)}`
                  : `https://liff.line.me/${liffId}/recover?capability=${encodeURIComponent(locator.capabilityId)}`
              }>เปิดลิงก์ใน LINE</a>
            ) : null}
            title="เปิดลิงก์ใน LINE"
            tone="info"
          >กรุณาเปิดลิงก์นี้จาก LINE ที่ได้รับข้อความ</RecoveryResult>
        );
      case "UNAVAILABLE":
        return (
          <LinkCheckFailed
            idPrefix="line-recovery-unchecked"
            onRetry={() => {
              setStatus("LOADING");
              setAttempt((current) => current + 1);
            }}
          />
        );
      case "EXPIRED":
        return <RecoveryResult action={<RecoveryLinks />} title="ลิงก์นี้ใช้ไม่ได้แล้ว" tone="warning">ลิงก์อาจหมดอายุ ถูกยกเลิก หรือใช้ไปแล้ว กรุณาเริ่มขอลิงก์ใหม่หรือติดต่อโรงพยาบาล</RecoveryResult>;
      case "OTHER_LINE":
        return <RecoveryResult action={<RecoveryLinks />} title="บัญชี LINE นี้ใช้ยืนยันลิงก์ไม่ได้" tone="warning">กรุณาเปิดลิงก์จาก LINE ที่ได้รับข้อความตั้งรหัสผ่านใหม่</RecoveryResult>;
      case "INELIGIBLE":
        return <RecoveryResult action={<RecoveryLinks />} title="ใช้การตั้งรหัสผ่านทาง LINE ไม่ได้" tone="warning">กรุณาติดต่อโรงพยาบาลที่ดูแลเพื่อยืนยันตัวตนและขอรีเซ็ตรหัสผ่าน</RecoveryResult>;
      case "COMPLETED":
        return (
          <RecoveryResult action={<Link className={buttonClassName({ className: "w-full" })} href="/login">ไปหน้าเข้าสู่ระบบ</Link>} title="ตั้งรหัสผ่านใหม่แล้ว" tone="success">
            เข้าสู่ระบบ DEMI ด้วยเลขบัตรประชาชนและรหัสผ่านใหม่ได้
          </RecoveryResult>
        );
      case "UNCERTAIN":
        return <RecoveryResult action={<RecoveryLinks />} title="ยังยืนยันผลการตั้งรหัสผ่านไม่ได้" tone="warning">กรุณาอย่าลองใช้ลิงก์นี้ซ้ำ ติดต่อโรงพยาบาลเพื่อให้ตรวจสอบสถานะบัญชี</RecoveryResult>;
      case "READY":
        return (
          <>
            <PublicFormTitle>ตั้งรหัสผ่านใหม่</PublicFormTitle>
            <form
              action={complete}
              aria-busy={busy}
              className="mt-6 space-y-5"
              onSubmit={(event) => {
                // Outside a transition, so the busy state shows at once; without a reset, so both passwords stay.
                event.preventDefault();
                void complete(new FormData(event.currentTarget));
              }}
            >
              <div className="space-y-2" ref={newPasswordRef}>
                <label className={publicFormLabelClassName} htmlFor="line-recovery-new-password">รหัสผ่านใหม่</label>
                <PasswordInput
                  autoComplete="new-password"
                  aria-describedby={newPasswordError ? "line-recovery-password-error" : "line-recovery-password-hint"}
                  aria-invalid={newPasswordError ? true : undefined}
                  className={inputClassName}
                  id="line-recovery-new-password"
                  maxLength={PASSWORD_MAX_LENGTH}
                  minLength={PASSWORD_MIN_LENGTH}
                  name="newPassword"
                  required
                />
                {newPasswordError
                  ? <p id="line-recovery-password-error" className="text-sm leading-6 text-danger">{newPasswordError}</p>
                  : <p id="line-recovery-password-hint" className="text-sm leading-6 text-text-muted">{PASSWORD_POLICY_HINT}</p>}
              </div>
              <div className="space-y-2" ref={confirmationRef}>
                <label className={publicFormLabelClassName} htmlFor="line-recovery-password-confirmation">ยืนยันรหัสผ่านใหม่</label>
                <PasswordInput
                  autoComplete="new-password"
                  aria-describedby={confirmationError ? "line-recovery-password-confirmation-error" : undefined}
                  aria-invalid={confirmationError ? true : undefined}
                  className={inputClassName}
                  id="line-recovery-password-confirmation"
                  maxLength={PASSWORD_MAX_LENGTH}
                  minLength={PASSWORD_MIN_LENGTH}
                  name="passwordConfirmation"
                  required
                />
                {confirmationError ? <p id="line-recovery-password-confirmation-error" className="text-sm leading-6 text-danger">{confirmationError}</p> : null}
              </div>
              {message ? <p className="text-sm leading-6 text-danger" role="alert">{message}</p> : null}
              <Button className="w-full" loading={busy} type="submit">{busy ? "กำลังตั้งรหัสผ่าน…" : "ยืนยันและตั้งรหัสผ่าน"}</Button>
            </form>
          </>
        );
    }
  }
}

function RecoveryResult({ title, tone, children, action }: {
  title: string;
  tone: "success" | "warning" | "info";
  children: string;
  action: ReactNode;
}): React.JSX.Element {
  return (
    <div className="space-y-6">
      <PublicFormStatus idPrefix="line-recovery-result" title={title} tone={tone}><p>{children}</p></PublicFormStatus>
      {action}
    </div>
  );
}

function RecoveryLinks(): React.JSX.Element {
  return (
    <div className="space-y-3">
      <Link className={buttonClassName({ className: "w-full" })} href="/recover">ดูวิธีกู้คืนบัญชี</Link>
      <Link className={buttonClassName({ variant: "secondary", className: "w-full" })} href="/login">ไปหน้าเข้าสู่ระบบ</Link>
    </div>
  );
}
