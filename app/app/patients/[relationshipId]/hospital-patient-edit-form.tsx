"use client";

import { useRef, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { useFieldErrors, type FieldRule } from "@/components/ui/form-field-errors";
import { dispatchFormDataPreservingInput } from "@/components/ui/mutation-action-state";
import { UnknownOutcomeAlert } from "@/components/ui/unknown-outcome-alert";
import { useFormDirty } from "@/components/ui/use-form-dirty";
import {
  currentBuddhistYear, DIAGNOSIS_YEAR_MIN, diagnosisYearRangeMessage, HEALTH_HISTORY_FIELDS,
} from "@/modules/patient-hospital-profile/schemas/patient-health-history-schemas";
import { STAFF_PATIENT_PROFILE_FIELDS, staffPatientHospitalProfileUpdateSchema } from "@/modules/patient-hospital-profile/schemas/patient-hospital-profile-schemas";
import { savePatientHealthHistoryAction, saveStaffPatientHospitalProfileAction } from "@/modules/patient-hospital-profile/transport/hospital-patient-edit-actions";
import { firstSchemaError } from "@/shared/forms/field-errors";

import { usePatientEditAction } from "../use-patient-edit-action";

const control = "mt-2 min-h-11 w-full rounded-control border border-border-strong bg-surface px-3 py-2 text-text focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring";

/** One rule for each input; a select always holds one of its own answers. */
function fieldRules(health: boolean): Partial<Record<string, FieldRule>> {
  if (health) {
    return {
      ...Object.fromEntries(Object.entries(HEALTH_HISTORY_FIELDS).map(([name, label]) => [name, { label }])),
      otherConditions: { label: "โรคอื่น ๆ" },
      diagnosisYear: { label: "ปี พ.ศ. ที่ได้รับการวินิจฉัย", min: DIAGNOSIS_YEAR_MIN, max: currentBuddhistYear(), range: diagnosisYearRangeMessage() },
    };
  }
  return {
    ...Object.fromEntries(Object.entries(STAFF_PATIENT_PROFILE_FIELDS).map(([name, label]) => [name, { label }])),
    postalCode: {
      label: STAFF_PATIENT_PROFILE_FIELDS.postalCode,
      check: (value) => firstSchemaError(staffPatientHospitalProfileUpdateSchema.shape.postalCode, value),
    },
  };
}

export function HospitalPatientEditForm({ relationshipId, version, health, values }: {
  relationshipId: string; version: number; health: boolean; values: Record<string, string | number | null>;
}): React.JSX.Element {
  const action = (health ? savePatientHealthHistoryAction : saveStaffPatientHospitalProfileAction).bind(null, relationshipId);
  const { state, dispatch: formAction, pending, unknownOutcome } = usePatientEditAction(relationshipId, action, {
    success: health ? "บันทึกประวัติสุขภาพแล้ว" : "บันทึกข้อมูลผู้ป่วยแล้ว",
    conflict: "บันทึกไม่สำเร็จ ข้อมูลมีการเปลี่ยนแปลง กรุณาโหลดข้อมูลล่าสุด",
    forbidden: "ไม่มีสิทธิ์บันทึกข้อมูลนี้",
  });
  // The saved values stay in the fields, so only an unsaved edit can be submitted (SAVE-STATE).
  const formRef = useRef<HTMLFormElement>(null);
  const { dirty } = useFormDirty(formRef, { savedKey: state.status === "SUCCESS" ? state : undefined });
  const errors = useFieldErrors<string>({ formRef, result: state, rules: fieldRules(health) });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    if (!errors.validate(event.currentTarget)) {
      event.preventDefault();
      return;
    }
    dispatchFormDataPreservingInput(event, formAction);
  }

  return <form {...errors.formProps} action={formAction} className="space-y-5" onSubmit={handleSubmit} ref={formRef}>
    <input type="hidden" name="expectedVersion" value={version} />
    <div className="grid gap-5 sm:grid-cols-2">
      {Object.entries(health ? HEALTH_HISTORY_FIELDS : STAFF_PATIENT_PROFILE_FIELDS).map(([name, label]) => <div key={name}>
        <label htmlFor={name} className="text-sm font-semibold text-text">{label}</label>
        {health ? <select id={name} name={name} className={control} defaultValue={values[name] ?? "UNKNOWN"} disabled={pending || unknownOutcome} {...errors.inputProps(name)}>
          <option value="UNKNOWN">ไม่ทราบ</option><option value="YES">มี</option><option value="NO">ไม่มี</option>
        </select> : <input id={name} name={name} className={control} defaultValue={values[name] ?? ""} disabled={pending || unknownOutcome}
          maxLength={name === "postalCode" ? 5 : name.includes("Phone") || name === "phoneNumber" ? 32 : name === "addressText" ? 2000 : 200} {...errors.inputProps(name)} />}
        {errors.renderError(name)}
        {name === "addressText" ? <p className="mt-2 text-sm text-text-muted">ใช้เมื่อไม่กรอกองค์ประกอบที่อยู่ หากกรอกบ้านเลขที่ ตำบล หรือองค์ประกอบอื่น ระบบจะแสดงที่อยู่จากช่องเหล่านั้น</p> : null}
      </div>)}
      {health ? <>
        <div><label htmlFor="otherConditions" className="text-sm font-semibold text-text">โรคอื่น ๆ ระบุ</label>
          <textarea id="otherConditions" name="otherConditions" className={control} maxLength={1000} defaultValue={values.otherConditions ?? ""} disabled={pending || unknownOutcome} {...errors.inputProps("otherConditions")} />
          {errors.renderError("otherConditions")}</div>
        <div><label htmlFor="diagnosisYear" className="text-sm font-semibold text-text">ปี พ.ศ. ที่ได้รับการวินิจฉัย</label>
          <input id="diagnosisYear" name="diagnosisYear" type="number" className={control} defaultValue={values.diagnosisYear ?? ""} disabled={pending || unknownOutcome} {...errors.inputProps("diagnosisYear")} />
          {errors.renderError("diagnosisYear")}
          <p className="mt-2 text-sm text-text-muted">เว้นว่างเมื่อไม่ทราบปี ญาติสายตรงหมายถึงบิดา มารดา พี่น้อง หรือบุตร</p></div>
      </> : null}
    </div>
    {/* A success is announced by its Toast, so only errors are a live region here. */}
    {state.status === "SUCCESS" && state.message && !dirty ? <p className="text-sm text-text">{state.message}</p> : null}
    {errors.summary.length > 0 ? <p className="text-sm text-text" role="alert">{errors.summary.join(" ")}</p> : null}
    <UnknownOutcomeAlert active={unknownOutcome} recovery={{ kind: "reload" }} />
    <Button disabled={!dirty || unknownOutcome} loading={pending} type="submit">
      {pending ? "กำลังบันทึก…" : "บันทึกข้อมูล"}
    </Button>
  </form>;
}
