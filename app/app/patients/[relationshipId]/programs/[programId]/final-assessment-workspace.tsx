"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { inputClassName } from "@/components/ui/input";
import { Panel } from "@/components/ui/panel";
import { SaveWarningDialog } from "@/components/ui/save-warning-dialog";
import { StatusBadge, type StatusVariant } from "@/components/ui/status-badge";
import { submitPreservingInput, useMutationActionState } from "@/components/ui/mutation-action-state";
import {
  clinicalFieldRule,
  FormErrorSummary,
  useFieldErrors,
  type FieldRule,
} from "@/components/ui/form-field-errors";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import type { PatientFinalAssessmentProjection } from "@/modules/patient-final-assessment/services/patient-final-assessment-query-service";
import {
  createPatientFinalAssessmentAction,
} from "@/modules/patient-final-assessment/transport/server-actions";
import {
  initialPatientFinalAssessmentActionState,
  type PatientFinalAssessmentActionState,
} from "@/modules/patient-final-assessment/transport/action-state";
import type { PatientProgramDetail } from "@/modules/patient-program/services/patient-program-query-service";
import {
  FINAL_ASSESSMENT_AT_LEAST_ONE_MESSAGE,
  type FinalAssessmentVisibleField,
} from "@/modules/patient-final-assessment/schemas/patient-final-assessment-schemas";
import type { ClinicalMeasurementKind } from "@/shared/clinical/clinical-value-limits";
import { CVD_RISK_SCORE_RANGE_MESSAGE } from "@/shared/clinical/cvd-risk-score";
import { SERVICE_DATE_FUTURE_MESSAGE } from "@/shared/time/service-date";

type MeasurementKey = keyof NonNullable<PatientFinalAssessmentProjection["finalAssessment"]>["measurements"];

type MeasurementDefinition = {
  key: MeasurementKey;
  label: string;
  currentLabel: string;
  /** A clinical measurement takes its input bounds from the shared clinical limits. */
  kind: ClinicalMeasurementKind | null;
};

const measurementDefinitions: readonly MeasurementDefinition[] = [
  { key: "weight", label: "น้ำหนัก", currentLabel: "kg", kind: "weight" },
  { key: "waistCircumference", label: "รอบเอว", currentLabel: "cm", kind: "waistCircumference" },
  { key: "systolicBloodPressure", label: "ความดันตัวบน", currentLabel: "mmHg", kind: "systolicBloodPressure" },
  { key: "diastolicBloodPressure", label: "ความดันตัวล่าง", currentLabel: "mmHg", kind: "diastolicBloodPressure" },
  { key: "bloodSugar", label: "น้ำตาลในเลือด / DTX", currentLabel: "DTX / mg%", kind: "bloodSugar" },
  { key: "hba1c", label: "HbA1c", currentLabel: "%", kind: "hba1c" },
  // D7: staff-entered percentage 0-100, one decimal; not a measurement, so it keeps its own bounds.
  { key: "cvdRiskScore", label: "CVD risk score", currentLabel: "%", kind: null },
];

const fieldRules: Partial<Record<FinalAssessmentVisibleField, FieldRule>> = {
  serviceDate: { label: "วันที่ประเมิน", range: SERVICE_DATE_FUTURE_MESSAGE, required: "กรุณาเลือกวันที่ประเมิน" },
  ...Object.fromEntries(
    measurementDefinitions.map(({ key, kind, label }) => [
      key,
      kind === null
        ? { label, max: 100, min: 0, range: CVD_RISK_SCORE_RANGE_MESSAGE, step: CVD_RISK_SCORE_RANGE_MESSAGE }
        : clinicalFieldRule(kind),
    ]),
  ),
};

/** HbA1c and the CVD risk score do not count, as in the request schema. */
const standaloneMeasurements = measurementDefinitions
  .map(({ key }) => key)
  .filter((key) => key !== "hba1c" && key !== "cvdRiskScore");

