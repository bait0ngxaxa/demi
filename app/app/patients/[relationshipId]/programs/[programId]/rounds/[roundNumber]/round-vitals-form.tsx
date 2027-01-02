"use client";

import { useEffect, useRef, useState } from "react";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { inputClassName } from "@/components/ui/input";
import { submitPreservingInput } from "@/components/ui/mutation-action-state";
import { clinicalFieldRule, FormErrorSummary, useFieldErrors, type FieldRule } from "@/components/ui/form-field-errors";
import { SaveWarningDialog } from "@/components/ui/save-warning-dialog";
import { StickyActionBar } from "@/components/ui/sticky-action-bar";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import { calculateBodyMassIndex } from "@/modules/patient-program-rounds/domain/body-mass-index";
import type { VitalsMeasurement } from "@/modules/patient-program-rounds/domain/round-steps";
import type { RoundVitalsVisibleField } from "@/modules/patient-program-rounds/schemas/round-schemas";
import { recordPatientProgramRoundVitalsAction } from "@/modules/patient-program-rounds/transport/server-actions";
import type { ClinicalMeasurementKind } from "@/shared/clinical/clinical-value-limits";
import { SERVICE_DATE_FUTURE_MESSAGE } from "@/shared/time/service-date";

import { useRoundWriteState } from "./round-writes";

type FieldDefinition = {
  name: VitalsMeasurement;
  kind: ClinicalMeasurementKind;
  label: string;
  unit: string;
};

const fieldDefinitions: readonly FieldDefinition[] = [
  { name: "weight", kind: "weight", label: "น้ำหนัก", unit: "kg" },
  { name: "heightCm", kind: "height", label: "ส่วนสูง", unit: "cm" },
  { name: "waistCircumference", kind: "waistCircumference", label: "รอบเอว", unit: "cm" },
  { name: "bloodSugar", kind: "bloodSugar", label: "น้ำตาลในเลือด / DTX", unit: "mg/dL" },
  { name: "systolicBloodPressure", kind: "systolicBloodPressure", label: "ความดันตัวบน", unit: "mmHg" },
  { name: "diastolicBloodPressure", kind: "diastolicBloodPressure", label: "ความดันตัวล่าง", unit: "mmHg" },
];

function parseOptionalNumber(value: string): number | null {
  const trimmed = value.trim();

  if (!trimmed) {
    return null;
  }

  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : null;
}

/** SR-D12: round 1 also captures the preferred name and an empty occupation of the hospital profile. */
export type RoundVitalsProfileFields = {
  preferredName: string | null;
  occupation: string | null;
  profileVersion: number | null;
};

/** Adds the missing values to the round's existing record; recorded values stay as they are. */
export type RoundVitalsSupplement = {
  serviceDate: string;
  missing: readonly VitalsMeasurement[];
};

