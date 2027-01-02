"use client";

import { startTransition, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { patientBackFallback } from "@/components/app-shell/back-target";
import { Alert } from "@/components/ui/alert";
import { BackButton } from "@/components/ui/back-control";
import { Button } from "@/components/ui/button";
import { Input, inputClassName } from "@/components/ui/input";
import { ModalDialog } from "@/components/ui/modal-dialog";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { useMutationActionState } from "@/components/ui/mutation-action-state";
import {
  clinicalFieldRule,
  firstFieldControl,
  FormErrorSummary,
  useFieldErrors,
  type FieldRule,
} from "@/components/ui/form-field-errors";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import { PersonNameText } from "@/components/ui/person-name-text";
import { PATIENT_BASELINE_FUTURE_DATE_MESSAGE } from "@/modules/patient-baseline/domain/patient-baseline-date";
import {
  PATIENT_BASELINE_CONFIDENCE_SCORE_MESSAGE,
  type PatientBaselineVisibleField,
} from "@/modules/patient-baseline/schemas/patient-baseline-schemas";
import type { PatientBaselinePatientSummary } from "@/modules/patient-baseline/services/patient-baseline-access-service";
import type { PatientBaselineProjection } from "@/modules/patient-baseline/services/patient-baseline-query-service";
import {
  initialPatientBaselineActionState,
  type PatientBaselineActionState,
} from "@/modules/patient-baseline/transport/action-state";
import {
  createPatientBaselineAction,
  updatePatientBaselineAction,
} from "@/modules/patient-baseline/transport/server-actions";
import { CVD_RISK_SCORE_RANGE_MESSAGE } from "@/shared/clinical/cvd-risk-score";
import { toServiceDateOnly } from "@/shared/time/service-date";

/** Edit mode: the stored Baseline prefills the form and a save replaces every value. */
type PatientBaselineFormEdit = {
  baseline: PatientBaselineProjection;
  onCancel: () => void;
  /** Called after a confirmed save, inside the transition that refreshes the page in place. */
  onSaved: () => void;
};

type PatientBaselineFormProps = {
  relationshipId: string;
  patient: PatientBaselinePatientSummary;
  edit?: PatientBaselineFormEdit;
};

const labelClassName = "block space-y-2 text-sm font-semibold text-text";

/** Field labels shared by the entry form and the review summary so both always say the same thing. */
const baselineLabels = {
  recordedOn: "วันที่บันทึก",
  weight: "น้ำหนัก (kg)",
  heightCm: "ส่วนสูง (cm)",
  waistCircumference: "รอบเอว (cm)",
  bloodPressureSystolic: "ความดันตัวบน (mmHg)",
  bloodPressureDiastolic: "ความดันตัวล่าง (mmHg)",
  bloodSugarDtx: "ระดับน้ำตาลในเลือด (DTX / mg/dL)",
  hba1c: "HbA1c (%)",
  cvdRiskScore: "CVD risk score (%)",
  adaptationSummary: "สรุปการปรับตัว",
  adaptationObstacles: "อุปสรรค",
  adaptationOpportunities: "โอกาส / ปัจจัยสนับสนุน",
  confidenceScore: "คะแนนความมั่นใจ (0–10)",
  confidenceImprovementPlan: "แนวทางเพิ่มความมั่นใจ",
  summary: "สรุปข้อมูลตั้งต้น",
  recommendations: "คำแนะนำ",
} as const;

const baselineFieldRules: Record<PatientBaselineVisibleField, FieldRule> = {
  recordedOn: {
    label: baselineLabels.recordedOn,
    range: PATIENT_BASELINE_FUTURE_DATE_MESSAGE,
    required: "กรุณาเลือกวันที่บันทึก",
  },
  weight: clinicalFieldRule("weight"),
  heightCm: clinicalFieldRule("height"),
  waistCircumference: clinicalFieldRule("waistCircumference"),
  bloodPressureSystolic: clinicalFieldRule("systolicBloodPressure"),
  bloodPressureDiastolic: clinicalFieldRule("diastolicBloodPressure"),
  bloodSugarDtx: clinicalFieldRule("bloodSugar"),
  hba1c: clinicalFieldRule("hba1c"),
  cvdRiskScore: {
    label: "CVD risk score",
    max: 100,
    min: 0,
    range: CVD_RISK_SCORE_RANGE_MESSAGE,
    step: CVD_RISK_SCORE_RANGE_MESSAGE,
  },
  adaptationSummary: { label: baselineLabels.adaptationSummary },
  adaptationObstacles: { label: baselineLabels.adaptationObstacles },
  adaptationOpportunities: { label: baselineLabels.adaptationOpportunities },
  confidenceScore: {
    label: "คะแนนความมั่นใจ",
    max: 10,
    min: 0,
    range: PATIENT_BASELINE_CONFIDENCE_SCORE_MESSAGE,
    step: PATIENT_BASELINE_CONFIDENCE_SCORE_MESSAGE,
  },
  confidenceImprovementPlan: { label: baselineLabels.confidenceImprovementPlan },
  summary: { label: baselineLabels.summary },
  recommendations: { label: baselineLabels.recommendations },
};

const baselineSectionTitles = {
  measurements: "ข้อมูลสุขภาพตั้งต้น",
  adaptation: "การปรับตัว / สภาพเริ่มต้น",
  confidence: "ความมั่นใจ",
  summary: "สรุป",
} as const;

const unrecordedLabel = "ไม่ได้บันทึก";

const editableUntilProgramCopy =
  "แก้ไขได้จนกว่าจะเปิดโปรแกรม";

type ReviewField = { label: string; value: string; multiline?: boolean };
type ReviewSection = { title: string; fields: readonly ReviewField[] };

function toInputValue(value: number | string | null): string {
  return value === null ? "" : String(value);
}

/** The stored values as form input strings; a value not recorded is an empty input. */
function initialFormValues(baseline: PatientBaselineProjection | undefined): Record<keyof typeof baselineLabels, string> {
  return {
    recordedOn: baseline ? baseline.recordedOn.toISOString().slice(0, 10) : toServiceDateOnly(new Date()),
    weight: toInputValue(baseline?.measurements.weight ?? null),
    heightCm: toInputValue(baseline?.measurements.heightCm ?? null),
    waistCircumference: toInputValue(baseline?.measurements.waistCircumference ?? null),
    bloodPressureSystolic: toInputValue(baseline?.measurements.bloodPressureSystolic ?? null),
    bloodPressureDiastolic: toInputValue(baseline?.measurements.bloodPressureDiastolic ?? null),
    bloodSugarDtx: toInputValue(baseline?.measurements.bloodSugarDtx ?? null),
    hba1c: toInputValue(baseline?.measurements.hba1c ?? null),
    cvdRiskScore: toInputValue(baseline?.measurements.cvdRiskScore ?? null),
    adaptationSummary: toInputValue(baseline?.adaptation.summary ?? null),
    adaptationObstacles: toInputValue(baseline?.adaptation.obstacles ?? null),
    adaptationOpportunities: toInputValue(baseline?.adaptation.opportunities ?? null),
    confidenceScore: toInputValue(baseline?.confidence.score ?? null),
    confidenceImprovementPlan: toInputValue(baseline?.confidence.improvementPlan ?? null),
    summary: toInputValue(baseline?.summary ?? null),
    recommendations: toInputValue(baseline?.recommendations ?? null),
  };
}

/**
 * Shows exactly what the user entered, grouped like the form. A blank field is shown as
 * not recorded (never zero) and nothing is calculated, converted or interpreted.
 */
function BaselineReviewSummary({ sections }: { sections: readonly ReviewSection[] }): React.JSX.Element {
  return (
    <div className="space-y-6">
      {sections.map((section) => (
        <section aria-label={section.title} className="space-y-3" key={section.title}>
          <h3 className="text-base font-semibold text-text">{section.title}</h3>
          <dl className="divide-y divide-border overflow-hidden rounded-panel border border-border">
            {section.fields.map((field) => {
              const recorded = field.value.trim();
              return (
                <div className="grid gap-1 px-4 py-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:gap-4" key={field.label}>
                  <dt className="text-sm text-text-muted">{field.label}</dt>
                  <dd
                    className={
                      recorded
                        ? `min-w-0 break-words text-sm font-semibold text-text ${field.multiline ? "whitespace-pre-wrap" : ""}`
                        : "text-sm italic text-text-subtle"
                    }
                    data-recorded={recorded ? "true" : "false"}
                  >
                    {recorded || unrecordedLabel}
                  </dd>
                </div>
              );
            })}
          </dl>
        </section>
      ))}
    </div>
  );
}

export function PatientBaselineForm({
  edit,
  patient,
  relationshipId,
}: PatientBaselineFormProps): React.JSX.Element {
  const router = useRouter();
  const editing = edit !== undefined;
  const submitBaseline = editing ? updatePatientBaselineAction : createPatientBaselineAction;
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useMutationActionState<PatientBaselineActionState, FormData>(
    // A fresh object per confirmed result lets the review dialog tell a new answer from the one it opened with.
    async (previous, formData) => ({ ...(await submitBaseline(previous, formData)) }),
    initialPatientBaselineActionState,
  );
  const [initial] = useState(() => initialFormValues(edit?.baseline));
  const today = toServiceDateOnly(new Date());
  const [recordedOn, setRecordedOn] = useState(initial.recordedOn);
  const [weight, setWeight] = useState(initial.weight);
  const [heightCm, setHeightCm] = useState(initial.heightCm);
  const [waistCircumference, setWaistCircumference] = useState(initial.waistCircumference);
  const [bloodPressureSystolic, setBloodPressureSystolic] = useState(initial.bloodPressureSystolic);
  const [bloodPressureDiastolic, setBloodPressureDiastolic] = useState(initial.bloodPressureDiastolic);
  const [bloodSugarDtx, setBloodSugarDtx] = useState(initial.bloodSugarDtx);
  const [hba1c, setHba1c] = useState(initial.hba1c);
  const [cvdRiskScore, setCvdRiskScore] = useState(initial.cvdRiskScore);
  const [adaptationSummary, setAdaptationSummary] = useState(initial.adaptationSummary);
  const [adaptationObstacles, setAdaptationObstacles] = useState(initial.adaptationObstacles);
  const [adaptationOpportunities, setAdaptationOpportunities] = useState(initial.adaptationOpportunities);
  const [confidenceScore, setConfidenceScore] = useState(initial.confidenceScore);
  const [confidenceImprovementPlan, setConfidenceImprovementPlan] = useState(initial.confidenceImprovementPlan);
  const [summary, setSummary] = useState(initial.summary);
  const [recommendations, setRecommendations] = useState(initial.recommendations);
  // The version the edit was loaded at; a save against an older version is refused as stale.
  const expectedUpdatedAt = edit?.baseline.updatedAt.toISOString() ?? null;
  const onSaved = edit?.onSaved;
  // The review stays open for the action state it was opened with; any newer confirmed result closes it.
  const [review, setReview] = useState<{ openedWith: PatientBaselineActionState } | null>(null);
  const submissionLock = useRef(false);
  // Set when the review sends a request: a review that closes afterwards closed on a confirmed failure.
  const submittedFromReview = useRef(false);
  const reviewTrigger = useRef<HTMLButtonElement>(null);
  const returnToEdit = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const errorFeedback = useRef<HTMLDivElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const fieldErrors = useFieldErrors<PatientBaselineVisibleField>({
    bloodPressure: { systolic: "bloodPressureSystolic", diastolic: "bloodPressureDiastolic" },
    formRef,
    result: state,
    rules: baselineFieldRules,
  });
  const succeeded = state.status === "SUCCESS";
  const reviewOpen = review !== null && (review.openedWith === state || pending || unknownOutcome || succeeded);
  const reviewLocked = pending || unknownOutcome || succeeded;

  useEffect(() => {
    if (state.status !== "SUCCESS") {
      return;
    }

    if (onSaved) {
      // Refresh in place: the new server data and the switch back to the view commit together.
      startTransition(() => {
        router.refresh();
        onSaved();
      });
      return;
    }

    router.replace(
      `/app/patients/${encodeURIComponent(relationshipId)}/baseline`,
    );
  }, [onSaved, relationshipId, router, state]);

  useEffect(() => {
    // A request releases the single-flight lock only after it has settled.
    if (!pending) {
      submissionLock.current = false;
    }
  }, [pending]);

  function handleSubmit(event: React.FormEvent<HTMLFormElement>): void {
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!reviewOpen) {
      // Native validation has passed; `validate` adds the checks across fields. Opening the review never dispatches.
      event.preventDefault();
      if (!reviewLocked && fieldErrors.validate(event.currentTarget)) {
        submittedFromReview.current = false;
        setReview({ openedWith: state });
      }
      return;
    }

    if (submitter !== confirmButton.current || reviewLocked || submissionLock.current) {
      event.preventDefault();
      return;
    }

    submissionLock.current = true;
    submittedFromReview.current = true;
  }

  function resend(): void {
    if (submissionLock.current || pending) {
      return;
    }
    submissionLock.current = true;
    submittedFromReview.current = true;
    resendUnconfirmed();
  }

  /** After a refused save: the first wrong field, or the result above the buttons. */
  function reviewReturnFocusTarget(): HTMLElement | null {
    if (!submittedFromReview.current) {
      return reviewTrigger.current;
    }

    const wrongFields = state.status === "ERROR" ? Object.keys(state.fieldErrors ?? {}) : [];
    return firstFieldControl(formRef.current, wrongFields) ?? errorFeedback.current ?? reviewTrigger.current;
  }

  function closeReview(): void {
    if (reviewLocked) {
      return;
    }
    setReview(null);
  }

  const reviewSections: readonly ReviewSection[] = [
    {
      title: baselineSectionTitles.measurements,
      fields: [
        { label: baselineLabels.weight, value: weight },
        { label: baselineLabels.heightCm, value: heightCm },
        { label: baselineLabels.waistCircumference, value: waistCircumference },
        { label: baselineLabels.bloodPressureSystolic, value: bloodPressureSystolic },
        { label: baselineLabels.bloodPressureDiastolic, value: bloodPressureDiastolic },
        { label: baselineLabels.bloodSugarDtx, value: bloodSugarDtx },
        { label: baselineLabels.hba1c, value: hba1c },
        { label: baselineLabels.cvdRiskScore, value: cvdRiskScore },
      ],
    },
    {
      title: baselineSectionTitles.adaptation,
      fields: [
        { label: baselineLabels.adaptationSummary, value: adaptationSummary, multiline: true },
        { label: baselineLabels.adaptationObstacles, value: adaptationObstacles, multiline: true },
        { label: baselineLabels.adaptationOpportunities, value: adaptationOpportunities, multiline: true },
      ],
    },
    {
      title: baselineSectionTitles.confidence,
      fields: [
        { label: baselineLabels.confidenceScore, value: confidenceScore },
        { label: baselineLabels.confidenceImprovementPlan, value: confidenceImprovementPlan, multiline: true },
      ],
    },
    {
      title: baselineSectionTitles.summary,
      fields: [
        { label: baselineLabels.summary, value: summary, multiline: true },
        { label: baselineLabels.recommendations, value: recommendations, multiline: true },
      ],
    },
  ];

  return (
    <div className="max-w-5xl">
      <PageHeader
        actions={<StatusBadge variant="info">ข้อมูลตั้งต้น</StatusBadge>}
        back={patientBackFallback(relationshipId)}
        breadcrumbs={[
          {
            href: `/app/patients/${encodeURIComponent(relationshipId)}`,
            label: "รายละเอียดผู้ป่วย",
          },
          { label: "ข้อมูลตั้งต้น" },
        ]}
        description={
          editing
            ? "แก้ไขข้อมูลอ้างอิงเริ่มต้นของผู้ป่วยในโรงพยาบาลนี้ ก่อนเปิดโปรแกรม"
            : "บันทึกข้อมูลอ้างอิงเริ่มต้นของผู้ป่วยในโรงพยาบาลนี้"
        }
        title={editing ? "แก้ไขข้อมูลตั้งต้น" : "ข้อมูลตั้งต้น"}
      />

      <form action={action} className="space-y-6 pt-8" onSubmit={handleSubmit} ref={formRef} {...fieldErrors.formProps}>
        <input name="patientHospitalRelationshipId" type="hidden" value={relationshipId} />
        {expectedUpdatedAt ? <input name="expectedUpdatedAt" type="hidden" value={expectedUpdatedAt} /> : null}

        <Alert variant="warning">
          <p className="font-semibold">ตรวจสอบข้อมูลก่อนบันทึก</p>
          <p className="mt-1">
            {editableUntilProgramCopy} กรุณาตรวจสอบข้อมูลก่อนบันทึก
          </p>
          <p className="mt-2">
            {editing
              ? "ช่องที่ลบค่าออกจะถูกบันทึกเป็นไม่มีข้อมูล ระบบจะไม่เติมค่าแทนและจะไม่คำนวณการแปลผลทางคลินิกอัตโนมัติ"
              : "ช่องว่างหมายถึงยังไม่มีข้อมูล ระบบจะไม่เติมค่าแทนและจะไม่คำนวณการแปลผลทางคลินิกอัตโนมัติ"}
          </p>
        </Alert>

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text">ผู้ป่วยและบริบทโรงพยาบาล</h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <div>
              <p className="text-sm text-text-muted">ผู้ป่วย</p>
              <p className="mt-1 text-lg font-semibold text-text"><PersonNameText name={patient.displayName} /></p>
            </div>
            <div>
              <p className="text-sm text-text-muted">โรงพยาบาล</p>
              <p className="mt-1 text-lg font-semibold text-text">{patient.hospital.name}</p>
            </div>
          </div>
          <p className="mt-4 text-sm leading-6 text-text-muted">
            HN ของโรงพยาบาลนี้: {patient.hospitalNumber ?? "ไม่ระบุ"}
          </p>
        </Panel>

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text">ข้อมูลตั้งต้น</h2>
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            <label className={labelClassName} htmlFor="baseline-recorded-on">
              <span>{baselineLabels.recordedOn}</span>
              <Input
                aria-required="true"
                id="baseline-recorded-on"
                max={today}
                name="recordedOn"
                onChange={(event) => setRecordedOn(event.target.value)}
                readOnly={pending}
                required
                type="date"
                value={recordedOn}
                {...fieldErrors.inputProps("recordedOn")}
              />
              {fieldErrors.renderError("recordedOn")}
              <span className="text-xs font-normal leading-5 text-text-muted">
                วันที่นี้คือวันที่ข้อมูลเริ่มต้นถูกบันทึกหรือใช้เป็นจุดอ้างอิง ไม่ใช่เวลาที่ระบบสร้างรายการ
              </span>
            </label>
          </div>
        </Panel>

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text">{baselineSectionTitles.measurements}</h2>
          <p className="mt-2 text-sm leading-6 text-text-muted">
            กรอกเฉพาะข้อมูลที่มี โดยระบบจะเก็บตามหน่วยที่ระบุและยังไม่แปลผลหรือจัดกลุ่มความเสี่ยงอัตโนมัติ
          </p>
          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <label className={labelClassName} htmlFor="baseline-weight">
              <span>{baselineLabels.weight}</span>
              <Input
                id="baseline-weight"
                inputMode="decimal"
                name="weight"
                onChange={(event) => setWeight(event.target.value)}
                placeholder="ไม่บังคับ"
                readOnly={pending}
                step="any"
                type="number"
                value={weight}
                {...fieldErrors.inputProps("weight")}
              />
              {fieldErrors.renderError("weight")}
            </label>
            <label className={labelClassName} htmlFor="baseline-height-cm">
              <span>{baselineLabels.heightCm}</span>
              <Input
                id="baseline-height-cm"
                inputMode="decimal"
                name="heightCm"
                onChange={(event) => setHeightCm(event.target.value)}
                placeholder="ไม่บังคับ"
                readOnly={pending}
                step="any"
                type="number"
                value={heightCm}
                {...fieldErrors.inputProps("heightCm")}
              />
              {fieldErrors.renderError("heightCm")}
            </label>
            <label className={labelClassName} htmlFor="baseline-waist">
              <span>{baselineLabels.waistCircumference}</span>
              <Input
                id="baseline-waist"
                inputMode="decimal"
                name="waistCircumference"
                onChange={(event) => setWaistCircumference(event.target.value)}
                placeholder="ไม่บังคับ"
                readOnly={pending}
                step="any"
                type="number"
                value={waistCircumference}
                {...fieldErrors.inputProps("waistCircumference")}
              />
              {fieldErrors.renderError("waistCircumference")}
            </label>
            <label className={labelClassName} htmlFor="baseline-blood-pressure-systolic">
              <span>{baselineLabels.bloodPressureSystolic}</span>
              <Input
                id="baseline-blood-pressure-systolic"
                inputMode="decimal"
                name="bloodPressureSystolic"
                onChange={(event) => setBloodPressureSystolic(event.target.value)}
                placeholder="ไม่บังคับ"
                readOnly={pending}
                step="any"
                type="number"
                value={bloodPressureSystolic}
                {...fieldErrors.inputProps("bloodPressureSystolic")}
              />
              {fieldErrors.renderError("bloodPressureSystolic")}
            </label>
            <label className={labelClassName} htmlFor="baseline-blood-pressure-diastolic">
              <span>{baselineLabels.bloodPressureDiastolic}</span>
              <Input
                id="baseline-blood-pressure-diastolic"
                inputMode="decimal"
                name="bloodPressureDiastolic"
                onChange={(event) => setBloodPressureDiastolic(event.target.value)}
                placeholder="ไม่บังคับ"
                readOnly={pending}
                step="any"
                type="number"
                value={bloodPressureDiastolic}
                {...fieldErrors.inputProps("bloodPressureDiastolic")}
              />
              {fieldErrors.renderError("bloodPressureDiastolic")}
            </label>
            <label className={labelClassName} htmlFor="baseline-blood-sugar-dtx">
              <span>{baselineLabels.bloodSugarDtx}</span>
              <Input
                id="baseline-blood-sugar-dtx"
                inputMode="decimal"
                name="bloodSugarDtx"
                onChange={(event) => setBloodSugarDtx(event.target.value)}
                placeholder="ไม่บังคับ"
                readOnly={pending}
                step="any"
                type="number"
                value={bloodSugarDtx}
                {...fieldErrors.inputProps("bloodSugarDtx")}
              />
              {fieldErrors.renderError("bloodSugarDtx")}
            </label>
            <label className={labelClassName} htmlFor="baseline-hba1c">
              <span>{baselineLabels.hba1c}</span>
              <Input
                id="baseline-hba1c"
                inputMode="decimal"
                name="hba1c"
                onChange={(event) => setHba1c(event.target.value)}
                placeholder="ไม่บังคับ"
                readOnly={pending}
                step="any"
                type="number"
                value={hba1c}
                {...fieldErrors.inputProps("hba1c")}
              />
              {fieldErrors.renderError("hba1c")}
            </label>
            <label className={labelClassName} htmlFor="baseline-cvd-risk-score">
              <span>{baselineLabels.cvdRiskScore}</span>
              <Input
                id="baseline-cvd-risk-score"
                inputMode="decimal"
                name="cvdRiskScore"
                onChange={(event) => setCvdRiskScore(event.target.value)}
                placeholder="ไม่บังคับ · 0–100 ทศนิยม 1 ตำแหน่ง"
                readOnly={pending}
                step={0.1}
                type="number"
                value={cvdRiskScore}
                {...fieldErrors.inputProps("cvdRiskScore")}
              />
              {fieldErrors.renderError("cvdRiskScore")}
            </label>
          </div>
        </Panel>

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text">{baselineSectionTitles.adaptation}</h2>
          <div className="mt-6 grid gap-5">
            <label className={labelClassName} htmlFor="baseline-adaptation-summary">
              <span>{baselineLabels.adaptationSummary}</span>
              <textarea
                className={`${inputClassName} min-h-28 py-3`}
                id="baseline-adaptation-summary"
                maxLength={2_000}
                name="adaptationSummary"
                onChange={(event) => setAdaptationSummary(event.target.value)}
                placeholder="บันทึกสภาพเริ่มต้นตามที่สังเกตหรือพูดคุย"
                readOnly={pending}
                value={adaptationSummary}
                {...fieldErrors.inputProps("adaptationSummary")}
              />
              {fieldErrors.renderError("adaptationSummary")}
            </label>
            <label className={labelClassName} htmlFor="baseline-adaptation-obstacles">
              <span>{baselineLabels.adaptationObstacles}</span>
              <textarea
                className={`${inputClassName} min-h-28 py-3`}
                id="baseline-adaptation-obstacles"
                maxLength={2_000}
                name="adaptationObstacles"
                onChange={(event) => setAdaptationObstacles(event.target.value)}
                placeholder="สิ่งที่ทำให้การปรับตัวทำได้ยาก"
                readOnly={pending}
                value={adaptationObstacles}
                {...fieldErrors.inputProps("adaptationObstacles")}
              />
              {fieldErrors.renderError("adaptationObstacles")}
            </label>
            <label className={labelClassName} htmlFor="baseline-adaptation-opportunities">
              <span>{baselineLabels.adaptationOpportunities}</span>
              <textarea
                className={`${inputClassName} min-h-28 py-3`}
                id="baseline-adaptation-opportunities"
                maxLength={2_000}
                name="adaptationOpportunities"
                onChange={(event) => setAdaptationOpportunities(event.target.value)}
                placeholder="ปัจจัยที่ช่วยสนับสนุนการดูแลต่อไป"
                readOnly={pending}
                value={adaptationOpportunities}
                {...fieldErrors.inputProps("adaptationOpportunities")}
              />
              {fieldErrors.renderError("adaptationOpportunities")}
            </label>
          </div>
        </Panel>

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text">{baselineSectionTitles.confidence}</h2>
          <p className="mt-2 text-sm leading-6 text-text-muted">
            คะแนน 0–10 ใช้เพื่อบันทึกระดับความมั่นใจ ไม่ใช่คะแนนวินิจฉัยหรือผลลัพธ์ทางคลินิก
          </p>
          <div className="mt-6 grid gap-5 sm:grid-cols-2">
            <label className={labelClassName} htmlFor="baseline-confidence-score">
              <span>{baselineLabels.confidenceScore}</span>
              <Input
                id="baseline-confidence-score"
                inputMode="numeric"
                name="confidenceScore"
                onChange={(event) => setConfidenceScore(event.target.value)}
                placeholder="ไม่บังคับ"
                readOnly={pending}
                step={1}
                type="number"
                value={confidenceScore}
                {...fieldErrors.inputProps("confidenceScore")}
              />
              {fieldErrors.renderError("confidenceScore")}
            </label>
            <label className={labelClassName} htmlFor="baseline-confidence-plan">
              <span>{baselineLabels.confidenceImprovementPlan}</span>
              <textarea
                className={`${inputClassName} min-h-28 py-3`}
                id="baseline-confidence-plan"
                maxLength={2_000}
                name="confidenceImprovementPlan"
                onChange={(event) => setConfidenceImprovementPlan(event.target.value)}
                placeholder="สิ่งที่อยากทดลองหรือสนับสนุนต่อ"
                readOnly={pending}
                value={confidenceImprovementPlan}
                {...fieldErrors.inputProps("confidenceImprovementPlan")}
              />
              {fieldErrors.renderError("confidenceImprovementPlan")}
            </label>
          </div>
        </Panel>

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text">{baselineSectionTitles.summary}</h2>
          <div className="mt-6 grid gap-5">
            <label className={labelClassName} htmlFor="baseline-summary">
              <span>{baselineLabels.summary}</span>
              <textarea
                className={`${inputClassName} min-h-32 py-3`}
                id="baseline-summary"
                maxLength={2_000}
                name="summary"
                onChange={(event) => setSummary(event.target.value)}
                placeholder="สรุปข้อมูลที่ต้องการเก็บไว้เป็นจุดอ้างอิง"
                readOnly={pending}
                value={summary}
                {...fieldErrors.inputProps("summary")}
              />
              {fieldErrors.renderError("summary")}
            </label>
            <label className={labelClassName} htmlFor="baseline-recommendations">
              <span>{baselineLabels.recommendations}</span>
              <textarea
                className={`${inputClassName} min-h-32 py-3`}
                id="baseline-recommendations"
                maxLength={2_000}
                name="recommendations"
                onChange={(event) => setRecommendations(event.target.value)}
                placeholder="ข้อความที่ต้องการบันทึกไว้ โดยไม่มีการสร้างคำแนะนำอัตโนมัติ"
                readOnly={pending}
                value={recommendations}
                {...fieldErrors.inputProps("recommendations")}
              />
              {fieldErrors.renderError("recommendations")}
            </label>
          </div>
        </Panel>

        <Panel>
          <h2 className="text-xl font-semibold tracking-[-0.02em] text-text">ตรวจสอบและบันทึก</h2>
          <p className="mt-2 text-sm leading-6 text-text-muted">
            {editableUntilProgramCopy}
          </p>
          <div ref={errorFeedback} tabIndex={-1} className="focus-visible:outline-none">
            {reviewOpen ? null : (
              <FormErrorSummary
                className="mt-5"
                conflict={state.status === "ERROR" && state.code === "CONFLICT"}
                errors={fieldErrors}
                title={editing ? "บันทึกการแก้ไขข้อมูลตั้งต้นไม่สำเร็จ" : "บันทึกข้อมูลตั้งต้นไม่สำเร็จ"}
              />
            )}
          </div>
          <div className="mt-6 flex flex-col gap-3 sm:flex-row">
            <Button disabled={reviewLocked} ref={reviewTrigger} type="submit">
              ตรวจสอบข้อมูลก่อนบันทึก
            </Button>
            {edit ? (
              <Button disabled={reviewLocked} onClick={edit.onCancel} variant="secondary">
                ยกเลิกการแก้ไข
              </Button>
            ) : (
              <BackButton {...patientBackFallback(relationshipId)} label="ยกเลิก" />
            )}
          </div>
        </Panel>

        {reviewOpen ? (
          <ModalDialog
            description={`ตรวจสอบข้อมูลที่กรอกก่อนยืนยัน ${editableUntilProgramCopy}`}
            dismissible={!reviewLocked}
            footer={
              <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
                <Button
                  className="w-full sm:w-auto"
                  disabled={reviewLocked}
                  onClick={closeReview}
                  ref={returnToEdit}
                  variant="secondary"
                >
                  กลับไปแก้ไข
                </Button>
                <Button
                  className="w-full sm:w-auto"
                  disabled={unknownOutcome || succeeded}
                  loading={pending}
                  ref={confirmButton}
                  type="submit"
                >
                  {pending ? "กำลังบันทึก…" : editing ? "ยืนยันบันทึกการแก้ไข" : "ยืนยันบันทึกข้อมูลตั้งต้น"}
                </Button>
              </div>
            }
            initialFocusRef={returnToEdit}
            onRequestClose={closeReview}
            returnFocusTarget={reviewReturnFocusTarget}
            size="fullscreen"
            title={editing ? "ตรวจสอบการแก้ไขข้อมูลตั้งต้นก่อนบันทึก" : "ตรวจสอบข้อมูลตั้งต้นก่อนบันทึก"}
          >
            <div className="space-y-6">
              <section aria-label="บริบทการบันทึก" className="grid gap-4 rounded-panel bg-surface-muted px-4 py-4 sm:grid-cols-2">
                <div>
                  <p className="text-sm text-text-muted">ผู้ป่วย</p>
                  <p className="mt-1 font-semibold text-text">{patient.displayName}</p>
                  <p className="mt-1 text-sm text-text-muted">HN ของโรงพยาบาลนี้: {patient.hospitalNumber ?? "ไม่ระบุ"}</p>
                </div>
                <div>
                  <p className="text-sm text-text-muted">โรงพยาบาล</p>
                  <p className="mt-1 font-semibold text-text">{patient.hospital.name}</p>
                </div>
                <div>
                  <p className="text-sm text-text-muted">{baselineLabels.recordedOn}</p>
                  <p className="mt-1 font-semibold text-text">
                    <time dateTime={recordedOn}>{recordedOn}</time>
                  </p>
                </div>
              </section>
              <Alert variant="warning">
                <p className="font-semibold">
                  {editing
                    ? "เมื่อยืนยัน ระบบจะแทนที่ข้อมูลตั้งต้นเดิมทั้งหมดด้วยค่าที่แสดงนี้"
                    : "เมื่อยืนยัน ระบบจะบันทึกข้อมูลตั้งต้นของผู้ป่วยรายนี้"}
                </p>
                <p className="mt-1">
                  ข้อมูลนี้จะใช้เป็นจุดอ้างอิงของผู้ป่วยในโรงพยาบาลนี้ {editableUntilProgramCopy}{" "}
                  ช่องที่แสดง “{unrecordedLabel}” จะถูกเก็บเป็นไม่มีข้อมูล ไม่ใช่ค่าศูนย์ และระบบไม่แปลผลทางคลินิกอัตโนมัติ
                </p>
              </Alert>
              <BaselineReviewSummary sections={reviewSections} />
              <UnknownOutcomeAlert active={unknownOutcome} recovery={{ kind: "resend", onResend: resend, resending: pending }} />
              {succeeded ? (
                <Alert role="status" variant="success">
                  {editing ? "บันทึกการแก้ไขแล้ว กำลังแสดงข้อมูลล่าสุด..." : "บันทึกแล้ว กำลังเปิดรายการที่บันทึก..."}
                </Alert>
              ) : null}
            </div>
          </ModalDialog>
        ) : null}
      </form>
    </div>
  );
}
