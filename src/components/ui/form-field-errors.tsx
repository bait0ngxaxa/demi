"use client";

import { useEffect, useId, useState, type FormEvent, type FormEventHandler, type RefObject } from "react";

import {
  BLOOD_PRESSURE_ORDER_MESSAGE,
  CLINICAL_VALUE_LIMITS,
  clinicalValueRangeMessage,
  isBloodPressureOrderValid,
  type ClinicalMeasurementKind,
} from "@/shared/clinical/clinical-value-limits";
import {
  AT_LEAST_ONE_VALUE_MESSAGE,
  FIELD_ERRORS_MESSAGE,
  textMaxLengthMessage,
  thaiFieldSubject,
  type FieldErrors,
} from "@/shared/forms/field-errors";

import { Alert } from "./alert";

/** The Thai words for one field on the screen. A field without a rule is not on the screen. */
export type FieldRule = {
  /** Names the field in "not a number", "wrong step" and "wrong date". */
  label: string;
  /** Shown for a missing answer, and for required text that holds only spaces. */
  required?: string;
  min?: number;
  max?: number;
  /** Shown when the value is outside the limits. */
  range?: string;
  /** Replaces the sentence derived from the input's `step`. */
  step?: string;
  /** The reason a text that is not blank is wrong, or null. Reuse the check of the server. */
  check?: (value: string) => string | null;
};

/** Limits and wording of a clinical measurement, from the shared clinical limits. */
export function clinicalFieldRule(kind: ClinicalMeasurementKind): FieldRule {
  const { labelTh, max, min } = CLINICAL_VALUE_LIMITS[kind];

  return { label: labelTh, max, min, range: clinicalValueRangeMessage(kind) };
}

export type FieldErrorInputProps = {
  "data-field": string;
  min?: number;
  max?: number;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
};

export type FormFieldErrors<Field extends string> = {
  /** For the form element: replaces the browser's own bubbles and clears an error when its field changes. */
  formProps: Record<"onInvalid" | "onInput" | "onChange", FormEventHandler<HTMLFormElement>>;
  /** For the input, select, textarea or every radio of a group. */
  inputProps: (field: Field, describedBy?: string) => FieldErrorInputProps;
  /** The error under the field, or null. */
  renderError: (field: Field) => React.JSX.Element | null;
  /** Checks every field at once. When one is wrong it shows the errors, focuses the first one and returns false. */
  validate: (form: HTMLFormElement) => boolean;
  /** Removes the error of a field whose value changed in React state, without an event of its `data-field` control. */
  clear: (field: Field) => void;
  /** Messages for the summary alert: the server's answer, a rule across fields, or a field that is not on the screen. */
  summary: readonly string[];
  /** True while `summary` is the server's answer and not a check made on this page. */
  fromServer: boolean;
};

type ActionResult = { status: string; message?: string; fieldErrors?: FieldErrors<string> };

type ErrorView = { errors: Readonly<Record<string, string>>; summary: readonly string[]; fromServer: boolean };

type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const EMPTY_VIEW: ErrorView = { errors: {}, summary: [], fromServer: false };

function fieldControls(form: HTMLFormElement): FormControl[] {
  return [...form.querySelectorAll<FormControl>("[data-field]")];
}

/** Focuses the first of the named fields in screen order. */
export function focusFirstField(form: HTMLFormElement | null, fields: readonly string[]): void {
  firstFieldControl(form, fields)?.focus();
}

/** The first control of the named fields in screen order, for a dialog that returns focus when it closes. */
export function firstFieldControl(form: HTMLFormElement | null, fields: readonly string[]): HTMLElement | null {
  return form
    ? fieldControls(form).find((control) => fields.includes(control.dataset.field ?? "")) ?? null
    : null;
}

function stepMessage(control: FormControl, subject: string): string {
  const step = control instanceof HTMLInputElement ? Number(control.step || "1") : Number.NaN;

  if (Number.isInteger(step)) {
    return `${subject}ต้องเป็นจำนวนเต็ม`;
  }

  return step === 0.1 ? `${subject}มีทศนิยมได้ไม่เกิน 1 ตำแหน่ง` : `${subject}ไม่ถูกต้อง`;
}

