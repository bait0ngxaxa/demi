"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { ConfirmableActionForm } from "@/components/ui/confirmable-action-form";
import { EmptyState } from "@/components/ui/empty-state";
import { Input, inputClassName } from "@/components/ui/input";
import { InPlaceRefreshButton } from "@/components/ui/in-place-refresh";
import { PageHeader } from "@/components/ui/page-header";
import { submitPreservingInput, useMutationActionState, withUnavailableAsUnknown } from "@/components/ui/mutation-action-state";
import { clinicalFieldRule, FormErrorSummary, useFieldErrors, type FieldRule } from "@/components/ui/form-field-errors";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import { useLostFocus } from "@/components/ui/use-lost-focus";
import { PatientSelfSessionExpiredAlert } from "../patient-self-session-expired-alert";
import {
  PATIENT_SELF_MEASUREMENT_BLOOD_SUGAR_UNIT,
} from "@/modules/patient-self-measurements/domain/patient-self-measurement";
import type { OwnPatientSelfMeasurement } from "@/modules/patient-self-measurements/services/patient-self-measurement-service";
import type { PatientSelfMeasurementVisibleField } from "@/modules/patient-self-measurements/schemas/patient-self-measurement-schemas";
import type { ClinicalMeasurementKind } from "@/shared/clinical/clinical-value-limits";
import {
  createOwnPatientSelfMeasurementAction,
  deleteOwnPatientSelfMeasurementAction,
  refreshOwnPatientSelfMeasurementsAction,
  type PatientSelfMeasurementActionState,
  type PatientSelfMeasurementRefreshResult,
} from "@/modules/patient-self-measurements/transport/server-actions";

import { PatientSelfMeasurementRecordCard } from "./patient-self-measurement-values";

const idle: PatientSelfMeasurementActionState = { status: "IDLE" };
const createMeasurement = withUnavailableAsUnknown(createOwnPatientSelfMeasurementAction);
const deleteMeasurement = withUnavailableAsUnknown(deleteOwnPatientSelfMeasurementAction);

/**
 * An ended session, a missing permission or a conflict is answered without looking at the first request. Two refusals
 * do settle it, because the server has looked for the saved record: a field error, and a submission that saved other
 * values. `recovery` says how serious the state is for the page, not whether the outcome is known.
 */
function provesNothing(state: PatientSelfMeasurementActionState): boolean {
  return state.status === "ERROR" && state.recovery === "CRITICAL" && state.code !== "SUBMISSION_USED";
}

const NUMBER_FIELDS = [
  { name: "weight", kind: "weight", label: "น้ำหนัก (กก.)", step: "0.1" },
  { name: "bloodSugar", kind: "bloodSugar", label: `ระดับน้ำตาลในเลือด (${PATIENT_SELF_MEASUREMENT_BLOOD_SUGAR_UNIT})`, step: "1" },
  { name: "systolicBloodPressure", kind: "systolicBloodPressure", label: "ความดันตัวบน (mmHg)", step: "1" },
  { name: "diastolicBloodPressure", kind: "diastolicBloodPressure", label: "ความดันตัวล่าง (mmHg)", step: "1" },
] as const satisfies readonly { name: string; kind: ClinicalMeasurementKind; label: string; step: string }[];

const FIELD_RULES: Partial<Record<PatientSelfMeasurementVisibleField, FieldRule>> = {
  measuredAt: { label: "วันและเวลาที่วัด", required: "กรุณาเลือกวันและเวลาที่วัด" },
  ...Object.fromEntries(NUMBER_FIELDS.map(({ kind, name }) => [name, clinicalFieldRule(kind)])),
  note: { label: "บันทึกเพิ่มเติม" },
};
const VALUE_FIELDS = NUMBER_FIELDS.map(({ name }) => name);

function submissionPayloadSignature(formData: FormData): string {
  return JSON.stringify(
    Array.from(formData.entries())
      .filter(([name]) => name !== "submissionNonce")
      .map(([name, value]) => [name, typeof value === "string" ? value : value.name]),
  );
}

