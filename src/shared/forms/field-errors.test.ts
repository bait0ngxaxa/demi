import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { z } from "zod";

import {
  APPOINTMENT_VISIBLE_FIELDS,
  appointmentCreateRequestSchema,
  appointmentRescheduleRequestSchema,
} from "@/modules/appointments/schemas/appointment-schemas";
import { addCaregiverFormSchema } from "@/modules/family/schemas/caregiver-relationship-schemas";
import { ADD_CAREGIVER_VISIBLE_FIELDS } from "@/modules/family/schemas/caregiver-form-schemas";
import {
  followupCreateRequestSchema,
  followupProgramCreateRequestSchema,
} from "@/modules/followups/schemas/followup-schemas";
import { parentOwnerInviteeSchema } from "@/modules/hospital-onboarding/schemas/parent-owner-invitation-schemas";
import { childFacilityCreateSchema, childOwnerInviteeSchema } from "@/modules/hospital-service-areas/schemas/hospital-service-area-schemas";
import { OWNER_INVITATION_VISIBLE_FIELDS } from "@/modules/hospital-service-areas/transport/action-state";
import {
  PATIENT_BASELINE_VISIBLE_FIELDS,
  patientBaselineCreateRequestSchema,
  patientBaselineUpdateRequestSchema,
} from "@/modules/patient-baseline/schemas/patient-baseline-schemas";
import {
  FINAL_ASSESSMENT_VISIBLE_FIELDS,
  patientFinalAssessmentCreateRequestSchema,
} from "@/modules/patient-final-assessment/schemas/patient-final-assessment-schemas";
import { HEALTH_HISTORY_VISIBLE_FIELDS, patientHealthHistorySchema } from "@/modules/patient-hospital-profile/schemas/patient-health-history-schemas";
import { STAFF_PATIENT_PROFILE_FIELDS, staffPatientHospitalProfileUpdateSchema } from "@/modules/patient-hospital-profile/schemas/patient-hospital-profile-schemas";
import {
  DREAM_CARD_VISIBLE_FIELDS,
  MICRO_HABIT_VISIBLE_FIELDS,
  patientProgramRoundToolDreamCardRequestSchema,
  patientProgramRoundToolMicroHabitRequestSchema,
  patientProgramRoundToolMyChangeRequestSchema,
  patientProgramRoundToolPlanReviewRequestSchema,
  PLAN_REVIEW_VISIBLE_FIELDS,
} from "@/modules/patient-program/schemas/patient-program-round-tool-schemas";
import { ROUND_VITALS_VISIBLE_FIELDS, roundVitalsRequestSchema } from "@/modules/patient-program-rounds/schemas/round-schemas";
import {
  PATIENT_SELF_MEASUREMENT_VISIBLE_FIELDS,
  patientSelfMeasurementCreateSchema,
} from "@/modules/patient-self-measurements/schemas/patient-self-measurement-schemas";
import {
  PATIENT_SERVICE_REQUEST_CONFIRM_FIELDS,
  patientServiceRequestConfirmSchema,
} from "@/modules/patient-service-requests/schemas/patient-service-request-schemas";
import {
  hospitalMemberProvisionSchema,
  osmProvisionSchema,
  WORKFORCE_PERSON_FIELDS,
} from "@/modules/workforce/schemas/workforce-person-schemas";
import { FieldValidationError, ValidationError } from "@/shared/errors/application-error";

import {
  addFormIssue,
  AT_LEAST_ONE_VALUE_MESSAGE,
  FIELD_ERRORS_MESSAGE,
  MALFORMED_FORM_MESSAGE,
  summarizeFormIssues,
  toFieldRefusal,
} from "./field-errors";
import { MALFORMED_FORM_EVENT, toInvalidFormRefusal } from "./invalid-form-refusal";

const id = "11111111-1111-4111-8111-111111111111";

const schema = z
  .object({ weight: z.number("น้ำหนักไม่ถูกต้อง").nullable(), nonce: z.string().uuid() })
  .strict()
  .superRefine((value, context) => {
    if (value.weight === null) addFormIssue(context, AT_LEAST_ONE_VALUE_MESSAGE);
  });

let consoleError: MockInstance<typeof console.error>;

beforeEach(() => {
  consoleError = vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  consoleError.mockRestore();
});

function refuse(input: unknown) {
  const parsed = schema.safeParse(input);
  if (parsed.success) throw new Error("The input was accepted");
  return toInvalidFormRefusal("test.scope", parsed.error, ["weight"]);
}

