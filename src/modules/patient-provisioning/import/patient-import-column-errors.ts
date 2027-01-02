import { thaiNationalIdError } from "@/modules/identity/schemas/identity-schemas";
import { PERSON_NAME_MAX_LENGTH } from "@/shared/forms/person-name-schema";

import { PATIENT_HOSPITAL_NUMBER_MAX_LENGTH } from "../schemas/patient-provisioning-schemas";

import type {
  CanonicalPatientImportRow,
  PatientImportDiagnosticCode,
  PatientImportFieldKey,
} from "./patient-import-contract";
import { PATIENT_IMPORT_PROFILE_FORMATS, patientImportProfileSchema, type PatientImportProfile } from "./patient-import-profile";
import { PATIENT_IMPORT_TEMPLATE_COLUMNS } from "./patient-import-template-contract";

/** Separates the columns of one reason. */
export const PATIENT_IMPORT_REASON_SEPARATOR = " · ";

/** What to do with a cell the parser could not read, whatever its column holds. */
function cellInstruction(codes: readonly PatientImportDiagnosticCode[]): string | null {
  if (codes.includes("EXCEL_ERROR")) return "เซลล์มีค่าผิดพลาดของ Excel กรุณาพิมพ์ค่าใหม่";
  if (codes.includes("FORMULA_VALUE")) return "เซลล์เป็นสูตร กรุณาวางเป็นค่าแทนสูตร";
  if (codes.includes("LOSSY_EXCEL_VALUE") || codes.includes("AMBIGUOUS_VALUE")) {
    return "กรุณาเปลี่ยนรูปแบบเซลล์เป็นข้อความ แล้วพิมพ์ค่าใหม่";
  }
  return null;
}

/**
 * One wrong cell: its column and what to do. The letter is needed because two columns share the header "เบอร์โทร".
 * It holds column names and instructions only, never the value of the cell.
 */
export function describePatientImportCellError(
  field: PatientImportFieldKey,
  codes: readonly PatientImportDiagnosticCode[],
  format: string,
): string {
  const column = PATIENT_IMPORT_TEMPLATE_COLUMNS.find((candidate) => candidate.field === field);

  return `${column?.header ?? field} (คอลัมน์ ${column?.column ?? "-"}): ${cellInstruction(codes) ?? format}`;
}

function nameError(value: string | null, invalid: boolean): string | null {
  if (value === null) return invalid ? "ต้องกรอก" : null;
  return value.length > PERSON_NAME_MAX_LENGTH ? `ต้องไม่เกิน ${PERSON_NAME_MAX_LENGTH} ตัวอักษร` : null;
}

/** The rule an identity column breaks, or null. A value the parser dropped is null and has a diagnostic. */
function identityFormatError(row: CanonicalPatientImportRow, field: PatientImportFieldKey, invalid: boolean): string | null {
  switch (field) {
    case "nationalId":
      if (row.identity.nationalId === null) return invalid ? "ต้องกรอกเป็นตัวเลข 13 หลัก" : null;
      return thaiNationalIdError(row.identity.nationalId);
    case "givenName":
      return nameError(row.identity.givenName, invalid);
    case "familyName":
      return nameError(row.identity.familyName, invalid);
    case "hospitalNumber":
      return invalid || (row.organizationCandidates.hospitalNumber?.length ?? 0) > PATIENT_HOSPITAL_NUMBER_MAX_LENGTH
        ? `ต้องเป็นข้อความไม่เกิน ${PATIENT_HOSPITAL_NUMBER_MAX_LENGTH} ตัวอักษร`
        : null;
    default:
      return null;
  }
}

function isProfileField(field: PatientImportFieldKey): field is keyof PatientImportProfile & PatientImportFieldKey {
  return Object.hasOwn(PATIENT_IMPORT_PROFILE_FORMATS, field);
}

/** Every wrong identity and profile column of a row, in column order. */
export function describePatientImportColumnErrors(row: CanonicalPatientImportRow): string[] {
  const profile = patientImportProfileSchema.safeParse({ ...row.demographics, ...row.contact, ...row.address });
  const refusedProfileFields = new Set(profile.error?.issues.map(({ path }) => path[0]));

  return PATIENT_IMPORT_TEMPLATE_COLUMNS.flatMap(({ field }) => {
    const codes = row.fieldAssessments[field].diagnostics;
    const invalid = codes.length > 0;
    const format = isProfileField(field)
      ? invalid || refusedProfileFields.has(field) ? PATIENT_IMPORT_PROFILE_FORMATS[field] : null
      : identityFormatError(row, field, invalid);

    return format === null ? [] : [describePatientImportCellError(field, codes, format)];
  });
}