function CreateForm({ nonce, defaultMeasuredAt, onSubmissionStart, onAttentionChange }: {
  nonce: string;
  defaultMeasuredAt: string;
  onSubmissionStart: () => void;
  onAttentionChange: (requiresAttention: boolean) => void;
}): React.JSX.Element {
  const prefix = useId();
  const nextSubmissionId = useRef(0);
  const activeSubmissionId = useRef<number | null>(null);
  const [currentSubmissionId, setCurrentSubmissionId] = useState<number | null>(null);
  const [settledResult, setSettledResult] = useState<{ submissionId: number; result: PatientSelfMeasurementActionState } | null>(null);
  const [confirmedPayload, setConfirmedPayload] = useState<string | null>(null);
  const [consumedNonce, setConsumedNonce] = useState<string | null>(null);
  /** The nonce on the page when a submission was refused as used. It can already differ from the one that was sent. */
  const [nonceAtUsedRefusal, setNonceAtUsedRefusal] = useState<string | null>(null);
  const requestInFlight = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);
  const [draftSignature, setDraftSignature] = useState<string | null>(null);
  const trackedAction = useCallback(async (
    previous: PatientSelfMeasurementActionState,
    formData: FormData,
  ): Promise<PatientSelfMeasurementActionState> => {
    try {
      const result = await createMeasurement(previous, formData);
      const submissionId = activeSubmissionId.current;
      if (submissionId !== null && result.status !== "IDLE") setSettledResult({ submissionId, result });
      if (result.status === "SUCCESS") setConfirmedPayload(submissionPayloadSignature(formData));
      if (result.status === "SUCCESS" || (result.status === "ERROR" && result.code === "SUBMISSION_USED")) {
        const submittedNonce = formData.get("submissionNonce");
        if (typeof submittedNonce === "string") setConsumedNonce(submittedNonce);
      }
      if (result.status === "ERROR" && result.code === "SUBMISSION_USED") {
        setNonceAtUsedRefusal(formRef.current?.querySelector<HTMLInputElement>('[name="submissionNonce"]')?.value ?? null);
      }
      return result;
    } finally {
      requestInFlight.current = false;
    }
  }, []);
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useMutationActionState(trackedAction, idle, { provesNothing });
  const fieldErrors = useFieldErrors<PatientSelfMeasurementVisibleField>({
    atLeastOne: VALUE_FIELDS,
    bloodPressure: { systolic: "systolicBloodPressure", diastolic: "diastolicBloodPressure" },
    formRef,
    result: state,
    rules: FIELD_RULES,
  });
  const [loadingLatest, startLoadingLatest] = useTransition();
  const [loadFailure, setLoadFailure] = useState<{ message: string; loginHref?: string } | null>(null);
  const feedbackRef = useLostFocus(formRef, pending || loadingLatest);
  const currentOutcome = currentSubmissionId === null || (
    settledResult?.submissionId === currentSubmissionId && settledResult.result === state
  );
  const nonceConsumed = consumedNonce === nonce;
  const submissionUsed = state.status === "ERROR" && state.code === "SUBMISSION_USED";
  // The conflict answer says that nothing was saved, which a resend cannot know. The refusal of a used submission goes
  // when the page brings a new nonce after it.
  const currentError = state.status === "ERROR" && currentOutcome
    && !(unknownOutcome && state.code === "CONFLICT") && !(submissionUsed && nonceAtUsedRefusal !== nonce) ? state : null;
  const currentSuccess = state.status === "SUCCESS" && currentOutcome && (
    currentSubmissionId === null || draftSignature === confirmedPayload
  ) ? state : null;
  const showsUsedRefusal = submissionUsed && currentError !== null;
  // Saved, but no new nonce arrived with the answer: the next record needs a refresh of the page.
  const needsRefresh = showsUsedRefusal || (nonceConsumed && state.status === "SUCCESS" && state.refreshFailed === true);
  const sameConfirmedDraft = Boolean(
    currentSuccess && currentSubmissionId !== null && draftSignature === confirmedPayload,
  );
  const canStartNewRecord = sameConfirmedDraft && !nonceConsumed;
  const loadLatest = (): void => {
    if (loadingLatest) return;
    setLoadFailure(null);
    startLoadingLatest(async () => {
      let result: PatientSelfMeasurementRefreshResult = { status: "ERROR", message: "ยังโหลดข้อมูลล่าสุดไม่ได้ กรุณาลองอีกครั้ง" };
      try {
        result = await refreshOwnPatientSelfMeasurementsAction();
      } catch (error) {
        unstable_rethrow(error);
      }
      const failure = result.status === "ERROR" ? result : null;
      startLoadingLatest(() => setLoadFailure(failure));
    });
  };
  const startNewRecord = (): void => {
    if (!canStartNewRecord || pending || unknownOutcome || requestInFlight.current) return;
    const form = formRef.current;
    if (!form) return;
    const currentSignature = submissionPayloadSignature(new FormData(form));
    if (currentSignature !== confirmedPayload) {
      setDraftSignature(currentSignature);
      return;
    }
    form.reset();
    setDraftSignature(submissionPayloadSignature(new FormData(form)));
    setConfirmedPayload(null);
    setSettledResult(null);
  };
  useLayoutEffect(() => {
    onAttentionChange(pending || unknownOutcome || currentError?.recovery === "CRITICAL");
  }, [currentError, onAttentionChange, pending, unknownOutcome]);

  return (
    <form action={action} className="space-y-4" onSubmit={(event) => {
      if (pending || unknownOutcome || requestInFlight.current) {
        event.preventDefault();
        return;
      }
      const signature = submissionPayloadSignature(new FormData(event.currentTarget));
      setDraftSignature(signature);
      if (nonceConsumed) {
        event.preventDefault();
        return;
      }
      if (signature === confirmedPayload) {
        event.preventDefault();
        return;
      }
      if (!fieldErrors.validate(event.currentTarget)) {
        event.preventDefault();
        return;
      }
      const requestId = ++nextSubmissionId.current;
      activeSubmissionId.current = requestId;
      setCurrentSubmissionId(requestId);
      setSettledResult(null);
      setLoadFailure(null);
      requestInFlight.current = true;
      onSubmissionStart();
      submitPreservingInput(action)(event);
    }} {...fieldErrors.formProps} onChange={(event) => {
      fieldErrors.formProps.onChange(event);
      setDraftSignature(submissionPayloadSignature(new FormData(event.currentTarget)));
    }} ref={formRef}>
      <input name="submissionNonce" type="hidden" value={nonce} />
      <input name="bloodSugarUnit" type="hidden" value={PATIENT_SELF_MEASUREMENT_BLOOD_SUGAR_UNIT} />
      <fieldset className="space-y-4" disabled={pending || unknownOutcome}>
        <div className="space-y-2">
          <label className="block text-sm font-medium" htmlFor={`${prefix}-time`}>วันและเวลาที่วัด</label>
          <Input defaultValue={defaultMeasuredAt} id={`${prefix}-time`} name="measuredAt" required type="datetime-local" {...fieldErrors.inputProps("measuredAt", `${prefix}-time-help`)} />
          {fieldErrors.renderError("measuredAt")}
          <p className="text-sm text-text-muted" id={`${prefix}-time-help`}>ไม่เกินเวลาปัจจุบัน</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {NUMBER_FIELDS.map((field) => (
            <div className="space-y-2" key={field.name}>
              <label className="block text-sm font-medium" htmlFor={`${prefix}-${field.name}`}>{field.label}</label>
              <Input id={`${prefix}-${field.name}`} inputMode="decimal" name={field.name} step={field.step} type="number" {...fieldErrors.inputProps(field.name)} />
              {fieldErrors.renderError(field.name)}
              {field.name === "bloodSugar" ? (
                <p className="text-sm text-text-muted">กรอกค่าหน่วย mg/dL เท่านั้น ถ้าเครื่องแสดง mmol/L ให้สอบถามเจ้าหน้าที่</p>
              ) : null}
            </div>
          ))}
        </div>
        <div className="space-y-2">
          <label className="block text-sm font-medium" htmlFor={`${prefix}-note`}>บันทึกเพิ่มเติม (ไม่บังคับ)</label>
          <textarea className={`${inputClassName} py-3`} id={`${prefix}-note`} maxLength={1000} name="note" rows={3} {...fieldErrors.inputProps("note")} />
          {fieldErrors.renderError("note")}
        </div>
      </fieldset>
      <p className="text-sm text-text-muted">กรอกอย่างน้อยหนึ่งค่า</p>
      <div className="space-y-4 rounded-panel empty:hidden focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring" ref={feedbackRef} tabIndex={-1}>
        {currentError?.loginHref ? (
          <PatientSelfSessionExpiredAlert href={currentError.loginHref} message={currentError.message} />
        ) : currentError || !fieldErrors.fromServer ? (
          <FormErrorSummary errors={fieldErrors} />
        ) : null}
        {showsUsedRefusal ? (
          <>
            {loadFailure?.loginHref ? (
              <PatientSelfSessionExpiredAlert href={loadFailure.loginHref} message={loadFailure.message} />
            ) : loadFailure ? <Alert role="alert" variant="warning">{loadFailure.message}</Alert> : null}
            <Button loading={loadingLatest} onClick={loadLatest} size="compact" type="button" variant="secondary">{loadingLatest ? "กำลังโหลด..." : "โหลดข้อมูลล่าสุด"}</Button>
          </>
        ) : null}
        {currentSuccess || (nonceConsumed && !submissionUsed) ? (
          <div role="status">
            <Alert role="none" variant="success">
              <p>{currentSuccess?.message ?? "บันทึกข้อมูลที่ส่งก่อนหน้าแล้ว"}</p>
              {needsRefresh ? (
                <>
                  <p className="mt-1">ยังโหลดข้อมูลล่าสุดไม่ได้ กรุณาโหลดข้อมูลก่อนบันทึกรายการถัดไป</p>
                  <InPlaceRefreshButton className="mt-3" size="compact" variant="secondary">โหลดข้อมูลล่าสุด</InPlaceRefreshButton>
                </>
              ) : nonceConsumed ? <p className="mt-1">กำลังเตรียมรายการถัดไป</p> : null}
            </Alert>
          </div>
        ) : null}
        <UnknownOutcomeAlert active={unknownOutcome} recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
      </div>
      {canStartNewRecord ? (
        <Button onClick={startNewRecord} type="button" variant="ghost">เริ่มบันทึกครั้งใหม่</Button>
      ) : (
        <Button disabled={pending || unknownOutcome || nonceConsumed || sameConfirmedDraft} loading={pending} type="submit">
          {pending ? "กำลังบันทึก..." : nonceConsumed && !needsRefresh ? "กำลังเตรียมรายการถัดไป..." : "บันทึก"}
        </Button>
      )}
    </form>
  );
}

