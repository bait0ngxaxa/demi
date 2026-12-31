"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { AssigneeSearchPicker, type AssigneeOption } from "@/components/assignee/assignee-search-picker";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { ConfirmableActionForm, type ConfirmableActionOutcome } from "@/components/ui/confirmable-action-form";
import { StickyActionBar } from "@/components/ui/sticky-action-bar";
import { StatusBadge } from "@/components/ui/status-badge";
import { submitPreservingInput, useMutationActionState } from "@/components/ui/mutation-action-state";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import type { PatientServiceRequestStatusView } from "@/modules/patient-service-requests/services/patient-service-request-service";
import type { PatientServiceCode, PatientServiceRequestSlot } from "@prisma/client";
import { PATIENT_SERVICE_REQUEST_NOTE_MAX_LENGTH } from "@/modules/patient-service-requests/domain/patient-service-definitions";
import {
  PREFERRED_DATE_PASSED_LABEL,
  formatPatientServicePreferredDate,
  formatPatientServiceRequestDate,
  patientServiceLabel,
  patientServiceRequestSlotLabel,
  patientServiceRequestStatusLabel,
  patientServiceRequestStatusVariant,
} from "@/modules/patient-service-requests/presentation/patient-service-request-presentation";
import {
  initialPatientServiceMutationActionState,
} from "@/modules/patient-service-requests/transport/action-state";
import { SavedRecordActions, SavedRecordCard } from "../saved-record-card";
import {
  createPatientServiceRequestAction,
  searchOwnServiceRequestOsmChoicesAction,
  withdrawOwnPatientServiceRequestAction,
} from "@/modules/patient-service-requests/transport/server-actions";

/** ADR-0023 SR-D3: the patient's assigned อสม. (by their Hospital relationship id), offered first. */
type PatientAssignedOsm = {
  relationshipId: string;
  displayName: string;
};

const NO_PREFERRED_OSM = "ให้โรงพยาบาลเลือก";

const SLOT_OPTIONS: readonly PatientServiceRequestSlot[] = ["MORNING", "AFTERNOON", "ANY"];

const inputClassName =
  "min-h-12 w-full rounded-control border border-border bg-surface px-4 py-2.5 text-base text-text outline-none focus:border-action-primary focus:ring-4 focus:ring-focus-ring disabled:cursor-not-allowed disabled:bg-surface-muted";

const serviceOptionClassName =
  "flex min-h-12 cursor-pointer items-center gap-3 rounded-control border border-border bg-surface px-4 py-3 text-base text-text transition-colors hover:not-has-[:disabled]:border-action-primary has-[:checked]:border-action-primary has-[:checked]:bg-brand-soft has-[:checked]:text-brand-strong has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-focus-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:border-border has-[:disabled]:bg-surface-muted has-[:disabled]:text-text-muted motion-reduce:transition-none";

const slotOptionClassName =
  "relative flex min-h-11 cursor-pointer items-center justify-center rounded-control px-2 py-2 text-center text-sm font-semibold text-text-muted transition-colors hover:bg-surface/70 hover:text-text has-[:checked]:bg-surface has-[:checked]:text-brand-strong has-[:checked]:shadow-surface has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-focus-ring has-[:disabled]:cursor-not-allowed has-[:disabled]:text-text-subtle has-[:disabled]:hover:bg-transparent motion-reduce:transition-none";

/** Shown beside a service that already has an open request; the server's duplicate check stays authoritative. */
export const OPEN_SERVICE_REQUEST_OPTION_NOTE = "มีคำขอที่รอดำเนินการอยู่แล้ว";

