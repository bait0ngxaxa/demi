"use client";

import { useEffect, useRef, useState, useTransition, type FormEvent } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { LineAccountLink } from "@/components/line/line-account-navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormErrorSummary, useFieldErrors, type FieldRule } from "@/components/ui/form-field-errors";
import { Input } from "@/components/ui/input";
import { notify } from "@/components/ui/notify";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import type { OwnContactSetting } from "@/modules/account-settings/services/contact-setting-service";
import type { OwnMedicationLineReminderPreference } from "@/modules/medications/services/medication-line-reminder-preference-service";
import type { OwnAppointmentLineNotificationPreference } from "@/modules/appointments/services/appointment-line-notification-preference-service";
import { CONTACT_EMAIL_MAX_LENGTH, contactEmailSchema, type ContactEmailVisibleField } from "@/modules/account-settings/schemas/contact-setting-schema";
import { saveOwnContactEmailAction, setMedicationLineRemindersAction, type ContactEmailActionState } from "@/modules/account-settings/transport/server-actions";
import { isSessionExpired } from "@/shared/errors/session-expired";
import { firstSchemaError } from "@/shared/forms/field-errors";
import { AppointmentNotificationPreference } from "../../line/account/appointment-notification-preference";

const idle: ContactEmailActionState = { status: "IDLE" };
const EMAIL_RULES: Record<ContactEmailVisibleField, FieldRule> = {
  email: { label: "อีเมล", check: (value) => firstSchemaError(contactEmailSchema, value) },
};

function MedicationReminderPreference({ initial }: { initial: OwnMedicationLineReminderPreference }): React.JSX.Element {
  const [enabled, setEnabled] = useState(initial.enabled);
  const [canEnable] = useState(initial.canEnable);
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [unknownOutcome, setUnknownOutcome] = useState(false);
  function toggle(): void {
    setMessage(null);
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof setMedicationLineRemindersAction>>;
      try {
        result = await setMedicationLineRemindersAction(!enabled);
      } catch {
        setUnknownOutcome(true);
        return;
      }
      if (result.status === "SUCCESS") setEnabled(result.enabled);
      else if (result.code === "UNAVAILABLE") setUnknownOutcome(true);
      else setMessage(result.message);
    });
  }
  return <section className="mt-5 border-t border-border pt-5" aria-labelledby="medication-line-reminder-heading">
    <h2 className="text-lg font-semibold text-text" id="medication-line-reminder-heading">การแจ้งเตือนยา</h2>
    <p className="mt-2 text-sm leading-6 text-text-muted">แจ้งทาง LINE ตามเวลาที่คุณตั้งไว้ ข้อความไม่ระบุชื่อยา</p>
    <p className="mt-2 text-sm font-medium text-text" aria-live="polite">สถานะ: {enabled ? "เปิด" : "ปิด"}</p>
    {!canEnable && !enabled ? <p className="mt-2 text-sm text-text-muted">เชื่อมบัญชี LINE ก่อนจึงจะเปิดการแจ้งเตือนได้ <LineAccountLink className="font-medium text-brand-strong underline underline-offset-4">จัดการบัญชี LINE</LineAccountLink></p> : null}
    {message ? <Alert className="mt-3" variant="warning">{message}</Alert> : null}
    <UnknownOutcomeAlert active={unknownOutcome} className="mt-3" recovery={{ kind: "reload" }} />
    <Button className="mt-3" disabled={pending || unknownOutcome || (!enabled && !canEnable)} loading={pending} onClick={toggle} type="button" variant="secondary">{enabled ? "ปิดการแจ้งเตือนยา" : "เปิดการแจ้งเตือนยา"}</Button>
  </section>;
}

