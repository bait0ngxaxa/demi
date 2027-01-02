"use client";

import Link from "next/link";
import { OneOffVisitNote } from "../../../../appointment-service-source";
import { useEffect, useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { PatientServiceCode, Profession } from "@prisma/client";

import { AssigneeSearchPicker, type AssigneeOption } from "@/components/assignee/assignee-search-picker";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormErrorSummary, useFieldErrors, type FieldRule } from "@/components/ui/form-field-errors";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { SaveWarningDialog } from "@/components/ui/save-warning-dialog";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { StickyActionBar } from "@/components/ui/sticky-action-bar";
import { submitPreservingInput, useMutationActionState } from "@/components/ui/mutation-action-state";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import { PersonNameText } from "@/components/ui/person-name-text";
import {
  APPOINTMENT_DEFAULT_DURATION_MINUTES,
  APPOINTMENT_DURATION_MESSAGE,
  APPOINTMENT_LOCATION_LABELS,
  APPOINTMENT_LOCATION_VALUES,
  APPOINTMENT_TIME_MISSING_MESSAGE,
  APPOINTMENT_TYPE_LABELS,
  APPOINTMENT_TYPE_VALUES,
  type AppointmentLocationValue,
  type AppointmentTypeValue,
} from "@/modules/appointments/domain/appointment-definitions";
import { SERVICE_APPOINTMENT_TYPE } from "@/modules/appointments/domain/appointment-service-definitions";
import type { AppointmentVisibleField } from "@/modules/appointments/schemas/appointment-schemas";
import { staffProfessionLabel } from "@/modules/appointments/domain/appointment-people";
import { PATIENT_SERVICE_LABELS } from "@/modules/patient-service-requests/domain/patient-service-definitions";
import {
  initialAppointmentActionState,
  type AppointmentActionState,
} from "@/modules/appointments/transport/action-state";
import {
  createAppointmentAction,
  rescheduleAppointmentAction,
} from "@/modules/appointments/transport/server-actions";
import {
  searchAppointmentOsmCandidatesAction,
  searchAppointmentResponsibleMembersAction,
} from "@/modules/appointments/transport/assignee-search-actions";

type PatientContext = {
  patientHospitalRelationshipId: string;
  displayName: string;
  hospitalNumber: string | null;
  hospital: {
    id: string;
    name: string;
  };
};

type ResponsibleMember = {
  userId: string;
  displayName: string;
  profession: Profession | null;
};

type AppointmentFormValue = {
  appointmentId: string;
  type: AppointmentTypeValue;
  scheduledAt: string;
  durationMinutes: number | null;
  locationType: AppointmentLocationValue | null;
  locationDetail: string | null;
  note: string | null;
  responsibleUserId: string | null;
  assignedOsmUserId: string | null;
  /** ADR-0023 SR-D4: fixed at booking; it sets the type. */
  serviceCode: PatientServiceCode | null;
  updatedAt: string;
};

const SERVICE_CODES = Object.keys(PATIENT_SERVICE_LABELS) as PatientServiceCode[];

type CommonProps = {
  homeVisitOnly?: boolean;
  rescheduleRequestId?: string;
  reschedulePreferredDates?: readonly string[];
  rescheduleReason?: string;
  relationshipId: string;
  patient: PatientContext;
  currentOsmAssignee: { userId: string; displayName: string; contactPhone: string | null } | null;
  /** The staff member already responsible for the Appointment; others are searched on the server. */
  selectedResponsible: ResponsibleMember | null;
  /** ADR-0027 (AP-2): a one-off อสม. already on the Appointment; others are searched on the server. */
  selectedOsm: OsmCandidate | null;
};

type OsmCandidate = { userId: string; displayName: string };

/** Who the Appointment is given to; the picker for the chosen kind follows. */
type AssigneeKind = "NONE" | "STAFF" | "CURRENT_OSM" | "OTHER_OSM";