export function PatientServiceRequestForm({
  hospitalName,
  relationshipId,
  services,
  openServiceCodes = [],
  assignedOsm,
  preferredDateBounds,
}: {
  /** Named in the pinned submit bar below lg, where a page with several Hospitals repeats this form. */
  hospitalName: string;
  relationshipId: string;
  /** ADR-0029: the native DEMI services, in display order. */
  services: readonly PatientServiceCode[];
  /** Services with a PENDING or APPROVED request at this Hospital. */
  openServiceCodes?: readonly PatientServiceCode[];
  assignedOsm: PatientAssignedOsm | null;
  preferredDateBounds: { min: string; max: string };
}): React.JSX.Element {
  const assignedOption: AssigneeOption | null = assignedOsm
    ? { id: assignedOsm.relationshipId, displayName: assignedOsm.displayName }
    : null;
  // The assigned อสม. is preselected, as before; the Hospital's other อสม. are searched on the server.
  const [preferredOsm, setPreferredOsm] = useState<AssigneeOption | null>(assignedOption);
  const pickerFormId = `${useId()}-osm-picker`;
  const open = new Set(openServiceCodes);
  const [state, action, pending, unknownOutcome] = useMutationActionState(
    createPatientServiceRequestAction,
    initialPatientServiceMutationActionState,
  );
  const formRef = useRef<HTMLFormElement>(null);
  // A new successful result resets the chosen อสม. with the rest of the form (adjusted while rendering).
  const [resetForState, setResetForState] = useState(state);
  if (resetForState !== state) {
    setResetForState(state);
    if (state.status === "SUCCESS") {
      setPreferredOsm(assignedOption);
    }
  }

  useEffect(() => {
    if (state.status === "SUCCESS") {
      formRef.current?.reset();
    }
  }, [state]);

  return (
    <form action={action} className="mt-5 space-y-4" onSubmit={submitPreservingInput(action)} ref={formRef}>
      <input name="relationshipId" type="hidden" value={relationshipId} />
      {/* One native radio group on every viewport: a single `serviceCode` field, no hidden duplicate. */}
      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-2 block text-sm font-semibold text-text">บริการที่ต้องการ</legend>
        <div className="grid gap-2 lg:grid-cols-3">
          {services.map((code) => {
            const alreadyOpen = open.has(code);
            return (
              <label className={serviceOptionClassName} key={code}>
                <input
                  className="size-5 shrink-0 accent-brand-strong"
                  disabled={alreadyOpen || pending || unknownOutcome}
                  name="serviceCode"
                  required
                  type="radio"
                  value={code}
                />
                <span className="min-w-0 flex-1">
                  <span className="block break-words font-semibold">{patientServiceLabel(code)}</span>
                  {alreadyOpen ? <span className="mt-0.5 block break-words text-sm font-normal">{OPEN_SERVICE_REQUEST_OPTION_NOTE}</span> : null}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <label className="block text-sm font-semibold text-text" htmlFor={`preferred-date-${relationshipId}`}>
            วันที่สะดวก
          </label>
          <input
            className={inputClassName}
            disabled={pending || unknownOutcome}
            id={`preferred-date-${relationshipId}`}
            max={preferredDateBounds.max}
            min={preferredDateBounds.min}
            name="preferredDate"
            required
            type="date"
          />
          <p className="text-sm leading-6 text-text-muted">เลือกได้ตั้งแต่พรุ่งนี้ถึง 60 วันข้างหน้า</p>
        </div>
        <fieldset className="min-w-0 space-y-2">
          <legend className="mb-2 block text-sm font-semibold text-text">ช่วงเวลาที่สะดวก</legend>
          {/* A three-segment control built from native radios: one `preferredSlot` field on every viewport. */}
          <div className="grid grid-cols-3 gap-1 rounded-panel bg-surface-muted p-1">
            {SLOT_OPTIONS.map((slot) => (
              <label className={slotOptionClassName} key={slot}>
                <input
                  className="sr-only"
                  disabled={pending || unknownOutcome}
                  name="preferredSlot"
                  required
                  type="radio"
                  value={slot}
                />
                <span className="break-words">{patientServiceRequestSlotLabel(slot)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <div className="space-y-2">
        <p className="block text-sm font-semibold text-text" id={`preferred-osm-${relationshipId}`}>
          อสม.ที่ต้องการ <span className="font-normal text-text-muted">(ไม่บังคับ)</span>
        </p>
        <input name="preferredOsmRelationshipId" readOnly type="hidden" value={preferredOsm?.id ?? ""} />
        <AssigneeSearchPicker
          disabled={pending || unknownOutcome}
          formId={pickerFormId}
          hospitalId={relationshipId}
          inputName={`preferred-osm-${relationshipId}`}
          noneOption={NO_PREFERRED_OSM}
          onSelect={setPreferredOsm}
          pinned={assignedOption ? { option: assignedOption, label: "อสม. ผู้ดูแลของคุณ" } : null}
          search={(query, page) => searchOwnServiceRequestOsmChoicesAction(relationshipId, query, page)}
          searchLabel="ค้นหา อสม. ท่านอื่นของโรงพยาบาล"
          selected={preferredOsm}
          variant="osm"
        />
        <p className="text-sm leading-6 text-text-muted">
          เลือก อสม. ท่านอื่นได้ สำหรับครั้งนี้เท่านั้น
        </p>
      </div>

      <div className="space-y-2">
        <label className="block text-sm font-semibold text-text" htmlFor={`note-${relationshipId}`}>
          หมายเหตุถึงโรงพยาบาล <span className="font-normal text-text-muted">(ไม่บังคับ)</span>
        </label>
        <textarea
          className={`${inputClassName} min-h-24 py-3`}
          disabled={pending || unknownOutcome}
          id={`note-${relationshipId}`}
          maxLength={PATIENT_SERVICE_REQUEST_NOTE_MAX_LENGTH}
          name="note"
        />
      </div>

      {state.status === "SUCCESS" ? (
        <Alert variant="success">
          <p className="font-semibold">ส่งคำขอแล้ว รอโรงพยาบาลยืนยันวันเวลา</p>
        </Alert>
      ) : null}
      {state.status === "ERROR" ? <Alert variant="danger">{state.message}</Alert> : null}
      <UnknownOutcomeAlert active={unknownOutcome} recovery={{ kind: "review", label: "ตรวจสอบรายการคำขอล่าสุด" }} />

      {/* Last descendant of the form, so below lg the submit stays on screen while the form is (DESIGN.md). */}
      <StickyActionBar summary={<span className="lg:hidden">{hospitalName}</span>}>
        <Button disabled={pending || unknownOutcome} loading={pending} type="submit">
          {pending ? "กำลังส่งคำขอ..." : "ส่งคำขอรับบริการ"}
        </Button>
      </StickyActionBar>
    </form>
  );
}

export function WithdrawPatientServiceRequestButton({
  request,
  hospitalName,
  returnFocusTarget,
}: {
  request: PatientServiceRequestStatusView;
  hospitalName: string;
  returnFocusTarget: () => HTMLElement | null;
}): React.JSX.Element {
  const [state, action, pending, unknownOutcome] = useMutationActionState(
    withdrawOwnPatientServiceRequestAction,
    initialPatientServiceMutationActionState,
  );
  const resultRef = useRef<HTMLParagraphElement>(null);
  const canWithdraw = request.status === "PENDING" || request.status === "APPROVED";
  const outcome: ConfirmableActionOutcome = unknownOutcome
    ? "unknown"
    : state.status === "SUCCESS" ? "success" : state.status === "ERROR" ? "error" : "idle";
  const preferredVisit = request.preferredDate && request.preferredSlot
    ? `${formatPatientServicePreferredDate(request.preferredDate)} · ${patientServiceRequestSlotLabel(request.preferredSlot)}`
    : "ไม่ระบุ";

  if (!canWithdraw) {
    return <></>;
  }

  return (
    <div>
      <ConfirmableActionForm
        action={action}
        recovery={<UnknownOutcomeAlert active={unknownOutcome} className="mt-2" recovery={{ kind: "reload" }} />}
        confirmation={{
          title: "ถอนคำขอบริการนี้หรือไม่",
          description: `ตรวจสอบคำขอรับบริการประเภท${patientServiceLabel(request.serviceCode)} จาก ${hospitalName} ก่อนยืนยัน`,
          details: (
            <>
              <dl className="grid gap-2 rounded-panel border border-border bg-surface-muted p-4">
                <div><dt className="text-sm">บริการ</dt><dd className="font-semibold text-text">{patientServiceLabel(request.serviceCode)}</dd></div>
                <div><dt className="text-sm">โรงพยาบาล</dt><dd className="font-semibold text-text">{hospitalName}</dd></div>
                <div><dt className="text-sm">วันที่และช่วงเวลาที่สะดวก</dt><dd className="font-semibold text-text">{preferredVisit}</dd></div>
              </dl>
              <Alert variant="warning">
                <p>โรงพยาบาลจะไม่ดำเนินการคำขอนี้ต่อ นัดหมายที่สร้างแล้วไม่ถูกยกเลิก</p>
              </Alert>
            </>
          ),
          confirmLabel: "ยืนยันถอนคำขอ",
          pendingLabel: "กำลังถอนคำขอ...",
          confirmVariant: "destructive",
        }}
        outcome={outcome}
        pending={pending}
        resultKey={state}
        returnFocusTarget={() => state.status === "IDLE" && !unknownOutcome ? null : resultRef.current ?? returnFocusTarget()}
      >
        <input name="requestId" type="hidden" value={request.requestId} />
        {state.status !== "SUCCESS" ? (
          <Button disabled={pending || unknownOutcome} loading={pending} size="compact" variant="secondary" type="submit">
            ถอนคำขอ
          </Button>
        ) : null}
      </ConfirmableActionForm>
      {state.status === "SUCCESS" ? (
        <p className="mt-2 text-sm text-success focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring" ref={resultRef} role="status" tabIndex={-1}>ถอนคำขอแล้ว</p>
      ) : null}
      {state.status === "ERROR" ? (
        <p className="mt-2 text-sm text-danger" role="alert">{state.message}</p>
      ) : null}
    </div>
  );
}

export function PatientServiceRequestHistoryItem({
  request,
  hospitalName,
}: {
  request: PatientServiceRequestStatusView;
  hospitalName: string;
}): React.JSX.Element {
  const itemRef = useRef<HTMLLIElement>(null);
  const appointmentHref = request.status === "STARTED" && request.appointmentId
    ? `/app/personal/appointments/${encodeURIComponent(request.relationshipId)}/${encodeURIComponent(request.appointmentId)}`
    : null;
  const hasActions = appointmentHref !== null || request.status === "PENDING" || request.status === "APPROVED";

  return (
    <li className="min-w-0 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring" ref={itemRef} tabIndex={-1}>
      <SavedRecordCard>
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <h4 className="break-words font-semibold text-text">{patientServiceLabel(request.serviceCode)}</h4>
          <StatusBadge variant={patientServiceRequestStatusVariant(request.status)}>
            {patientServiceRequestStatusLabel(request.status)}
          </StatusBadge>
        </div>
        <dl className="mt-4 grid min-w-0 gap-3 sm:grid-cols-2">
          <div className="min-w-0">
            <dt className="text-sm font-semibold text-text-muted">อสม. ที่ต้องการ</dt>
            <dd className="mt-1 break-words text-text">{request.preferredOsmName ?? "ให้โรงพยาบาลเลือก"}</dd>
          </div>
          {request.preferredDate && request.preferredSlot ? (
            <div className="min-w-0">
              <dt className="text-sm font-semibold text-text-muted">วันที่และช่วงเวลาที่สะดวก</dt>
              <dd className="mt-1 break-words text-text">
                <time dateTime={request.preferredDate}>{formatPatientServicePreferredDate(request.preferredDate)}</time>
                {" · "}{patientServiceRequestSlotLabel(request.preferredSlot)}
                {request.preferredDatePassed ? <StatusBadge className="ml-2" variant="warning">{PREFERRED_DATE_PASSED_LABEL}</StatusBadge> : null}
              </dd>
              {request.preferredDatePassed ? (
                <dd className="mt-1 text-sm leading-6 text-text-muted">โรงพยาบาลยังยืนยันวันอื่นให้ได้ หรือถอนคำขอนี้แล้วส่งใหม่</dd>
              ) : null}
            </div>
          ) : null}
          {request.note ? <div className="min-w-0 sm:col-span-2">
            <dt className="text-sm font-semibold text-text-muted">หมายเหตุถึงโรงพยาบาล</dt>
            <dd className="mt-1 break-words text-text">{request.note}</dd>
          </div> : null}
          {request.rejectionReason ? (
            <div className="min-w-0 sm:col-span-2">
              <dt className="text-sm font-semibold text-text-muted">เหตุผลที่ไม่อนุมัติ</dt>
              <dd className="mt-1 break-words text-text">{request.rejectionReason}</dd>
            </div>
          ) : null}
          <div className="min-w-0">
            <dt className="text-sm font-semibold text-text-muted">ส่งคำขอเมื่อ</dt>
            <dd className="mt-1 text-text"><time dateTime={request.createdAt.toISOString()}>{formatPatientServiceRequestDate(request.createdAt)}</time></dd>
          </div>
        </dl>
        {hasActions ? <SavedRecordActions>
          {appointmentHref ? <Link className="inline-flex min-h-11 items-center justify-center rounded-control border border-border-strong px-4 text-center font-semibold text-brand-strong underline underline-offset-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring" href={appointmentHref} prefetch={false}>ดูนัดหมาย</Link> : null}
          <WithdrawPatientServiceRequestButton hospitalName={hospitalName} request={request} returnFocusTarget={() => itemRef.current} />
        </SavedRecordActions> : null}
      </SavedRecordCard>
    </li>
  );
}