function formatDateTime(value: Date): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(value);
}

function formatServiceDate(value: Date | null): string {
  return value === null
    ? "ไม่ได้บันทึก (รายการก่อนมีช่องนี้)"
    : new Intl.DateTimeFormat("th-TH", { dateStyle: "long", timeZone: "UTC" }).format(value);
}

function statusLabel(status: PatientFinalAssessmentProjection["programStatus"]): string {
  return status === "ACTIVE" ? "กำลังดำเนินการ" : "เสร็จสิ้นแล้ว";
}

function statusVariant(status: PatientFinalAssessmentProjection["programStatus"]): StatusVariant {
  return status === "ACTIVE" ? "success" : "neutral";
}

function measurementValueLabel(value: number | null): string {
  return value === null ? "ไม่ได้บันทึก" : String(value);
}

function ActionFeedback({
  state,
}: {
  state: PatientFinalAssessmentActionState;
}): React.JSX.Element | null {
  if (state.status !== "SUCCESS") {
    return null;
  }

  return (
    <Alert className="mt-5" variant="success">
      บันทึก Final Assessment แล้ว กำลังโหลดข้อมูลล่าสุด
    </Alert>
  );
}

function FinalAssessmentForm({
  patientHospitalRelationshipId,
  patientProgramId,
  todayServiceDate,
}: {
  patientHospitalRelationshipId: string;
  patientProgramId: string;
  todayServiceDate: string;
}): React.JSX.Element {
  const router = useRouter();
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useMutationActionState<
    PatientFinalAssessmentActionState,
    FormData
  >(createPatientFinalAssessmentAction, initialPatientFinalAssessmentActionState);

  const formRef = useRef<HTMLFormElement>(null);
  const fieldErrors = useFieldErrors<FinalAssessmentVisibleField>({
    atLeastOne: standaloneMeasurements,
    atLeastOneMessage: FINAL_ASSESSMENT_AT_LEAST_ONE_MESSAGE,
    bloodPressure: { systolic: "systolicBloodPressure", diastolic: "diastolicBloodPressure" },
    formRef,
    result: state,
    rules: fieldRules,
  });

  useEffect(() => {
    if (state.status === "SUCCESS") {
      formRef.current?.reset();
    }
  }, [state]);

  useEffect(() => {
    if (
      state.status === "SUCCESS" ||
      (state.status === "ERROR" && state.code === "CONFLICT")
    ) {
      router.refresh();
    }
  }, [router, state]);

  return (
    <Panel className="mt-5">
      <div>
        <h3 className="text-lg font-semibold tracking-[-0.02em] text-text">
          บันทึกค่าดิบของ Final Assessment
        </h3>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-text-muted">
          {FINAL_ASSESSMENT_AT_LEAST_ONE_MESSAGE} บันทึกแล้วแก้ไขไม่ได้
        </p>
      </div>

      <form
        action={action}
        className="mt-6"
        onSubmit={(event) => {
          if (fieldErrors.validate(event.currentTarget)) submitPreservingInput(action)(event);
          else event.preventDefault();
        }}
        ref={formRef}
        {...fieldErrors.formProps}
      >
        <input
          name="patientHospitalRelationshipId"
          type="hidden"
          value={patientHospitalRelationshipId}
        />
        <input name="patientProgramId" type="hidden" value={patientProgramId} />

        <fieldset disabled={pending || unknownOutcome}>
          <label className="block max-w-sm space-y-2 text-sm font-semibold text-text" htmlFor="final-assessment-service-date">
            <span>วันที่ประเมิน</span>
            <input
              className={inputClassName}
              defaultValue={todayServiceDate}
              id="final-assessment-service-date"
              max={todayServiceDate}
              name="serviceDate"
              required
              type="date"
              {...fieldErrors.inputProps("serviceDate", "final-assessment-service-date-help")}
            />
            {fieldErrors.renderError("serviceDate")}
            <span className="block text-xs font-normal leading-5 text-text-subtle" id="final-assessment-service-date-help">
              วันที่ประเมินจริง เลือกย้อนหลังได้แต่เลือกวันในอนาคตไม่ได้
            </span>
          </label>
        </fieldset>

        <fieldset className="mt-6" disabled={pending || unknownOutcome}>
          <legend className="text-sm font-semibold text-text">ค่าที่ต้องการบันทึก</legend>
          <div className="mt-4 grid gap-5 sm:grid-cols-2">
            {measurementDefinitions.map((measurement) => {
              const inputId = `final-assessment-${measurement.key}`;

              return (
                <label className="block space-y-2 text-sm font-semibold text-text" htmlFor={inputId} key={measurement.key}>
                  <span>{measurement.label}</span>
                  <span className="block text-xs font-normal leading-5 text-text-muted">
                    ค่าดิบ · ป้ายกำกับปัจจุบัน: {measurement.currentLabel}
                  </span>
                  <input
                    className={inputClassName}
                    id={inputId}
                    inputMode="decimal"
                    name={measurement.key}
                    step={measurement.kind === null ? 0.1 : "any"}
                    type="number"
                    {...fieldErrors.inputProps(measurement.key, `${inputId}-help`)}
                  />
                  {fieldErrors.renderError(measurement.key)}
                  <span className="block text-xs font-normal leading-5 text-text-subtle" id={`${inputId}-help`}>
                    เว้นว่างได้ หากไม่มีค่ารายการนี้
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>

        {pending ? <Alert className="mt-5" variant="info">กำลังบันทึก Final Assessment…</Alert> : null}
        <FormErrorSummary className="mt-5" conflict={state.status === "ERROR" && state.code === "CONFLICT"} errors={fieldErrors} />
        <ActionFeedback state={state} />

        <UnknownOutcomeAlert active={unknownOutcome} className="mt-5" recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
        <div className="mt-6">
          <Button disabled={pending || unknownOutcome} loading={pending} type="submit">
            {pending ? "กำลังบันทึก…" : "บันทึก Final Assessment"}
          </Button>
        </div>
      </form>
      <SaveWarningDialog
        confirmLabel="บันทึกด้วยวันที่นี้"
        description="ตรวจสอบวันที่ประเมินอีกครั้ง Final Assessment บันทึกแล้วแก้ไขไม่ได้"
        dispatch={action}
        fieldId="final-assessment-service-date"
        formRef={formRef}
        heading="วันที่นี้อาจไม่ถูกต้อง"
        pending={pending}
        state={state}
        title="ยืนยันวันที่ก่อนบันทึก"
        unknownOutcome={unknownOutcome}
      />
    </Panel>
  );
}

function FinalAssessmentReadOnlyView({
  assessment,
  programStatus,
}: {
  assessment: NonNullable<PatientFinalAssessmentProjection["finalAssessment"]>;
  programStatus: PatientFinalAssessmentProjection["programStatus"];
}): React.JSX.Element {
  return (
    <Panel className="mt-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-lg font-semibold tracking-[-0.02em] text-text">
            ข้อมูล Final Assessment ที่บันทึกไว้
          </h3>
        </div>
        <StatusBadge variant={programStatus === "COMPLETED" ? "neutral" : "info"}>
          {programStatus === "COMPLETED" ? "จบโปรแกรมแล้ว" : "บันทึกแล้ว"}
        </StatusBadge>
      </div>

      <dl className="mt-6 grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
        {measurementDefinitions.map((measurement) => (
          <div key={measurement.key}>
            <dt className="text-sm text-text-muted">
              {measurement.label} · {measurement.currentLabel}
            </dt>
            <dd className="mt-1 font-semibold text-text">
              {measurementValueLabel(assessment.measurements[measurement.key])}
            </dd>
          </div>
        ))}
      </dl>

      <dl className="mt-6 grid gap-4 border-t border-border pt-5 sm:grid-cols-2">
        <div>
          <dt className="text-sm text-text-muted">วันที่ประเมิน</dt>
          <dd className="mt-1 font-semibold text-text">{formatServiceDate(assessment.serviceDate)}</dd>
        </div>
        <div>
          <dt className="text-sm text-text-muted">ผู้บันทึก</dt>
          <dd className="mt-1 font-semibold text-text">{assessment.recordedBy.displayName}</dd>
        </div>
        <div>
          <dt className="text-sm text-text-muted">บันทึกในระบบเมื่อ</dt>
          <dd className="mt-1 font-semibold text-text">{formatDateTime(assessment.recordedAt)}</dd>
        </div>
        <div>
          <dt className="text-sm text-text-muted">สถานะโปรแกรม</dt>
          <dd className="mt-1 font-semibold text-text">{statusLabel(programStatus)}</dd>
        </div>
      </dl>
    </Panel>
  );
}

function FinalAssessmentAbsenceView({
  canManage,
  programStatus,
}: {
  canManage: boolean;
  programStatus: PatientFinalAssessmentProjection["programStatus"];
}): React.JSX.Element {
  return (
    <Panel className="mt-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-lg font-semibold tracking-[-0.02em] text-text">
            ยังไม่มีการบันทึกข้อมูล Final Assessment สำหรับโปรแกรมนี้
          </h3>
          <p className="mt-2 text-sm leading-6 text-text-muted">
            รายการนี้แสดงเฉพาะข้อมูลที่มีการบันทึกไว้ และไม่มีการสรุปผลจากการไม่มีข้อมูล
          </p>
        </div>
        <StatusBadge variant={programStatus === "COMPLETED" ? "neutral" : "info"}>
          ยังไม่มีข้อมูล
        </StatusBadge>
      </div>

      {programStatus === "COMPLETED" ? (
        <Alert className="mt-5" variant="neutral">
          โปรแกรมนี้จบแล้ว
        </Alert>
      ) : canManage ? (
        <p className="mt-5 text-sm leading-6 text-text-muted">
          บันทึกได้ด้านล่าง
        </p>
      ) : null}
    </Panel>
  );
}

export function PatientProgramFinalAssessmentWorkspace({
  detail,
  finalAssessment,
  todayServiceDate,
}: {
  detail: PatientProgramDetail;
  finalAssessment: PatientFinalAssessmentProjection;
  todayServiceDate: string;
}): React.JSX.Element {
  const programStatus = finalAssessment.programStatus;
  const assessment = finalAssessment.finalAssessment;
  const canManage = programStatus === "ACTIVE" && detail.canManage;

  return (
    <section aria-labelledby="patient-program-final-assessment-heading">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2
            className="text-xl font-semibold tracking-[-0.02em] text-text"
            id="patient-program-final-assessment-heading"
          >
            Final Assessment
          </h2>
          <p className="mt-2 max-w-3xl text-sm leading-6 text-text-muted">
            พื้นที่สำหรับบันทึกหรืออ่านค่าดิบของโปรแกรมนี้โดยตรง โดยไม่แปลผลหรือเปรียบเทียบกับข้อมูลจากช่วงอื่น
          </p>
        </div>
        <StatusBadge variant={statusVariant(programStatus)}>
          สถานะโปรแกรม: {statusLabel(programStatus)}
        </StatusBadge>
      </div>

      {assessment ? (
        <FinalAssessmentReadOnlyView
          assessment={assessment}
          programStatus={programStatus}
        />
      ) : (
        <FinalAssessmentAbsenceView canManage={canManage} programStatus={programStatus} />
      )}

      {!assessment && canManage ? (
        <FinalAssessmentForm
          patientHospitalRelationshipId={finalAssessment.patientHospitalRelationshipId}
          patientProgramId={finalAssessment.patientProgramId}
          todayServiceDate={todayServiceDate}
        />
      ) : null}
    </section>
  );
}