const ASSIGNEE_KIND_LABELS: Record<AssigneeKind, string> = {
  NONE: "ยังไม่ระบุผู้รับผิดชอบ",
  STAFF: "เจ้าหน้าที่",
  CURRENT_OSM: "อสม. ผู้ดูแล",
  OTHER_OSM: "อสม. คนอื่นของโรงพยาบาล",
};

const FIELD_RULES: Record<AppointmentVisibleField, FieldRule> = {
  scheduledAt: { label: "วันและเวลานัดหมาย", required: APPOINTMENT_TIME_MISSING_MESSAGE },
  responsibleUserId: { label: "เจ้าหน้าที่" },
  assignedOsmUserId: { label: "อสม." },
  durationMinutes: { label: "ระยะเวลา", range: APPOINTMENT_DURATION_MESSAGE, step: APPOINTMENT_DURATION_MESSAGE },
  locationDetail: { label: "รายละเอียดสถานที่" },
  note: { label: "หมายเหตุ" },
};

const ASSIGNEE_KINDS = Object.keys(ASSIGNEE_KIND_LABELS) as AssigneeKind[];

type CreateProps = CommonProps & {
  mode: "create";
  submissionNonce: string;
  returnTo?: "/app/appointments";
  appointment?: never;
};

type RescheduleProps = CommonProps & {
  mode: "reschedule";
  appointment: AppointmentFormValue;
  submissionNonce?: never;
};

export type AppointmentFormProps = CreateProps | RescheduleProps;

const inputClassName =
  "min-h-12 w-full rounded-control border border-border bg-surface px-4 py-2.5 text-base font-normal text-text outline-none transition-[border-color,box-shadow] placeholder:text-text-subtle focus:border-action-primary focus:ring-4 focus:ring-focus-ring disabled:cursor-not-allowed disabled:bg-surface-muted";

const labelClassName = "block space-y-2 text-sm font-semibold text-text";