export function RoundVitalsForm({
  patientMode = false,
  initialValues,
  defaultServiceDate,
  heightEditable,
  latestHeightCm,
  nextHref,
  occupation,
  patientDisplayName,
  patientHospitalRelationshipId,
  patientProgramId,
  profile,
  roundNumber,
  stickySubmit = false,
  submissionNonce,
  supplement = null,
  todayServiceDate,
}: {
  patientMode?: boolean;
  initialValues?: Partial<Record<VitalsMeasurement, number | null>>;
  defaultServiceDate?: string;
  heightEditable: boolean;
  latestHeightCm: number | null;
  /** SR-D7: the next step after a successful save. */
  nextHref: string;
  occupation: string | null;
  patientDisplayName: string;
  patientHospitalRelationshipId: string;
  patientProgramId: string;
  /** Round 1 only. */
  profile: RoundVitalsProfileFields | null;
  roundNumber: number;
  /** M5-3 (R3/R4), M6: the flow screens (round step page, patient recording page) pin the submit below lg. */
  stickySubmit?: boolean;
  submissionNonce: string;
  supplement?: RoundVitalsSupplement | null;
  todayServiceDate: string;
}): React.JSX.Element {
  const [state, action, pending, unknownOutcome, resendUnconfirmed] = useRoundWriteState(recordPatientProgramRoundVitalsAction, nextHref);
  const [weight, setWeight] = useState(initialValues?.weight == null ? "" : String(initialValues.weight));
  const [height, setHeight] = useState(initialValues?.heightCm != null ? String(initialValues.heightCm) : latestHeightCm === null ? "" : String(latestHeightCm));
  const bmi = calculateBodyMassIndex(parseOptionalNumber(weight), parseOptionalNumber(height));
  const formRef = useRef<HTMLFormElement>(null);
  const fields = supplement
    ? fieldDefinitions.filter((field) => supplement.missing.includes(field.name))
    : fieldDefinitions;
  const serviceDateLabel = patientMode ? "วันที่วัด" : "วันที่ให้บริการ";
  const showProfileFields = profile !== null && !supplement && !patientMode;
  const rules: Partial<Record<RoundVitalsVisibleField, FieldRule>> = Object.fromEntries(
    fields.map((field) => [field.name, clinicalFieldRule(field.kind)]),
  );
  if (!supplement) {
    rules.serviceDate = {
      label: serviceDateLabel,
      range: SERVICE_DATE_FUTURE_MESSAGE,
      required: `กรุณาเลือก${serviceDateLabel}`,
    };
  }
  if (showProfileFields) {
    rules.preferredName = { label: "ชื่อที่อยากให้เรียก" };
    if (!occupation) rules.occupation = { label: "อาชีพ" };
  }
  const fieldErrors = useFieldErrors<RoundVitalsVisibleField>({
    atLeastOne: fields.map((field) => field.name),
    bloodPressure: { systolic: "systolicBloodPressure", diastolic: "diastolicBloodPressure" },
    formRef,
    result: state,
    rules,
  });

  useEffect(() => {
    if (state.status === "SUCCESS") formRef.current?.reset();
  }, [state]);

  const submit = (
    <Button disabled={pending || unknownOutcome} loading={pending} type="submit">
      {pending ? "กำลังบันทึก…" : supplement ? "บันทึกค่าที่ยังขาด" : "บันทึกสัญญาณชีพ"}
    </Button>
  );

  const serviceDateFieldId = `round-${roundNumber}-service-date`;

  return (
    <>
    <form
      action={action}
      onSubmit={(event) => {
        if (fieldErrors.validate(event.currentTarget)) submitPreservingInput(action)(event);
        else event.preventDefault();
      }}
      ref={formRef}
      {...fieldErrors.formProps}
    >
      <input name="patientHospitalRelationshipId" type="hidden" value={patientHospitalRelationshipId} />
      <input name="patientProgramId" type="hidden" value={patientProgramId} />
      <input name="roundNumber" type="hidden" value={roundNumber} />
      <input name="submissionNonce" type="hidden" value={submissionNonce} />
      {profile ? <input name="profileVersion" type="hidden" value={profile.profileVersion ?? ""} /> : null}

      <fieldset disabled={pending || unknownOutcome}>
        {patientMode ? <p className="mb-4 text-sm text-text-muted">บันทึกสัญญาณชีพที่คุณวัดเอง กรอกเฉพาะค่าที่วัดได้</p> : null}
        {!patientMode ? <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm font-semibold text-text-muted">ชื่อ-สกุล</dt>
            <dd className="mt-1 font-semibold text-text">{patientDisplayName}</dd>
          </div>
          {profile && !occupation ? null : (
            <div>
              <dt className="text-sm font-semibold text-text-muted">อาชีพ</dt>
              <dd className="mt-1 font-semibold text-text">{occupation ?? "ไม่ได้บันทึก"}</dd>
            </div>
          )}
        </dl> : null}

        {profile && showProfileFields ? (
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            {occupation ? null : (
              <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-1-occupation">
                <span>อาชีพ (ยังไม่ได้บันทึก)</span>
                <input className={inputClassName} id="round-1-occupation" maxLength={200} name="occupation" type="text" {...fieldErrors.inputProps("occupation")} />
                {fieldErrors.renderError("occupation")}
              </label>
            )}
            <label className="block space-y-2 text-sm font-semibold text-text" htmlFor="round-1-preferred-name">
              <span>รู้จักตัวฉันเอง · ชื่อที่อยากให้เรียก</span>
              <input
                className={inputClassName}
                defaultValue={profile.preferredName ?? ""}
                id="round-1-preferred-name"
                maxLength={100}
                name="preferredName"
                type="text"
                {...fieldErrors.inputProps("preferredName")}
              />
              {fieldErrors.renderError("preferredName")}
            </label>
          </div>
        ) : null}

        {supplement ? (
          <input name="serviceDate" type="hidden" value={supplement.serviceDate} />
        ) : (
          <label className="mt-5 block max-w-sm space-y-2 text-sm font-semibold text-text" htmlFor={serviceDateFieldId}>
            <span>{serviceDateLabel}</span>
            <input
              className={inputClassName}
              defaultValue={defaultServiceDate ?? todayServiceDate}
              id={serviceDateFieldId}
              max={todayServiceDate}
              name="serviceDate"
              required
              type="date"
              {...fieldErrors.inputProps("serviceDate")}
            />
            {fieldErrors.renderError("serviceDate")}
          </label>
        )}

        <div className="mt-5 grid gap-5 sm:grid-cols-2">
          {fields.map((field) => {
            const inputId = `round-${roundNumber}-${field.name}`;
            const isHeight = field.name === "heightCm";
            const controlled =
              field.name === "weight"
                ? { onChange: (event: React.ChangeEvent<HTMLInputElement>) => setWeight(event.target.value), value: weight }
                : isHeight
                  ? { onChange: (event: React.ChangeEvent<HTMLInputElement>) => setHeight(event.target.value), value: height }
                  : { defaultValue: initialValues?.[field.name] ?? "" };

            return (
              <label className="block space-y-2 text-sm font-semibold text-text" htmlFor={inputId} key={field.name}>
                <span>
                  {field.label} ({field.unit})
                </span>
                <input
                  className={inputClassName}
                  id={inputId}
                  inputMode="decimal"
                  name={field.name}
                  readOnly={isHeight && !heightEditable}
                  step="any"
                  type="number"
                  {...fieldErrors.inputProps(field.name)}
                  {...controlled}
                />
                {fieldErrors.renderError(field.name)}
                {isHeight ? (
                  <span className="block text-xs font-normal leading-5 text-text-subtle">
                    {heightEditable
                      ? "แสดงค่าล่าสุดที่บันทึกไว้ แก้ไขได้ในครั้งที่ 1–2"
                      : "แสดงค่าล่าสุดเท่านั้น แก้ไขได้ในครั้งที่ 1–2"}
                  </span>
                ) : null}
              </label>
            );
          })}
        </div>

        {supplement ? null : (
          <p aria-live="polite" className="mt-5 text-sm text-text-muted">
            BMI (kg/m²):{" "}
            <span className="font-semibold text-text">
              {bmi === null ? "คำนวณได้เมื่อมีน้ำหนักและส่วนสูง" : bmi}
            </span>{" "}
            · แสดงค่าเท่านั้น ไม่แปลผล
          </p>
        )}
      </fieldset>

      <FormErrorSummary className="mt-5" conflict={state.status === "ERROR" && state.code === "CONFLICT"} errors={fieldErrors} />
      {state.status === "SUCCESS" ? (
        <Alert className="mt-5" variant="success">
          บันทึกสัญญาณชีพแล้ว กำลังไปขั้นตอนถัดไป
        </Alert>
      ) : null}

      <UnknownOutcomeAlert active={unknownOutcome} className="mt-5" recovery={{ kind: "resend", onResend: resendUnconfirmed, resending: pending }} />
      {/* The form's last child either way; StickyActionBar adds nothing from lg, so desktop is the plain row. */}
      {stickySubmit ? <StickyActionBar className="mt-6">{submit}</StickyActionBar> : <div className="mt-6">{submit}</div>}
    </form>
    <SaveWarningDialog
      confirmLabel="บันทึกด้วยวันที่นี้"
      description={patientMode ? "ตรวจสอบวันที่วัดอีกครั้ง หากถูกต้องแล้วบันทึกได้" : "ตรวจสอบวันที่ให้บริการอีกครั้ง หากถูกต้องแล้วบันทึกได้"}
      dispatch={action}
      fieldId={serviceDateFieldId}
      formRef={formRef}
      heading="วันที่นี้อาจไม่ถูกต้อง"
      pending={pending}
      state={state}
      title="ยืนยันวันที่ก่อนบันทึก"
      unknownOutcome={unknownOutcome}
    />
    </>
  );
}