/** The Thai reason a control is invalid. The wording of the browser, LINE's included, is never shown. */
function controlMessage(control: FormControl, rule: FieldRule): string | null {
  if (!control.willValidate) {
    return null;
  }

  const { validity } = control;
  const subject = thaiFieldSubject(rule.label);

  // A half-typed number or date reads as an empty value, so this comes before "missing".
  if (validity.badInput) {
    return control.type === "number" ? `${subject}ต้องเป็นตัวเลข` : `${subject}ไม่ถูกต้อง`;
  }
  if (validity.valueMissing || (rule.required !== undefined && control.type !== "radio" && control.value.trim() === "")) {
    return rule.required ?? `กรุณากรอก${rule.label}`;
  }
  const checked = rule.check && control.value.trim() !== "" ? rule.check(control.value) : null;

  if (checked !== null) {
    return checked;
  }
  if (validity.valid) {
    return null;
  }
  if (validity.rangeUnderflow || validity.rangeOverflow) {
    return rule.range ?? `${subject}ไม่ถูกต้อง`;
  }
  if (validity.stepMismatch) {
    return rule.step ?? stepMessage(control, subject);
  }
  if (validity.tooLong && !(control instanceof HTMLSelectElement)) {
    return textMaxLengthMessage(rule.label, control.maxLength);
  }

  return `${subject}ไม่ถูกต้อง`;
}

function controlNumber(controls: readonly FormControl[], field: string): number | null {
  const value = controls.find((control) => control.dataset.field === field)?.value.trim() ?? "";
  const parsed = Number(value);

  return value === "" || !Number.isFinite(parsed) ? null : parsed;
}

/** The server's answer: an error at each field on the screen, and the rest in the summary. */
function viewOfResult(result: ActionResult, rules: Readonly<Record<string, FieldRule | undefined>>): ErrorView {
  if (result.status !== "ERROR") {
    return EMPTY_VIEW;
  }

  const errors: Record<string, string> = {};
  const hidden: string[] = [];

  for (const [field, message] of Object.entries(result.fieldErrors ?? {})) {
    if (!message) {
      continue;
    }
    if (rules[field]) {
      errors[field] = message;
    } else {
      hidden.push(message);
    }
  }

  const pointsAtFields = hidden.length === 0 || Object.keys(errors).length > 0;
  const message = pointsAtFields && result.message ? [result.message] : [];

  return { errors, summary: [...message, ...hidden], fromServer: true };
}

/**
 * One place for the field errors of a form, from three sources: native validity, client checks across fields, and the
 * `fieldErrors` of the server action, which stays the authority.
 */
