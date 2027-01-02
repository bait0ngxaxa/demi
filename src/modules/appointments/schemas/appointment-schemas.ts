import { PatientServiceCode } from "@prisma/client";
import { z } from "zod";

import { pageNumberSchema } from "@/shared/pagination/page-number";
import { confirmWarningsSchema } from "@/shared/save-warnings/save-warning";
import { textMaxLengthMessage } from "@/shared/forms/field-errors";
import { assigneeSearchTermSchema } from "@/shared/search/assignee-search";

import { SERVICE_APPOINTMENT_TYPE } from "../domain/appointment-service-definitions";

import {
  APPOINTMENT_DURATION_MESSAGE,
  APPOINTMENT_LOCATION_VALUES,
  APPOINTMENT_TIME_MISSING_MESSAGE,
  LEGACY_EDUCATION_APPOINTMENT_TYPE,
  APPOINTMENT_TYPE_VALUES,
} from "../domain/appointment-definitions";

export const APPOINTMENT_NOTE_MAX_LENGTH = 2_000;
export const APPOINTMENT_LOCATION_DETAIL_MAX_LENGTH = 500;
export const APPOINTMENT_MIN_DURATION_MINUTES = 5;
export const APPOINTMENT_MAX_DURATION_MINUTES = 480;

export const appointmentRelationshipIdSchema = z.string().uuid();
export const appointmentIdSchema = z.string().uuid();
export const appointmentSubmissionNonceSchema = z.string().uuid();
export const appointmentScheduledAtSchema = z.iso.datetime({ offset: true });
export const appointmentTypeSchema = z.preprocess(
  (value) => value === LEGACY_EDUCATION_APPOINTMENT_TYPE ? "EDUCATION" : value,
  z.enum(APPOINTMENT_TYPE_VALUES),
);
export const appointmentLocationTypeSchema = z.enum(APPOINTMENT_LOCATION_VALUES);

/** The booking fields a person types or chooses, with a Thai reason each; a service request is confirmed with them too. */
export const appointmentVisitTimeSchema = z.iso.datetime({ error: APPOINTMENT_TIME_MISSING_MESSAGE, offset: true });
export const appointmentDurationSchema = z
  .number(APPOINTMENT_DURATION_MESSAGE)
  .int(APPOINTMENT_DURATION_MESSAGE)
  .min(APPOINTMENT_MIN_DURATION_MINUTES, APPOINTMENT_DURATION_MESSAGE)
  .max(APPOINTMENT_MAX_DURATION_MINUTES, APPOINTMENT_DURATION_MESSAGE)
  .nullable()
  .optional();
export const appointmentLocationDetailSchema = z
  .string()
  .trim()
  .max(
    APPOINTMENT_LOCATION_DETAIL_MAX_LENGTH,
    textMaxLengthMessage("รายละเอียดสถานที่", APPOINTMENT_LOCATION_DETAIL_MAX_LENGTH),
  )
  .nullable()
  .optional();
export const appointmentNoteSchema = z
  .string()
  .trim()
  .max(APPOINTMENT_NOTE_MAX_LENGTH, textMaxLengthMessage("หมายเหตุ", APPOINTMENT_NOTE_MAX_LENGTH))
  .nullable()
  .optional();

/** The fields of the appointment form that can be wrong; its choice lists offer only accepted values. */
export const APPOINTMENT_VISIBLE_FIELDS = [
  "scheduledAt",
  "responsibleUserId",
  "assignedOsmUserId",
  "durationMinutes",
  "locationDetail",
  "note",
] as const;
export type AppointmentVisibleField = (typeof APPOINTMENT_VISIBLE_FIELDS)[number];

const appointmentFieldsSchema = {
  scheduledAt: appointmentVisitTimeSchema,
  type: appointmentTypeSchema,
  responsibleUserId: z.string().uuid("กรุณาเลือกเจ้าหน้าที่ใหม่").nullable().optional(),
  assignedOsmUserId: z.string().uuid("กรุณาเลือก อสม. ใหม่").nullable().optional(),
  durationMinutes: appointmentDurationSchema,
  locationType: appointmentLocationTypeSchema.nullable().optional(),
  locationDetail: appointmentLocationDetailSchema,
  note: appointmentNoteSchema,
  confirmWarnings: confirmWarningsSchema,
} as const;

/**
 * ADR-0023 SR-D4: a hospital-booked appointment may name its service, which sets the type; `type` alone is
 * still accepted. An appointment from a service request is booked only by confirming the request.
 */
