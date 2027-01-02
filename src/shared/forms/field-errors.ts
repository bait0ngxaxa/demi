import type { z } from "zod";

import { FieldValidationError } from "../errors/application-error";

/** The reason at each wrong field. A name is the posted field, or a dotted path inside a list (`rows.note`). */
export type FieldErrors<Field extends string> = Partial<Record<Field, string>>;

/** The part of an ERROR action state that explains refused input. */
export type InvalidInputRefusal<Field extends string> = {
  code: "INVALID_INPUT";
  message: string;
  fieldErrors?: FieldErrors<Field>;
};

export const FIELD_ERRORS_MESSAGE = "ยังไม่ได้บันทึก กรุณาแก้ช่องที่แจ้งไว้";
export const AT_LEAST_ONE_VALUE_MESSAGE = "กรอกค่าอย่างน้อย 1 รายการ";
/** For a request the form itself built wrong: nothing the user typed can fix it. */
export const MALFORMED_FORM_MESSAGE =
  "ส่งข้อมูลไม่สำเร็จ เกิดจากระบบ ไม่ใช่ข้อมูลที่กรอก กรุณาลองใหม่ หากยังไม่ได้ให้แจ้งแอดมินโรงพยาบาล";

const LATIN_OR_DIGIT_ENDING = /[A-Za-z0-9]$/u;

/** A field name as the subject of a Thai sentence: a Latin ending needs a space before the Thai verb. */
export function thaiFieldSubject(label: string): string {
  return LATIN_OR_DIGIT_ENDING.test(label) ? `${label} ` : label;
}

export function textMaxLengthMessage(label: string, maxLength: number): string {
  return `${thaiFieldSubject(label)}ต้องไม่เกิน ${maxLength.toLocaleString("en-US")} ตัวอักษร`;
}

/** The first reason a schema refuses one value, or null. */
export function firstSchemaError(schema: z.ZodType, value: unknown): string | null {
  const parsed = schema.safeParse(value);

  return parsed.success ? null : parsed.error.issues[0]?.message ?? MALFORMED_FORM_MESSAGE;
}

type FormIssue = {
  readonly code?: string;
  readonly message: string;
  readonly path: readonly PropertyKey[];
  readonly params?: Record<string, unknown>;
};

/** Adds a rule across fields that belongs to no single input. Its Thai message goes to the form summary. */
export function addFormIssue(context: z.RefinementCtx, message: string): void {
  context.addIssue({ code: "custom", message, path: [], params: { formError: true } });
}

function isFormIssue(issue: FormIssue): boolean {
  return issue.code === "custom" && issue.params?.formError === true;
}

/** List positions are left out, so every row of a list shares one field name. */
function fieldNameOf(issue: FormIssue): string {
  return issue.path.filter((part) => typeof part === "string").join(".");
}

export type FormIssueSummary<Field extends string, Issue> = {
  /** The first message of each field the user can see. */
  fieldErrors: FieldErrors<Field>;
  /** The first rule across fields. */
  formError: string | null;
  /** Issues the user cannot cause or fix: a hidden field, or an unexpected or duplicate one. */
  malformed: Issue[];
};

export function summarizeFormIssues<Field extends string, Issue extends FormIssue>(
  issues: readonly Issue[],
  visibleFields: readonly Field[],
): FormIssueSummary<Field, Issue> {
  const fieldErrors: FieldErrors<Field> = {};
  const malformed: Issue[] = [];
  let formError: string | null = null;

  for (const issue of issues) {
    const name = fieldNameOf(issue);
    const field = visibleFields.find((visible) => visible === name);

    if (field !== undefined) {
      fieldErrors[field] ??= issue.message;
    } else if (isFormIssue(issue)) {
      formError ??= issue.message;
    } else {
      malformed.push(issue);
    }
  }

  return { fieldErrors, formError, malformed };
}

/** A service refusal of one identifiable field, or null for every other error. */
export function toFieldRefusal<Field extends string>(
  error: unknown,
  visibleFields: readonly Field[],
): InvalidInputRefusal<Field> | null {
  if (!(error instanceof FieldValidationError)) {
    return null;
  }

  const field = visibleFields.find((visible) => visible === error.field);

  if (field === undefined) {
    return { code: "INVALID_INPUT", message: error.message };
  }

  const fieldErrors: FieldErrors<Field> = {};
  fieldErrors[field] = error.message;
  return { code: "INVALID_INPUT", message: FIELD_ERRORS_MESSAGE, fieldErrors };
}
