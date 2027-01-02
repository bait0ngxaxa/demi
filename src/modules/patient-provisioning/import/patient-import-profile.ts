import { z } from "zod";

import { patientBaselineDateOnlySchema } from "@/modules/patient-baseline/schemas/patient-baseline-schemas";
import { PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS } from "@/modules/patient-hospital-profile/domain/patient-hospital-profile-values";

import type { CanonicalPatientImportRow } from "./patient-import-contract";

const ADDRESS_MAX_LENGTH = 200;
const PHONE_FORMAT = `ต้องเป็นตัวเลขไม่เกิน ${PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.phoneNumber} หลัก`;
const textFormat = (maximum: number): string => `ต้องเป็นข้อความไม่เกิน ${maximum} ตัวอักษร`;

const text = (maximum: number): z.ZodType<string | null> => z.string().min(1).max(maximum).nullable();
const phone = z.string().regex(/^\+?\d+$/u).max(PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.phoneNumber).nullable();

export const patientImportProfileSchema = z.object({
  dateOfBirth: patientBaselineDateOnlySchema.nullable(),
  gender: text(PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.gender),
  phoneNumber: phone,
  houseNumber: text(ADDRESS_MAX_LENGTH), villageNumber: text(ADDRESS_MAX_LENGTH), villageName: text(ADDRESS_MAX_LENGTH),
  soi: text(ADDRESS_MAX_LENGTH), road: text(ADDRESS_MAX_LENGTH), province: text(ADDRESS_MAX_LENGTH),
  district: text(ADDRESS_MAX_LENGTH), subdistrict: text(ADDRESS_MAX_LENGTH),
  postalCode: z.string().regex(/^\d{5}$/u).nullable(),
  emergencyContactName: text(PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.emergencyContactName),
  emergencyContactPhone: phone,
  emergencyContactRelationship: text(ADDRESS_MAX_LENGTH),
}).strict();

export type PatientImportProfile = z.infer<typeof patientImportProfileSchema>;

/** What each profile column accepts, for the reason of a refused row. Spaces, hyphens and brackets in a phone are fine. */
export const PATIENT_IMPORT_PROFILE_FORMATS: Readonly<Record<keyof PatientImportProfile, string>> = {
  dateOfBirth: "ต้องเป็นวันที่แบบ วัน/เดือน/ปี",
  gender: textFormat(PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.gender),
  phoneNumber: PHONE_FORMAT,
  houseNumber: textFormat(ADDRESS_MAX_LENGTH),
  villageNumber: textFormat(ADDRESS_MAX_LENGTH),
  villageName: textFormat(ADDRESS_MAX_LENGTH),
  soi: textFormat(ADDRESS_MAX_LENGTH),
  road: textFormat(ADDRESS_MAX_LENGTH),
  province: textFormat(ADDRESS_MAX_LENGTH),
  district: textFormat(ADDRESS_MAX_LENGTH),
  subdistrict: textFormat(ADDRESS_MAX_LENGTH),
  postalCode: "ต้องเป็นตัวเลข 5 หลัก",
  emergencyContactName: textFormat(PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.emergencyContactName),
  emergencyContactPhone: PHONE_FORMAT,
  emergencyContactRelationship: textFormat(ADDRESS_MAX_LENGTH),
};

export function readPatientImportProfile(row: CanonicalPatientImportRow): PatientImportProfile {
  return patientImportProfileSchema.parse({ ...row.demographics, ...row.contact, ...row.address });
}

export function validatePatientImportProfile(row: CanonicalPatientImportRow): boolean {
  return patientImportProfileSchema.safeParse({ ...row.demographics, ...row.contact, ...row.address }).success;
}