export const appointmentCreateRequestSchema = z
  .object({
    patientHospitalRelationshipId: appointmentRelationshipIdSchema,
    submissionNonce: appointmentSubmissionNonceSchema,
    ...appointmentFieldsSchema,
    type: appointmentTypeSchema.optional(),
    serviceCode: z.nativeEnum(PatientServiceCode).nullable().optional(),
  })
  .strict()
  .transform((input, context) => {
    const serviceType = input.serviceCode ? SERVICE_APPOINTMENT_TYPE[input.serviceCode] : undefined;
    const type = serviceType ?? input.type;
    if (!type || (serviceType && input.type && input.type !== serviceType)) {
      context.addIssue({ code: "custom", path: ["type"], message: "The appointment type must follow its service" });
      return z.NEVER;
    }
    return { ...input, type, serviceCode: input.serviceCode ?? null };
  });

export const appointmentRescheduleRequestSchema = z
  .object({
    patientHospitalRelationshipId: appointmentRelationshipIdSchema,
    appointmentId: appointmentIdSchema,
    expectedUpdatedAt: appointmentScheduledAtSchema,
    rescheduleRequestId: appointmentIdSchema.optional(),
    ...appointmentFieldsSchema,
  })
  .strict();

export const appointmentTransitionRequestSchema = z
  .object({
    patientHospitalRelationshipId: appointmentRelationshipIdSchema,
    appointmentId: appointmentIdSchema,
    expectedUpdatedAt: appointmentScheduledAtSchema,
  })
  .strict();

export const appointmentAcknowledgementRequestSchema = z
  .object({
    patientHospitalRelationshipId: appointmentRelationshipIdSchema,
    appointmentId: appointmentIdSchema,
    expectedUpdatedAt: appointmentScheduledAtSchema,
  })
  .strict();

export const appointmentAssignmentAcceptanceRequestSchema = z
  .object({
    patientHospitalRelationshipId: appointmentRelationshipIdSchema,
    appointmentId: appointmentIdSchema,
    sourceAppointmentUpdatedAt: appointmentScheduledAtSchema,
    submissionNonce: appointmentSubmissionNonceSchema,
  })
  .strict();

export const appointmentCancellationRequestSchema = z
  .object({
    patientHospitalRelationshipId: appointmentRelationshipIdSchema,
    appointmentId: appointmentIdSchema,
    expectedUpdatedAt: appointmentScheduledAtSchema,
    submissionNonce: appointmentSubmissionNonceSchema,
  })
  .strict();

export const appointmentCoordinationRequestSchema = z
  .object({
    patientHospitalRelationshipId: appointmentRelationshipIdSchema,
    appointmentId: appointmentIdSchema,
    submissionNonce: appointmentSubmissionNonceSchema,
  })
  .strict();

export const appointmentCancellationReviewRequestSchema = z
  .object({
    patientHospitalRelationshipId: appointmentRelationshipIdSchema,
    appointmentId: appointmentIdSchema,
    requestId: appointmentIdSchema,
    decision: z.enum(["APPROVE", "REJECT"]),
  })
  .strict();

export type AppointmentCreateRequest = z.output<typeof appointmentCreateRequestSchema>;
export type AppointmentRescheduleRequest = z.output<typeof appointmentRescheduleRequestSchema>;
export type AppointmentTransitionRequest = z.output<typeof appointmentTransitionRequestSchema>;

export const appointmentPatientRescheduleRequestSchema = z.object({
  patientHospitalRelationshipId: appointmentRelationshipIdSchema,
  appointmentId: appointmentIdSchema,
  expectedUpdatedAt: appointmentScheduledAtSchema,
  submissionNonce: appointmentSubmissionNonceSchema,
  preferredDatetimes: z.array(appointmentScheduledAtSchema).min(1).max(3).refine((values) => new Set(values.map((value) => new Date(value).getTime())).size === values.length),
  reason: z.string().trim().min(1).max(500),
}).strict();

export const appointmentRescheduleRejectionSchema = z.object({
  patientHospitalRelationshipId: appointmentRelationshipIdSchema,
  appointmentId: appointmentIdSchema,
  requestId: appointmentIdSchema,
  rejectionReason: z.string().trim().min(1).max(500),
}).strict();

/** One page of the appointment form's assignee search; the relationship scopes the Hospital. */
export const appointmentAssigneeSearchSchema = z.object({
  relationshipId: appointmentRelationshipIdSchema,
  value: assigneeSearchTermSchema,
  page: pageNumberSchema,
}).strict();
