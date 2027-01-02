"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { FileInput } from "@/components/ui/file-input";
import { inputClassName } from "@/components/ui/input";
import { classNames } from "@/components/ui/class-names";
import { SURFACE_NESTED_BELOW_LG_CLASS_NAME, type SurfaceMode } from "@/components/ui/panel";
import { ScrollRegion } from "@/components/ui/scroll-region";
import { StatusBadge } from "@/components/ui/status-badge";
import { submitPreservingInput, useMutationActionState } from "@/components/ui/mutation-action-state";
import { FormErrorSummary, useFieldErrors, type FieldRule, type FormFieldErrors } from "@/components/ui/form-field-errors";
import { StickyActionBar } from "@/components/ui/sticky-action-bar";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import { getEvidenceImageOptimizationErrorMessage } from "@/modules/patient-evidence/client/patient-evidence-image-optimizer";
import { replacePatientEvidenceFile } from "@/modules/patient-evidence/client/patient-evidence-upload-payload";
import { PATIENT_EVIDENCE_FILE_ACCEPT } from "@/modules/patient-evidence/policies/patient-evidence-image-policy";
import {
  associatePatientProgramRoundToolArtifactAction,
  recordPatientProgramRoundToolConfidenceAction,
  recordPatientProgramRoundToolDreamCardAction,
  recordPatientProgramRoundToolFloatingChartAction,
  recordPatientProgramRoundToolHealthChoiceAction,
  recordPatientProgramRoundToolMicroHabitAction,
  recordPatientProgramRoundToolMyChangeAction,
  recordPatientProgramRoundToolPlanReviewAction,
  recordPatientProgramRoundToolRoutineAction,
} from "@/modules/patient-program/transport/patient-program-round-tool-server-actions";
import {
  initialPatientProgramRoundToolActionState,
  type PatientProgramRoundToolActionState,
  type PatientProgramRoundToolEvidenceActionState,
} from "@/modules/patient-program/transport/patient-program-round-tool-action-state";
import type {
  PatientProgramDetail,
} from "@/modules/patient-program/services/patient-program-query-service";
import type {
  PatientProgramRoundToolActivityProjection,
  PatientProgramRoundToolEvidenceProjection,
  PatientProgramRoundToolProjection,
  PatientProgramRoundToolsProjection,
} from "@/modules/patient-program/services/patient-program-round-tool-query-service";
import {
  BOOKLET_NAME_MAX_LENGTH,
  BOOKLET_TEXT_MAX_LENGTH,
  DREAM_CARD_REQUIRED_MESSAGES,
  FLOATING_CHART_DIMENSIONS,
  HEALTH_CHOICE_CONTACT_CHANNELS,
  HEALTH_CHOICE_OPTIONS,
  MICRO_HABIT_GOAL_MAX_LENGTH,
  MICRO_HABIT_REQUIRED_MESSAGES,
  MY_CHANGE_REQUIRED_MESSAGES,
  MY_CHANGE_TEXT_MAX_LENGTH,
  PLAN_REVIEW_REQUIRED_MESSAGES,
  ROUTINE_MAX_ENTRIES,
  type PatientProgramRoundToolActivity,
  type PatientProgramRoundToolArtifactActivity,
  type PatientProgramRoundToolFloatingChartScores,
} from "@/modules/patient-program/schemas/patient-program-round-tool-schemas";

import {
  FloatingChartComparison,
  FloatingChartVisualization,
} from "@/modules/patient-program/presentation/floating-chart-display";
import {
  HEALTH_CHOICE_CONTACT_CHANNEL_LABELS,
  HEALTH_CHOICE_FIELD_LABELS,
  HEALTH_CHOICE_OPTION_LABELS,
  HEALTH_CHOICE_PATHS,
  HEALTH_CHOICE_SUBTITLE,
  HEALTH_CHOICE_TITLE,
  MICRO_HABIT_EXAMPLES,
  MICRO_HABIT_FIELD_LABELS,
  MICRO_HABIT_HEADING,
  MICRO_HABIT_SUBHEADING,
  MY_CHANGE_FIELDS,
  MY_CHANGE_SUBTITLE,
  MY_CHANGE_TITLE,
  PLAN_REVIEW_ADJUSTED_LABELS,
  PLAN_REVIEW_FIELD_LABELS,
  PLAN_REVIEW_FOLLOWED_HINT,
  PLAN_REVIEW_FOLLOWED_LABELS,
  PLAN_REVIEW_GUIDANCE,
} from "@/modules/patient-program/presentation/booklet-texts";

type RoundToolActivityKey = PatientProgramRoundToolActivity;

type RoundToolActivity = PatientProgramRoundToolActivityProjection;

type UploadPayload = {
  artifactId?: unknown;
  error?: {
    message?: unknown;
  };
};

type EvidenceFeedback =
  | { status: "idle" }
  | { status: "processing" }
  | { status: "uploading" }
  | { status: "success"; message: string }
  | { status: "error"; message: string };

function formatDateTime(value: Date): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(value);
}

function activityStatusLabel(recorded: boolean): string {
  return recorded ? "บันทึกแล้ว" : "ยังไม่ได้บันทึก";
}

function activityStatusVariant(recorded: boolean): "success" | "neutral" {
  return recorded ? "success" : "neutral";
}

function getContentPath(relationshipId: string, artifactId: string): string {
  return `/app/patients/${encodeURIComponent(relationshipId)}/evidence/${encodeURIComponent(artifactId)}/content`;
}

function isUploadPayload(value: unknown): value is UploadPayload {
  return typeof value === "object" && value !== null;
}

