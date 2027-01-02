"use client";

import { useState } from "react";

import { useMutationActionState, withUnavailableAsUnknown } from "@/components/ui/mutation-action-state";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import {
  setAppointmentLineNotificationPreferenceAction,
  type AppointmentLineNotificationPreferenceActionState,
} from "@/modules/appointments/transport/appointment-line-notification-actions";

const initialState: AppointmentLineNotificationPreferenceActionState = { status: "IDLE" };
const savePreference = withUnavailableAsUnknown(setAppointmentLineNotificationPreferenceAction);

export type AppointmentNotificationPreferenceView = {
  enabled: boolean;
  canEnable: boolean;
};

export function AppointmentNotificationPreference({
  initial,
}: {
  initial: AppointmentNotificationPreferenceView;
}): React.JSX.Element {
  // The last confirmed answer: a later refusal must not bring back the value from before it.
  const [confirmed, setConfirmed] = useState<AppointmentNotificationPreferenceView | null>(null);
  const [state, formAction, pending, unknownOutcome] = useMutationActionState(
    async (previous: AppointmentLineNotificationPreferenceActionState, formData: FormData) => {
      const answer = await savePreference(previous, formData);
      if (answer.status === "SUCCESS") setConfirmed({ enabled: answer.enabled, canEnable: answer.canEnable });
      return answer;
    },
    initialState,
  );
  const { enabled, canEnable } = confirmed ?? initial;

  return (
    <section
      className="mt-5 rounded-panel border border-line bg-surface p-5 sm:p-7"
      aria-labelledby="appointment-notification-preference"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="appointment-notification-preference" className="text-xl font-semibold">
          แจ้งเตือนนัดหมายผ่าน LINE
        </h2>
        <p className="rounded-control bg-surface-muted px-3 py-1 text-sm font-semibold">
          สถานะ: {enabled ? "เปิด" : "ปิด"}
        </p>
      </div>
      <p className="type-readable mt-4 text-sm text-muted">แจ้งเมื่อมีการสร้าง เปลี่ยนแปลง หรือยกเลิกนัดหมาย ข้อความไม่มีรายละเอียดสุขภาพ</p>
      <p className="type-readable mt-2 text-sm text-muted">อสม. จะได้รับแจ้งเมื่อมีผู้ป่วยที่ได้รับมอบหมายใหม่ด้วย</p>
      {!canEnable && !enabled ? (
        <p className="mt-4 rounded-control bg-surface-muted px-4 py-3 text-sm text-ink">
          เชื่อมบัญชี LINE ก่อน จึงจะเปิดการแจ้งเตือนได้
        </p>
      ) : null}
      {state.status === "ERROR" && !unknownOutcome ? (
        <p className="mt-4 rounded-control bg-danger-soft px-4 py-3 text-sm text-danger" role="alert">
          {state.message}
        </p>
      ) : null}
      {state.status === "SUCCESS" && !unknownOutcome ? (
        <p className="mt-4 text-sm text-success" role="status" aria-live="polite">
          {state.enabled ? "เปิดการแจ้งเตือนแล้ว" : "ปิดการแจ้งเตือนแล้ว"}
        </p>
      ) : null}
      <UnknownOutcomeAlert className="mt-4" active={unknownOutcome} recovery={{ kind: "reload" }} />
      <form action={formAction} className="mt-4">
        <input type="hidden" name="enabled" value={enabled ? "false" : "true"} />
        <button
          type="submit"
          disabled={pending || unknownOutcome || (!enabled && !canEnable)}
          className="inline-flex min-h-12 w-full items-center justify-center rounded-control bg-brand px-5 py-3 text-center font-semibold text-white hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus-ring sm:w-auto"
        >
          {pending ? "กำลังบันทึก…" : enabled ? "ปิดการแจ้งเตือน" : "เปิดการแจ้งเตือน"}
        </button>
      </form>
    </section>
  );
}