describe("the answer to a refused form", () => {
  it("names the wrong field and records nothing", () => {
    expect(refuse({ weight: "หนัก", nonce: id })).toEqual({
      code: "INVALID_INPUT",
      message: FIELD_ERRORS_MESSAGE,
      fieldErrors: { weight: "น้ำหนักไม่ถูกต้อง" },
    });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("puts a rule across fields in the message, not under a field", () => {
    expect(refuse({ weight: null, nonce: id })).toEqual({ code: "INVALID_INPUT", message: AT_LEAST_ONE_VALUE_MESSAGE });
    expect(consoleError).not.toHaveBeenCalled();
  });

  it.each([
    ["a hidden field", { weight: 70, nonce: "ความลับ" }, { code: "invalid_format", path: "nonce" }],
    ["an unexpected field", { weight: 70, nonce: id, secretName: "ความลับ" }, { code: "unrecognized_keys", path: "" }],
    ["a request the parser refused", null, { code: "invalid_type", path: "" }],
  ])("blames the system for %s and records only code and path", (_name, input, issue) => {
    expect(refuse(input)).toEqual({ code: "INVALID_INPUT", message: MALFORMED_FORM_MESSAGE });
    expect(consoleError.mock.calls).toEqual([[MALFORMED_FORM_EVENT, { scope: "test.scope", issues: [issue] }]]);
    expect(JSON.stringify(consoleError.mock.calls)).not.toMatch(/ความลับ|secretName/u);
  });

  it("passes a service refusal of one field through, and no other validation error", () => {
    expect(toFieldRefusal(new FieldValidationError("weight", "ผิด"), ["weight"])).toEqual({
      code: "INVALID_INPUT",
      message: FIELD_ERRORS_MESSAGE,
      fieldErrors: { weight: "ผิด" },
    });
    expect(toFieldRefusal(new ValidationError("English"), ["weight"])).toBeNull();
  });
});

const tooLong = "ก".repeat(2_001);
const measurement = 99_999;
const roundTool = { patientProgramId: id, roundNumber: 1, submissionNonce: id };
const followup = {
  submissionNonce: id,
  serviceDate: "2026-10-14",
  planAdjusted: false,
  hasObstacle: false,
  activityProgress: [],
};
const followupFields = {
  serviceDate: "",
  appointmentId: "x",
  sourceGoalPlanId: "x",
  weight: measurement,
  waistCircumference: measurement,
  systolicBloodPressure: measurement,
  diastolicBloodPressure: measurement,
  bloodSugar: measurement,
  heightCm: measurement,
  followedPlan: "x",
  reflectionNote: tooLong,
  planAdjusted: undefined,
  hasObstacle: undefined,
  obstacleNote: tooLong,
  expertAdvice: tooLong,
  generalNote: tooLong,
};
const baselineFields = {
  recordedOn: "2026-02-30",
  weight: measurement,
  heightCm: measurement,
  waistCircumference: measurement,
  bloodPressureSystolic: measurement,
  bloodPressureDiastolic: measurement,
  bloodSugarDtx: measurement,
  hba1c: measurement,
  cvdRiskScore: 12.34,
  adaptationSummary: tooLong,
  adaptationObstacles: tooLong,
  adaptationOpportunities: tooLong,
  confidenceScore: 7.5,
  confidenceImprovementPlan: tooLong,
  summary: tooLong,
  recommendations: tooLong,
};

const person = { nationalId: "1101700203450", givenName: "สมชาย", familyName: "ตัวอย่าง" };
const brokenPerson = { nationalId: "110170020345", givenName: " ", familyName: tooLong };
const appointment = { patientHospitalRelationshipId: id, scheduledAt: "2026-10-14T09:00:00+07:00", type: "FOLLOW_UP" };
const brokenAppointment = {
  scheduledAt: "", responsibleUserId: "x", assignedOsmUserId: "x", durationMinutes: 4, locationDetail: tooLong, note: tooLong,
};

/** One broken value for each visible field; the field list of the schema must be covered completely. */
const cases: readonly [string, z.ZodType, Record<string, unknown>, Record<string, unknown>, readonly string[]][] = [
  ["round vitals", roundVitalsRequestSchema, { ...roundTool, serviceDate: "2026-10-14", weight: 70 }, {
    serviceDate: "x", weight: Number.NaN, heightCm: measurement, waistCircumference: measurement,
    systolicBloodPressure: measurement, diastolicBloodPressure: measurement, bloodSugar: measurement,
    preferredName: tooLong, occupation: tooLong,
  }, ROUND_VITALS_VISIBLE_FIELDS],
  ["Final Assessment", patientFinalAssessmentCreateRequestSchema, { patientProgramId: id, patientHospitalRelationshipId: id, serviceDate: "2026-10-14", weight: 70 }, {
    serviceDate: undefined, weight: measurement, waistCircumference: measurement, systolicBloodPressure: measurement,
    diastolicBloodPressure: measurement, bloodSugar: measurement, hba1c: measurement, cvdRiskScore: 101,
  }, FINAL_ASSESSMENT_VISIBLE_FIELDS],
  ["Program Follow-up", followupProgramCreateRequestSchema, { ...followup, patientProgramId: id, sourceGoalPlanId: id, followedPlan: true, reflectionNote: "ดี" }, followupFields, Object.keys(followupFields)],
  ["Follow-up", followupCreateRequestSchema, { ...followup, patientHospitalRelationshipId: id }, {
    ...followupFields, confidenceScore: 11, confidencePlan: tooLong,
  }, [...Object.keys(followupFields), "confidenceScore", "confidencePlan"]],
  ["Baseline", patientBaselineCreateRequestSchema, { patientHospitalRelationshipId: id, recordedOn: "2026-10-14" }, baselineFields, PATIENT_BASELINE_VISIBLE_FIELDS],
  ["Baseline edit", patientBaselineUpdateRequestSchema, { patientHospitalRelationshipId: id, recordedOn: "2026-10-14", expectedUpdatedAt: "2026-10-14T00:00:00.000Z" }, baselineFields, PATIENT_BASELINE_VISIBLE_FIELDS],
  ["self-measurement", patientSelfMeasurementCreateSchema, {
    submissionNonce: id, measuredAt: "2026-10-14T09:00:00+07:00", weight: 70, systolicBloodPressure: null,
    diastolicBloodPressure: null, bloodSugar: null, bloodSugarUnit: "mg/dL", note: "",
  }, {
    measuredAt: "", weight: "หนัก", bloodSugar: measurement, systolicBloodPressure: measurement,
    diastolicBloodPressure: measurement, note: tooLong,
  }, PATIENT_SELF_MEASUREMENT_VISIBLE_FIELDS],
  ["dream card", patientProgramRoundToolDreamCardRequestSchema, { ...roundTool, dream: "ฝัน", weeklyGoal: "เดิน" }, { dream: "  ", obstacle: tooLong, weeklyGoal: undefined }, DREAM_CARD_VISIBLE_FIELDS],
  ["micro habit", patientProgramRoundToolMicroHabitRequestSchema, { ...roundTool, goal: "เดิน", targetDate: "2026-10-14" }, { goal: " ", targetDate: "", companionName: tooLong }, MICRO_HABIT_VISIBLE_FIELDS],
  ["plan review", patientProgramRoundToolPlanReviewRequestSchema, { ...roundTool, followedPlan: true, whatHappened: "ดี", planAdjusted: false }, { whatHappened: " ", followedPlan: undefined, planAdjusted: undefined, adjustmentNote: tooLong }, PLAN_REVIEW_VISIBLE_FIELDS],
  ["my change, round 1", patientProgramRoundToolMyChangeRequestSchema, { ...roundTool, currentText: "ก", futureText: "ข" }, { currentText: " ", futureText: tooLong }, ["currentText", "futureText"]],
  ["my change, round 5", patientProgramRoundToolMyChangeRequestSchema, { ...roundTool, roundNumber: 5, threeMonthsLaterText: "ค" }, { threeMonthsLaterText: " " }, ["threeMonthsLaterText"]],
  ["Parent owner invitation", parentOwnerInviteeSchema, { ...person, hospitalId: id, mode: "REMOTE", submissionNonce: id }, brokenPerson, Object.keys(brokenPerson)],
  ["Child owner invitation", childOwnerInviteeSchema, { ...person, parentHospitalId: id, childHospitalId: id, mode: "REMOTE" }, brokenPerson, Object.keys(brokenPerson)],
  ["new Child facility", childFacilityCreateSchema, { ...person, name: "รพ.สต. ทดสอบ", parentHospitalId: id, mode: "REMOTE", submissionNonce: id }, { ...brokenPerson, name: "" }, OWNER_INVITATION_VISIBLE_FIELDS],
  ["caregiver invitation", addCaregiverFormSchema, { nationalId: person.nationalId, relationshipLabel: "OTHER", relationshipLabelOther: "เพื่อน" }, {
    nationalId: "x", relationshipLabel: "x", relationshipLabelOther: "",
  }, ADD_CAREGIVER_VISIBLE_FIELDS],
  ["staff member", hospitalMemberProvisionSchema, { ...person, contactPhone: "0812345678", profession: "NURSE", targetHospitalId: id }, {
    ...brokenPerson, contactPhone: "08123456", profession: "",
  }, WORKFORCE_PERSON_FIELDS],
  ["อสม.", osmProvisionSchema, { ...person, contactPhone: "0812345678", targetHospitalId: id }, { ...brokenPerson, contactPhone: "" }, [...Object.keys(brokenPerson), "contactPhone"]],
  ["patient profile", staffPatientHospitalProfileUpdateSchema, { expectedVersion: 1 }, Object.fromEntries(
    Object.keys(STAFF_PATIENT_PROFILE_FIELDS).map((field) => [field, tooLong]),
  ), Object.keys(STAFF_PATIENT_PROFILE_FIELDS)],
  ["health history", patientHealthHistorySchema, {
    expectedVersion: 0, diabetes: "YES", hypertension: "NO", familyHypertension: "UNKNOWN", familyDiabetes: "NO",
    familyHeartDisease: "NO", familyStroke: "NO", otherConditions: null, diagnosisYear: 2560,
  }, {
    diabetes: "", hypertension: "", familyHypertension: "", familyDiabetes: "", familyHeartDisease: "", familyStroke: "",
    otherConditions: tooLong, diagnosisYear: 2017,
  }, HEALTH_HISTORY_VISIBLE_FIELDS],
  ["new appointment", appointmentCreateRequestSchema, { ...appointment, submissionNonce: id }, brokenAppointment, APPOINTMENT_VISIBLE_FIELDS],
  ["rescheduled appointment", appointmentRescheduleRequestSchema, {
    ...appointment, appointmentId: id, expectedUpdatedAt: "2026-10-01T00:00:00.000Z",
  }, brokenAppointment, APPOINTMENT_VISIBLE_FIELDS],
  ["service request confirmation", patientServiceRequestConfirmSchema, {
    requestId: id, submissionNonce: id, osmUserId: id, scheduledAt: "2026-10-14T09:00:00+07:00",
  }, { osmUserId: "", scheduledAt: "", durationMinutes: Number.NaN, locationDetail: tooLong, note: tooLong }, PATIENT_SERVICE_REQUEST_CONFIRM_FIELDS],
];

describe.each(cases)("%s: every visible field has a Thai reason", (_name, formSchema, valid, broken, visibleFields) => {
  it("accepts the valid request and covers every visible field", () => {
    expect(formSchema.safeParse(valid).success).toBe(true);
    expect(Object.keys(broken).sort()).toEqual([...visibleFields].sort());
  });

  it.each(Object.entries(broken))("%s", (field, value) => {
    const parsed = formSchema.safeParse({ ...valid, [field]: value });
    const { fieldErrors, malformed } = summarizeFormIssues(parsed.error?.issues ?? [], visibleFields);

    expect(fieldErrors[field]).toMatch(/[\u0E00-\u0E7F]/u);
    expect(fieldErrors[field]).not.toMatch(/Invalid|expected|Too /u);
    expect(malformed).toEqual([]);
  });
});

describe("Follow-up activity rows", () => {
  const visible = ["activityProgress.achievedDays", "activityProgress.note"] as const;
  const row = { goalActivityCode: "walk", status: "DONE", achievedDays: 3, note: null };
  const parse = (change: Record<string, unknown>) => summarizeFormIssues(
    followupCreateRequestSchema.safeParse({
      ...followup, patientHospitalRelationshipId: id, activityProgress: [{ ...row, ...change }],
    }).error?.issues ?? [],
    visible,
  );

  it("names the days and the note, and treats an unknown status as malformed", () => {
    expect(parse({ achievedDays: 8 }).fieldErrors).toEqual({ "activityProgress.achievedDays": "กรุณากรอกจำนวนวันที่ทำได้ 0–7 วัน" });
    expect(parse({ note: tooLong }).fieldErrors["activityProgress.note"]).toContain("1,000 ตัวอักษร");
    expect(parse({ status: "x" })).toMatchObject({ fieldErrors: {}, malformed: [{ path: ["activityProgress", 0, "status"] }] });
  });
});