async function readUploadPayload(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function getUploadErrorMessage(payload: unknown): string {
  if (
    isUploadPayload(payload) &&
    payload.error &&
    typeof payload.error.message === "string" &&
    payload.error.message.trim()
  ) {
    return payload.error.message;
  }

  return "บันทึกหลักฐานไม่สำเร็จ กรุณาลองใหม่อีกครั้ง";
}

function getAssociationErrorMessage(state: PatientProgramRoundToolEvidenceActionState): string {
  if (state.status === "ERROR") {
    return `อัปโหลดรูปแล้ว แต่ยังแนบกับกิจกรรมไม่สำเร็จ: ${state.message} รูปยังอยู่ในรายการหลักฐานของผู้ป่วย และจะไม่แสดงเป็นหลักฐานของกิจกรรมจนกว่าจะเชื่อมโยงสำเร็จ`;
  }

  return "อัปโหลดรูปแล้ว แต่ยังแนบกับกิจกรรมไม่สำเร็จ รูปยังอยู่ในรายการหลักฐานของผู้ป่วย กรุณาตรวจสอบข้อมูลล่าสุดแล้วลองใหม่";
}

type UploadAndAssociateEvidenceOptions = {
  activityKey: PatientProgramRoundToolArtifactActivity;
  formData: FormData;
  programId: string;
  roundNumber: number;
  relationshipId: string;
  fetcher?: typeof fetch;
  associateAction?: (
    formData: FormData,
  ) => Promise<PatientProgramRoundToolEvidenceActionState>;
  refresh?: () => void;
};

async function uploadAndAssociateEvidence({
  activityKey,
  formData,
  programId,
  roundNumber,
  relationshipId,
  fetcher = fetch,
  associateAction = associatePatientProgramRoundToolArtifactAction,
  refresh,
}: UploadAndAssociateEvidenceOptions): Promise<EvidenceFeedback> {
  const response = await fetcher(
    `/app/patients/${encodeURIComponent(relationshipId)}/evidence/upload`,
    {
      body: formData,
      method: "POST",
    },
  );
  const payload = await readUploadPayload(response);

  if (!response.ok) {
    return { status: "error", message: getUploadErrorMessage(payload) };
  }

  if (!isUploadPayload(payload) || typeof payload.artifactId !== "string") {
    refresh?.();
    return {
      status: "error",
      message: "อัปโหลดรูปแล้ว แต่ระบบไม่พบข้อมูลหลักฐาน กรุณาตรวจสอบรายการหลักฐานและข้อมูลล่าสุด",
    };
  }

  const associationFormData = new FormData();
  associationFormData.append("patientProgramId", programId);
  associationFormData.append("roundNumber", String(roundNumber));
  associationFormData.append("activity", activityKey);
  associationFormData.append("patientEvidenceArtifactId", payload.artifactId);

  let associationState: PatientProgramRoundToolEvidenceActionState;

  try {
    associationState = await associateAction(associationFormData);
  } catch {
    refresh?.();
    return {
      status: "error",
      message:
        "อัปโหลดรูปเรียบร้อยแล้ว แต่ยังยืนยันสถานะการเชื่อมโยงกับกิจกรรมไม่ได้ กรุณาตรวจสอบข้อมูลล่าสุดก่อนลองอีกครั้ง",
    };
  }

  if (associationState.status !== "SUCCESS") {
    refresh?.();
    return { status: "error", message: getAssociationErrorMessage(associationState) };
  }

  refresh?.();
  return {
    status: "success",
    message:
      associationState.result.operation === "ALREADY_ASSOCIATED"
        ? "หลักฐานรูปนี้ถูกแนบไว้แล้ว"
        : "แนบหลักฐานรูปเรียบร้อยแล้ว",
  };
}

/** `errors` belongs to the forms that show an error at each field. */
function ActionFeedback({
  errors,
  state,
}: {
  errors?: Pick<FormFieldErrors<string>, "summary" | "fromServer">;
  state: PatientProgramRoundToolActionState;
}): React.JSX.Element | null {
  if (errors && state.status !== "SUCCESS") {
    return (
      <FormErrorSummary className="mt-4" conflict={state.status === "ERROR" && state.code === "CONFLICT"} errors={errors} />
    );
  }

  if (state.status === "IDLE") {
    return null;
  }

  if (state.status === "ERROR") {
    return (
      <Alert className="mt-4" variant={state.code === "CONFLICT" ? "warning" : "danger"}>
        {state.message}
      </Alert>
    );
  }

  return (
    <Alert className="mt-4" variant="success">
      {state.result.operation === "ALREADY_RECORDED"
        ? "กิจกรรมนี้ถูกบันทึกไว้แล้ว"
        : "บันทึกกิจกรรมเรียบร้อยแล้ว"}
    </Alert>
  );
}

function RecordedMeta({ activity }: { activity: RoundToolActivity }): React.JSX.Element {
  return (
    <dl className="mt-4 grid gap-3 border-t border-border pt-4 text-sm sm:grid-cols-2">
      <div>
        <dt className="text-text-muted">บันทึกเมื่อ</dt>
        <dd className="mt-1 font-semibold text-text">{activity.recordedAt ? formatDateTime(activity.recordedAt) : "ไม่ระบุ"}</dd>
      </div>
      <div>
        <dt className="text-text-muted">ผู้บันทึก</dt>
        <dd className="mt-1 break-words font-semibold text-text">{activity.recordedBy?.displayName ?? "ไม่ระบุผู้บันทึก"}</dd>
      </div>
    </dl>
  );
}

function EvidencePreview({
  evidence,
  label,
  relationshipId,
}: {
  evidence: PatientProgramRoundToolEvidenceProjection;
  label: string;
  relationshipId: string;
}): React.JSX.Element {
  const contentPath = getContentPath(relationshipId, evidence.artifactId);

  return (
    <div className="mt-5 border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-text">หลักฐานรูปภาพ</p>
          <p className="mt-1 text-xs leading-5 text-text-muted">แนบแล้วเมื่อ {formatDateTime(evidence.associatedAt)}</p>
        </div>
        <StatusBadge variant="success">แนบแล้ว</StatusBadge>
      </div>
      <div className="mt-4 overflow-hidden rounded-control border border-border bg-surface-muted">
        {/* This protected route authorizes the relationship before redirecting to a short-lived URL. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          alt={`หลักฐานรูปภาพของกิจกรรม${label}`}
          className="h-48 w-full object-contain sm:h-56"
          loading="lazy"
          src={contentPath}
        />
      </div>
      <a
        className={buttonClassName({ className: "mt-3 w-full", size: "compact", variant: "secondary" })}
        href={contentPath}
        rel="noreferrer"
        target="_blank"
      >
        เปิดดูรูปหลักฐาน
      </a>
    </div>
  );
}

export function EvidenceAttachmentControl({
  activityKey,
  canManage,
  evidence,
  label,
  programId,
  recorded,
  relationshipId,
  roundNumber,
}: {
  activityKey: PatientProgramRoundToolArtifactActivity;
  canManage: boolean;
  evidence: PatientProgramRoundToolEvidenceProjection | null;
  label: string;
  programId: string;
  recorded: boolean;
  relationshipId: string;
  roundNumber: number;
}): React.JSX.Element | null {
  const router = useRouter();
  const formRef = useRef<HTMLFormElement>(null);
  const [feedback, setFeedback] = useState<EvidenceFeedback>({ status: "idle" });
  const pending = feedback.status === "processing" || feedback.status === "uploading";

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();

    if (pending) {
      return;
    }

    const form = formRef.current;
    if (!form) {
      setFeedback({ status: "error", message: "ไม่พบแบบฟอร์มแนบหลักฐาน กรุณาลองใหม่อีกครั้ง" });
      return;
    }

    const fileInput = form.elements.namedItem("file");

    if (!(fileInput instanceof HTMLInputElement) || !fileInput.files?.[0]) {
      setFeedback({ status: "error", message: "กรุณาเลือกรูปหลักฐานก่อนแนบ" });
      return;
    }

    const uploadFormData = new FormData(form);
    setFeedback({ status: "processing" });

    try {
      await replacePatientEvidenceFile(uploadFormData, fileInput.files[0]);
    } catch (error: unknown) {
      setFeedback({
        status: "error",
        message: getEvidenceImageOptimizationErrorMessage(error),
      });
      return;
    }

    setFeedback({ status: "uploading" });

    try {
      const result = await uploadAndAssociateEvidence({
        activityKey,
        formData: uploadFormData,
        programId,
        roundNumber,
        refresh: router.refresh,
        relationshipId,
      });

      if (result.status === "error") {
        setFeedback(result);
        return;
      }

      form.reset();
      setFeedback(result);
    } catch {
      setFeedback({
        status: "error",
        message: "ไม่สามารถเชื่อมต่อเพื่อแนบหลักฐานได้ กรุณาลองใหม่",
      });
    }
  }

  if (!recorded) {
    return null;
  }

  return (
    <div>
      {evidence ? (
        <EvidencePreview evidence={evidence} label={label} relationshipId={relationshipId} />
      ) : canManage ? (
        <div className="mt-5 border-t border-border pt-5">
          <div>
            <p className="text-sm font-semibold text-text">แนบหลักฐานรูปภาพ (ไม่บังคับ)</p>
            <p className="mt-1 text-xs leading-5 text-text-muted">
              เลือกได้หนึ่งรูปต่อกิจกรรม
            </p>
          </div>
          <form className="mt-4 space-y-4" ref={formRef} onSubmit={handleSubmit}>
            <label className="block space-y-2 text-sm font-semibold text-text" htmlFor={`round-tool-${activityKey.toLowerCase()}-file`}>
              <span>รูปภาพ</span>
              <FileInput
                accept={PATIENT_EVIDENCE_FILE_ACCEPT}
                capture="environment"
                disabled={pending}
                id={`round-tool-${activityKey.toLowerCase()}-file`}
                name="file"
              />
              <span className="text-xs font-normal leading-5 text-text-muted">
                JPG, PNG หรือ WEBP ไม่เกิน 25 MB
              </span>
            </label>
            {feedback.status === "error" ? <Alert variant="danger">{feedback.message}</Alert> : null}
            {feedback.status === "success" ? <Alert variant="success">{feedback.message}</Alert> : null}
            {feedback.status === "processing" ? <Alert variant="info">กำลังเตรียมรูป…</Alert> : null}
            {feedback.status === "uploading" ? <Alert variant="info">กำลังอัปโหลดและแนบหลักฐาน…</Alert> : null}
            <Button disabled={pending} loading={pending} size="compact" type="submit">
              {feedback.status === "processing"
                ? "กำลังเตรียมรูป…"
                : feedback.status === "uploading"
                  ? "กำลังแนบรูป…"
                  : "แนบหลักฐานรูป"}
            </Button>
          </form>
        </div>
      ) : (
        <p className="mt-5 border-t border-border pt-5 text-sm text-text-muted">ยังไม่มีหลักฐานรูปภาพแนบกับกิจกรรมนี้</p>
      )}
    </div>
  );
}

/**
 * M5-3 (R3/R4): on the flow screens the tool's submit is pinned below lg as the form's last child. Off, it renders the
 * button alone; from lg the bar adds nothing.
 */
function ToolSubmitRow({ children, sticky }: { children: React.ReactNode; sticky: boolean }): React.JSX.Element {
  return sticky ? <StickyActionBar>{children}</StickyActionBar> : <>{children}</>;
}

function ActivityCard({
  activity,
  children,
  description,
  id,
  surface = "card",
  title,
}: {
  activity: RoundToolActivity;
  children: React.ReactNode;
  description: string;
  id: RoundToolActivityKey;
  surface?: SurfaceMode;
  title: string;
}): React.JSX.Element {
  return (
    <article aria-labelledby={`round-tool-${id.toLowerCase()}-heading`} className={classNames("rounded-panel border border-border bg-surface p-5 sm:p-6", surface === "nested" && SURFACE_NESTED_BELOW_LG_CLASS_NAME)}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-lg font-semibold tracking-[-0.02em] text-text" id={`round-tool-${id.toLowerCase()}-heading`}>
            {title}
          </h3>
          <p className="mt-1 text-sm leading-6 text-text-muted">{description}</p>
        </div>
        <StatusBadge variant={activityStatusVariant(activity.recorded)}>{activityStatusLabel(activity.recorded)}</StatusBadge>
      </div>
      {children}
    </article>
  );
}

type RoutineEntryDraft = { key: string; timeText: string; activity: string; adjustment: string };

let routineEntryKey = 0;

function emptyRoutineEntry(): RoutineEntryDraft {
  routineEntryKey += 1;
  return { key: `routine-entry-${routineEntryKey}`, timeText: "", activity: "", adjustment: "" };
}

function formatServiceDate(value: Date): string {
  return new Intl.DateTimeFormat("th-TH", { dateStyle: "long", timeZone: "UTC" }).format(value);
}

/** R2-G: the recorded life table (read only). */
function RoutineEntriesView({ activity }: { activity: PatientProgramRoundToolProjection["routine"] }): React.JSX.Element | null {
  if (activity.routineDate === null) {
    return null;
  }

  return (
    <div className="mt-4 border-t border-border pt-4">
      <p className="text-sm text-text-muted">วัน เดือน ปี: <span className="font-semibold text-text">{formatServiceDate(activity.routineDate)}</span></p>
      {activity.entries.length > 0 ? (
        <>
        <ul aria-label="รายการตารางชีวิต" className="mt-3 space-y-2 sm:hidden">
          {activity.entries.map((entry, index) => (
            <li className="rounded-control border border-border px-3 py-2" key={`${index}-${entry.activity}`}>
              <dl className="grid grid-cols-[minmax(0,6.5rem)_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
                <dt className="text-text-muted">เวลา</dt>
                <dd className="text-text">{entry.timeText ?? "–"}</dd>
                <dt className="text-text-muted">กิจวัตรประจำวัน</dt>
                <dd className="break-words text-text">{entry.activity}</dd>
                <dt className="text-text-muted">การปรับพฤติกรรม</dt>
                <dd className="break-words text-text">{entry.adjustment ?? "–"}</dd>
              </dl>
            </li>
          ))}
        </ul>
        <ScrollRegion label="ตารางกิจวัตรประจำวัน เลื่อนดูได้" className="mt-3 overflow-x-auto max-sm:hidden">
          <table className="w-full min-w-[28rem] text-left text-sm">
            <thead className="text-text-muted">
              <tr>
                <th className="py-2 pr-3 font-semibold" scope="col">เวลา</th>
                <th className="py-2 pr-3 font-semibold" scope="col">กิจวัตรประจำวัน</th>
                <th className="py-2 font-semibold" scope="col">การปรับพฤติกรรม</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {activity.entries.map((entry, index) => (
                <tr key={`${index}-${entry.activity}`}>
                  <td className="py-2 pr-3 align-top text-text">{entry.timeText ?? "–"}</td>
                  <td className="py-2 pr-3 align-top text-text">{entry.activity}</td>
                  <td className="py-2 align-top text-text">{entry.adjustment ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
        </>
      ) : null}
    </div>
  );
}

const ROUTINE_RULES: Record<"routineDate" | "entries", FieldRule> = {
  routineDate: { label: "วัน เดือน ปี", required: "กรุณาเลือกวัน เดือน ปี" },
  entries: { label: "กิจวัตรประจำวัน" },
};

function RoutineCard({
  activity,
  canManage,
  patientMode = false,
  stickySubmit = false,
  surface,
  submissionNonce,
  nextHref,
  programId,
  relationshipId,
  roundNumber,
}: {
  activity: PatientProgramRoundToolProjection["routine"];
  canManage: boolean;
  patientMode?: boolean;
  stickySubmit?: boolean;
  surface?: SurfaceMode;
  submissionNonce?: string;
  nextHref?: string | null;
  programId: string;
  relationshipId: string;
  roundNumber: number;
}): React.JSX.Element {
  const router = useRouter();
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useMutationActionState<PatientProgramRoundToolActionState, FormData>(
    recordPatientProgramRoundToolRoutineAction,
    initialPatientProgramRoundToolActionState,
  );
  const [routineDate, setRoutineDate] = useState(activity.routineDate?.toISOString().slice(0, 10) ?? "");
  const [entries, setEntries] = useState<RoutineEntryDraft[]>(() => activity.entries.length ? activity.entries.map((entry, index) => ({ key: `routine-${index}`, timeText: entry.timeText ?? "", activity: entry.activity, adjustment: entry.adjustment ?? "" })) : [emptyRoutineEntry()]);
  const filledEntries = entries.filter((entry) => entry.activity.trim() !== "");
  // R2-G: a table saved without rows still needs its photo, so the stepper stays on this step.
  const awaitsPhoto = filledEntries.length === 0;
  const formRef = useRef<HTMLFormElement>(null);
  const fieldErrors = useFieldErrors({
    // Staff may save the date alone and attach a photo of the paper page; a patient cannot.
    check: () => (patientMode && awaitsPhoto ? { entries: "กรอกกิจวัตรประจำวันอย่างน้อย 1 แถว" } : {}),
    formRef,
    result: state,
    rules: ROUTINE_RULES,
  });

  useEffect(() => {
    // SR-D7: inside the round stepper a saved result moves on to the next step.
    if (state.status === "SUCCESS" && nextHref && !awaitsPhoto) {
      router.push(nextHref);
      return;
    }

    if (state.status === "SUCCESS" || (state.status === "ERROR" && state.code === "CONFLICT")) {
      router.refresh();
    }
  }, [awaitsPhoto, nextHref, router, state]);

  const serializedEntries = filledEntries.map((entry) => ({
    timeText: entry.timeText.trim() || null,
    activity: entry.activity.trim(),
    adjustment: entry.adjustment.trim() || null,
  }));
  const locked = pending || unknownOutcome;

  function updateEntry(index: number, next: Partial<RoutineEntryDraft>): void {
    setEntries((current) => current.map((entry, candidate) => (candidate === index ? { ...entry, ...next } : entry)));
  }

  return (
    <ActivityCard activity={activity} description={patientMode ? "บันทึกกิจวัตรและการปรับพฤติกรรมของคุณ" : "บันทึกตารางชีวิตของฉันเป็นรายการ หรือบันทึกวันที่แล้วแนบรูปหน้ากระดาษ"} id="ROUTINE" surface={surface} title="ตารางชีวิตของฉัน">
      {activity.recorded ? (
        <>
          <RecordedMeta activity={activity} />
          <RoutineEntriesView activity={activity} />
        </>
      ) : canManage ? (
        <form
          className="mt-5 space-y-5"
          action={action}
          onSubmit={(event) => {
            if (fieldErrors.validate(event.currentTarget)) submitPreservingInput(action)(event);
            else event.preventDefault();
          }}
          ref={formRef}
          {...fieldErrors.formProps}
        >
          <input name="patientProgramId" type="hidden" value={programId} />
          <input name="roundNumber" type="hidden" value={roundNumber} />
          {submissionNonce ? <input name="submissionNonce" type="hidden" value={submissionNonce} /> : null}
          <input name="entries" type="hidden" value={JSON.stringify(serializedEntries)} />
          <label className="block max-w-xs space-y-2 text-sm font-semibold text-text" htmlFor="round-tool-routine-date">
            <span>วัน เดือน ปี</span>
            <input
              className={inputClassName}
              disabled={locked}
              id="round-tool-routine-date"
              name="routineDate"
              onChange={(event) => setRoutineDate(event.target.value)}
              required
              type="date"
              value={routineDate}
              {...fieldErrors.inputProps("routineDate")}
            />
            {fieldErrors.renderError("routineDate")}
          </label>
          <fieldset className="space-y-4" disabled={locked}>
            <legend className="text-sm font-semibold text-text">รายการ ({entries.length}/{ROUTINE_MAX_ENTRIES})</legend>
            {entries.map((entry, index) => (
              <div className="grid gap-3 rounded-control border border-border p-3 max-lg:rounded-none max-lg:border-0 max-lg:border-t max-lg:px-0 max-lg:pb-0 sm:grid-cols-[7rem_minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end" key={entry.key}>
                <label className="block space-y-1 text-xs font-semibold text-text">
                  <span>เวลา</span>
                  <input
                    className={inputClassName}
                    maxLength={20}
                    onChange={(event) => updateEntry(index, { timeText: event.target.value })}
                    placeholder="06:00"
                    type="text"
                    value={entry.timeText}
                  />
                </label>
                <label className="block space-y-1 text-xs font-semibold text-text">
                  <span>กิจวัตรประจำวัน</span>
                  <input
                    className={inputClassName}
                    maxLength={500}
                    onChange={(event) => updateEntry(index, { activity: event.target.value })}
                    type="text"
                    value={entry.activity}
                    {...fieldErrors.inputProps("entries")}
                  />
                </label>
                <label className="block space-y-1 text-xs font-semibold text-text">
                  <span>การปรับพฤติกรรม</span>
                  <input
                    className={inputClassName}
                    maxLength={500}
                    onChange={(event) => updateEntry(index, { adjustment: event.target.value })}
                    type="text"
                    value={entry.adjustment}
                  />
                </label>
                <Button
                  disabled={entries.length === 1}
                  onClick={() => setEntries((current) => current.filter((_, candidate) => candidate !== index))}
                  size="compact"
                  type="button"
                  variant="ghost"
                >
                  ลบแถว
                </Button>
              </div>
            ))}
            {fieldErrors.renderError("entries")}
            <Button
              disabled={entries.length >= ROUTINE_MAX_ENTRIES}
              onClick={() => setEntries((current) => [...current, emptyRoutineEntry()])}
              size="compact"
              type="button"
              variant="secondary"
            >
              เพิ่มแถว
            </Button>
          </fieldset>
          <p className="text-sm leading-6 text-text-muted">
            {patientMode ? "กรอกกิจวัตรประจำวันอย่างน้อย 1 แถว แถวที่ไม่มีกิจวัตรจะไม่ถูกบันทึก" : "กรอก “กิจวัตรประจำวัน” อย่างน้อย 1 แถว หรือบันทึกเฉพาะวันที่แล้วแนบรูปหน้ากระดาษ แถวที่ไม่มีกิจวัตรจะไม่ถูกบันทึก"}
          </p>
          <ToolSubmitRow sticky={stickySubmit}>
            <Button disabled={locked} loading={pending} size="compact" type="submit">
              {pending ? "กำลังบันทึก…" : patientMode || filledEntries.length > 0 ? "บันทึกตารางชีวิต" : "บันทึกวันที่ แล้วแนบรูป"}
            </Button>
          </ToolSubmitRow>
        </form>
      ) : (
        <p className="mt-5 text-sm text-text-muted">ยังไม่มีการบันทึกกิจกรรมนี้ในครั้งนี้</p>
      )}
      {activity.recorded && activity.routineDate !== null && activity.entries.length === 0 && !activity.evidence ? (
        <Alert className="mt-4" variant="warning">ยังไม่มีรายการ แนบรูปหน้ากระดาษเพื่อให้ขั้นตอนนี้ครบ</Alert>
      ) : null}
      <ActionFeedback state={state} />
      <UnknownOutcomeAlert active={unknownOutcome} className="mt-4" recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
      {!patientMode ? <EvidenceAttachmentControl
        activityKey="ROUTINE"
        canManage={canManage}
        evidence={activity.evidence}
        label="ตารางกิจวัตร"
        programId={programId}
        recorded={activity.recorded}
        relationshipId={relationshipId}
        roundNumber={roundNumber}
      /> : null}
    </ActivityCard>
  );
}

function FloatingChartCard({
  activity,
  canManage,
  patientMode = false,
  stickySubmit = false,
  surface,
  submissionNonce,
  nextHref,
  programId,
  relationshipId,
  roundNumber,
}: {
  activity: PatientProgramRoundToolProjection["floatingChart"];
  canManage: boolean;
  patientMode?: boolean;
  stickySubmit?: boolean;
  surface?: SurfaceMode;
  submissionNonce?: string;
  nextHref?: string | null;
  programId: string;
  relationshipId: string;
  roundNumber: number;
}): React.JSX.Element {
  const router = useRouter();
  const [scores, setScores] = useState<PatientProgramRoundToolFloatingChartScores>(activity.scores ?? {
    familyScore: 0,
    eatingScore: 0,
    workScore: 0,
    healthScore: 0,
    financeScore: 0,
    travelScore: 0,
    exerciseScore: 0,
    wellbeingScore: 0,
  });
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useMutationActionState<PatientProgramRoundToolActionState, FormData>(
    recordPatientProgramRoundToolFloatingChartAction,
    initialPatientProgramRoundToolActionState,
  );

  useEffect(() => {
    // SR-D7: inside the round stepper a saved result moves on to the next step.
    if (state.status === "SUCCESS" && nextHref) {
      router.push(nextHref);
      return;
    }

    if (state.status === "SUCCESS" || (state.status === "ERROR" && state.code === "CONFLICT")) {
      router.refresh();
    }
  }, [nextHref, router, state]);

  const recordedResult = activity.recorded ? (
    <div className="mt-5 space-y-4">
      <RecordedMeta activity={activity} />
      <FloatingChartVisualization scores={activity.scores} />
      {roundNumber === 4 && activity.scores ? (
        <FloatingChartComparison currentScores={activity.scores} roundOneScores={activity.roundOneScores} />
      ) : null}
    </div>
  ) : null;

  return (
    <ActivityCard activity={activity} description="ให้คะแนนชีวิตแต่ละด้านของตัวเองในตอนนี้หน่อย" id="FLOATING_CHART" surface={surface} title="กราฟวัดลอยจม">
      {activity.recorded ? recordedResult : canManage ? (
        <div className={roundNumber === 4 ? "mt-5 grid grid-cols-1 gap-6 @3xl/workspace:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]" : "mt-5"}>
          <form className="space-y-5" action={action} onSubmit={submitPreservingInput(action)}>
            <input name="patientProgramId" type="hidden" value={programId} />
            <input name="roundNumber" type="hidden" value={roundNumber} />
          {submissionNonce ? <input name="submissionNonce" type="hidden" value={submissionNonce} /> : null}
            <fieldset className="min-w-0 space-y-4">
              <legend className="mb-3 wrap-anywhere text-sm font-semibold leading-6 text-text">ให้คะแนนชีวิตแต่ละด้านของตัวเองในตอนนี้หน่อย</legend>
              {FLOATING_CHART_DIMENSIONS.map(({ field, label }) => {
                const id = `round-tool-floating-${roundNumber}-${field}`;

                return (
                  <div className="border-b border-border pb-3 last:border-0" key={field}>
                    <div className="flex items-center justify-between gap-3">
                      <label className="min-w-0 wrap-anywhere text-sm font-semibold text-text" htmlFor={id}>{label}</label>
                      <output className="min-w-8 shrink-0 text-right text-sm font-semibold tabular-nums text-brand-strong" htmlFor={id}>
                        {scores[field]}
                      </output>
                    </div>
                    <input
                      aria-valuetext={`${scores[field]} คะแนน`}
                      className="mt-2 h-11 w-full cursor-pointer accent-brand-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
                      disabled={pending || unknownOutcome}
                      id={id}
                      max={5}
                      min={-5}
                      name={field}
                      onChange={(event) => { const value = Number(event.currentTarget.value); setScores((current) => ({ ...current, [field]: value })); }}
                      required
                      step={1}
                      type="range"
                      value={scores[field]}
                    />
                    <ScoreScale
                      disabled={pending || unknownOutcome}
                      label={label}
                      onSelect={(value) => setScores((current) => ({ ...current, [field]: value }))}
                      value={scores[field]}
                    />
                  </div>
                );
              })}
            </fieldset>

            <fieldset className="min-w-0 space-y-3 border-t border-border pt-4">
              <legend className="wrap-anywhere font-semibold text-text">ไม้บรรทัดวัดทุกข์สุข</legend>
              <div aria-hidden="true" className="grid grid-cols-11 justify-items-center">
                <span className="col-start-1 justify-self-start"><RulerFace mood="sad" /></span>
                <span className="col-start-6"><RulerFace mood="neutral" /></span>
                <span className="col-start-11 justify-self-end"><RulerFace mood="happy" /></span>
              </div>
              <label className="sr-only" htmlFor={`round-tool-floating-${roundNumber}-wellbeingScore`}>ไม้บรรทัดวัดทุกข์สุข</label>
              <input
                aria-valuetext={`${scores.wellbeingScore} คะแนน`}
                className="h-11 w-full cursor-pointer accent-brand-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
                disabled={pending || unknownOutcome}
                id={`round-tool-floating-${roundNumber}-wellbeingScore`}
                max={5}
                min={-5}
                name="wellbeingScore"
                onChange={(event) => { const value = Number(event.currentTarget.value); setScores((current) => ({ ...current, wellbeingScore: value })); }}
                required
                step={1}
                type="range"
                value={scores.wellbeingScore}
              />
              <ScoreScale
                disabled={pending || unknownOutcome}
                label="ไม้บรรทัดวัดทุกข์สุข"
                onSelect={(value) => setScores((current) => ({ ...current, wellbeingScore: value }))}
                value={scores.wellbeingScore}
              />
            </fieldset>

            <div className="space-y-3 border-t border-border pt-4">
              <h4 className="font-semibold text-text">กราฟวัดลอยจม</h4>
              <FloatingChartVisualization scores={scores} />
            </div>

            <label className="block space-y-2 text-sm font-semibold text-text" htmlFor={`round-tool-floating-${roundNumber}-summary`}>
              <span>สรุป (ไม่บังคับ)</span>
              <textarea
                className={`${inputClassName} min-h-28 py-3`}
                disabled={pending || unknownOutcome}
                id={`round-tool-floating-${roundNumber}-summary`}
                maxLength={2000}
                defaultValue={activity.summary ?? ""}
                name="summary"
                placeholder="เขียนสรุปจากกิจกรรมนี้ได้ถ้าจำเป็น"
                rows={4}
              />
              <span className="text-xs font-normal leading-5 text-text-muted">ไม่เกิน 2,000 ตัวอักษร</span>
            </label>
            <ToolSubmitRow sticky={stickySubmit}>
              <Button disabled={pending || unknownOutcome} loading={pending} size="compact" type="submit">
                {pending ? "กำลังบันทึก…" : "บันทึกกิจกรรม"}
              </Button>
            </ToolSubmitRow>
          </form>
          {roundNumber === 4 ? (
            <FloatingChartComparison currentScores={scores} roundOneScores={activity.roundOneScores} />
          ) : null}
        </div>
      ) : (
        <p className="mt-5 text-sm text-text-muted">ยังไม่มีการบันทึกกิจกรรมนี้ในครั้งนี้</p>
      )}
      {activity.recorded && activity.summary ? (
        <div className="mt-4 border-t border-border pt-4">
          <p className="text-sm text-text-muted">สรุปที่บันทึกไว้</p>
          <p className="mt-1 break-words whitespace-pre-wrap text-text">{activity.summary}</p>
        </div>
      ) : null}
      <ActionFeedback state={state} />
      <UnknownOutcomeAlert active={unknownOutcome} className="mt-4" recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
      {!patientMode ? <EvidenceAttachmentControl
        activityKey="FLOATING_CHART"
        canManage={canManage}
        evidence={activity.evidence}
        label="กราฟวัดลอยจม"
        programId={programId}
        recorded={activity.recorded}
        relationshipId={relationshipId}
        roundNumber={roundNumber}
      /> : null}
    </ActivityCard>
  );
}

const SCORE_SCALE = [-5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5] as const;

/** The booklet's numbered −5…5 scale under each slider; tapping a number sets that score. */
function ScoreScale({
  disabled,
  label,
  onSelect,
  value,
}: {
  disabled: boolean;
  label: string;
  onSelect: (value: number) => void;
  value: number;
}): React.JSX.Element {
  return (
    <div aria-label={`เลือกคะแนน${label}`} className="grid grid-cols-[repeat(auto-fit,minmax(1.25rem,1fr))]" role="group">
      {SCORE_SCALE.map((score) => {
        const selected = score === value;
        const anchor = score === -5 || score === 0 || score === 5;

        return (
          <button
            aria-label={`${score} คะแนน`}
            aria-pressed={selected}
            className={`mx-auto flex min-h-11 w-full max-w-11 items-center justify-center rounded-full tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring disabled:cursor-not-allowed ${
              selected
                ? "bg-brand-soft font-bold text-brand-strong"
                : `hover:bg-brand-soft ${anchor ? "text-sm font-bold text-text" : "text-xs text-text-muted"}`
            }`}
            disabled={disabled}
            key={score}
            onClick={() => onSelect(score)}
            type="button"
          >
            {score < 0 ? `−${-score}` : score}
          </button>
        );
      })}
    </div>
  );
}

function RulerFace({ mood }: { mood: "sad" | "neutral" | "happy" }): React.JSX.Element {
  const mouthPath = mood === "sad" ? "M7 18 Q12 13 17 18" : mood === "happy" ? "M7 15 Q12 21 17 15" : "M7 16 H17";

  return (
    <svg aria-hidden="true" className="h-6 w-6" fill="none" viewBox="0 0 24 24">
      <circle cx="12" cy="12" fill="var(--brand-pale)" r="10" stroke="var(--brand-strong)" strokeWidth="1.5" />
      <circle cx="8.5" cy="10" fill="var(--brand-strong)" r="1" />
      <circle cx="15.5" cy="10" fill="var(--brand-strong)" r="1" />
      <path d={mouthPath} stroke="var(--brand-strong)" strokeLinecap="round" strokeWidth="1.5" />
    </svg>
  );
}

/** R2-G: the booklet's three dream card fields (labels verbatim). */
const DREAM_CARD_FIELDS = [
  { name: "dream", label: "ความฝันของฉัน (สิ่งที่อยากทำให้ได้/อยากไป/อยากทำ)", required: true },
  { name: "obstacle", label: "อุปสรรค (ตอนนี้โรคหรือร่างกายขวางอะไรอยู่)", required: false },
  { name: "weeklyGoal", label: "เป้าหมายเล็ก ๆ สัปดาห์นี้ (หนึ่งก้าวเล็ก ๆ เพื่อไปสู่ความฝัน)", required: true },
] as const;

const DREAM_CARD_RULES: Record<(typeof DREAM_CARD_FIELDS)[number]["name"], FieldRule> = {
  dream: { label: "ความฝันของฉัน", required: DREAM_CARD_REQUIRED_MESSAGES.dream },
  obstacle: { label: "อุปสรรค" },
  weeklyGoal: { label: "เป้าหมายเล็ก ๆ สัปดาห์นี้", required: DREAM_CARD_REQUIRED_MESSAGES.weeklyGoal },
};

function DreamCard({
  activity,
  canManage,
  patientMode = false,
  stickySubmit = false,
  surface,
  submissionNonce,
  nextHref,
  programId,
  relationshipId,
  roundNumber,
}: {
  activity: PatientProgramRoundToolProjection["dreamCard"];
  canManage: boolean;
  patientMode?: boolean;
  stickySubmit?: boolean;
  surface?: SurfaceMode;
  submissionNonce?: string;
  nextHref?: string | null;
  programId: string;
  relationshipId: string;
  roundNumber: number;
}): React.JSX.Element {
  const router = useRouter();
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useMutationActionState<PatientProgramRoundToolActionState, FormData>(
    recordPatientProgramRoundToolDreamCardAction,
    initialPatientProgramRoundToolActionState,
  );
  const formRef = useRef<HTMLFormElement>(null);
  const fieldErrors = useFieldErrors({ formRef, result: state, rules: DREAM_CARD_RULES });

  useEffect(() => {
    // SR-D7: inside the round stepper a saved result moves on to the next step.
    if (state.status === "SUCCESS" && nextHref) {
      router.push(nextHref);
      return;
    }

    if (state.status === "SUCCESS" || (state.status === "ERROR" && state.code === "CONFLICT")) {
      router.refresh();
    }
  }, [nextHref, router, state]);

  return (
    <ActivityCard activity={activity} description="บันทึกความฝันของฉัน อุปสรรค และเป้าหมายเล็ก ๆ สัปดาห์นี้" id="DREAM_CARD" surface={surface} title="ความฝันของฉัน">
      {activity.recorded ? <RecordedMeta activity={activity} /> : canManage ? (
        <form
          className="mt-5 space-y-4"
          action={action}
          onSubmit={(event) => {
            if (fieldErrors.validate(event.currentTarget)) submitPreservingInput(action)(event);
            else event.preventDefault();
          }}
          ref={formRef}
          {...fieldErrors.formProps}
        >
          <input name="patientProgramId" type="hidden" value={programId} />
          <input name="roundNumber" type="hidden" value={roundNumber} />
          {submissionNonce ? <input name="submissionNonce" type="hidden" value={submissionNonce} /> : null}
          {DREAM_CARD_FIELDS.map((field) => (
            <label className="block space-y-2 text-sm font-semibold text-text" htmlFor={`round-tool-dream-${field.name}`} key={field.name}>
              <span>
                {field.label}
                {field.required ? "" : " (ไม่บังคับ)"}
              </span>
              <textarea
                className={`${inputClassName} min-h-24 py-3`}
                disabled={pending || unknownOutcome}
                id={`round-tool-dream-${field.name}`}
                maxLength={1000}
                defaultValue={activity[field.name] ?? ""}
                name={field.name}
                required={field.required}
                rows={3}
                {...fieldErrors.inputProps(field.name)}
              />
              {fieldErrors.renderError(field.name)}
            </label>
          ))}
          <ToolSubmitRow sticky={stickySubmit}>
            <Button disabled={pending || unknownOutcome} loading={pending} size="compact" type="submit">
              {pending ? "กำลังบันทึก…" : "บันทึกกิจกรรม"}
            </Button>
          </ToolSubmitRow>
        </form>
      ) : (
        <p className="mt-5 text-sm text-text-muted">ยังไม่มีการบันทึกกิจกรรมนี้ในครั้งนี้</p>
      )}
      {activity.recorded ? (
        <dl className="mt-4 space-y-3 border-t border-border pt-4">
          {DREAM_CARD_FIELDS.map((field) =>
            activity[field.name] ? (
              <div key={field.name}>
                <dt className="text-sm text-text-muted">{field.label}</dt>
                <dd className="mt-1 break-words whitespace-pre-wrap text-text">{activity[field.name]}</dd>
              </div>
            ) : null,
          )}
          {/* Cards recorded before R2 keep their free-text description. */}
          {activity.description ? (
            <div>
              <dt className="text-sm text-text-muted">คำอธิบายที่บันทึกไว้</dt>
              <dd className="mt-1 break-words whitespace-pre-wrap text-text">{activity.description}</dd>
            </div>
          ) : null}
        </dl>
      ) : null}
      <ActionFeedback errors={fieldErrors} state={state} />
      <UnknownOutcomeAlert active={unknownOutcome} className="mt-4" recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
      {!patientMode ? <EvidenceAttachmentControl
        activityKey="DREAM_CARD"
        canManage={canManage}
        evidence={activity.evidence}
        label="การ์ดความฝัน"
        programId={programId}
        recorded={activity.recorded}
        relationshipId={relationshipId}
        roundNumber={roundNumber}
      /> : null}
    </ActivityCard>
  );
}

function ConfidenceCard({
  activity,
  canManage,
  patientMode = false,
  stickySubmit = false,
  surface,
  submissionNonce,
  nextHref,
  programId,
  roundNumber,
}: {
  activity: PatientProgramRoundToolProjection["confidence"];
  canManage: boolean;
  patientMode?: boolean;
  stickySubmit?: boolean;
  surface?: SurfaceMode;
  submissionNonce?: string;
  nextHref?: string | null;
  programId: string;
  roundNumber: number;
}): React.JSX.Element {
  const router = useRouter();
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useMutationActionState<PatientProgramRoundToolActionState, FormData>(
    recordPatientProgramRoundToolConfidenceAction,
    initialPatientProgramRoundToolActionState,
  );

  useEffect(() => {
    // SR-D7: inside the round stepper a saved result moves on to the next step.
    if (state.status === "SUCCESS" && nextHref) {
      router.push(nextHref);
      return;
    }

    if (state.status === "SUCCESS" || (state.status === "ERROR" && state.code === "CONFLICT")) {
      router.refresh();
    }
  }, [nextHref, router, state]);

  return (
    <ActivityCard activity={activity} description={patientMode ? "เลือกคะแนนความมั่นใจของคุณ 0–10" : "บันทึกคะแนนความมั่นใจและการสะท้อนตนเองในช่วง 0–10"} id="CONFIDENCE" surface={surface} title="ไม้บรรทัดวัดใจ">
      {activity.recorded ? <RecordedMeta activity={activity} /> : canManage ? (
        <form className="mt-5 space-y-5" action={action} onSubmit={submitPreservingInput(action)}>
          <input name="patientProgramId" type="hidden" value={programId} />
          <input name="roundNumber" type="hidden" value={roundNumber} />
          {submissionNonce ? <input name="submissionNonce" type="hidden" value={submissionNonce} /> : null}
          <fieldset>
            <legend className="text-sm font-semibold text-text">เลือกคะแนนสะท้อนความมั่นใจ 0–10</legend>
            <div className="mt-3 grid grid-cols-6 gap-2 sm:grid-cols-11">
              {Array.from({ length: 11 }, (_, score) => (
                <label className="group cursor-pointer" key={score}>
                  <input className="peer sr-only" defaultChecked={activity.score === score} name="score" required type="radio" value={score} />
                  <span className="flex min-h-11 items-center justify-center rounded-control border border-border-strong bg-surface text-sm font-semibold text-text transition-colors group-hover:border-action-primary group-hover:bg-brand-soft peer-checked:border-action-primary peer-checked:bg-brand-soft peer-checked:text-brand-strong peer-focus-visible:outline-none peer-focus-visible:ring-4 peer-focus-visible:ring-focus-ring peer-focus-visible:ring-offset-2">
                    {score}
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-tool-confidence-plan">
            <span>การสะท้อนผลหรือแผนพัฒนา (ไม่บังคับ)</span>
            <textarea
              className={`${inputClassName} min-h-28 py-3`}
              disabled={pending || unknownOutcome}
              id="round-tool-confidence-plan"
              maxLength={2000}
              defaultValue={activity.improvementPlan ?? ""}
              name="improvementPlan"
              placeholder="เขียนสิ่งที่อยากลองทำต่อได้ถ้าจำเป็น"
              rows={4}
            />
            <span className="text-xs font-normal leading-5 text-text-muted">ไม่เกิน 2,000 ตัวอักษร</span>
          </label>
          <ToolSubmitRow sticky={stickySubmit}>
            <Button disabled={pending || unknownOutcome} loading={pending} size="compact" type="submit">
              {pending ? "กำลังบันทึก…" : "บันทึกกิจกรรม"}
            </Button>
          </ToolSubmitRow>
        </form>
      ) : (
        <p className="mt-5 text-sm text-text-muted">ยังไม่มีการบันทึกกิจกรรมนี้ในครั้งนี้</p>
      )}
      {activity.recorded && activity.score !== null ? (
        <div className="mt-4 border-t border-border pt-4">
          <p className="text-sm text-text-muted">คะแนนที่บันทึกไว้</p>
          <p className="mt-1 text-2xl font-semibold tracking-[-0.02em] text-text">{activity.score} / 10</p>
          {activity.improvementPlan ? (
            <>
              <p className="mt-3 text-sm text-text-muted">การสะท้อนผลหรือแผนพัฒนา</p>
              <p className="mt-1 break-words whitespace-pre-wrap text-text">{activity.improvementPlan}</p>
            </>
          ) : null}
        </div>
      ) : null}
      <ActionFeedback state={state} />
      <UnknownOutcomeAlert active={unknownOutcome} className="mt-4" recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
    </ActivityCard>
  );
}

/** A selectable row (radio or checkbox) at the 44px touch floor; the native input stays the focus target. */
const choiceRowClassName =
  "flex min-h-11 cursor-pointer items-center gap-3 rounded-control border border-border-strong bg-surface px-4 py-2.5 text-sm font-semibold text-text transition-colors hover:border-action-primary hover:bg-brand-soft has-[:checked]:border-action-primary has-[:checked]:bg-brand-soft has-[:checked]:text-brand-strong has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-focus-ring";
const choiceInputClassName = "size-4 shrink-0 accent-action-primary";

function useRoundToolAction(
  serverAction: (state: PatientProgramRoundToolActionState, formData: FormData) => Promise<PatientProgramRoundToolActionState>,
  nextHref: string | null | undefined,
) {
  const router = useRouter();
  const result = useMutationActionState<PatientProgramRoundToolActionState, FormData>(
    serverAction,
    initialPatientProgramRoundToolActionState,
  );
  const [state] = result;

  useEffect(() => {
    // SR-D7: inside the round stepper a saved result moves on to the next step.
    if (state.status === "SUCCESS" && nextHref) {
      router.push(nextHref);
      return;
    }

    if (state.status === "SUCCESS" || (state.status === "ERROR" && state.code === "CONFLICT")) {
      router.refresh();
    }
  }, [nextHref, router, state]);

  return result;
}

function RecordedValues({ rows }: { rows: readonly { label: string; value: string | null }[] }): React.JSX.Element {
  return (
    <dl className="mt-4 space-y-3 border-t border-border pt-4">
      {rows.map((row) =>
        row.value ? (
          <div key={row.label}>
            <dt className="text-sm text-text-muted">{row.label}</dt>
            <dd className="mt-1 break-words whitespace-pre-wrap text-text">{row.value}</dd>
          </div>
        ) : null,
      )}
    </dl>
  );
}

function formatDateOnly(value: Date | null): string | null {
  return value === null ? null : formatServiceDate(value);
}

/** G-D2: the booklet comparison, read only: stacked per path below sm, a table from sm. */
export function HealthChoiceComparison(): React.JSX.Element {
  return (
    <div className="mt-4 space-y-3">
      <p className="font-semibold text-text">{HEALTH_CHOICE_TITLE}</p>
      <p className="text-sm leading-6 text-text-muted">{HEALTH_CHOICE_SUBTITLE}</p>
      <ul aria-label="เปรียบเทียบทางเลือกสุขภาพ" className="space-y-2 sm:hidden">
        {HEALTH_CHOICE_PATHS.map((choicePath) => (
          <li className="rounded-control border border-border px-3 py-3" key={choicePath.option}>
            <p className="text-sm font-semibold text-text">{choicePath.title}</p>
            <dl className="mt-2 space-y-2 text-sm">
              {choicePath.rows.map((row) => (
                <div key={row.label}>
                  <dt className="text-text-muted">{row.label}</dt>
                  <dd className="text-text">{row.text}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
      <ScrollRegion label="ตารางเปรียบเทียบทางเลือกสุขภาพ เลื่อนดูได้" className="overflow-x-auto max-sm:hidden">
        <table className="w-full min-w-[40rem] text-left text-sm">
          <thead>
            <tr>
              <td className="py-2 pr-3" />
              {HEALTH_CHOICE_PATHS.map((choicePath) => (
                <th className="py-2 pr-3 align-bottom font-semibold text-text" key={choicePath.option} scope="col">{choicePath.title}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {HEALTH_CHOICE_PATHS[0].rows.map((row, rowIndex) => (
              <tr key={row.label}>
                <th className="py-2 pr-3 align-top font-semibold text-text-muted" scope="row">{row.label}</th>
                {HEALTH_CHOICE_PATHS.map((choicePath) => (
                  <td className="py-2 pr-3 align-top text-text" key={choicePath.option}>{choicePath.rows[rowIndex]?.text}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
    </div>
  );
}

/** G-D2: the recorded ทางเลือกสุขภาพ, read only (staff, patient and report views). */
export function healthChoiceRows(activity: PatientProgramRoundToolProjection["healthChoice"]): { label: string; value: string | null }[] {
  return [
    { label: HEALTH_CHOICE_FIELD_LABELS.choice, value: activity.choice ? HEALTH_CHOICE_OPTION_LABELS[activity.choice] : null },
    { label: HEALTH_CHOICE_FIELD_LABELS.importantNow, value: activity.importantNow },
    { label: HEALTH_CHOICE_FIELD_LABELS.concerns, value: activity.concerns },
    { label: HEALTH_CHOICE_FIELD_LABELS.helperName, value: activity.helperName },
    { label: HEALTH_CHOICE_FIELD_LABELS.nextTalkDate, value: formatDateOnly(activity.nextTalkDate) },
    {
      label: HEALTH_CHOICE_FIELD_LABELS.contactChannels,
      value: activity.contactChannels.length > 0 ? activity.contactChannels.map((channel) => HEALTH_CHOICE_CONTACT_CHANNEL_LABELS[channel]).join(" / ") : null,
    },
  ];
}

type BookletCardProps = {
  canManage: boolean;
  patientMode?: boolean;
  stickySubmit?: boolean;
  surface?: SurfaceMode;
  submissionNonce?: string;
  nextHref?: string | null;
  programId: string;
  relationshipId: string;
  roundNumber: number;
};

function HealthChoiceCard({
  activity,
  canManage,
  patientMode = false,
  stickySubmit = false,
  surface,
  submissionNonce,
  nextHref,
  programId,
  relationshipId,
  roundNumber,
}: BookletCardProps & { activity: PatientProgramRoundToolProjection["healthChoice"] }): React.JSX.Element {
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useRoundToolAction(recordPatientProgramRoundToolHealthChoiceAction, nextHref);
  const disabled = pending || unknownOutcome;

  return (
    <ActivityCard activity={activity} description="เลือกทางดูแลเบาหวานที่เหมาะกับชีวิตตอนนี้" id="HEALTH_CHOICE" surface={surface} title="ทางเลือกสุขภาพ">
      <HealthChoiceComparison />
      {activity.recorded ? <RecordedMeta activity={activity} /> : canManage ? (
        <form className="mt-5 space-y-5 border-t border-border pt-5" action={action} onSubmit={submitPreservingInput(action)}>
          <input name="patientProgramId" type="hidden" value={programId} />
          <input name="roundNumber" type="hidden" value={roundNumber} />
          {submissionNonce ? <input name="submissionNonce" type="hidden" value={submissionNonce} /> : null}
          <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-tool-health-choice-important">
            <span>{HEALTH_CHOICE_FIELD_LABELS.importantNow} (ไม่บังคับ)</span>
            <textarea className={`${inputClassName} min-h-24 py-3`} defaultValue={activity.importantNow ?? ""} disabled={disabled} id="round-tool-health-choice-important" maxLength={BOOKLET_TEXT_MAX_LENGTH} name="importantNow" rows={3} />
          </label>
          <fieldset>
            <legend className="text-sm font-semibold text-text">{HEALTH_CHOICE_FIELD_LABELS.choice}</legend>
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {HEALTH_CHOICE_OPTIONS.map((option) => (
                <label className={choiceRowClassName} key={option}>
                  <input className={choiceInputClassName} defaultChecked={activity.choice === option} disabled={disabled} name="choice" required type="radio" value={option} />
                  <span>{HEALTH_CHOICE_OPTION_LABELS[option]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-tool-health-choice-concerns">
            <span>{HEALTH_CHOICE_FIELD_LABELS.concerns} (ไม่บังคับ)</span>
            <textarea className={`${inputClassName} min-h-24 py-3`} defaultValue={activity.concerns ?? ""} disabled={disabled} id="round-tool-health-choice-concerns" maxLength={BOOKLET_TEXT_MAX_LENGTH} name="concerns" rows={3} />
          </label>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-tool-health-choice-helper">
              <span>{HEALTH_CHOICE_FIELD_LABELS.helperName} (ไม่บังคับ)</span>
              <input className={inputClassName} defaultValue={activity.helperName ?? ""} disabled={disabled} id="round-tool-health-choice-helper" maxLength={BOOKLET_NAME_MAX_LENGTH} name="helperName" type="text" />
            </label>
            <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-tool-health-choice-next">
              <span>{HEALTH_CHOICE_FIELD_LABELS.nextTalkDate} (ไม่บังคับ)</span>
              <input className={inputClassName} defaultValue={activity.nextTalkDate?.toISOString().slice(0, 10) ?? ""} disabled={disabled} id="round-tool-health-choice-next" name="nextTalkDate" type="date" />
            </label>
          </div>
          <fieldset>
            <legend className="text-sm font-semibold text-text">{HEALTH_CHOICE_FIELD_LABELS.contactChannels} (ไม่บังคับ เลือกได้หลายทาง)</legend>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {HEALTH_CHOICE_CONTACT_CHANNELS.map((channel) => (
                <label className={choiceRowClassName} key={channel}>
                  <input className={choiceInputClassName} defaultChecked={activity.contactChannels.includes(channel)} disabled={disabled} name="contactChannels" type="checkbox" value={channel} />
                  <span>{HEALTH_CHOICE_CONTACT_CHANNEL_LABELS[channel]}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <ToolSubmitRow sticky={stickySubmit}>
            <Button disabled={disabled} loading={pending} size="compact" type="submit">
              {pending ? "กำลังบันทึก…" : "บันทึกกิจกรรม"}
            </Button>
          </ToolSubmitRow>
        </form>
      ) : (
        <p className="mt-5 text-sm text-text-muted">ยังไม่มีการบันทึกกิจกรรมนี้ในครั้งนี้</p>
      )}
      {activity.recorded ? <RecordedValues rows={healthChoiceRows(activity)} /> : null}
      <ActionFeedback state={state} />
      <UnknownOutcomeAlert active={unknownOutcome} className="mt-4" recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
      {!patientMode ? <EvidenceAttachmentControl
        activityKey="HEALTH_CHOICE"
        canManage={canManage}
        evidence={activity.evidence}
        label="ทางเลือกสุขภาพ"
        programId={programId}
        recorded={activity.recorded}
        relationshipId={relationshipId}
        roundNumber={roundNumber}
      /> : null}
    </ActivityCard>
  );
}

/** G-D3: the recorded เป้าหมายพฤติกรรมเล็กๆ, read only. */
export function microHabitRows(activity: PatientProgramRoundToolProjection["microHabit"]): { label: string; value: string | null }[] {
  return [
    { label: MICRO_HABIT_FIELD_LABELS.goal, value: activity.goal },
    { label: MICRO_HABIT_FIELD_LABELS.targetDate, value: formatDateOnly(activity.targetDate) },
    { label: MICRO_HABIT_FIELD_LABELS.contractMade, value: activity.contractMade === null ? null : activity.contractMade ? "ทำแล้ว" : "ยังไม่ได้ทำ" },
    { label: MICRO_HABIT_FIELD_LABELS.companionName, value: activity.companionName },
  ];
}

const MICRO_HABIT_RULES: Record<"goal" | "targetDate" | "companionName", FieldRule> = {
  goal: { label: "เป้าหมายของฉัน", required: MICRO_HABIT_REQUIRED_MESSAGES.goal },
  targetDate: { label: MICRO_HABIT_FIELD_LABELS.targetDate, required: MICRO_HABIT_REQUIRED_MESSAGES.targetDate },
  companionName: { label: MICRO_HABIT_FIELD_LABELS.companionName },
};

function MicroHabitCard({
  activity,
  canManage,
  patientMode = false,
  stickySubmit = false,
  surface,
  submissionNonce,
  nextHref,
  programId,
  relationshipId,
  roundNumber,
}: BookletCardProps & { activity: PatientProgramRoundToolProjection["microHabit"] }): React.JSX.Element {
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useRoundToolAction(recordPatientProgramRoundToolMicroHabitAction, nextHref);
  const disabled = pending || unknownOutcome;
  const formRef = useRef<HTMLFormElement>(null);
  const fieldErrors = useFieldErrors({ formRef, result: state, rules: MICRO_HABIT_RULES });

  return (
    <ActivityCard activity={activity} description={`${MICRO_HABIT_HEADING} · ${MICRO_HABIT_SUBHEADING}`} id="MICRO_HABIT" surface={surface} title="เป้าหมายพฤติกรรมเล็กๆ">
      {activity.recorded ? <RecordedMeta activity={activity} /> : canManage ? (
        <form
          className="mt-5 space-y-5"
          action={action}
          onSubmit={(event) => {
            if (fieldErrors.validate(event.currentTarget)) submitPreservingInput(action)(event);
            else event.preventDefault();
          }}
          ref={formRef}
          {...fieldErrors.formProps}
        >
          <input name="patientProgramId" type="hidden" value={programId} />
          <input name="roundNumber" type="hidden" value={roundNumber} />
          {submissionNonce ? <input name="submissionNonce" type="hidden" value={submissionNonce} /> : null}
          <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-tool-micro-habit-goal">
            <span>{MICRO_HABIT_FIELD_LABELS.goal}</span>
            <textarea className={`${inputClassName} min-h-24 py-3`} defaultValue={activity.goal ?? ""} disabled={disabled} id="round-tool-micro-habit-goal" maxLength={MICRO_HABIT_GOAL_MAX_LENGTH} name="goal" required rows={3} {...fieldErrors.inputProps("goal")} />
            {fieldErrors.renderError("goal")}
            <span className="block text-xs font-normal leading-5 text-text-muted">ตัวอย่าง: {MICRO_HABIT_EXAMPLES.join(" · ")}</span>
          </label>
          <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-tool-micro-habit-date">
            <span>{MICRO_HABIT_FIELD_LABELS.targetDate}</span>
            <input className={inputClassName} defaultValue={activity.targetDate?.toISOString().slice(0, 10) ?? ""} disabled={disabled} id="round-tool-micro-habit-date" name="targetDate" required type="date" {...fieldErrors.inputProps("targetDate")} />
            {fieldErrors.renderError("targetDate")}
          </label>
          <label className={choiceRowClassName}>
            <input className={choiceInputClassName} defaultChecked={activity.contractMade === true} disabled={disabled} name="contractMade" type="checkbox" value="true" />
            <span>{MICRO_HABIT_FIELD_LABELS.contractMade}</span>
          </label>
          <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-tool-micro-habit-companion">
            <span>{MICRO_HABIT_FIELD_LABELS.companionName} (ไม่บังคับ)</span>
            <input className={inputClassName} defaultValue={activity.companionName ?? ""} disabled={disabled} id="round-tool-micro-habit-companion" maxLength={BOOKLET_NAME_MAX_LENGTH} name="companionName" type="text" {...fieldErrors.inputProps("companionName")} />
            {fieldErrors.renderError("companionName")}
          </label>
          <ToolSubmitRow sticky={stickySubmit}>
            <Button disabled={disabled} loading={pending} size="compact" type="submit">
              {pending ? "กำลังบันทึก…" : "บันทึกกิจกรรม"}
            </Button>
          </ToolSubmitRow>
        </form>
      ) : (
        <p className="mt-5 text-sm text-text-muted">ยังไม่มีการบันทึกกิจกรรมนี้ในครั้งนี้</p>
      )}
      {activity.recorded ? <RecordedValues rows={microHabitRows(activity)} /> : null}
      <ActionFeedback errors={fieldErrors} state={state} />
      <UnknownOutcomeAlert active={unknownOutcome} className="mt-4" recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
      {!patientMode ? <EvidenceAttachmentControl
        activityKey="MICRO_HABIT"
        canManage={canManage}
        evidence={activity.evidence}
        label="เป้าหมายพฤติกรรมเล็กๆ"
        programId={programId}
        recorded={activity.recorded}
        relationshipId={relationshipId}
        roundNumber={roundNumber}
      /> : null}
    </ActivityCard>
  );
}

type MyChangeField = keyof typeof MY_CHANGE_FIELDS;

/** G-D13: the recorded การเปลี่ยนแปลงของฉัน of this round, read only. */
export function myChangeRows(activity: PatientProgramRoundToolProjection["myChange"]): { label: string; value: string | null }[] {
  return [
    { label: MY_CHANGE_FIELDS.currentText.label, value: activity.currentText },
    { label: MY_CHANGE_FIELDS.futureText.label, value: activity.futureText },
    { label: MY_CHANGE_FIELDS.threeMonthsLaterText.label, value: activity.threeMonthsLaterText },
  ];
}

/** G-D13: round 5 reads round 1's "ปัจจุบัน" and "อนาคต" above its own entry, as one journey. */
function MyChangeRoundOneContext({ roundOne }: { roundOne: PatientProgramRoundToolProjection["myChange"]["roundOne"] }): React.JSX.Element | null {
  if (!roundOne) {
    return null;
  }

  return (
    <section aria-label="การเปลี่ยนแปลงของฉันจากครั้งที่ 1" className="mt-4 space-y-3 rounded-control border border-border px-4 py-3 text-sm">
      <p className="font-semibold text-text">จากครั้งที่ 1</p>
      {(["currentText", "futureText"] as const).map((field) => (
        <div key={field}>
          <p className="text-text-muted">{MY_CHANGE_FIELDS[field].label}</p>
          <p className="mt-0.5 break-words whitespace-pre-wrap text-text">{roundOne[field] ?? "ไม่มีบันทึก"}</p>
        </div>
      ))}
    </section>
  );
}

function MyChangeCard({
  activity,
  canManage,
  patientMode = false,
  stickySubmit = false,
  surface,
  submissionNonce,
  nextHref,
  programId,
  relationshipId,
  roundNumber,
}: BookletCardProps & { activity: PatientProgramRoundToolProjection["myChange"] }): React.JSX.Element {
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useRoundToolAction(recordPatientProgramRoundToolMyChangeAction, nextHref);
  const disabled = pending || unknownOutcome;
  const formRef = useRef<HTMLFormElement>(null);
  // Round 1 records ปัจจุบัน and อนาคต; round 5 records 3 เดือนต่อมา (MY_CHANGE_ROUNDS).
  const fields: readonly MyChangeField[] = activity.roundOne ? ["threeMonthsLaterText"] : ["currentText", "futureText"];
  const fieldErrors = useFieldErrors<MyChangeField>({
    formRef,
    result: state,
    rules: Object.fromEntries(
      fields.map((field) => [field, { label: MY_CHANGE_FIELDS[field].label, required: MY_CHANGE_REQUIRED_MESSAGES[field] }]),
    ),
  });

  return (
    <ActivityCard activity={activity} description={MY_CHANGE_SUBTITLE} id="MY_CHANGE" surface={surface} title={MY_CHANGE_TITLE}>
      <MyChangeRoundOneContext roundOne={activity.roundOne} />
      {activity.recorded ? <RecordedMeta activity={activity} /> : canManage ? (
        <form
          className="mt-5 space-y-5"
          action={action}
          onSubmit={(event) => {
            if (fieldErrors.validate(event.currentTarget)) submitPreservingInput(action)(event);
            else event.preventDefault();
          }}
          ref={formRef}
          {...fieldErrors.formProps}
        >
          <input name="patientProgramId" type="hidden" value={programId} />
          <input name="roundNumber" type="hidden" value={roundNumber} />
          {submissionNonce ? <input name="submissionNonce" type="hidden" value={submissionNonce} /> : null}
          {fields.map((field) => {
            const id = `round-tool-my-change-${field}`;

            return (
              <label className="block space-y-2 text-sm font-semibold text-text" htmlFor={id} key={field}>
                <span>{MY_CHANGE_FIELDS[field].label}</span>
                <span className="block text-xs font-normal leading-5 text-text-muted" id={`${id}-hint`}>{MY_CHANGE_FIELDS[field].hint}</span>
                <textarea
                  className={`${inputClassName} min-h-24 py-3`}
                  defaultValue={activity[field] ?? ""}
                  disabled={disabled}
                  id={id}
                  maxLength={MY_CHANGE_TEXT_MAX_LENGTH}
                  name={field}
                  placeholder={`เช่น ${MY_CHANGE_FIELDS[field].example}`}
                  required
                  rows={3}
                  {...fieldErrors.inputProps(field, `${id}-hint`)}
                />
                {fieldErrors.renderError(field)}
              </label>
            );
          })}
          <ToolSubmitRow sticky={stickySubmit}>
            <Button disabled={disabled} loading={pending} size="compact" type="submit">
              {pending ? "กำลังบันทึก…" : "บันทึกกิจกรรม"}
            </Button>
          </ToolSubmitRow>
        </form>
      ) : (
        <p className="mt-5 text-sm text-text-muted">ยังไม่มีการบันทึกกิจกรรมนี้ในครั้งนี้</p>
      )}
      {activity.recorded ? <RecordedValues rows={myChangeRows(activity)} /> : null}
      <ActionFeedback errors={fieldErrors} state={state} />
      <UnknownOutcomeAlert active={unknownOutcome} className="mt-4" recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
      {!patientMode ? <EvidenceAttachmentControl
        activityKey="MY_CHANGE"
        canManage={canManage}
        evidence={activity.evidence}
        label={MY_CHANGE_TITLE}
        programId={programId}
        recorded={activity.recorded}
        relationshipId={relationshipId}
        roundNumber={roundNumber}
      /> : null}
    </ActivityCard>
  );
}

/** G-D4: the recorded round-2 plan review, read only. */
export function planReviewRows(activity: PatientProgramRoundToolProjection["planReview"]): { label: string; value: string | null }[] {
  return [
    { label: PLAN_REVIEW_FIELD_LABELS.followedPlan, value: activity.followedPlan === null ? null : PLAN_REVIEW_FOLLOWED_LABELS[`${activity.followedPlan}`] },
    { label: PLAN_REVIEW_FIELD_LABELS.whatHappened, value: activity.whatHappened },
    { label: PLAN_REVIEW_FIELD_LABELS.planAdjusted, value: activity.planAdjusted === null ? null : PLAN_REVIEW_ADJUSTED_LABELS[`${activity.planAdjusted}`] },
    { label: PLAN_REVIEW_FIELD_LABELS.adjustmentNote, value: activity.adjustmentNote },
  ];
}

/** G-D4: the round-1 plan round 2 reviews (micro-habit and routine adjustments), read only. */
function RoundOnePlanContext({ plan }: { plan: PatientProgramRoundToolProjection["planReview"]["roundOnePlan"] }): React.JSX.Element | null {
  if (!plan) {
    return null;
  }

  return (
    <section aria-label="แผนจากครั้งที่ 1" className="mt-4 space-y-3 rounded-control border border-border px-4 py-3 text-sm">
      <p className="font-semibold text-text">แผนจากครั้งที่ 1</p>
      <div>
        <p className="text-text-muted">เป้าหมายพฤติกรรมเล็กๆ</p>
        <p className="mt-0.5 break-words text-text">
          {plan.microHabitGoal ?? "ไม่มีบันทึก"}
          {plan.microHabitTargetDate ? ` · ถึงวันที่ ${formatServiceDate(plan.microHabitTargetDate)}` : ""}
        </p>
      </div>
      <div>
        <p className="text-text-muted">การปรับพฤติกรรม (ตารางชีวิตของฉัน)</p>
        {plan.routineAdjustments.length > 0 ? (
          <ul className="mt-1 space-y-1">
            {plan.routineAdjustments.map((entry, index) => (
              <li className="break-words text-text" key={`${index}-${entry.activity}`}>
                {entry.timeText ? `${entry.timeText} · ` : ""}{entry.activity}: {entry.adjustment}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-0.5 text-text">ไม่มีบันทึก</p>
        )}
      </div>
    </section>
  );
}

const PLAN_REVIEW_RULES: Record<keyof typeof PLAN_REVIEW_FIELD_LABELS, FieldRule> = {
  whatHappened: { label: PLAN_REVIEW_FIELD_LABELS.whatHappened, required: PLAN_REVIEW_REQUIRED_MESSAGES.whatHappened },
  followedPlan: { label: PLAN_REVIEW_FIELD_LABELS.followedPlan, required: PLAN_REVIEW_REQUIRED_MESSAGES.followedPlan },
  planAdjusted: { label: PLAN_REVIEW_FIELD_LABELS.planAdjusted, required: PLAN_REVIEW_REQUIRED_MESSAGES.planAdjusted },
  adjustmentNote: { label: PLAN_REVIEW_FIELD_LABELS.adjustmentNote },
};

function PlanReviewCard({
  activity,
  canManage,
  stickySubmit = false,
  surface,
  submissionNonce,
  nextHref,
  programId,
  relationshipId,
  roundNumber,
}: BookletCardProps & { activity: PatientProgramRoundToolProjection["planReview"] }): React.JSX.Element {
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useRoundToolAction(recordPatientProgramRoundToolPlanReviewAction, nextHref);
  const disabled = pending || unknownOutcome;
  const formRef = useRef<HTMLFormElement>(null);
  const fieldErrors = useFieldErrors({ formRef, result: state, rules: PLAN_REVIEW_RULES });
  const answers = [
    { name: "followedPlan", legend: PLAN_REVIEW_FIELD_LABELS.followedPlan, labels: PLAN_REVIEW_FOLLOWED_LABELS, value: activity.followedPlan, hint: PLAN_REVIEW_FOLLOWED_HINT },
    { name: "planAdjusted", legend: PLAN_REVIEW_FIELD_LABELS.planAdjusted, labels: PLAN_REVIEW_ADJUSTED_LABELS, value: activity.planAdjusted, hint: null },
  ] as const;

  return (
    <ActivityCard activity={activity} description={PLAN_REVIEW_GUIDANCE} id="PLAN_REVIEW" surface={surface} title="ทบทวนแผนสุขภาพ">
      <RoundOnePlanContext plan={activity.roundOnePlan} />
      {activity.recorded ? <RecordedMeta activity={activity} /> : canManage ? (
        <form
          className="mt-5 space-y-5"
          action={action}
          onSubmit={(event) => {
            if (fieldErrors.validate(event.currentTarget)) submitPreservingInput(action)(event);
            else event.preventDefault();
          }}
          ref={formRef}
          {...fieldErrors.formProps}
        >
          <input name="patientProgramId" type="hidden" value={programId} />
          <input name="roundNumber" type="hidden" value={roundNumber} />
          {submissionNonce ? <input name="submissionNonce" type="hidden" value={submissionNonce} /> : null}
          <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-tool-plan-review-what">
            <span>{PLAN_REVIEW_FIELD_LABELS.whatHappened}</span>
            <textarea className={`${inputClassName} min-h-24 py-3`} defaultValue={activity.whatHappened ?? ""} disabled={disabled} id="round-tool-plan-review-what" maxLength={BOOKLET_TEXT_MAX_LENGTH} name="whatHappened" required rows={3} {...fieldErrors.inputProps("whatHappened")} />
            {fieldErrors.renderError("whatHappened")}
          </label>
          {answers.map((answer) => (
            <fieldset key={answer.name}>
              <legend className="text-sm font-semibold text-text">{answer.legend}</legend>
              {answer.hint ? <p className="mt-1 text-xs leading-5 text-text-muted">{answer.hint}</p> : null}
              <div className="mt-3 grid grid-cols-2 gap-2">
                {(["true", "false"] as const).map((value) => (
                  <label className={choiceRowClassName} key={value}>
                    <input className={choiceInputClassName} defaultChecked={answer.value !== null && `${answer.value}` === value} disabled={disabled} name={answer.name} required type="radio" value={value} {...fieldErrors.inputProps(answer.name)} />
                    <span>{answer.labels[value]}</span>
                  </label>
                ))}
              </div>
              {fieldErrors.renderError(answer.name)}
            </fieldset>
          ))}
          <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-tool-plan-review-note">
            <span>{PLAN_REVIEW_FIELD_LABELS.adjustmentNote} (ไม่บังคับ)</span>
            <textarea className={`${inputClassName} min-h-24 py-3`} defaultValue={activity.adjustmentNote ?? ""} disabled={disabled} id="round-tool-plan-review-note" maxLength={BOOKLET_TEXT_MAX_LENGTH} name="adjustmentNote" rows={3} {...fieldErrors.inputProps("adjustmentNote")} />
            {fieldErrors.renderError("adjustmentNote")}
          </label>
          <ToolSubmitRow sticky={stickySubmit}>
            <Button disabled={disabled} loading={pending} size="compact" type="submit">
              {pending ? "กำลังบันทึก…" : "บันทึกกิจกรรม"}
            </Button>
          </ToolSubmitRow>
        </form>
      ) : (
        <p className="mt-5 text-sm text-text-muted">ยังไม่มีการบันทึกกิจกรรมนี้ในครั้งนี้</p>
      )}
      {activity.recorded ? <RecordedValues rows={planReviewRows(activity)} /> : null}
      <ActionFeedback errors={fieldErrors} state={state} />
      <UnknownOutcomeAlert active={unknownOutcome} className="mt-4" recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
      <EvidenceAttachmentControl
        activityKey="PLAN_REVIEW"
        canManage={canManage}
        evidence={activity.evidence}
        label="ทบทวนแผนสุขภาพ"
        programId={programId}
        recorded={activity.recorded}
        relationshipId={relationshipId}
        roundNumber={roundNumber}
      />
    </ActivityCard>
  );
}

export type RoundToolKey = "routine" | "floatingChart" | "dreamCard" | "confidence" | "healthChoice" | "microHabit" | "myChange" | "planReview";

/** One round tool, embedded as a step of the round stepper. */
export function RoundToolStep({
  canManage,
  patientMode = false,
  submissionNonce,
  nextHref,
  programId,
  relationshipId,
  roundNumber,
  roundTools,
  stickySubmit = false,
  surface,
  tool,
}: {
  canManage: boolean;
  patientMode?: boolean;
  /** M5-3 (R4), M6: set by the flow screens (the round step page and the patient's recording page). */
  stickySubmit?: boolean;
  /** "nested" when the tool already sits inside a Panel: below lg it draws no card of its own. */
  surface?: SurfaceMode;
  submissionNonce?: string;
  nextHref: string | null;
  programId: string;
  relationshipId: string;
  roundNumber: number;
  roundTools: PatientProgramRoundToolProjection;
  tool: RoundToolKey;
}): React.JSX.Element {
  const [editing, setEditing] = useState(false);
  const shared = { canManage, nextHref, programId, roundNumber, patientMode, stickySubmit, submissionNonce, surface };
  const display: PatientProgramRoundToolProjection = (editing || patientMode) && canManage ? { ...roundTools, [tool]: { ...roundTools[tool], recorded: false } } : roundTools;
  let form: React.JSX.Element;

  switch (tool) {
    case "routine":
      form = <RoutineCard {...shared} activity={display.routine} relationshipId={relationshipId} />;
      break;
    case "floatingChart":
      form = <FloatingChartCard {...shared} activity={display.floatingChart} relationshipId={relationshipId} />;
      break;
    case "dreamCard":
      form = <DreamCard {...shared} activity={display.dreamCard} relationshipId={relationshipId} />;
      break;
    case "confidence":
      form = <ConfidenceCard {...shared} activity={display.confidence} />;
      break;
    case "healthChoice":
      form = <HealthChoiceCard {...shared} activity={display.healthChoice} relationshipId={relationshipId} />;
      break;
    case "microHabit":
      form = <MicroHabitCard {...shared} activity={display.microHabit} relationshipId={relationshipId} />;
      break;
    case "myChange":
      form = <MyChangeCard {...shared} activity={display.myChange} relationshipId={relationshipId} />;
      break;
    case "planReview":
      form = <PlanReviewCard {...shared} activity={display.planReview} relationshipId={relationshipId} />;
      break;
  }
  return <div className="space-y-4">{canManage && !patientMode && roundTools[tool].recorded && !editing ? <Button type="button" variant="secondary" onClick={() => setEditing(true)}>บันทึกใหม่</Button> : null}{form}</div>;
}

const TOOL_LABELS: Readonly<Record<RoundToolKey, string>> = {
  routine: "ตารางชีวิตของฉัน",
  floatingChart: "กราฟวัดลอยจม",
  dreamCard: "ความฝันของฉัน",
  confidence: "ไม้บรรทัดวัดใจ",
  healthChoice: "ทางเลือกสุขภาพ",
  microHabit: "เป้าหมายพฤติกรรมเล็กๆ",
  myChange: "การเปลี่ยนแปลงของฉัน",
  planReview: "ทบทวนแผนสุขภาพ",
};

function toolDetail(round: PatientProgramRoundToolsProjection, tool: RoundToolKey): string | null {
  if (tool === "confidence") {
    return round.confidence.score === null ? null : `${round.confidence.score} / 10`;
  }

  if (tool === "floatingChart") {
    return round.floatingChart.summary;
  }

  if (tool === "healthChoice") {
    return round.healthChoice.choice ? HEALTH_CHOICE_OPTION_LABELS[round.healthChoice.choice] : null;
  }

  if (tool === "microHabit") {
    return round.microHabit.goal;
  }

  if (tool === "myChange") {
    return round.myChange.threeMonthsLaterText ?? round.myChange.currentText;
  }

  if (tool === "planReview") {
    return round.planReview.followedPlan === null ? null : PLAN_REVIEW_FOLLOWED_LABELS[`${round.planReview.followedPlan}`];
  }

  return tool === "dreamCard" ? (round.dreamCard.dream ?? round.dreamCard.description) : null;
}

/**
 * SR-D8: round tool results are recorded per round inside the round stepper; the Program page lists
 * them read-only by round.
 */
export function PatientProgramRoundToolWorkspace({
  detail,
}: {
  detail: PatientProgramDetail;
}): React.JSX.Element {
  const relationshipId = detail.patient.patientHospitalRelationshipId;
  const roundsPath = `/app/patients/${encodeURIComponent(relationshipId)}/programs/${encodeURIComponent(detail.programId)}/rounds`;

  return (
    <section aria-labelledby="patient-program-round-tools-heading">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id="patient-program-round-tools-heading">
            เครื่องมือรายครั้ง
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-text-muted">
            บันทึกผ่านการจัดบริการรายครั้ง
          </p>
        </div>
        <Link className={buttonClassName({ size: "compact", variant: "secondary" })} href={roundsPath}>
          ไปที่การจัดบริการรายครั้ง
        </Link>
      </div>

      <ul className="mt-6 grid gap-4 lg:grid-cols-2">
        {detail.roundTools.map((round) => (
          <li className="rounded-panel border border-border bg-surface p-5" key={round.roundNumber}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold text-text">ครั้งที่ {round.roundNumber}</h3>
              <Link className="text-sm font-semibold text-brand-strong underline underline-offset-4" href={`${roundsPath}/${round.roundNumber}`}>
                เปิดครั้งนี้
              </Link>
            </div>
            <dl className="mt-3 divide-y divide-border">
              {round.listedTools.map((tool) => {
                const activity = round[tool];
                const extra = activity.recorded ? toolDetail(round, tool) : null;

                return (
                  <div className="flex flex-col gap-1 py-2 sm:flex-row sm:items-start sm:justify-between" key={tool}>
                    <dt className="text-sm font-semibold text-text">{TOOL_LABELS[tool]}</dt>
                    <dd className="min-w-0 text-sm text-text-muted sm:text-right">
                      <StatusBadge variant={activityStatusVariant(activity.recorded)}>
                        {activityStatusLabel(activity.recorded)}
                      </StatusBadge>
                      {activity.recordedAt ? <span className="mt-1 block">{formatDateTime(activity.recordedAt)}</span> : null}
                      {extra ? <span className="mt-1 block break-words whitespace-pre-wrap text-text">{extra}</span> : null}
                    </dd>
                  </div>
                );
              })}
            </dl>
            {round.floatingChart.recorded ? (
              <div className="mt-4 space-y-4 border-t border-border pt-4">
                <FloatingChartVisualization scores={round.floatingChart.scores} />
                {round.roundNumber === 4 && round.floatingChart.scores ? (
                  <FloatingChartComparison
                    currentScores={round.floatingChart.scores}
                    roundOneScores={round.floatingChart.roundOneScores}
                  />
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

export const patientProgramRoundToolWorkspaceInternals = {
  uploadAndAssociateEvidence,
};