function DeleteForm({ measurementId }: { measurementId: string }): React.JSX.Element {
  const [state, action, pending] = useMutationActionState(deleteMeasurement, idle);
  const resultRef = useRef<HTMLDivElement>(null);
  const refreshFailed = state.status === "SUCCESS" && state.refreshFailed === true;

  useEffect(() => {
    if (refreshFailed) resultRef.current?.focus();
  }, [refreshFailed]);

  // The refreshed list no longer has this record. Until it arrives, the record cannot be deleted again.
  if (state.status === "SUCCESS") {
    return (
      <div className="focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring" ref={resultRef} role="status" tabIndex={-1}>
        <p className="text-sm text-text">{refreshFailed ? `${state.message} แต่ยังโหลดข้อมูลล่าสุดไม่ได้` : state.message}</p>
        {refreshFailed ? <InPlaceRefreshButton className="mt-3" size="compact" variant="secondary">โหลดข้อมูลล่าสุด</InPlaceRefreshButton> : null}
      </div>
    );
  }

  return (
    <ConfirmableActionForm
      action={action}
      confirmation={{
        title: "ลบรายการที่บันทึกเองนี้หรือไม่",
        description: "ลบได้ภายใน 24 ชั่วโมงหลังบันทึก",
        confirmLabel: "ลบรายการ",
      }}
      outcome={state.status === "ERROR" ? "error" : "idle"}
      pending={pending}
      resultKey={state}
    >
      <input name="measurementId" type="hidden" value={measurementId} />
      <Button loading={pending} size="compact" type="submit" variant="danger">{pending ? "กำลังลบ..." : "ลบ"}</Button>
      {state.status === "ERROR" ? state.loginHref ? <PatientSelfSessionExpiredAlert href={state.loginHref} message={state.message} /> : <p className="mt-2 text-sm text-danger" role="alert">{state.message}</p> : null}
    </ConfirmableActionForm>
  );
}

