import { z } from "zod";

import { textMaxLengthMessage } from "@/shared/forms/field-errors";

export const HEALTH_HISTORY_FIELDS = {
  diabetes: "เบาหวาน",
  hypertension: "ความดันโลหิตสูง",
  familyHypertension: "ญาติสายตรง: ความดันโลหิตสูง",
  familyDiabetes: "ญาติสายตรง: เบาหวาน",
  familyHeartDisease: "ญาติสายตรง: โรคหัวใจ",
  familyStroke: "ญาติสายตรง: หลอดเลือดสมอง / อัมพาต",
} as const;

export function currentBuddhistYear(now: Date = new Date()): number {
  return Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Bangkok", year: "numeric" }).format(now)) + 543;
}

export function illnessDuration(diagnosisYear: number | null | undefined, now: Date = new Date()): number | null {
  const year = currentBuddhistYear(now);
  return diagnosisYear != null && Number.isInteger(diagnosisYear) && diagnosisYear >= DIAGNOSIS_YEAR_MIN && diagnosisYear <= year
    ? year - diagnosisYear : null;
}

export const DIAGNOSIS_YEAR_MIN = 2400;

export function diagnosisYearRangeMessage(): string {
  return `ปี พ.ศ. ที่ได้รับการวินิจฉัยต้องอยู่ระหว่าง ${DIAGNOSIS_YEAR_MIN}–${currentBuddhistYear()}`;
}

/** What the health history form shows, in screen order. */
export const HEALTH_HISTORY_VISIBLE_FIELDS = [
  ...(Object.keys(HEALTH_HISTORY_FIELDS) as (keyof typeof HEALTH_HISTORY_FIELDS)[]), "otherConditions", "diagnosisYear",
] as const;

export const healthHistoryAnswerSchema = z.enum(["YES", "NO", "UNKNOWN"], "กรุณาเลือกมี ไม่มี หรือไม่ทราบ");
export type HealthHistoryAnswer = z.output<typeof healthHistoryAnswerSchema>;
const answer = healthHistoryAnswerSchema;
export const patientHealthHistorySchema = z.object({
  expectedVersion: z.coerce.number().int().min(0),
  diabetes: answer,
  hypertension: answer,
  otherConditions: z.string().trim().max(1000, textMaxLengthMessage("โรคอื่น ๆ", 1000)).nullable(),
  familyHypertension: answer,
  familyDiabetes: answer,
  familyHeartDisease: answer,
  familyStroke: answer,
  diagnosisYear: z
    .number({ error: diagnosisYearRangeMessage })
    .int({ error: diagnosisYearRangeMessage })
    .min(DIAGNOSIS_YEAR_MIN, { error: diagnosisYearRangeMessage })
    .refine((value) => value <= currentBuddhistYear(), { error: diagnosisYearRangeMessage })
    .nullable(),
}).strict();

/** Initial history from a roster import: no version (create-only) and no diagnosis year column. */
export const importedPatientHealthHistorySchema = patientHealthHistorySchema
  .omit({ expectedVersion: true, diagnosisYear: true })
  .extend({ otherConditions: z.string().trim().min(1).max(1000).nullable() });

export type ImportedPatientHealthHistory = z.output<typeof importedPatientHealthHistorySchema>;
