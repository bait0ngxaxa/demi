import { z } from "zod";
import { utf16String } from "@/shared/utf16-string";
import {
  INSTRUCTION_TEXT_MAX_LENGTH, INSTRUCTION_TEXT_RAW_MAX_LENGTH,
  MEDICATION_NAME_MAX_LENGTH, MEDICATION_NAME_RAW_MAX_LENGTH,
  MEDICATION_LOCAL_TIME_PATTERN, MEDICATION_SCHEDULE_MAX_TIMES, MEDICATION_VERSION_RAW_MAX_LENGTH,
} from "../domain/personal-medication-definitions";

// Lengths use JavaScript UTF-16 code units, including raw input before normalization.
const medicationName = utf16String(MEDICATION_NAME_RAW_MAX_LENGTH)
  .transform((value) => value.trim().replace(/\s+/gu, " "))
  .pipe(utf16String(MEDICATION_NAME_MAX_LENGTH).min(1));
const instructionText = utf16String(INSTRUCTION_TEXT_RAW_MAX_LENGTH).nullable().optional()
  .transform((value) => value?.trim() || null)
  .pipe(utf16String(INSTRUCTION_TEXT_MAX_LENGTH).nullable());
const versionFields = {
  medicationId: z.string().uuid().transform((value) => value.toLowerCase()),
  expectedUpdatedAt: z.string().max(MEDICATION_VERSION_RAW_MAX_LENGTH).datetime({ offset: true }),
};

const medicationTimes = z.array(z.string().length(5).regex(MEDICATION_LOCAL_TIME_PATTERN))
  .max(MEDICATION_SCHEDULE_MAX_TIMES)
  .refine((times) => new Set(times).size === times.length, "Duplicate medication clock time")
  .transform((times) => [...times].sort());

export const personalMedicationCreateSchema = z.object({
  medicationName,
  instructionText,
  times: medicationTimes.default([]),
}).strict();
export const personalMedicationUpdateSchema = z.object({ ...versionFields, medicationName, instructionText }).strict();
export const personalMedicationStopSchema = z.object(versionFields).strict();
export const personalMedicationScheduleSchema = z.object({
  ...versionFields,
  times: medicationTimes,
}).strict();
export const personalMedicationListSchema = z.object({
  status: z.enum(["ACTIVE", "STOPPED"]),
  cursor: z.string().uuid().transform((value) => value.toLowerCase()).nullable().optional(),
}).strict();
export const personalMedicationIdSchema = z.string().uuid().transform((value) => value.toLowerCase());