export function ContactSettingsForm({ initial, patient }: { initial: OwnContactSetting; patient: { appointment: OwnAppointmentLineNotificationPreference; medication: OwnMedicationLineReminderPreference | null } | null }): React.JSX.Element {
  const [email, setEmail] = useState(initial.email ?? "");
  const [version, setVersion] = useState(initial.version);
  // The saved email stays in the field, so only a changed email can be submitted (SAVE-STATE).
  const [savedEmail, setSavedEmail] = useState((initial.email ?? "").trim());
  const dirty = email.trim() !== savedEmail;
  const [pending, startTransition] = useTransition();
  const [answer, setAnswer] = useState<ContactEmailActionState>(idle);
  const [unknownOutcome, setUnknownOutcome] = useState(false);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const formRef = useRef<HTMLFormElement>(null);
  const fieldErrors = useFieldErrors<ContactEmailVisibleField>({ formRef, result: answer, rules: EMAIL_RULES });
  // The field always shows what was sent until the answer arrives, so the answer cannot replace a newer edit.
  const locked = pending || unknownOutcome;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  function save(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (inFlightRef.current || unknownOutcome || !dirty || !fieldErrors.validate(event.currentTarget)) return;
    inFlightRef.current = true;
    setAnswer(idle);
    startTransition(async () => {
      let result: ContactEmailActionState | null = null;
      try {
        result = await saveOwnContactEmailAction({ email, expectedVersion: version });
      } catch (error) {
        // A lost request proves nothing, so it has no result.
        unstable_rethrow(error);
      }
      if (!mountedRef.current) return;
      // In the transition, so the field is unlocked in the same render that shows and focuses its error.
      startTransition(() => settle(result));
    });
  }

  function settle(result: ContactEmailActionState | null): void {
    if (result === null || result.status === "IDLE" || (result.status === "ERROR" && result.code === "UNAVAILABLE")) {
      setUnknownOutcome(true);
      return;
    }
    inFlightRef.current = false;
    setAnswer(result);
    if (result.status === "SUCCESS") {
      setEmail(result.email ?? "");
      setSavedEmail((result.email ?? "").trim());
      setVersion(result.version);
      notify.success("บันทึกอีเมลแล้ว");
    } else if (result.code === "CONFLICT") {
      notify.warning("ข้อมูลเปลี่ยนแปลงแล้ว โปรดโหลดข้อมูลล่าสุด");
    } else if (result.code === "FORBIDDEN" && !isSessionExpired(result)) {
      notify.error("บัญชีนี้ไม่มีสิทธิ์แก้ไขการตั้งค่า");
    }
  }

  return <div className="min-w-0 max-w-4xl space-y-8">
    <section aria-labelledby="contact-settings-heading">
      <h2 className="text-xl font-semibold text-text" id="contact-settings-heading">ข้อมูลติดต่อ</h2>
      <form className="mt-4 space-y-4" onSubmit={save} ref={formRef} {...fieldErrors.formProps}>
        <div className="max-w-xl">
          <label className="mb-2 block text-sm font-medium text-text" htmlFor="contact-email">อีเมลสำหรับติดต่อ</label>
          <Input autoComplete="email" disabled={locked} id="contact-email" maxLength={CONTACT_EMAIL_MAX_LENGTH} onChange={(event) => setEmail(event.currentTarget.value)} type="email" value={email} {...fieldErrors.inputProps("email", "contact-email-help")} />
          {fieldErrors.renderError("email")}
          <p className="mt-2 text-sm leading-6 text-text-muted" id="contact-email-help">ใช้สำหรับติดต่อเท่านั้น ไม่ใช้เข้าสู่ระบบ</p>
        </div>
        {/* A success is announced by its Toast; other messages keep the Alert's live role. */}
        {answer.status === "SUCCESS" && !dirty ? <Alert role="none" variant="success">บันทึกอีเมลติดต่อแล้ว</Alert> : null}
        {answer.status === "ERROR" && answer.code === "CONFLICT" ? (
          <Alert role="alert" variant="warning">
            <p>{answer.message}</p>
            <Button className="mt-3" onClick={() => window.location.reload()} size="compact" type="button" variant="secondary">โหลดข้อมูลล่าสุด</Button>
          </Alert>
        ) : <FormErrorSummary errors={fieldErrors} />}
        <UnknownOutcomeAlert active={unknownOutcome} recovery={{ kind: "reload", label: "โหลดและตรวจสอบข้อมูลล่าสุด", message: "ระบบยังยืนยันผลการบันทึกไม่ได้ กรุณาโหลดข้อมูลล่าสุดเพื่อตรวจสอบก่อนบันทึกอีกครั้ง" }} />
        <Button disabled={!dirty || locked} loading={pending} type="submit">{pending ? "กำลังบันทึก..." : "บันทึกข้อมูลติดต่อ"}</Button>
      </form>
    </section>
    {patient ? <section aria-labelledby="notification-settings-heading" className="border-t border-border pt-6">
      <h2 className="text-xl font-semibold text-text" id="notification-settings-heading">การแจ้งเตือน</h2>
      <AppointmentNotificationPreference initial={patient.appointment} />
      {patient.medication ? <MedicationReminderPreference initial={patient.medication} /> : <p className="mt-5 text-sm text-text-muted">ยังเปิดการแจ้งเตือนยาไม่ได้</p>}
    </section> : null}
    {patient ? <section aria-labelledby="phone-settings-heading" className="border-t border-border pt-6">
      <h2 className="text-xl font-semibold text-text" id="phone-settings-heading">เบอร์โทรศัพท์ผู้ป่วย</h2>
      <p className="mt-2 text-sm leading-6 text-text-muted">แก้ไขเบอร์โทรศัพท์ได้ที่ข้อมูลของฉัน</p>
      <Link className="mt-3 inline-flex min-h-11 items-center rounded-control font-medium text-brand-strong underline underline-offset-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring" href="/app/personal/profile">ไปที่ข้อมูลของฉัน</Link>
    </section> : null}
  </div>;
}