function CreateDisclosure({ initiallyOpen, nonce, defaultMeasuredAt }: {
  initiallyOpen: boolean;
  nonce: string;
  defaultMeasuredAt: string;
}): React.JSX.Element {
  const details = useRef<HTMLDetailsElement>(null);
  const [initialOpen] = useState(initiallyOpen);
  // Lock synchronously on submit so the disclosure cannot close before pending state is committed.
  const critical = useRef(false);
  const [locked, setLocked] = useState(false);

  const onSubmissionStart = useCallback(() => {
    critical.current = true;
    setLocked(true);
    if (details.current) details.current.open = true;
  }, []);
  const onAttentionChange = useCallback((requiresAttention: boolean) => {
    critical.current = requiresAttention;
    setLocked(requiresAttention);
    if (requiresAttention && details.current) details.current.open = true;
  }, []);

  return <section aria-labelledby="measurement-create-heading">
    <details
      ref={details}
      className="group min-w-0 rounded-panel border border-border bg-surface"
      open={initialOpen}
      onToggle={(event) => {
        if (critical.current && !event.currentTarget.open) event.currentTarget.open = true;
      }}
    >
      <summary
        aria-disabled={locked || undefined}
        className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 rounded-panel px-5 py-3 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring sm:px-7 [&::-webkit-details-marker]:hidden"
        onClick={(event) => { if (critical.current) event.preventDefault(); }}
      >
        <span className="font-semibold text-brand-strong" id="measurement-create-heading">บันทึกค่าใหม่</span>
        <svg aria-hidden="true" className="size-5 shrink-0 text-brand-strong transition-transform group-open:rotate-180 motion-reduce:transition-none" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" viewBox="0 0 20 20">
          <path d="m5 8 5 5 5-5" />
        </svg>
      </summary>
      <div className="space-y-4 border-t border-border px-5 pb-5 pt-5 sm:px-7 sm:pb-7">
        <CreateForm defaultMeasuredAt={defaultMeasuredAt} nonce={nonce} onAttentionChange={onAttentionChange} onSubmissionStart={onSubmissionStart} />
      </div>
    </details>
  </section>;
}

