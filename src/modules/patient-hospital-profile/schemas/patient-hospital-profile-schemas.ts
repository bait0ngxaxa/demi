import { z } from "zod";

import { textMaxLengthMessage } from "@/shared/forms/field-errors";

import {
  PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS,
  PATIENT_HOSPITAL_PROFILE_FIELDS,
} from "../domain/patient-hospital-profile-values";

const expectedVersionSchema = z.union([
  z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  z
    .string()
    .regex(/^\d{1,16}$/u)
    .transform(Number)
    .pipe(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)),
]);

function optionalProfileValue(maximum: number, label?: string): z.ZodType<string | null | undefined> {
  const message = label === undefined ? undefined : textMaxLengthMessage(label, maximum);

  // The union reports its own message, not the one of its text option.
  return z
    .union([z.string().trim().max(maximum, message).transform((value) => value || null), z.null()], message)
    .optional();
}

export const patientHospitalProfileUpdateSchema = z
  .object({
    expectedVersion: expectedVersionSchema,
    gender: optionalProfileValue(PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.gender),
    phoneNumber: optionalProfileValue(PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.phoneNumber),
    addressText: optionalProfileValue(PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.addressText),
    emergencyContactName: optionalProfileValue(
      PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.emergencyContactName,
    ),
    emergencyContactPhone: optionalProfileValue(
      PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.emergencyContactPhone,
    ),
    occupation: optionalProfileValue(PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.occupation),
    educationLevel: optionalProfileValue(
      PATIENT_HOSPITAL_PROFILE_FIELD_LIMITS.educationLevel,
    ),
  })
  .strict()
  .superRefine((input, context) => {
    const hasProfileValue = PATIENT_HOSPITAL_PROFILE_FIELDS.some(
      (field) => input[field] !== undefined,
    );

    if (!hasProfileValue) {
      context.addIssue({
        code: "custom",
        path: [],
        message: "At least one approved profile value is required",
      });
    }
  });

export const patientHospitalProfileRelationshipIdSchema = z.uuid();

/** What the staff profile form shows, in screen order. */
export const STAFF_PATIENT_PROFILE_FIELDS = {
  phoneNumber: "เบอร์โทรศัพท์",
  addressText: "ที่อยู่แบบข้อความ",
  houseNumber: "บ้านเลขที่",
  villageNumber: "หมู่",
  villageName: "หมู่บ้าน",
  soi: "ซอย",
  road: "ถนน",
  province: "จังหวัด",
  district: "อำเภอ / เขต",
  subdistrict: "ตำบล / แขวง",
  postalCode: "รหัสไปรษณีย์",
  emergencyContactName: "ผู้ติดต่อฉุกเฉิน",
  emergencyContactPhone: "เบอร์ผู้ติดต่อฉุกเฉิน",
  emergencyContactRelationship: "ความสัมพันธ์กับผู้ป่วย",
  occupation: "อาชีพ",
  educationLevel: "การศึกษา",
} as const;

export const POSTAL_CODE_FORMAT_MESSAGE = "รหัสไปรษณีย์ต้องเป็นตัวเลข 5 หลัก";

// Hospital staff own only the hospital-local contact fields, never Person identity.
export const staffPatientHospitalProfileUpdateSchema = z.object({
  expectedVersion: expectedVersionSchema,
  phoneNumber: optionalProfileValue(32, STAFF_PATIENT_PROFILE_FIELDS.phoneNumber),
  addressText: optionalProfileValue(2000, STAFF_PATIENT_PROFILE_FIELDS.addressText),
  houseNumber: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.houseNumber),
  villageNumber: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.villageNumber),
  villageName: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.villageName),
  soi: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.soi),
  road: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.road),
  province: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.province),
  district: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.district),
  subdistrict: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.subdistrict),
  postalCode: z
    .union([z.string().regex(/^\d{5}$/u, POSTAL_CODE_FORMAT_MESSAGE), z.literal("").transform(() => null), z.null()], POSTAL_CODE_FORMAT_MESSAGE)
    .optional(),
  emergencyContactName: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.emergencyContactName),
  emergencyContactPhone: optionalProfileValue(32, STAFF_PATIENT_PROFILE_FIELDS.emergencyContactPhone),
  emergencyContactRelationship: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.emergencyContactRelationship),
  occupation: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.occupation),
  educationLevel: optionalProfileValue(200, STAFF_PATIENT_PROFILE_FIELDS.educationLevel),
}).strict();

const personNameSchema = z.string().trim().min(1).max(120);

/** Customer decision E3 (ก-19): Person name correction with Person.version optimistic concurrency. */
export const patientNameCorrectionSchema = z
  .object({
    expectedVersion: expectedVersionSchema.pipe(z.number().int().min(1)),
    givenName: personNameSchema,
    familyName: personNameSchema,
  })
  .strict();

/** UM-1: a staff (HospitalMembership) or OSM (OsmHospitalRelationship) name-correction target. */
export const workforceNameCorrectionTargetSchema = z
  .object({ kind: z.enum(["staff", "osm"]), relationshipId: z.uuid() })
  .strict();

export const patientNameCorrectionLookupSchema = z
  .object({
    hospitalId: z.string().uuid(),
    hospitalNumber: z.string().trim().min(1).max(64),
  })
  .strict();
