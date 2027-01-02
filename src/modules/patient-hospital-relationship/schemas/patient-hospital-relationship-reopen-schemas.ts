import { z } from "zod";

import { createThaiNationalIdSchema } from "@/modules/identity/schemas/identity-schemas";
import { textMaxLengthMessage } from "@/shared/forms/field-errors";

export const PATIENT_HOSPITAL_RELATIONSHIP_REOPEN_REASON_MAX_LENGTH = 500;
const REOPEN_REASON_MISSING_MESSAGE = "กรุณาระบุเหตุผลที่เปิดการดูแลกลับมา";

const hospitalIdSchema = z.string().uuid().transform((value) => value.toLowerCase());

/** ADR-0032: the platform ADMIN names the Hospital and the Patient's national ID. */
export const patientHospitalRelationshipReopenLookupSchema = z
  .object({
    hospitalId: hospitalIdSchema,
    nationalId: createThaiNationalIdSchema(),
  })
  .strict();

/** ADR-0032: the reopen repeats the lookup, states a reason and confirms the end the ADMIN was shown. */
export const patientHospitalRelationshipReopenSchema = patientHospitalRelationshipReopenLookupSchema
  .extend({
    reopenReason: z
      .string(REOPEN_REASON_MISSING_MESSAGE)
      .trim()
      .min(1, REOPEN_REASON_MISSING_MESSAGE)
      .max(
        PATIENT_HOSPITAL_RELATIONSHIP_REOPEN_REASON_MAX_LENGTH,
        textMaxLengthMessage("เหตุผล", PATIENT_HOSPITAL_RELATIONSHIP_REOPEN_REASON_MAX_LENGTH),
      ),
    expectedEndedAt: z.iso.datetime(),
  })
  .strict();