export function useFieldErrors<Field extends string>({
  atLeastOne,
  atLeastOneMessage = AT_LEAST_ONE_VALUE_MESSAGE,
  bloodPressure,
  check,
  formRef,
  result,
  rules,
}: {
  /** At least one of these fields needs a value; the error goes to the summary. */
  atLeastOne?: readonly Field[];
  /** Replaces the general sentence of `atLeastOne`. */
  atLeastOneMessage?: string;
  /** The two fields whose order is checked when both have a value. */
  bloodPressure?: { systolic: Field; diastolic: Field };
  /** Further errors the owner computes from its own state. */
  check?: () => FieldErrors<Field>;
  formRef: RefObject<HTMLFormElement | null>;
  /** The state of the server action; a new object is a new answer, so a form without one passes a module constant. */
  result: ActionResult;
  /** One rule for each field on the screen. */
  rules: Partial<Record<Field, FieldRule>>;
}): FormFieldErrors<Field> {
  const prefix = useId();
  const [view, setView] = useState<ErrorView>(EMPTY_VIEW);
  const [shownResult, setShownResult] = useState(result);

  if (shownResult !== result) {
    setShownResult(result);
    setView(viewOfResult(result, rules));
  }

  useEffect(() => {
    if (result.status === "ERROR" && result.fieldErrors) {
      focusFirstField(formRef.current, Object.keys(result.fieldErrors));
    }
  }, [formRef, result]);

  function findErrors(controls: readonly FormControl[]): Record<string, string> {
    const errors: Record<string, string> = {};

    for (const control of controls) {
      const field = control.dataset.field as Field;
      const rule = rules[field];
      const message = rule && errors[field] === undefined ? controlMessage(control, rule) : null;

      if (message !== null) {
        errors[field] = message;
      }
    }

    for (const [field, message] of Object.entries<string | undefined>(check?.() ?? {})) {
      if (message && errors[field] === undefined) {
        errors[field] = message;
      }
    }

    if (
      bloodPressure &&
      errors[bloodPressure.systolic] === undefined &&
      !isBloodPressureOrderValid(
        controlNumber(controls, bloodPressure.systolic),
        controlNumber(controls, bloodPressure.diastolic),
      )
    ) {
      errors[bloodPressure.systolic] = BLOOD_PRESSURE_ORDER_MESSAGE;
    }

    return errors;
  }

  function validate(form: HTMLFormElement): boolean {
    const controls = fieldControls(form);
    const errors = findErrors(controls);
    const wrongFields = Object.keys(errors);
    const nothingEntered =
      atLeastOne !== undefined &&
      controls
        .filter((control) => (atLeastOne as readonly string[]).includes(control.dataset.field ?? ""))
        .every((control) => !control.validity.badInput && control.value.trim() === "");

    if (wrongFields.length === 0 && !nothingEntered) {
      return true;
    }

    setView((current) => ({
      errors: { ...current.errors, ...errors },
      summary: nothingEntered ? [atLeastOneMessage] : [],
      fromServer: false,
    }));
    focusFirstField(form, wrongFields);
    return false;
  }

  function clearChangedField(event: FormEvent<HTMLFormElement>): void {
    const field = event.target instanceof HTMLElement ? event.target.dataset.field : undefined;

    if (field !== undefined) {
      clearField(field);
    }
  }

  function clearField(field: string): void {
    setView((current) => {
      const errors = { ...current.errors };
      delete errors[field];

      if (field === bloodPressure?.diastolic && errors[bloodPressure.systolic] === BLOOD_PRESSURE_ORDER_MESSAGE) {
        delete errors[bloodPressure.systolic];
      }

      const settled = (message: string): boolean =>
        message === atLeastOneMessage ||
        (message === FIELD_ERRORS_MESSAGE && Object.keys(errors).length === 0);

      return { ...current, errors, summary: current.summary.filter((message) => !settled(message)) };
    });
  }

  const errorId = (field: Field): string => `${prefix}-${field}-error`;

  return {
    formProps: {
      onInvalid: (event) => {
        // Fires for every invalid control; each time the whole form is checked, so the result is the same.
        event.preventDefault();
        validate(event.currentTarget);
      },
      // A select reports only `change` in some browsers; a half-typed number reports only `input`.
      onInput: clearChangedField,
      onChange: clearChangedField,
    },
    inputProps: (field, describedBy) => {
      const hasError = view.errors[field] !== undefined;
      const rule = rules[field];
      const describedByIds = [describedBy, hasError ? errorId(field) : undefined].filter(Boolean).join(" ");

      return {
        "data-field": field,
        ...(rule?.min === undefined ? {} : { min: rule.min }),
        ...(rule?.max === undefined ? {} : { max: rule.max }),
        "aria-invalid": hasError ? true : undefined,
        "aria-describedby": describedByIds || undefined,
      };
    },
    renderError: (field) => {
      const message = view.errors[field];

      return message === undefined ? null : (
        <span className="block text-sm font-normal text-danger" id={errorId(field)}>
          {message}
        </span>
      );
    },
    validate,
    clear: clearField,
    summary: view.summary,
    fromServer: view.fromServer,
  };
}

/** The alert next to the save button. It stays while the field errors show, and holds what no field can. */
export function FormErrorSummary({
  className,
  conflict = false,
  errors,
  title,
}: {
  className?: string;
  /** The server refused the save because of other data, not because of what was entered. */
  conflict?: boolean;
  errors: Pick<FormFieldErrors<string>, "summary" | "fromServer">;
  title?: string;
}): React.JSX.Element | null {
  if (errors.summary.length === 0) {
    return null;
  }

  return (
    <Alert className={className} variant={conflict && errors.fromServer ? "warning" : "danger"}>
      {title ? <p className="font-semibold">{title}</p> : null}
      {errors.summary.map((message) => (
        <p className={title ? "mt-1" : undefined} key={message}>{message}</p>
      ))}
    </Alert>
  );
}