export function PatientSelfMeasurementWorkspace({ items, nonce, defaultMeasuredAt, nextCursor, hasCursor }: {
  items: readonly OwnPatientSelfMeasurement[];
  nonce: string;
  defaultMeasuredAt: string;
  nextCursor: string | null;
  hasCursor: boolean;
}): React.JSX.Element {
  return (
    <div className="min-w-0 max-w-3xl space-y-6">
      <PageHeader
        breadcrumbs={[{ href: "/app/personal", label: "พื้นที่ส่วนตัว" }, { label: "ค่าที่วัดเอง" }]}
        description="น้ำหนัก น้ำตาล และความดันที่วัดเอง"
        title="ค่าที่วัดเอง"
      />
      <CreateDisclosure defaultMeasuredAt={defaultMeasuredAt} initiallyOpen={items.length === 0} nonce={nonce} />
      <section aria-labelledby="measurement-history" className="space-y-4">
        <h2 className="text-lg font-semibold" id="measurement-history">รายการที่บันทึกไว้</h2>
        {items.length === 0 ? (
          <EmptyState title="ยังไม่มีรายการที่บันทึกเอง" />
        ) : (
          <ul aria-label="ประวัติค่าวัดที่บันทึกเอง" className="space-y-3">
            {items.map((item) => (
              <PatientSelfMeasurementRecordCard as="li" item={item} key={item.measurementId}>
                {item.canDelete ? <DeleteForm measurementId={item.measurementId} /> : null}
              </PatientSelfMeasurementRecordCard>
            ))}
          </ul>
        )}
        {hasCursor || nextCursor ? (
          <nav aria-label="หน้าในประวัติการวัดด้วยตนเอง" className="mt-5 flex flex-wrap gap-3">
            {hasCursor ? (
              <Link className={buttonClassName({ variant: "secondary", size: "compact" })} href="/app/personal/measurements#measurement-history">
                กลับไปรายการล่าสุด
              </Link>
            ) : null}
            {nextCursor ? (
              <Link
                className={buttonClassName({ variant: "secondary", size: "compact" })}
                href={`/app/personal/measurements?cursor=${encodeURIComponent(nextCursor)}#measurement-history`}
                prefetch={false}
                rel="next"
              >
                ดูรายการเก่ากว่า
              </Link>
            ) : null}
          </nav>
        ) : null}
      </section>
    </div>
  );
}