function formatBangkokDateTimeInput(value: string | null): string {
  if (!value) {
    return "";
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Bangkok",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const values = new Map(parts.map((part) => [part.type, part.value]));

  return `${values.get("year")}-${values.get("month")}-${values.get("day")}T${values.get("hour")}:${values.get("minute")}`;
}

function formatBangkokIso(value: string): string {
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value}:00+07:00` : "";
}

function toStaffOption(member: ResponsibleMember): AssigneeOption {
  return { id: member.userId, displayName: member.displayName, detail: staffProfessionLabel(member.profession) };
}

function toOsmOption(candidate: OsmCandidate): AssigneeOption {
  return { id: candidate.userId, displayName: candidate.displayName };
}

function initialAssigneeKind(props: AppointmentFormProps): AssigneeKind {
  const appointment = props.mode === "reschedule" ? props.appointment : null;
  const currentOsmUserId = props.currentOsmAssignee?.userId ?? null;

  if (!appointment) {
    return props.homeVisitOnly && currentOsmUserId ? "CURRENT_OSM" : "NONE";
  }

  if (appointment.assignedOsmUserId !== null) {
    if (appointment.assignedOsmUserId === currentOsmUserId) return "CURRENT_OSM";
    return props.selectedOsm?.userId === appointment.assignedOsmUserId ? "OTHER_OSM" : "NONE";
  }

  return appointment.responsibleUserId !== null && props.selectedResponsible?.userId === appointment.responsibleUserId
    ? "STAFF"
    : "NONE";
}

export function AppointmentForm(props: AppointmentFormProps): React.JSX.Element {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const appointment = props.mode === "reschedule" ? props.appointment : null;
  const [createState, createAction, createPending, createUnknown, resendCreate] = useMutationActionState<
    AppointmentActionState,
    FormData
  >(createAppointmentAction, initialAppointmentActionState);
  const [rescheduleState, rescheduleAction, reschedulePending, rescheduleUnknown, resendReschedule] = useMutationActionState<
    AppointmentActionState,
    FormData
  >(rescheduleAppointmentAction, initialAppointmentActionState);
  const [scheduledAtLocal, setScheduledAtLocal] = useState(
    formatBangkokDateTimeInput(appointment?.scheduledAt ?? null),
  );
  const [type, setType] = useState<AppointmentTypeValue>(appointment?.type ?? "FOLLOW_UP");
  const [serviceCode, setServiceCode] = useState<PatientServiceCode | "">(appointment?.serviceCode ?? "");
  const [assigneeKind, setAssigneeKind] = useState<AssigneeKind>(() => initialAssigneeKind(props));
  // The chosen people live here, so they stay chosen across paging and searching in the pickers.
  const [selectedStaff, setSelectedStaff] = useState<AssigneeOption | null>(
    props.selectedResponsible ? toStaffOption(props.selectedResponsible) : null,
  );
  const [selectedOtherOsm, setSelectedOtherOsm] = useState<AssigneeOption | null>(
    props.selectedOsm ? toOsmOption(props.selectedOsm) : null,
  );
  const responsibleUserId = assigneeKind === "STAFF" ? selectedStaff?.id ?? "" : "";
  const assignedOsmUserId = assigneeKind === "CURRENT_OSM"
    ? props.currentOsmAssignee?.userId ?? ""
    : assigneeKind === "OTHER_OSM" ? selectedOtherOsm?.id ?? "" : "";
  const oneOffOsm = assignedOsmUserId !== "" && assignedOsmUserId !== props.currentOsmAssignee?.userId;
  const detachedFormId = `${useId()}-assignee`;
  const [durationMinutes, setDurationMinutes] = useState(
    appointment?.durationMinutes?.toString() ?? String(APPOINTMENT_DEFAULT_DURATION_MINUTES),
  );
  const [locationType, setLocationType] = useState<AppointmentLocationValue | "">(
    appointment?.locationType ?? (props.homeVisitOnly ? "HOME_VISIT" : "CLINIC"),
  );
  const [locationDetail, setLocationDetail] = useState(appointment?.locationDetail ?? "");
  const [note, setNote] = useState(appointment?.note ?? "");
  const state = props.mode === "create" ? createState : rescheduleState;
  const pending = props.mode === "create" ? createPending : reschedulePending;
  const unknownOutcome = props.mode === "create" ? createUnknown : rescheduleUnknown;
  const fieldErrors = useFieldErrors<AppointmentVisibleField>({
    // Only this form knows that a kind was chosen; an appointment without a responsible person is valid.
    check: () => ({
      ...(assigneeKind === "STAFF" && !responsibleUserId
        ? { responsibleUserId: `กรุณาเลือกเจ้าหน้าที่ หรือเลือก “${ASSIGNEE_KIND_LABELS.NONE}”` }
        : {}),
      ...(assigneeKind === "OTHER_OSM" && !assignedOsmUserId
        ? { assignedOsmUserId: `กรุณาเลือก อสม. หรือเลือก “${ASSIGNEE_KIND_LABELS.NONE}”` }
        : {}),
    }),
    formRef,
    result: state,
    rules: FIELD_RULES,
  });
  const serviceType = serviceCode ? SERVICE_APPOINTMENT_TYPE[serviceCode] : null;
  const resendUnconfirmed = props.mode === "create" ? resendCreate : resendReschedule;
  const formAction = props.mode === "create" ? createAction : rescheduleAction;
  const detailHref = appointment
    ? `/app/patients/${encodeURIComponent(props.relationshipId)}/appointments/${encodeURIComponent(appointment.appointmentId)}`
    : null;
  const appointmentHubHref = props.mode === "create" && props.returnTo
    ? `${props.returnTo}?hospitalId=${encodeURIComponent(props.patient.hospital.id)}`
    : null;

  useEffect(() => {
    if (state.status === "SUCCESS") {
      router.push(appointmentHubHref ??
        `/app/patients/${encodeURIComponent(props.relationshipId)}/appointments/${encodeURIComponent(state.result.appointmentId)}`);
    }
  }, [appointmentHubHref, props.relationshipId, router, state]);

  const title = props.mode === "create" ? "สร้างนัดหมาย" : "เลื่อนนัดหมาย";
  const description =
    props.mode === "create"
      ? "สร้างนัดหมายในประวัติของผู้ป่วยและโรงพยาบาลนี้"
      : "แก้ไขรายละเอียดนัดหมายที่ยังอยู่ในสถานะนัดหมายแล้ว";

  return (
    <div className="max-w-5xl">
      <PageHeader
        actions={<StatusBadge variant="info">นัดหมาย</StatusBadge>}
        breadcrumbs={[
          // The last link is also Close, which has to go where Cancel goes.
          ...(appointmentHubHref ? [{ href: appointmentHubHref, label: "รายการนัดหมาย" }] : [
            { href: `/app/patients/${encodeURIComponent(props.relationshipId)}`, label: "รายละเอียดผู้ป่วย" },
            { href: `/app/patients/${encodeURIComponent(props.relationshipId)}/appointments`, label: "นัดหมาย" },
          ]),
          ...(detailHref ? [{ href: detailHref, label: "รายละเอียดนัดหมาย" }] : []),
          { label: title },
        ]}
        description={description}
        title={title}
      />

      <form action={formAction} className="space-y-6 pt-8" onSubmit={(event) => {
          if (fieldErrors.validate(event.currentTarget)) submitPreservingInput(formAction)(event);
          else event.preventDefault();
        }} ref={formRef} {...fieldErrors.formProps}>
        {props.rescheduleRequestId ? <><input name="rescheduleRequestId" type="hidden" value={props.rescheduleRequestId} /><Alert variant="info">กำลังพิจารณาคำขอเลื่อนนัด คำขอจะปิดเมื่อบันทึกวันเวลาใหม่สำเร็จ
          <p className="mt-2 break-words">เหตุผล: {props.rescheduleReason}</p>
          <ul className="mt-2 list-inside list-disc">{props.reschedulePreferredDates?.map((date) => <li key={date}>{new Date(date).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" })}</li>)}</ul>
        </Alert></> : null}
        {props.homeVisitOnly ? <Alert variant="info">อสม. นัดเยี่ยมบ้าน / ชุมชนสำหรับผู้ป่วยที่ได้รับมอบหมายเท่านั้น ไม่ระบุผู้รับผิดชอบคลินิก</Alert> : null}
        <input
          name="patientHospitalRelationshipId"
          type="hidden"
          value={props.relationshipId}
        />
        {props.mode === "create" ? (
          <>
            <input name="submissionNonce" type="hidden" value={props.submissionNonce} />
            <input name="serviceCode" readOnly type="hidden" value={serviceCode} />
          </>
        ) : props.mode === "reschedule" ? (
          <>
            <input name="appointmentId" type="hidden" value={props.appointment.appointmentId} />
            <input name="expectedUpdatedAt" type="hidden" value={props.appointment.updatedAt} />
          </>
        ) : null}
        <input name="scheduledAt" readOnly type="hidden" value={formatBangkokIso(scheduledAtLocal)} />
        <input name="type" readOnly type="hidden" value={serviceType ?? type} />
        <input name="responsibleUserId" readOnly type="hidden" value={responsibleUserId} />
        <input name="assignedOsmUserId" readOnly type="hidden" value={assignedOsmUserId} />
        <input name="durationMinutes" readOnly type="hidden" value={durationMinutes} />
        <input name="locationType" readOnly type="hidden" value={locationType} />
        <input name="locationDetail" readOnly type="hidden" value={locationDetail} />
        <input name="note" readOnly type="hidden" value={note} />

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em]">ผู้ป่วยและบริบทโรงพยาบาล</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-sm text-text-muted">ผู้ป่วย</p>
              <p className="mt-1 break-words text-lg font-semibold text-text"><PersonNameText name={props.patient.displayName} /></p>
            </div>
            <div>
              <p className="text-sm text-text-muted">โรงพยาบาล</p>
              <p className="mt-1 break-words text-lg font-semibold text-text">
                {props.patient.hospital.name}
              </p>
            </div>
          </div>
          <p className="mt-4 break-words text-sm leading-6 text-text-muted">
            HN ของโรงพยาบาลนี้: {props.patient.hospitalNumber ?? "ไม่ระบุ"}
          </p>
        </Panel>

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em]">รายละเอียดนัดหมาย</h2>
          <fieldset className="mt-6 grid gap-5 sm:grid-cols-2" disabled={pending || unknownOutcome || state.status === "SUCCESS"}>
            <label className={labelClassName} htmlFor="appointment-scheduled-at">
              <span>วันและเวลานัดหมาย</span>
              <input
                className={inputClassName}
                id="appointment-scheduled-at"
                onChange={(event) => setScheduledAtLocal(event.target.value)}
                required
                type="datetime-local"
                value={scheduledAtLocal}
                {...fieldErrors.inputProps("scheduledAt")}
              />
              {fieldErrors.renderError("scheduledAt")}
              <span className="text-xs font-normal leading-5 text-text-muted">
                กรุณาเลือกวันและเวลาในเขตเวลาไทย
              </span>
            </label>

            {props.mode === "create" ? (
              <label className={labelClassName} htmlFor="appointment-service">
                <span>บริการ (ไม่บังคับ)</span>
                <Select
                  id="appointment-service"
                  onChange={(event) => setServiceCode(event.target.value as PatientServiceCode | "")}
                  value={serviceCode}
                >
                  <option value="">ไม่ระบุบริการ</option>
                  {SERVICE_CODES.map((code) => (
                    <option key={code} value={code}>{PATIENT_SERVICE_LABELS[code]}</option>
                  ))}
                </Select>
                <span className="text-xs font-normal leading-5 text-text-muted">
                  เมื่อเลือกบริการ ระบบกำหนดประเภทนัดหมายตามบริการ
                </span>
              </label>
            ) : null}

            <label className={labelClassName} htmlFor="appointment-type">
              <span>ประเภทนัดหมาย</span>
              <Select
                disabled={serviceType !== null}
                id="appointment-type"
                onChange={(event) => setType(event.target.value as AppointmentTypeValue)}
                value={serviceType ?? type}
              >
                {APPOINTMENT_TYPE_VALUES.map((value) => (
                  <option key={value} value={value}>
                    {APPOINTMENT_TYPE_LABELS[value]}
                  </option>
                ))}
              </Select>
              <span className="text-xs font-normal leading-5 text-text-muted">
                ใช้เพื่อจัดประเภทและแสดงผลเท่านั้น ยังไม่มีพฤติกรรมอัตโนมัติตามประเภท
              </span>
            </label>

            <fieldset aria-describedby="appointment-responsible-help" className="space-y-3 sm:col-span-2">
              <legend className="text-sm font-semibold text-text">ผู้รับผิดชอบนัดหมาย (ไม่บังคับ)</legend>
              {props.homeVisitOnly ? null : (
                <div className="grid gap-2 sm:grid-cols-2">
                  {ASSIGNEE_KINDS.map((kind) => {
                    const unavailable = kind === "CURRENT_OSM" && !props.currentOsmAssignee;
                    return (
                      <label
                        className="flex min-h-11 items-center gap-3 rounded-control border border-border bg-surface px-4 py-2.5 text-sm font-normal text-text has-[:checked]:border-action-primary has-[:checked]:bg-brand-soft has-[:disabled]:text-text-muted"
                        key={kind}
                      >
                        <input
                          checked={assigneeKind === kind}
                          className="size-4 accent-brand-strong"
                          disabled={unavailable}
                          // The choice travels in the hidden fields above, never as its own form field.
                          form={detachedFormId}
                          name="appointment-assignee-kind"
                          onChange={() => {
                            setAssigneeKind(kind);
                            fieldErrors.clear("responsibleUserId");
                            fieldErrors.clear("assignedOsmUserId");
                          }}
                          type="radio"
                          value={kind}
                          {...(kind === "CURRENT_OSM" && assigneeKind === kind ? fieldErrors.inputProps("assignedOsmUserId") : {})}
                        />
                        <span className="min-w-0 break-words">
                          {kind === "CURRENT_OSM"
                            ? props.currentOsmAssignee
                              ? `${ASSIGNEE_KIND_LABELS[kind]} · ${props.currentOsmAssignee.displayName}${props.currentOsmAssignee.contactPhone ? ` · ${props.currentOsmAssignee.contactPhone}` : ""}`
                              : "อสม. ผู้ดูแล: ยังไม่มีผู้ดูแลที่ใช้งานได้"
                            : ASSIGNEE_KIND_LABELS[kind]}
                        </span>
                      </label>
                    );
                  })}
                </div>
              )}
              {assigneeKind === "STAFF" && !props.homeVisitOnly ? (
                <AssigneeSearchPicker
                  disabled={false}
                  error={fieldErrors.renderError("responsibleUserId")}
                  fieldProps={fieldErrors.inputProps("responsibleUserId")}
                  formId={detachedFormId}
                  hospitalId={props.patient.hospital.id}
                  onSelect={(option) => {
                    setSelectedStaff(option);
                    fieldErrors.clear("responsibleUserId");
                  }}
                  search={(query, page) => searchAppointmentResponsibleMembersAction(props.relationshipId, query, page)}
                  selected={selectedStaff}
                  variant="staff"
                />
              ) : null}
              {assigneeKind === "OTHER_OSM" && !props.homeVisitOnly ? (
                <AssigneeSearchPicker
                  disabled={false}
                  error={fieldErrors.renderError("assignedOsmUserId")}
                  excludeUserId={props.currentOsmAssignee?.userId ?? null}
                  formId={detachedFormId}
                  hospitalId={props.patient.hospital.id}
                  fieldProps={fieldErrors.inputProps("assignedOsmUserId")}
                  onSelect={(option) => {
                    setSelectedOtherOsm(option);
                    fieldErrors.clear("assignedOsmUserId");
                  }}
                  search={(query, page) => searchAppointmentOsmCandidatesAction(props.relationshipId, query, page)}
                  selected={selectedOtherOsm}
                  variant="osm"
                />
              ) : null}
              {assigneeKind === "CURRENT_OSM" ? fieldErrors.renderError("assignedOsmUserId") : null}
              <p className="text-xs font-normal leading-5 text-text-muted" id="appointment-responsible-help">
                {props.homeVisitOnly
                  ? `นัดนี้มอบหมายให้คุณ${props.currentOsmAssignee ? ` · ${props.currentOsmAssignee.displayName}` : ""} และระบบบันทึกการตอบรับให้แล้ว`
                  : oneOffOsm
                    ? "อสม. ที่ไม่ได้ดูแลผู้ป่วยรายนี้จะเห็นเฉพาะนัดนี้ จนถึง 24 ชั่วโมงหลังเวลานัด และไม่เห็นข้อมูลอื่นของผู้ป่วย"
                    : "เลือกเจ้าหน้าที่หรือ อสม. ของโรงพยาบาลนี้ได้หนึ่งคน นัดที่มอบให้ อสม. ใช้สถานที่ใดก็ได้"}
              </p>
              {oneOffOsm && !props.homeVisitOnly ? <OneOffVisitNote visible /> : null}
            </fieldset>

            <label className={labelClassName} htmlFor="appointment-duration">
              <span>ระยะเวลา (นาที, ไม่บังคับ)</span>
              <input
                className={inputClassName}
                id="appointment-duration"
                max={480}
                min={5}
                onChange={(event) => setDurationMinutes(event.target.value)}
                type="number"
                value={durationMinutes}
                {...fieldErrors.inputProps("durationMinutes")}
              />
              {fieldErrors.renderError("durationMinutes")}
              <span className="text-xs font-normal leading-5 text-text-muted">
                ค่าเริ่มต้น 30 นาที
              </span>
            </label>

            <label className={labelClassName} htmlFor="appointment-location-type">
              <span>รูปแบบสถานที่ (ไม่บังคับ)</span>
              <Select
                id="appointment-location-type"
                onChange={(event) => setLocationType(event.target.value as AppointmentLocationValue | "")}
                value={locationType}
                disabled={props.homeVisitOnly}
              >
                <option value="">ยังไม่ระบุสถานที่</option>
                {(props.homeVisitOnly ? APPOINTMENT_LOCATION_VALUES.filter((value) => value === "HOME_VISIT") : APPOINTMENT_LOCATION_VALUES).map((value) => (
                  <option key={value} value={value}>
                    {APPOINTMENT_LOCATION_LABELS[value]}
                  </option>
                ))}
              </Select>
            </label>

            <label className={labelClassName} htmlFor="appointment-location-detail">
              <span>รายละเอียดสถานที่ (ไม่บังคับ)</span>
              <input
                className={inputClassName}
                id="appointment-location-detail"
                maxLength={500}
                onChange={(event) => setLocationDetail(event.target.value)}
                placeholder="เช่น อาคารหรือห้องตรวจ"
                type="text"
                value={locationDetail}
                {...fieldErrors.inputProps("locationDetail")}
              />
              {fieldErrors.renderError("locationDetail")}
            </label>

            <label className={`${labelClassName} sm:col-span-2`} htmlFor="appointment-note">
              <span>หมายเหตุ (ไม่บังคับ)</span>
              <textarea
                className={`${inputClassName} min-h-32 py-3`}
                id="appointment-note"
                maxLength={2000}
                onChange={(event) => setNote(event.target.value)}
                placeholder="บันทึกเฉพาะรายละเอียดการนัดหมายที่จำเป็น"
                value={note}
                {...fieldErrors.inputProps("note")}
              />
              {fieldErrors.renderError("note")}
            </label>
          </fieldset>
        </Panel>

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em]">ตรวจสอบก่อนบันทึก</h2>
          <p className="mt-2 text-sm leading-6 text-text-muted">
            นัดหมายนี้จะผูกกับผู้ป่วยและผู้รับผิดชอบในโรงพยาบาลที่เลือก
          </p>
          <FormErrorSummary className="mt-5" conflict={state.status === "ERROR" && state.code === "CONFLICT"} errors={fieldErrors} title="บันทึกนัดหมายไม่สำเร็จ" />
          <UnknownOutcomeAlert active={unknownOutcome} className="mt-5" recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
          {state.status === "SUCCESS" ? (
            <Alert className="mt-5" variant="success">บันทึกแล้ว กำลังเปิดรายการที่บันทึก...</Alert>
          ) : null}
        </Panel>

        {/* The form's last child, so below lg the actions stick across every panel above. */}
        <StickyActionBar className="lg:mt-6 lg:flex lg:items-center lg:gap-3">
          <Button disabled={pending || unknownOutcome || state.status === "SUCCESS"} loading={pending} type="submit">
            {pending ? "กำลังตรวจสอบและบันทึก..." : props.mode === "create" ? "บันทึกนัดหมาย" : "บันทึกการเลื่อนนัดหมาย"}
          </Button>
          <Link
            className="inline-flex min-h-12 items-center justify-center rounded-control border border-border-strong bg-surface px-5 py-2.5 text-sm font-semibold text-text transition-colors hover:border-action-primary hover:bg-brand-soft hover:text-brand-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 max-lg:order-first"
            href={detailHref ?? appointmentHubHref ?? `/app/patients/${encodeURIComponent(props.relationshipId)}/appointments`}
          >
            ยกเลิก
          </Link>
        </StickyActionBar>
      </form>
      <SaveWarningDialog
        confirmLabel="ยืนยันนัดแม้เวลาซ้อน"
        description="นัดซ้อนกันได้ หากตั้งใจนัดเวลานี้"
        dispatch={formAction}
        fieldId="appointment-scheduled-at"
        formRef={formRef}
        heading="เวลานี้ซ้อนกับนัดอื่นของโรงพยาบาลนี้"
        pending={pending}
        state={state}
        title="ยืนยันเวลานัดหมาย"
        unknownOutcome={unknownOutcome}
      />
    </div>
  );
}
