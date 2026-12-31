import "server-only";

import { createHash, randomUUID } from "node:crypto";

import {
  AppointmentStatus,
  AppointmentCancellationRequestStatus,
  AppointmentInteractionSource,
  AppointmentLineNotificationEventKind,
  MembershipStatus,
  Prisma,
  PatientServiceRequestStatus,
  type PatientServiceCode,
  Role,
  UserStatus,
  type PrismaClient,
} from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { isTransactionConflictError, type UniqueConstraint } from "@/lib/db/transaction-error";
import { runSerializableTransaction } from "@/lib/db/serializable-transaction";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { recordAuditEvent } from "@/modules/audit/services/audit-service";
import { hospitalOperatorMembershipWhere } from "@/modules/identity/services/hospital-authority";
import {
  ApplicationError,
  ConfirmationRequiredError,
  ConflictError,
  ForbiddenError,
  InfrastructureError,
  NotFoundError,
  ValidationError,
} from "@/shared/errors/application-error";
import { confirmedWarningsMetadata, type SaveWarning } from "@/shared/save-warnings/save-warning";

import {
  assertAppointmentPolicy,
  APPOINTMENT_HOME_VISIT_MANAGE_CAPABILITY,
  APPOINTMENT_READ_CAPABILITY,
  APPOINTMENT_REQUEST_RESCHEDULE_CAPABILITY,
  APPOINTMENT_ACKNOWLEDGE_CAPABILITY,
  APPOINTMENT_ACCEPT_ASSIGNMENT_CAPABILITY,
  APPOINTMENT_CREATE_CAPABILITY,
  APPOINTMENT_MANAGE_CAPABILITY,
  APPOINTMENT_RECORD_COORDINATION_CAPABILITY,
  APPOINTMENT_REQUEST_CANCEL_CAPABILITY,
} from "../policies/appointment-policy";
import {
  APPOINTMENT_OSM_NOT_ELIGIBLE_ERROR,
  APPOINTMENT_STAFF_NOT_ELIGIBLE_ERROR,
  APPOINTMENT_TIME_NOT_FUTURE_ERROR,
  LEGACY_EDUCATION_APPOINTMENT_TYPE,
  type AppointmentLocationValue,
  type AppointmentTypeValue,
} from "../domain/appointment-definitions";
import { appointmentEnd, appointmentOverlapWarnings, effectiveDurationMinutes } from "../domain/appointment-overlap";
import { SERVICE_APPOINTMENT_TYPE, isOneOffVisitOsm } from "../domain/appointment-service-definitions";
import {
  APPOINTMENT_MAX_DURATION_MINUTES,
  appointmentPatientRescheduleRequestSchema,
  appointmentRescheduleRejectionSchema,
  appointmentCreateRequestSchema,
  appointmentAcknowledgementRequestSchema,
  appointmentAssignmentAcceptanceRequestSchema,
  appointmentCancellationRequestSchema,
  appointmentCancellationReviewRequestSchema,
  appointmentCoordinationRequestSchema,
  appointmentRescheduleRequestSchema,
  appointmentTransitionRequestSchema,
  type AppointmentCreateRequest,
  type AppointmentRescheduleRequest,
  type AppointmentTransitionRequest,
} from "../schemas/appointment-schemas";
import { resolveAppointmentAccessContext } from "./appointment-access-service";
import {
  createAppointmentLineNotificationIntent,
  createOsmAppointmentUnassignedLineNotificationIntent,
  createOsmRescheduleRequestLineNotificationIntent,
} from "./appointment-line-notification-outbox-service";
import { toInfrastructureError } from "@/shared/errors/unexpected-error-report";

/**
 * Lost races that the next attempt resolves from the committed row: it replays the same submission, returns the existing
 * acknowledgement or pending request, or refuses a state that is already taken. Notification outbox keys are not here:
 * a duplicate source write must fail.
 */
export const APPOINTMENT_UNIQUE_RACES: readonly UniqueConstraint[] = [
  { model: "PatientAppointment", fields: ["submissionNonce"] },
  { model: "PatientAppointment", fields: ["sourceServiceRequestId"] },
  { model: "PatientAppointmentAcknowledgement", fields: ["appointmentId", "sourceAppointmentUpdatedAt"] },
  { model: "PatientAppointmentAssigneeAcceptance", fields: ["submissionNonce"] },
  { model: "PatientAppointmentAssigneeAcceptance", fields: ["appointmentId", "sourceAppointmentUpdatedAt"] },
  { model: "PatientAppointmentCancellationRequest", fields: ["submissionNonce"] },
  { model: "PatientAppointmentCancellationRequest", fields: ["appointmentId"] },
  { model: "PatientAppointmentCoordinationEvent", fields: ["submissionNonce"] },
  { model: "PatientAppointmentRescheduleRequest", fields: ["submissionNonce"] },
  { model: "PatientAppointmentRescheduleRequest", fields: ["appointmentId"] },
];

/** Far above the appointments one person can have in the hours around a new one; it only bounds the read. */
const OVERLAP_CANDIDATE_LIMIT = 100;

export type AppointmentDatabase = PrismaClient;

export type AppointmentServiceDependencies = {
  database?: AppointmentDatabase;
  now?: () => Date;
  transactionRetries?: number;
};

export type AppointmentMutationResult = {
  appointmentId: string;
  patientHospitalRelationshipId: string;
  hospitalId: string;
  status: AppointmentStatus;
  createdAt: Date;
  updatedAt: Date;
};

export type AppointmentAcknowledgementResult = {
  appointmentId: string;
  patientHospitalRelationshipId: string;
  source: AppointmentInteractionSource;
  sourceAppointmentUpdatedAt: Date;
  acknowledgedAt: Date;
};

export type AppointmentCancellationRequestResult = {
  requestId: string;
  appointmentId: string;
  patientHospitalRelationshipId: string;
  source: AppointmentInteractionSource;
  status: AppointmentCancellationRequestStatus;
  sourceAppointmentUpdatedAt: Date;
  submittedAt: Date;
};

export type AppointmentCoordinationResult = {
  eventId: string;
  appointmentId: string;
  patientHospitalRelationshipId: string;
  recordedAt: Date;
};

export type AppointmentCancellationReviewResult = {
  requestId: string;
  appointmentId: string;
  patientHospitalRelationshipId: string;
  requestStatus: AppointmentCancellationRequestStatus;
  appointmentStatus: AppointmentStatus;
  updatedAt: Date;
  wasSuperseded: boolean;
};

type NormalizedAppointmentFields = {
  scheduledAt: Date;
  type: AppointmentTypeValue;
  serviceCode: PatientServiceCode | null;
  responsibleUserId: string | null;
  assignedOsmUserId: string | null;
  durationMinutes: number | null;
  locationType: AppointmentLocationValue | null;
  locationDetail: string | null;
  note: string | null;
};


const appointmentRetrySelect = {
  id: true,
  patientHospitalRelationshipId: true,
  createdByUserId: true,
  creationRequestHash: true,
  status: true,
  submissionNonce: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PatientAppointmentSelect;

type AppointmentRetryRecord = Prisma.PatientAppointmentGetPayload<{
  select: typeof appointmentRetrySelect;
}>;

const appointmentCurrentSelect = {
  createdByUserId: true,
  locationType: true,
  id: true,
  patientHospitalRelationshipId: true,
  responsibleUserId: true,
  assignedOsmUserId: true,
  sourceServiceRequestId: true,
  serviceCode: true,
  scheduledAt: true,
  durationMinutes: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PatientAppointmentSelect;

const appointmentMutationSelect = {
  id: true,
  patientHospitalRelationshipId: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.PatientAppointmentSelect;

type AppointmentMutationRecord = Prisma.PatientAppointmentGetPayload<{
  select: typeof appointmentMutationSelect;
}>;

function getDatabase(dependencies: AppointmentServiceDependencies): AppointmentDatabase {
  return dependencies.database ?? getPrisma();
}

function getNow(dependencies: AppointmentServiceDependencies): Date {
  const now = dependencies.now ? dependencies.now() : new Date();
  const copy = new Date(now.getTime());

  if (Number.isNaN(copy.getTime())) {
    throw new InfrastructureError("Appointment time could not be resolved");
  }

  return copy;
}

function normalizeDatabaseError(error: unknown): ApplicationError {
  if (error instanceof ApplicationError) {
    return error;
  }

  if (isTransactionConflictError(error)) {
    return new ConflictError("The Appointment operation conflicted with another request");
  }

  return toInfrastructureError("appointments.appointment-service", error, "Appointment could not be saved");
}

function runSerializable<T>(
  database: AppointmentDatabase,
  operation: (transaction: Prisma.TransactionClient) => Promise<T>,
  retryLimit?: number,
): Promise<T> {
  return runSerializableTransaction(database, operation, retryLimit, { retryUniqueViolations: APPOINTMENT_UNIQUE_RACES });
}

function toDate(value: string, label: string): Date {
  const parsed = new Date(value);

  if (Number.isNaN(parsed.getTime())) {
    throw new ValidationError(`${label} is invalid`);
  }

  return parsed;
}

/**
 * An Appointment is never booked in, or moved to, the past. Lives here and not in the request schemas: they have
 * no clock and run before a replayed submission is known.
 */
function assertAppointmentTimeIsFuture(scheduledAt: Date, now: Date): void {
  if (scheduledAt.getTime() <= now.getTime()) {
    throw new ValidationError(APPOINTMENT_TIME_NOT_FUTURE_ERROR);
  }
}

function nullableText(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

function normalizeAppointmentFields(
  input: AppointmentCreateRequest | AppointmentRescheduleRequest,
): NormalizedAppointmentFields {
  return {
    scheduledAt: toDate(input.scheduledAt, "Appointment scheduled time"),
    type: input.type,
    serviceCode: "serviceCode" in input ? input.serviceCode ?? null : null,
    responsibleUserId: input.responsibleUserId?.toLowerCase() ?? null,
    assignedOsmUserId: input.assignedOsmUserId?.toLowerCase() ?? null,
    durationMinutes: input.durationMinutes ?? null,
    locationType: input.locationType ?? null,
    locationDetail: nullableText(input.locationDetail),
    note: nullableText(input.note),
  };
}

function createAppointmentRequestHash(
  actor: ActorContext,
  patientHospitalRelationshipId: string,
  fields: NormalizedAppointmentFields,
  sourceServiceRequestId: string | null,
): string {
  const canonicalPayload = {
    actorUserId: actor.userId,
    patientHospitalRelationshipId,
    scheduledAt: fields.scheduledAt.toISOString(),
    // Preserve the immutable fingerprint generated before the database enum was renamed.
    type: fields.type === "EDUCATION" ? LEGACY_EDUCATION_APPOINTMENT_TYPE : fields.type,
    responsibleUserId: fields.responsibleUserId,
    assignedOsmUserId: fields.assignedOsmUserId,
    sourceServiceRequestId,
    durationMinutes: fields.durationMinutes,
    locationType: fields.locationType,
    locationDetail: fields.locationDetail,
    note: fields.note,
    // ADR-0023: added only when set, so fingerprints of appointments without a service are unchanged.
    ...(fields.serviceCode ? { serviceCode: fields.serviceCode } : {}),
  };

  return createHash("sha256").update(JSON.stringify(canonicalPayload), "utf8").digest("hex");
}

function createLegacyAppointmentRequestHash(
  actor: ActorContext,
  patientHospitalRelationshipId: string,
  fields: NormalizedAppointmentFields,
): string {
  const canonicalPayload = {
    actorUserId: actor.userId,
    patientHospitalRelationshipId,
    scheduledAt: fields.scheduledAt.toISOString(),
    type: fields.type === "EDUCATION" ? LEGACY_EDUCATION_APPOINTMENT_TYPE : fields.type,
    responsibleUserId: fields.responsibleUserId,
    durationMinutes: fields.durationMinutes,
    locationType: fields.locationType,
    locationDetail: fields.locationDetail,
    note: fields.note,
  };

  return createHash("sha256").update(JSON.stringify(canonicalPayload), "utf8").digest("hex");
}

function toMutationResult(
  record: AppointmentMutationRecord,
  hospitalId: string,
): AppointmentMutationResult {
  return {
    appointmentId: record.id,
    patientHospitalRelationshipId: record.patientHospitalRelationshipId,
    hospitalId,
    status: record.status,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function hasSameCreateRequestIdentity(
  existing: AppointmentRetryRecord,
  actor: ActorContext,
  patientHospitalRelationshipId: string,
  creationRequestHash: string,
  legacyCreationRequestHash?: string,
): boolean {
  return (
    existing.patientHospitalRelationshipId === patientHospitalRelationshipId &&
    existing.createdByUserId === actor.userId &&
    (existing.creationRequestHash === creationRequestHash ||
      (legacyCreationRequestHash !== undefined && existing.creationRequestHash === legacyCreationRequestHash))
  );
}

/**
 * ADR-0027 (AP-1): the staff assignee is any operator of the appointment's Hospital (ADR-0026: an ACTIVE OWNER
 * or MEMBER with an ACTIVE User of an ACTIVE Hospital), whatever the profession. A kept assignee is not
 * re-checked.
 */
async function assertResponsibleUserIsEligible(
  transaction: Prisma.TransactionClient,
  hospitalId: string,
  responsibleUserId: string | null,
  unchangedResponsibleUserId: string | null = null,
): Promise<void> {
  if (!responsibleUserId || responsibleUserId === unchangedResponsibleUserId) {
    return;
  }

  const membership = await transaction.hospitalMembership.findFirst({
    where: hospitalOperatorMembershipWhere(responsibleUserId, hospitalId),
    select: { userId: true },
  });

  if (!membership) {
    throw new ValidationError(APPOINTMENT_STAFF_NOT_ELIGIBLE_ERROR);
  }
}

/**
 * ADR-0027 (AP-2/AP-4): the อสม. assignee is any ACTIVE อสม. with an ACTIVE relationship to the appointment's
 * ACTIVE Hospital, at any location, and never alongside a staff assignee. One who is not the patient's current
 * อสม. gets the one-off visit scope for this appointment only.
 */
async function assertAssignedOsmIsEligible(
  transaction: Prisma.TransactionClient,
  input: {
    hospitalId: string;
    assignedOsmUserId: string | null;
    responsibleUserId: string | null;
  },
): Promise<void> {
  if (input.assignedOsmUserId && input.responsibleUserId) {
    throw new ValidationError("เลือกผู้รับผิดชอบนัดหมายได้คนเดียว: เจ้าหน้าที่หรือ อสม.");
  }
  if (!input.assignedOsmUserId) return;

  const osm = await transaction.user.findFirst({
    where: {
      id: input.assignedOsmUserId,
      status: UserStatus.ACTIVE,
      roles: { some: { role: Role.OSM } },
      osmHospitalRelationships: {
        some: { hospitalId: input.hospitalId, status: MembershipStatus.ACTIVE, hospital: { status: "ACTIVE" } },
      },
    },
    select: { id: true },
  });

  if (!osm) {
    throw new ValidationError(APPOINTMENT_OSM_NOT_ELIGIBLE_ERROR);
  }
}

/**
 * Asks for a confirmation when the assignee or the patient already has a SCHEDULED appointment at this time in the same
 * Hospital. Never a refusal: a duration is an estimate and staff may book several patients together. Call it after every
 * eligibility check and before the first write; it returns the warnings the user confirmed, for the audit. Appointments
 * of another Hospital are neither read nor mentioned.
 */
async function assertAppointmentOverlapConfirmed(
  transaction: Prisma.TransactionClient,
  input: {
    hospitalId: string;
    patientHospitalRelationshipId: string;
    fields: Pick<NormalizedAppointmentFields, "scheduledAt" | "durationMinutes" | "assignedOsmUserId" | "responsibleUserId">;
    confirmWarnings: boolean | undefined;
    /** The appointment being moved. */
    exceptAppointmentId?: string;
  },
): Promise<readonly SaveWarning[]> {
  const { fields, patientHospitalRelationshipId } = input;
  const assigneeUserId = fields.assignedOsmUserId ?? fields.responsibleUserId;
  const candidates = await transaction.patientAppointment.findMany({
    where: {
      status: AppointmentStatus.SCHEDULED,
      patientHospitalRelationship: { hospitalId: input.hospitalId },
      // An earlier start cannot reach the new one, however long that appointment is.
      scheduledAt: {
        gt: new Date(fields.scheduledAt.getTime() - APPOINTMENT_MAX_DURATION_MINUTES * 60 * 1000),
        lt: appointmentEnd(fields.scheduledAt, fields.durationMinutes),
      },
      ...(input.exceptAppointmentId ? { id: { not: input.exceptAppointmentId } } : {}),
      OR: [
        { patientHospitalRelationshipId },
        ...(assigneeUserId ? [{ assignedOsmUserId: assigneeUserId }, { responsibleUserId: assigneeUserId }] : []),
      ],
    },
    orderBy: [{ scheduledAt: "desc" }, { id: "desc" }],
    take: OVERLAP_CANDIDATE_LIMIT,
    select: {
      scheduledAt: true,
      durationMinutes: true,
      patientHospitalRelationshipId: true,
      assignedOsmUserId: true,
      responsibleUserId: true,
    },
  });
  const warnings = appointmentOverlapWarnings(fields, candidates.map((candidate) => ({
    scheduledAt: candidate.scheduledAt,
    durationMinutes: candidate.durationMinutes,
    assigneeBusy: assigneeUserId !== null &&
      (candidate.assignedOsmUserId === assigneeUserId || candidate.responsibleUserId === assigneeUserId),
    patientBusy: candidate.patientHospitalRelationshipId === patientHospitalRelationshipId,
  })));

  if (warnings.length > 0 && input.confirmWarnings !== true) {
    throw new ConfirmationRequiredError(warnings);
  }

  return warnings;
}

/** ADR-0023 (SR-D1): set only by `confirmPatientServiceRequest`, never from request data. */
export type AppointmentServiceRequestSource = {
  serviceRequestId: string;
};

async function createInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: AppointmentCreateRequest,
  now: Date,
  source: AppointmentServiceRequestSource | null = null,
): Promise<AppointmentMutationResult> {
  const access = await resolveAppointmentAccessContext(
    actor,
    input.patientHospitalRelationshipId,
    APPOINTMENT_CREATE_CAPABILITY,
    transaction,
    { locationType: input.locationType, responsibleUserId: input.responsibleUserId },
  );
  const normalizedFields = normalizeAppointmentFields(input);
  const isOsmCreator = !access.scopes.directHospital && access.scopes.exactOsmAssignment;
  const fields = isOsmCreator
    ? { ...normalizedFields, assignedOsmUserId: actor.userId }
    : normalizedFields;
  if (isOsmCreator && normalizedFields.assignedOsmUserId && normalizedFields.assignedOsmUserId !== actor.userId) {
    throw new ForbiddenError();
  }
  const sourceServiceRequestId = source?.serviceRequestId.toLowerCase() ?? null;
  const creationRequestHash = createAppointmentRequestHash(
    actor,
    access.patient.patientHospitalRelationshipId,
    fields,
    sourceServiceRequestId,
  );
  const legacyCreationRequestHash = fields.assignedOsmUserId === null && sourceServiceRequestId === null
    ? createLegacyAppointmentRequestHash(actor, access.patient.patientHospitalRelationshipId, fields)
    : undefined;

  const existing = await transaction.patientAppointment.findUnique({
    where: { submissionNonce: input.submissionNonce },
    select: appointmentRetrySelect,
  });

  if (existing) {
    if (
      !hasSameCreateRequestIdentity(
        existing,
        actor,
        access.patient.patientHospitalRelationshipId,
        creationRequestHash,
        legacyCreationRequestHash,
      )
    ) {
      throw new ConflictError("This Appointment submission token has already been used");
    }

    return toMutationResult(existing, access.target.hospitalId);
  }

  assertAppointmentTimeIsFuture(fields.scheduledAt, now);
  await assertResponsibleUserIsEligible(transaction, access.target.hospitalId, fields.responsibleUserId);
  await assertAssignedOsmIsEligible(transaction, {
    hospitalId: access.target.hospitalId,
    assignedOsmUserId: fields.assignedOsmUserId,
    responsibleUserId: fields.responsibleUserId,
  });
  const oneOffVisit = isOneOffVisitOsm({
    appointmentOsmUserId: fields.assignedOsmUserId,
    assignedOsmUserId: access.target.patientCurrentOsmUserId,
  });

  let sourceRequest: {
    id: string;
    status: PatientServiceRequestStatus;
    serviceCode: PatientServiceCode;
  } | null = null;
  if (sourceServiceRequestId) {
    if (!access.scopes.directHospital || !fields.assignedOsmUserId) throw new ForbiddenError();
    sourceRequest = await transaction.patientServiceRequest.findFirst({
      where: {
        id: sourceServiceRequestId,
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
        hospitalId: access.target.hospitalId,
      },
      select: { id: true, status: true, serviceCode: true },
    });
    // ADR-0023: a PENDING request is confirmed; a legacy APPROVED one can still be booked.
    if (
      !sourceRequest ||
      (sourceRequest.status !== PatientServiceRequestStatus.PENDING &&
        sourceRequest.status !== PatientServiceRequestStatus.APPROVED)
    ) {
      throw new ConflictError("The Patient service request is no longer awaiting confirmation");
    }
    if (fields.serviceCode !== sourceRequest.serviceCode) {
      throw new ValidationError("The appointment service must be the requested service");
    }
  }

  const confirmedWarnings = await assertAppointmentOverlapConfirmed(transaction, {
    hospitalId: access.target.hospitalId,
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    fields,
    confirmWarnings: input.confirmWarnings,
  });

  const appointment = await transaction.patientAppointment.create({
    data: {
      patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      // The patient's current อสม. assignment when the appointment is made (shown as "อสม. ที่ดูแลขณะสร้างนัด"),
      // whoever the assignee is.
      osmAssignmentIdAtCreation: access.target.assignedOsmAssignmentId,
      assignedOsmUserId: fields.assignedOsmUserId,
      sourceServiceRequestId,
      // ADR-0023 (SR-D4): the requested service for a request, optional for a hospital booking.
      serviceCode: fields.serviceCode,
      responsibleUserId: fields.responsibleUserId,
      createdByUserId: actor.userId,
      type: fields.type,
      scheduledAt: fields.scheduledAt,
      durationMinutes: fields.durationMinutes,
      locationType: fields.locationType,
      locationDetail: fields.locationDetail,
      note: fields.note,
      status: AppointmentStatus.SCHEDULED,
      submissionNonce: input.submissionNonce,
      creationRequestHash,
      createdAt: now,
      updatedAt: now,
    },
    select: appointmentMutationSelect,
  });

  await recordAuditEvent(
    {
      actorUserId: actor.userId,
      action: "appointment.created",
      resourceType: "PatientAppointment",
      resourceId: appointment.id,
      metadata: {
        appointmentId: appointment.id,
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
        hospitalId: access.target.hospitalId,
        toStatus: AppointmentStatus.SCHEDULED,
        ...confirmedWarningsMetadata(confirmedWarnings),
      },
    },
    transaction,
  );

  if (sourceRequest) {
    const confirming = sourceRequest.status === PatientServiceRequestStatus.PENDING;
    const started = await transaction.patientServiceRequest.updateMany({
      where: { id: sourceRequest.id, status: sourceRequest.status },
      data: {
        status: PatientServiceRequestStatus.STARTED,
        ...(confirming ? { reviewedByUserId: actor.userId, reviewedAt: now } : {}),
        startedByUserId: actor.userId,
        startedAt: now,
      },
    });
    if (started.count !== 1) throw new ConflictError("The Patient service request changed concurrently");
    await recordAuditEvent({
      actorUserId: actor.userId,
      action: "PATIENT_SERVICE_REQUEST_STARTED",
      resourceType: "PatientServiceRequest",
      resourceId: sourceRequest.id,
      metadata: {
        hospitalId: access.target.hospitalId,
        appointmentLinked: true,
        serviceCode: sourceRequest.serviceCode,
        fromStatus: sourceRequest.status,
        status: PatientServiceRequestStatus.STARTED,
        oneOffVisit,
      },
    }, transaction);
  }

  if (isOsmCreator) {
    await transaction.patientAppointmentAssigneeAcceptance.create({
      data: {
        appointmentId: appointment.id,
        sourceAppointmentUpdatedAt: appointment.updatedAt,
        acceptedByUserId: actor.userId,
        submissionNonce: randomUUID(),
        acceptedAt: now,
      },
    });
    await recordAuditEvent({
      actorUserId: actor.userId,
      action: "appointment.assignment_accepted",
      resourceType: "PatientAppointment",
      resourceId: appointment.id,
      metadata: {
        hospitalId: access.target.hospitalId,
        source: "OSM_CREATION",
      },
    }, transaction);
  }

  await createAppointmentLineNotificationIntent(transaction, {
    appointmentId: appointment.id,
    patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    sourceUpdatedAt: appointment.updatedAt,
    eventKind: AppointmentLineNotificationEventKind.CREATED,
    patientUserId: access.target.patientUserId,
  }, now, { includeOsm: !fields.assignedOsmUserId });

  if (fields.assignedOsmUserId) {
    await createAppointmentLineNotificationIntent(transaction, {
      appointmentId: appointment.id,
      patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      sourceUpdatedAt: appointment.updatedAt,
      eventKind: AppointmentLineNotificationEventKind.OSM_APPOINTMENT_ASSIGNED,
      patientUserId: access.target.patientUserId,
    }, now, { onlyOsmUserId: fields.assignedOsmUserId, onlyOsmIsVisitOsm: sourceServiceRequestId !== null || oneOffVisit });
  }

  return toMutationResult(appointment, access.target.hospitalId);
}

/**
 * ADR-0023 (SR-D1): books the appointment of a service request inside the caller's confirm transaction, with
 * the same checks, nonce semantics, audit and notifications as any staff-booked appointment.
 */
export function createServiceRequestAppointmentInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: AppointmentCreateRequest,
  now: Date,
  source: AppointmentServiceRequestSource,
): Promise<AppointmentMutationResult> {
  return createInTransaction(transaction, actor, input, now, source);
}

export async function createAppointment(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: AppointmentServiceDependencies = {},
): Promise<AppointmentMutationResult> {
  const parsed = appointmentCreateRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Appointment submission data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => createInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

async function supersedePendingCancellationRequest(
  transaction: Prisma.TransactionClient,
  appointmentId: string,
  actorUserId: string,
  now: Date,
  exceptRequestId?: string,
): Promise<void> {
  const superseded = await transaction.patientAppointmentCancellationRequest.updateMany({
    where: {
      appointmentId,
      status: AppointmentCancellationRequestStatus.PENDING,
      ...(exceptRequestId ? { id: { not: exceptRequestId } } : {}),
    },
    data: {
      status: AppointmentCancellationRequestStatus.SUPERSEDED,
      resolvedByUserId: actorUserId,
      resolvedAt: now,
    },
  });

  if (superseded.count > 0) {
    await recordAuditEvent(
      {
        actorUserId,
        action: "appointment.cancellation_request.superseded",
        resourceType: "PatientAppointment",
        resourceId: appointmentId,
        metadata: { appointmentId, count: superseded.count },
      },
      transaction,
    );
  }
}

function nextUpdatedAt(current: Date, now: Date): Date {
  return new Date(Math.max(current.getTime() + 1, now.getTime()));
}

async function rescheduleInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: AppointmentRescheduleRequest,
  now: Date,
): Promise<AppointmentMutationResult> {
  const access = await resolveAppointmentAccessContext(
    actor,
    input.patientHospitalRelationshipId,
    APPOINTMENT_READ_CAPABILITY,
    transaction,
  );
  let fields = normalizeAppointmentFields(input);
  const expectedUpdatedAt = toDate(input.expectedUpdatedAt, "Appointment version");

  const current = await transaction.patientAppointment.findFirst({
    where: {
      id: input.appointmentId,
      patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    },
    select: appointmentCurrentSelect,
  });

  if (!current) {
    throw new NotFoundError();
  }
  if (input.assignedOsmUserId === undefined) {
    fields = { ...fields, assignedOsmUserId: current.assignedOsmUserId };
  }
  // ADR-0023 (SR-D4): the service is fixed at booking and keeps setting the type.
  fields = { ...fields, serviceCode: current.serviceCode };
  if (current.serviceCode && fields.type !== SERVICE_APPOINTMENT_TYPE[current.serviceCode]) {
    throw new ValidationError("The appointment type must follow its service");
  }

  assertAppointmentPolicy({ actor: access.authoritativeActor, capability: APPOINTMENT_HOME_VISIT_MANAGE_CAPABILITY,
    target: { ...access.target, ...current, appointmentAssignedOsmUserId: current.assignedOsmUserId, operation: "EDIT" } });
  if (!access.scopes.directHospital) {
    assertAppointmentPolicy({ actor: access.authoritativeActor, capability: APPOINTMENT_HOME_VISIT_MANAGE_CAPABILITY,
      target: { ...access.target, ...current, appointmentAssignedOsmUserId: current.assignedOsmUserId, locationType: fields.locationType, responsibleUserId: fields.responsibleUserId, operation: "EDIT" } });
  }
  if (input.rescheduleRequestId && !access.scopes.directHospital) throw new ForbiddenError();
  // AP-3: an อสม. editing their own home visit keeps it or leaves it unassigned; only staff choose another อสม.
  if (!access.scopes.directHospital && fields.assignedOsmUserId !== null && fields.assignedOsmUserId !== actor.userId) {
    throw new ForbiddenError();
  }
  if (current.status !== AppointmentStatus.SCHEDULED) {
    throw new ConflictError("Only a scheduled Appointment can be rescheduled");
  }

  if (current.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
    throw new ConflictError("This Appointment changed before it was rescheduled");
  }

  // An overdue Appointment keeps its time while its note, place or assignee is edited.
  if (fields.scheduledAt.getTime() !== current.scheduledAt.getTime()) {
    assertAppointmentTimeIsFuture(fields.scheduledAt, now);
  }

  await assertResponsibleUserIsEligible(
    transaction,
    access.target.hospitalId,
    fields.responsibleUserId,
    current.responsibleUserId,
  );
  await assertAssignedOsmIsEligible(transaction, {
    hospitalId: access.target.hospitalId,
    assignedOsmUserId: fields.assignedOsmUserId,
    responsibleUserId: fields.responsibleUserId,
  });

  // A note, a place or a type never warns; neither does an unset duration that the form sends as the default one.
  const bookingChanged =
    fields.scheduledAt.getTime() !== current.scheduledAt.getTime() ||
    effectiveDurationMinutes(fields.durationMinutes) !== effectiveDurationMinutes(current.durationMinutes) ||
    fields.assignedOsmUserId !== current.assignedOsmUserId ||
    fields.responsibleUserId !== current.responsibleUserId;
  const confirmedWarnings = bookingChanged
    ? await assertAppointmentOverlapConfirmed(transaction, {
        hospitalId: access.target.hospitalId,
        patientHospitalRelationshipId: current.patientHospitalRelationshipId,
        fields,
        confirmWarnings: input.confirmWarnings,
        exceptAppointmentId: current.id,
      })
    : [];

  const updatedAt = nextUpdatedAt(current.updatedAt, now);
  const updated = await transaction.patientAppointment.updateMany({
    where: {
      id: current.id,
      patientHospitalRelationshipId: current.patientHospitalRelationshipId,
      status: AppointmentStatus.SCHEDULED,
      updatedAt: current.updatedAt,
    },
    data: {
      type: fields.type,
      scheduledAt: fields.scheduledAt,
      responsibleUserId: fields.responsibleUserId,
      assignedOsmUserId: fields.assignedOsmUserId,
      durationMinutes: fields.durationMinutes,
      locationType: fields.locationType,
      locationDetail: fields.locationDetail,
      note: fields.note,
      updatedAt,
    },
  });

  if (updated.count !== 1) {
    throw new ConflictError("This Appointment changed before it was rescheduled");
  }

  await resolvePendingRescheduleRequests(transaction, current.id, actor.userId, current.updatedAt, now, input.rescheduleRequestId, fields.scheduledAt.getTime() !== current.scheduledAt.getTime());
  await supersedePendingCancellationRequest(transaction, current.id, actor.userId, now);

  const result = await transaction.patientAppointment.findFirst({
    where: { id: current.id, patientHospitalRelationshipId: current.patientHospitalRelationshipId },
    select: appointmentMutationSelect,
  });

  if (!result) {
    throw new InfrastructureError("The rescheduled Appointment could not be read");
  }

  await recordAuditEvent(
    {
      actorUserId: actor.userId,
      action: "appointment.rescheduled",
      resourceType: "PatientAppointment",
      resourceId: result.id,
      metadata: {
        appointmentId: result.id,
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
        hospitalId: access.target.hospitalId,
        fromStatus: AppointmentStatus.SCHEDULED,
        toStatus: AppointmentStatus.SCHEDULED,
        ...confirmedWarningsMetadata(confirmedWarnings),
      },
    },
    transaction,
  );

  if (current.scheduledAt.getTime() !== fields.scheduledAt.getTime()) {
    await createAppointmentLineNotificationIntent(transaction, {
      appointmentId: result.id,
      patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      sourceUpdatedAt: result.updatedAt,
      eventKind: AppointmentLineNotificationEventKind.RESCHEDULED,
      patientUserId: access.target.patientUserId,
    }, now, {
      // A new assignee hears the new time from OSM_APPOINTMENT_ASSIGNED below, so only a kept one is passed.
      appointmentOsm: current.assignedOsmUserId !== null && current.assignedOsmUserId === fields.assignedOsmUserId
        ? { userId: current.assignedOsmUserId, hospitalId: access.target.hospitalId }
        : null,
    });
  }

  // ADR-0023 (H-06): a former visiting อสม. would go for nothing. The patient's own อสม. keeps seeing the appointment.
  if (
    current.assignedOsmUserId !== null &&
    current.assignedOsmUserId !== fields.assignedOsmUserId &&
    current.assignedOsmUserId !== access.target.patientCurrentOsmUserId &&
    current.scheduledAt.getTime() > now.getTime()
  ) {
    await createOsmAppointmentUnassignedLineNotificationIntent(transaction, {
      appointmentId: result.id,
      patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      formerOsmUserId: current.assignedOsmUserId,
      previousScheduledAt: current.scheduledAt,
      sourceUpdatedAt: result.updatedAt,
    }, now);
  }

  if (current.assignedOsmUserId !== fields.assignedOsmUserId && fields.assignedOsmUserId) {
    await createAppointmentLineNotificationIntent(transaction, {
      appointmentId: result.id,
      patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      sourceUpdatedAt: result.updatedAt,
      eventKind: AppointmentLineNotificationEventKind.OSM_APPOINTMENT_ASSIGNED,
      patientUserId: access.target.patientUserId,
    }, now, {
      onlyOsmUserId: fields.assignedOsmUserId,
      onlyOsmIsVisitOsm: current.sourceServiceRequestId !== null || isOneOffVisitOsm({
        appointmentOsmUserId: fields.assignedOsmUserId,
        assignedOsmUserId: access.target.patientCurrentOsmUserId,
      }),
    });
  }

  if (
    access.authoritativeActor.roles.includes(Role.OSM) &&
    fields.locationType === "HOME_VISIT" &&
    fields.assignedOsmUserId === actor.userId
  ) {
    await transaction.patientAppointmentAssigneeAcceptance.create({
      data: {
        appointmentId: result.id,
        sourceAppointmentUpdatedAt: result.updatedAt,
        acceptedByUserId: actor.userId,
        submissionNonce: randomUUID(),
        acceptedAt: now,
      },
    });
    await recordAuditEvent({
      actorUserId: actor.userId,
      action: "appointment.assignment_accepted",
      resourceType: "PatientAppointment",
      resourceId: result.id,
      metadata: {
        hospitalId: access.target.hospitalId,
        source: "OSM_SELF_EDIT",
        sourceAppointmentUpdatedAt: result.updatedAt.toISOString(),
      },
    }, transaction);
  }

  return toMutationResult(result, access.target.hospitalId);
}

export async function rescheduleAppointment(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: AppointmentServiceDependencies = {},
): Promise<AppointmentMutationResult> {
  const parsed = appointmentRescheduleRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Appointment reschedule data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) => rescheduleInTransaction(transaction, actor, parsed.data, getNow(dependencies)),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

type TerminalTransition = {
  status: AppointmentStatus;
  action: "appointment.cancelled" | "appointment.completed" | "appointment.no_show";
};

async function terminalTransitionInTransaction(
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
  input: AppointmentTransitionRequest,
  transition: TerminalTransition,
  now: Date,
  exceptCancellationRequestId?: string,
): Promise<AppointmentMutationResult> {
  const access = await resolveAppointmentAccessContext(
    actor,
    input.patientHospitalRelationshipId,
    APPOINTMENT_READ_CAPABILITY,
    transaction,
  );
  const expectedUpdatedAt = toDate(input.expectedUpdatedAt, "Appointment version");
  const current = await transaction.patientAppointment.findFirst({
    where: {
      id: input.appointmentId,
      patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
    },
    select: appointmentCurrentSelect,
  });

  if (!current) {
    throw new NotFoundError();
  }

  assertAppointmentPolicy({ actor: access.authoritativeActor, capability: APPOINTMENT_HOME_VISIT_MANAGE_CAPABILITY,
    target: { ...access.target, ...current, appointmentAssignedOsmUserId: current.assignedOsmUserId, operation: transition.status === AppointmentStatus.CANCELLED ? "CANCEL" : transition.status === AppointmentStatus.COMPLETED ? "COMPLETE" : "NO_SHOW" } });
  if (current.status === transition.status) {
    return toMutationResult(current, access.target.hospitalId);
  }

  if (current.status !== AppointmentStatus.SCHEDULED) {
    throw new ConflictError("This Appointment is already in a terminal state");
  }

  if (current.updatedAt.getTime() !== expectedUpdatedAt.getTime()) {
    throw new ConflictError("This Appointment changed before the status update");
  }

  if (transition.status === AppointmentStatus.NO_SHOW && current.scheduledAt.getTime() > now.getTime()) {
    throw new ConflictError("An Appointment cannot be marked no-show before its scheduled time");
  }

  const updatedAt = nextUpdatedAt(current.updatedAt, now);
  const updated = await transaction.patientAppointment.updateMany({
    where: {
      id: current.id,
      patientHospitalRelationshipId: current.patientHospitalRelationshipId,
      status: AppointmentStatus.SCHEDULED,
      updatedAt: current.updatedAt,
    },
    data: {
      status: transition.status,
      updatedAt,
    },
  });

  if (updated.count !== 1) {
    throw new ConflictError("This Appointment changed before the status update");
  }

  await resolvePendingRescheduleRequests(transaction, current.id, actor.userId, current.updatedAt, now);
  await supersedePendingCancellationRequest(
    transaction,
    current.id,
    actor.userId,
    now,
    exceptCancellationRequestId,
  );

  const result = await transaction.patientAppointment.findFirst({
    where: { id: current.id, patientHospitalRelationshipId: current.patientHospitalRelationshipId },
    select: appointmentMutationSelect,
  });

  if (!result) {
    throw new InfrastructureError("The Appointment status update could not be read");
  }

  await recordAuditEvent(
    {
      actorUserId: actor.userId,
      action: transition.action,
      resourceType: "PatientAppointment",
      resourceId: result.id,
      metadata: {
        appointmentId: result.id,
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
        hospitalId: access.target.hospitalId,
        fromStatus: AppointmentStatus.SCHEDULED,
        toStatus: transition.status,
      },
    },
    transaction,
  );

  if (transition.status === AppointmentStatus.CANCELLED) {
    await createAppointmentLineNotificationIntent(transaction, {
      appointmentId: result.id,
      patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
      sourceUpdatedAt: result.updatedAt,
      eventKind: AppointmentLineNotificationEventKind.CANCELLED,
      patientUserId: access.target.patientUserId,
    }, now, {
      appointmentOsm: current.assignedOsmUserId !== null
        ? { userId: current.assignedOsmUserId, hospitalId: access.target.hospitalId }
        : null,
    });
  }

  return toMutationResult(result, access.target.hospitalId);
}

async function transitionAppointment(
  actor: ActorContext | null | undefined,
  input: unknown,
  transition: TerminalTransition,
  dependencies: AppointmentServiceDependencies,
): Promise<AppointmentMutationResult> {
  const parsed = appointmentTransitionRequestSchema.safeParse(input);

  if (!parsed.success) {
    throw new ValidationError("Appointment status update data is invalid");
  }

  if (!actor) {
    throw new ForbiddenError();
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      (transaction) =>
        terminalTransitionInTransaction(
          transaction,
          actor,
          parsed.data,
          transition,
          getNow(dependencies),
        ),
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function cancelAppointment(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: AppointmentServiceDependencies = {},
): Promise<AppointmentMutationResult> {
  return transitionAppointment(
    actor,
    input,
    { status: AppointmentStatus.CANCELLED, action: "appointment.cancelled" },
    dependencies,
  );
}

export async function completeAppointment(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: AppointmentServiceDependencies = {},
): Promise<AppointmentMutationResult> {
  return transitionAppointment(
    actor,
    input,
    { status: AppointmentStatus.COMPLETED, action: "appointment.completed" },
    dependencies,
  );
}

export async function markAppointmentNoShow(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: AppointmentServiceDependencies = {},
): Promise<AppointmentMutationResult> {
  return transitionAppointment(
    actor,
    input,
    { status: AppointmentStatus.NO_SHOW, action: "appointment.no_show" },
    dependencies,
  );
}

type AppointmentInteractionDependencies = AppointmentServiceDependencies;

/**
 * Server-only additional restriction for the two Patient SELF interactions
 * (17J.3B section 12.4). Trusted orchestration supplies it, never request
 * data or a client-selected mode. It runs first in every Serializable attempt,
 * on that attempt's transaction, before access resolution, resource reads,
 * idempotent returns and writes; a throw aborts the attempt. It never widens
 * the existing Appointment authority.
 */
export type AppointmentInteractionPrecondition = (
  transaction: Prisma.TransactionClient,
  actor: ActorContext,
) => Promise<void>;

export type PatientSelfAppointmentInteractionDependencies = AppointmentInteractionDependencies & {
  beforeInteractionInTransaction?: AppointmentInteractionPrecondition;
};

function requireInteractionSource(
  scopes: { patientSelf: boolean; exactOsmAssignment: boolean; visitOsm: boolean },
  source: AppointmentInteractionSource,
): void {
  if (
    (source === AppointmentInteractionSource.PATIENT_SELF && scopes.patientSelf) ||
    (source === AppointmentInteractionSource.OSM_PROXY && (scopes.exactOsmAssignment || scopes.visitOsm))
  ) {
    return;
  }

  throw new ForbiddenError();
}

async function acknowledgeAppointment(
  actor: ActorContext | null | undefined,
  input: unknown,
  source: AppointmentInteractionSource,
  dependencies: AppointmentInteractionDependencies,
  precondition?: AppointmentInteractionPrecondition,
): Promise<AppointmentAcknowledgementResult> {
  const parsed = appointmentAcknowledgementRequestSchema.safeParse(input);

  if (!parsed.success || !actor) {
    throw parsed.success ? new ForbiddenError() : new ValidationError("Appointment acknowledgement data is invalid");
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      async (transaction) => {
        await precondition?.(transaction, actor);
        const access = await resolveAppointmentAccessContext(
          actor,
          parsed.data.patientHospitalRelationshipId,
          APPOINTMENT_ACKNOWLEDGE_CAPABILITY,
          transaction,
          undefined,
          { appointmentId: parsed.data.appointmentId, now: getNow(dependencies) },
        );
        requireInteractionSource(access.scopes, source);

        const appointment = await transaction.patientAppointment.findFirst({
          where: {
            id: parsed.data.appointmentId,
            patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
          },
          select: { id: true, status: true, updatedAt: true },
        });

        if (!appointment) {
          throw new NotFoundError();
        }

        const expectedUpdatedAt = toDate(parsed.data.expectedUpdatedAt, "Appointment version");

        if (
          appointment.status !== AppointmentStatus.SCHEDULED ||
          appointment.updatedAt.getTime() !== expectedUpdatedAt.getTime()
        ) {
          throw new ConflictError("This Appointment changed before it was acknowledged");
        }

        const existing = await transaction.patientAppointmentAcknowledgement.findUnique({
          where: {
            appointmentId_sourceAppointmentUpdatedAt: {
              appointmentId: appointment.id,
              sourceAppointmentUpdatedAt: appointment.updatedAt,
            },
          },
        });

        if (existing) {
          return {
            appointmentId: appointment.id,
            patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
            source: existing.source,
            sourceAppointmentUpdatedAt: existing.sourceAppointmentUpdatedAt,
            acknowledgedAt: existing.acknowledgedAt,
          };
        }

        const now = getNow(dependencies);
        const acknowledgement = await transaction.patientAppointmentAcknowledgement.create({
          data: {
            appointmentId: appointment.id,
            sourceAppointmentUpdatedAt: appointment.updatedAt,
            recordedByUserId: actor.userId,
            source,
            acknowledgedAt: now,
          },
        });

        await recordAuditEvent(
          {
            actorUserId: actor.userId,
            action: "appointment.acknowledged",
            resourceType: "PatientAppointment",
            resourceId: appointment.id,
            metadata: {
              appointmentId: appointment.id,
              patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
              hospitalId: access.target.hospitalId,
              source,
              sourceAppointmentUpdatedAt: appointment.updatedAt.toISOString(),
            },
          },
          transaction,
        );

        return {
          appointmentId: appointment.id,
          patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
          source: acknowledgement.source,
          sourceAppointmentUpdatedAt: acknowledgement.sourceAppointmentUpdatedAt,
          acknowledgedAt: acknowledgement.acknowledgedAt,
        };
      },
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export function acknowledgeOwnPatientAppointment(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientSelfAppointmentInteractionDependencies = {},
): Promise<AppointmentAcknowledgementResult> {
  const { beforeInteractionInTransaction, ...serviceDependencies } = dependencies;
  return acknowledgeAppointment(actor, input, AppointmentInteractionSource.PATIENT_SELF, serviceDependencies, beforeInteractionInTransaction);
}

export function acknowledgeAppointmentOnBehalfOfPatient(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: AppointmentInteractionDependencies = {},
): Promise<AppointmentAcknowledgementResult> {
  return acknowledgeAppointment(actor, input, AppointmentInteractionSource.OSM_PROXY, dependencies);
}

export type AppointmentAssignmentAcceptanceResult = {
  appointmentId: string;
  patientHospitalRelationshipId: string;
  acceptedAt: Date;
};

export async function acceptAppointmentAssignment(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: AppointmentServiceDependencies = {},
): Promise<AppointmentAssignmentAcceptanceResult> {
  const parsed = appointmentAssignmentAcceptanceRequestSchema.safeParse(input);
  if (!parsed.success) throw new ValidationError("Appointment assignment acceptance data is invalid");
  if (!actor) throw new ForbiddenError();

  try {
    return await runSerializable(getDatabase(dependencies), async (transaction) => {
      const access = await resolveAppointmentAccessContext(
        actor,
        parsed.data.patientHospitalRelationshipId,
        APPOINTMENT_ACCEPT_ASSIGNMENT_CAPABILITY,
        transaction,
        undefined,
        { appointmentId: parsed.data.appointmentId, now: getNow(dependencies) },
      );
      const appointment = await transaction.patientAppointment.findFirst({
        where: {
          id: parsed.data.appointmentId,
          patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
        },
        select: {
          id: true,
          status: true,
          scheduledAt: true,
          updatedAt: true,
          assignedOsmUserId: true,
        },
      });
      if (!appointment) throw new NotFoundError();
      const isCurrentAssignee = access.target.patientCurrentOsmUserId === actor.userId &&
        access.target.assignedOsmAssignmentId !== null;
      if (appointment.assignedOsmUserId !== actor.userId || (!isCurrentAssignee && !access.scopes.visitOsm)) {
        throw new ForbiddenError();
      }

      const expectedUpdatedAt = toDate(parsed.data.sourceAppointmentUpdatedAt, "Appointment version");
      const now = getNow(dependencies);
      if (
        appointment.status !== AppointmentStatus.SCHEDULED ||
        appointment.scheduledAt.getTime() <= now.getTime() ||
        appointment.updatedAt.getTime() !== expectedUpdatedAt.getTime()
      ) {
        throw new ConflictError("This Appointment is no longer awaiting acceptance");
      }

      const pendingReschedule = await transaction.patientAppointmentRescheduleRequest.findFirst({
        where: {
          appointmentId: appointment.id,
          sourceAppointmentUpdatedAt: appointment.updatedAt,
          status: AppointmentCancellationRequestStatus.PENDING,
        },
        select: { id: true },
      });
      if (pendingReschedule) throw new ConflictError("A reschedule request is waiting for review");

      const replay = await transaction.patientAppointmentAssigneeAcceptance.findUnique({
        where: { submissionNonce: parsed.data.submissionNonce },
      });
      if (replay) {
        if (
          replay.appointmentId !== appointment.id ||
          replay.acceptedByUserId !== actor.userId ||
          replay.sourceAppointmentUpdatedAt.getTime() !== expectedUpdatedAt.getTime()
        ) {
          throw new ConflictError("This Appointment acceptance token has already been used");
        }
        return {
          appointmentId: appointment.id,
          patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
          acceptedAt: replay.acceptedAt,
        };
      }

      const priorAcceptance = await transaction.patientAppointmentAssigneeAcceptance.findUnique({
        where: {
          appointmentId_sourceAppointmentUpdatedAt: {
            appointmentId: appointment.id,
            sourceAppointmentUpdatedAt: appointment.updatedAt,
          },
        },
        select: { id: true },
      });
      if (priorAcceptance) throw new ConflictError("This Appointment has already been accepted");

      const acceptance = await transaction.patientAppointmentAssigneeAcceptance.create({
        data: {
          appointmentId: appointment.id,
          sourceAppointmentUpdatedAt: appointment.updatedAt,
          acceptedByUserId: actor.userId,
          submissionNonce: parsed.data.submissionNonce,
          acceptedAt: now,
        },
      });
      await recordAuditEvent({
        actorUserId: actor.userId,
        action: "appointment.assignment_accepted",
        resourceType: "PatientAppointment",
        resourceId: appointment.id,
        metadata: {
          hospitalId: access.target.hospitalId,
          sourceAppointmentUpdatedAt: appointment.updatedAt.toISOString(),
        },
      }, transaction);

      return {
        appointmentId: appointment.id,
        patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
        acceptedAt: acceptance.acceptedAt,
      };
    }, dependencies.transactionRetries);
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

async function requestAppointmentCancellation(
  actor: ActorContext | null | undefined,
  input: unknown,
  source: AppointmentInteractionSource,
  dependencies: AppointmentInteractionDependencies,
  precondition?: AppointmentInteractionPrecondition,
): Promise<AppointmentCancellationRequestResult> {
  const parsed = appointmentCancellationRequestSchema.safeParse(input);

  if (!parsed.success || !actor) {
    throw parsed.success ? new ForbiddenError() : new ValidationError("Appointment cancellation request data is invalid");
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      async (transaction) => {
        await precondition?.(transaction, actor);
        const access = await resolveAppointmentAccessContext(
          actor,
          parsed.data.patientHospitalRelationshipId,
          APPOINTMENT_REQUEST_CANCEL_CAPABILITY,
          transaction,
        );
        requireInteractionSource(access.scopes, source);

        const appointment = await transaction.patientAppointment.findFirst({
          where: {
            id: parsed.data.appointmentId,
            patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
          },
          select: { id: true, status: true, updatedAt: true },
        });

        if (!appointment) {
          throw new NotFoundError();
        }

        const existingForNonce = await transaction.patientAppointmentCancellationRequest.findUnique({
          where: { submissionNonce: parsed.data.submissionNonce },
        });

        if (existingForNonce) {
          if (
            existingForNonce.appointmentId !== appointment.id ||
            existingForNonce.submittedByUserId !== actor.userId ||
            existingForNonce.source !== source ||
            existingForNonce.sourceAppointmentUpdatedAt.getTime() !==
              new Date(parsed.data.expectedUpdatedAt).getTime()
          ) {
            throw new ConflictError("This cancellation request token has already been used");
          }

          return {
            requestId: existingForNonce.id,
            appointmentId: appointment.id,
            patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
            source: existingForNonce.source,
            status: existingForNonce.status,
            sourceAppointmentUpdatedAt: existingForNonce.sourceAppointmentUpdatedAt,
            submittedAt: existingForNonce.submittedAt,
          };
        }

        const expectedUpdatedAt = toDate(parsed.data.expectedUpdatedAt, "Appointment version");

        if (
          appointment.status !== AppointmentStatus.SCHEDULED ||
          appointment.updatedAt.getTime() !== expectedUpdatedAt.getTime()
        ) {
          throw new ConflictError("This Appointment changed before the cancellation request was submitted");
        }

        const pending = await transaction.patientAppointmentCancellationRequest.findFirst({
          where: { appointmentId: appointment.id, status: AppointmentCancellationRequestStatus.PENDING },
          orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
        });

        if (pending) {
          if (pending.sourceAppointmentUpdatedAt.getTime() === appointment.updatedAt.getTime()) {
            return {
              requestId: pending.id,
              appointmentId: appointment.id,
              patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
              source: pending.source,
              status: pending.status,
              sourceAppointmentUpdatedAt: pending.sourceAppointmentUpdatedAt,
              submittedAt: pending.submittedAt,
            };
          }

          const now = getNow(dependencies);
          await transaction.patientAppointmentCancellationRequest.updateMany({
            where: { id: pending.id, status: AppointmentCancellationRequestStatus.PENDING },
            data: {
              status: AppointmentCancellationRequestStatus.SUPERSEDED,
              resolvedByUserId: actor.userId,
              resolvedAt: now,
            },
          });
          await recordAuditEvent(
            {
              actorUserId: actor.userId,
              action: "appointment.cancellation_request.superseded",
              resourceType: "PatientAppointmentCancellationRequest",
              resourceId: pending.id,
              metadata: { appointmentId: appointment.id, requestId: pending.id },
            },
            transaction,
          );
        }

        const now = getNow(dependencies);
        const request = await transaction.patientAppointmentCancellationRequest.create({
          data: {
            appointmentId: appointment.id,
            sourceAppointmentUpdatedAt: appointment.updatedAt,
            submittedByUserId: actor.userId,
            source,
            submissionNonce: parsed.data.submissionNonce,
            status: AppointmentCancellationRequestStatus.PENDING,
            submittedAt: now,
          },
        });

        await recordAuditEvent(
          {
            actorUserId: actor.userId,
            action: "appointment.cancellation_requested",
            resourceType: "PatientAppointmentCancellationRequest",
            resourceId: request.id,
            metadata: {
              appointmentId: appointment.id,
              patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
              hospitalId: access.target.hospitalId,
              source,
              sourceAppointmentUpdatedAt: appointment.updatedAt.toISOString(),
            },
          },
          transaction,
        );

        return {
          requestId: request.id,
          appointmentId: appointment.id,
          patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
          source: request.source,
          status: request.status,
          sourceAppointmentUpdatedAt: request.sourceAppointmentUpdatedAt,
          submittedAt: request.submittedAt,
        };
      },
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export function requestOwnPatientAppointmentCancellation(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: PatientSelfAppointmentInteractionDependencies = {},
): Promise<AppointmentCancellationRequestResult> {
  const { beforeInteractionInTransaction, ...serviceDependencies } = dependencies;
  return requestAppointmentCancellation(
    actor, input, AppointmentInteractionSource.PATIENT_SELF, serviceDependencies, beforeInteractionInTransaction,
  );
}

export function requestAppointmentCancellationOnBehalfOfPatient(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: AppointmentInteractionDependencies = {},
): Promise<AppointmentCancellationRequestResult> {
  return requestAppointmentCancellation(actor, input, AppointmentInteractionSource.OSM_PROXY, dependencies);
}

export async function recordAppointmentCoordination(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: AppointmentInteractionDependencies = {},
): Promise<AppointmentCoordinationResult> {
  const parsed = appointmentCoordinationRequestSchema.safeParse(input);

  if (!parsed.success || !actor) {
    throw parsed.success ? new ForbiddenError() : new ValidationError("Appointment coordination data is invalid");
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      async (transaction) => {
        const access = await resolveAppointmentAccessContext(
          actor,
          parsed.data.patientHospitalRelationshipId,
          APPOINTMENT_RECORD_COORDINATION_CAPABILITY,
          transaction,
          undefined,
          { appointmentId: parsed.data.appointmentId, now: getNow(dependencies) },
        );
        const appointment = await transaction.patientAppointment.findFirst({
          where: {
            id: parsed.data.appointmentId,
            patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
          },
          select: { id: true },
        });

        if (!appointment) {
          throw new NotFoundError();
        }

        const existing = await transaction.patientAppointmentCoordinationEvent.findUnique({
          where: { submissionNonce: parsed.data.submissionNonce },
        });

        if (existing) {
          if (existing.appointmentId !== appointment.id || existing.recordedByUserId !== actor.userId) {
            throw new ConflictError("This coordination token has already been used");
          }

          return {
            eventId: existing.id,
            appointmentId: appointment.id,
            patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
            recordedAt: existing.recordedAt,
          };
        }

        const now = getNow(dependencies);
        const event = await transaction.patientAppointmentCoordinationEvent.create({
          data: {
            appointmentId: appointment.id,
            recordedByUserId: actor.userId,
            submissionNonce: parsed.data.submissionNonce,
            recordedAt: now,
          },
        });

        await recordAuditEvent(
          {
            actorUserId: actor.userId,
            action: "appointment.coordination_recorded",
            resourceType: "PatientAppointment",
            resourceId: appointment.id,
            metadata: {
              appointmentId: appointment.id,
              patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
              hospitalId: access.target.hospitalId,
            },
          },
          transaction,
        );

        return {
          eventId: event.id,
          appointmentId: appointment.id,
          patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
          recordedAt: event.recordedAt,
        };
      },
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export async function reviewAppointmentCancellationRequest(
  actor: ActorContext | null | undefined,
  input: unknown,
  dependencies: AppointmentInteractionDependencies = {},
): Promise<AppointmentCancellationReviewResult> {
  const parsed = appointmentCancellationReviewRequestSchema.safeParse(input);

  if (!parsed.success || !actor) {
    throw parsed.success ? new ForbiddenError() : new ValidationError("Appointment cancellation review data is invalid");
  }

  try {
    return await runSerializable(
      getDatabase(dependencies),
      async (transaction) => {
        const access = await resolveAppointmentAccessContext(
          actor,
          parsed.data.patientHospitalRelationshipId,
          APPOINTMENT_MANAGE_CAPABILITY,
          transaction,
        );
        const appointment = await transaction.patientAppointment.findFirst({
          where: {
            id: parsed.data.appointmentId,
            patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
          },
          select: { id: true, status: true, updatedAt: true },
        });
        const request = await transaction.patientAppointmentCancellationRequest.findFirst({
          where: {
            id: parsed.data.requestId,
            appointmentId: parsed.data.appointmentId,
          },
        });

        if (!appointment || !request) {
          throw new NotFoundError();
        }

        if (request.status !== AppointmentCancellationRequestStatus.PENDING) {
          const sameDecisionAlreadyApplied =
            (parsed.data.decision === "APPROVE" &&
              request.status === AppointmentCancellationRequestStatus.APPROVED) ||
            (parsed.data.decision === "REJECT" &&
              request.status === AppointmentCancellationRequestStatus.REJECTED);

          if (
            !sameDecisionAlreadyApplied &&
            request.status !== AppointmentCancellationRequestStatus.SUPERSEDED
          ) {
            throw new ConflictError("This cancellation request was already reviewed");
          }

          return {
            requestId: request.id,
            appointmentId: appointment.id,
            patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
            requestStatus: request.status,
            appointmentStatus: appointment.status,
            updatedAt: appointment.updatedAt,
            wasSuperseded: request.status === AppointmentCancellationRequestStatus.SUPERSEDED,
          };
        }

        const now = getNow(dependencies);
        const isStale =
          appointment.status !== AppointmentStatus.SCHEDULED ||
          appointment.updatedAt.getTime() !== request.sourceAppointmentUpdatedAt.getTime();

        if (isStale) {
          await transaction.patientAppointmentCancellationRequest.updateMany({
            where: { id: request.id, status: AppointmentCancellationRequestStatus.PENDING },
            data: {
              status: AppointmentCancellationRequestStatus.SUPERSEDED,
              resolvedByUserId: actor.userId,
              resolvedAt: now,
            },
          });
          await recordAuditEvent(
            {
              actorUserId: actor.userId,
              action: "appointment.cancellation_request.superseded",
              resourceType: "PatientAppointmentCancellationRequest",
              resourceId: request.id,
              metadata: { appointmentId: appointment.id, requestId: request.id },
            },
            transaction,
          );

          return {
            requestId: request.id,
            appointmentId: appointment.id,
            patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
            requestStatus: AppointmentCancellationRequestStatus.SUPERSEDED,
            appointmentStatus: appointment.status,
            updatedAt: appointment.updatedAt,
            wasSuperseded: true,
          };
        }

        if (parsed.data.decision === "REJECT") {
          const resolved = await transaction.patientAppointmentCancellationRequest.updateMany({
            where: { id: request.id, status: AppointmentCancellationRequestStatus.PENDING },
            data: {
              status: AppointmentCancellationRequestStatus.REJECTED,
              resolvedByUserId: actor.userId,
              resolvedAt: now,
            },
          });

          if (resolved.count !== 1) {
            throw new ConflictError("This cancellation request was already reviewed");
          }

          await recordAuditEvent(
            {
              actorUserId: actor.userId,
              action: "appointment.cancellation_request.rejected",
              resourceType: "PatientAppointmentCancellationRequest",
              resourceId: request.id,
              metadata: { appointmentId: appointment.id, requestId: request.id },
            },
            transaction,
          );

          return {
            requestId: request.id,
            appointmentId: appointment.id,
            patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
            requestStatus: AppointmentCancellationRequestStatus.REJECTED,
            appointmentStatus: appointment.status,
            updatedAt: appointment.updatedAt,
            wasSuperseded: false,
          };
        }

        const transitionResult = await terminalTransitionInTransaction(
          transaction,
          actor,
          {
            patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
            appointmentId: appointment.id,
            expectedUpdatedAt: request.sourceAppointmentUpdatedAt.toISOString(),
          },
          { status: AppointmentStatus.CANCELLED, action: "appointment.cancelled" },
          now,
          request.id,
        );
        const resolved = await transaction.patientAppointmentCancellationRequest.updateMany({
          where: { id: request.id, status: AppointmentCancellationRequestStatus.PENDING },
          data: {
            status: AppointmentCancellationRequestStatus.APPROVED,
            resolvedByUserId: actor.userId,
            resolvedAt: now,
          },
        });

        if (resolved.count !== 1) {
          throw new ConflictError("This cancellation request was already reviewed");
        }

        await recordAuditEvent(
          {
            actorUserId: actor.userId,
            action: "appointment.cancellation_request.approved",
            resourceType: "PatientAppointmentCancellationRequest",
            resourceId: request.id,
            metadata: { appointmentId: appointment.id, requestId: request.id },
          },
          transaction,
        );

        return {
          requestId: request.id,
          appointmentId: appointment.id,
          patientHospitalRelationshipId: access.patient.patientHospitalRelationshipId,
          requestStatus: AppointmentCancellationRequestStatus.APPROVED,
          appointmentStatus: transitionResult.status,
          updatedAt: transitionResult.updatedAt,
          wasSuperseded: false,
        };
      },
      dependencies.transactionRetries,
    );
  } catch (error: unknown) {
    throw normalizeDatabaseError(error);
  }
}

export const appointmentServiceInternals = {
  assertResponsibleUserIsEligible,
  createInTransaction,
  createAppointmentRequestHash,
  createLegacyAppointmentRequestHash,
  hasSameCreateRequestIdentity,
  nextUpdatedAt,
  normalizeAppointmentFields,
  normalizeDatabaseError,
  runSerializable,
  terminalTransitionInTransaction,
};

// WB-DF-06: approval is the successful hospital edit, never a separate schedule mutation.
async function resolvePendingRescheduleRequests(
  tx: Prisma.TransactionClient, appointmentId: string, actorUserId: string,
  sourceUpdatedAt: Date, now: Date, approvedRequestId?: string, scheduleChanged = false,
): Promise<void> {
  if (approvedRequestId) {
    const request = await tx.patientAppointmentRescheduleRequest.findFirst({ where: { id: approvedRequestId, appointmentId } });
    if (!request || request.status !== AppointmentCancellationRequestStatus.PENDING ||
      request.sourceAppointmentUpdatedAt.getTime() !== sourceUpdatedAt.getTime() || !scheduleChanged) {
      throw new ConflictError("Reschedule request changed or appointment time was not changed");
    }
    const resolved = await tx.patientAppointmentRescheduleRequest.updateMany({
      where: { id: request.id, status: AppointmentCancellationRequestStatus.PENDING },
      data: { status: AppointmentCancellationRequestStatus.APPROVED, resolvedByUserId: actorUserId, resolvedAt: now },
    });
    if (resolved.count !== 1) throw new ConflictError("Reschedule request changed");
    await recordAuditEvent({ actorUserId, action: "appointment.reschedule_request.approved", resourceType: "PatientAppointmentRescheduleRequest", resourceId: request.id,
      metadata: { appointmentId, sourceAppointmentUpdatedAt: sourceUpdatedAt.toISOString() } }, tx);
  }
  await supersedePendingRescheduleRequests(tx, { appointmentId, actorUserId, now });
}

/**
 * Closes every PENDING reschedule request of one Appointment as SUPERSEDED, because the Appointment
 * version it was bound to is gone. Writes one `appointment.reschedule_request.superseded` audit event
 * when at least one request was closed. Sends no LINE notification.
 */
export async function supersedePendingRescheduleRequests(
  tx: Prisma.TransactionClient,
  input: { appointmentId: string; actorUserId: string; now: Date; auditMetadata?: Record<string, string> },
): Promise<number> {
  const superseded = await tx.patientAppointmentRescheduleRequest.updateMany({
    where: { appointmentId: input.appointmentId, status: AppointmentCancellationRequestStatus.PENDING },
    data: { status: AppointmentCancellationRequestStatus.SUPERSEDED, resolvedByUserId: input.actorUserId, resolvedAt: input.now },
  });
  if (superseded.count) await recordAuditEvent({ actorUserId: input.actorUserId, action: "appointment.reschedule_request.superseded", resourceType: "PatientAppointment", resourceId: input.appointmentId,
    metadata: { appointmentId: input.appointmentId, count: superseded.count, ...input.auditMetadata } }, tx);
  return superseded.count;
}

export type AppointmentRescheduleSubmissionResult = { requestId: string; appointmentId: string; patientHospitalRelationshipId: string };

export async function submitAppointmentRescheduleRequest(
  actor: ActorContext | null | undefined, input: unknown, dependencies: AppointmentServiceDependencies = {},
): Promise<AppointmentRescheduleSubmissionResult> {
  const parsed = appointmentPatientRescheduleRequestSchema.safeParse(input);
  if (!actor) throw new ForbiddenError();
  if (!parsed.success) throw new ValidationError("Reschedule request data is invalid");
  const data = parsed.data;
  try {
    return await runSerializable(getDatabase(dependencies), async (tx) => {
      const access = await resolveAppointmentAccessContext(actor, data.patientHospitalRelationshipId, APPOINTMENT_REQUEST_RESCHEDULE_CAPABILITY, tx,
        undefined, { appointmentId: data.appointmentId, now: getNow(dependencies) });
      const source = access.scopes.patientSelf ? AppointmentInteractionSource.PATIENT_SELF : AppointmentInteractionSource.OSM_PROXY;
      const appointment = await tx.patientAppointment.findFirst({ where: { id: data.appointmentId, patientHospitalRelationshipId: data.patientHospitalRelationshipId }, select: { id: true, updatedAt: true, status: true, createdByUserId: true } });
      if (!appointment) throw new NotFoundError();
      const dates = data.preferredDatetimes.map((value) => new Date(value));
      const existing = await tx.patientAppointmentRescheduleRequest.findUnique({ where: { submissionNonce: data.submissionNonce } });
      if (existing) {
        if (existing.appointmentId !== appointment.id || existing.submittedByUserId !== actor.userId || existing.source !== source ||
          existing.sourceAppointmentUpdatedAt.getTime() !== new Date(data.expectedUpdatedAt).getTime() || existing.reason !== data.reason ||
          JSON.stringify(existing.preferredDatetimes.map((value) => value.toISOString())) !== JSON.stringify(dates.map((value) => value.toISOString()))) {
          throw new ConflictError("Reschedule submission token has already been used");
        }
        return { requestId: existing.id, appointmentId: appointment.id, patientHospitalRelationshipId: data.patientHospitalRelationshipId };
      }
      const now = getNow(dependencies);
      if (dates.some((date) => date.getTime() <= now.getTime() || date.getTime() > now.getTime() + 366 * 24 * 60 * 60 * 1000)) throw new ValidationError("Preferred dates must be future dates within 366 days");
      if (appointment.status !== AppointmentStatus.SCHEDULED || appointment.updatedAt.getTime() !== new Date(data.expectedUpdatedAt).getTime()) throw new ConflictError("Appointment changed");
      const pending = await tx.patientAppointmentRescheduleRequest.findFirst({ where: { appointmentId: appointment.id, status: AppointmentCancellationRequestStatus.PENDING } });
      if (pending) throw new ConflictError("An open reschedule request already exists");
      const request = await tx.patientAppointmentRescheduleRequest.create({ data: {
        appointmentId: appointment.id, sourceAppointmentUpdatedAt: appointment.updatedAt, submittedByUserId: actor.userId,
        source, submissionNonce: data.submissionNonce, preferredDatetimes: dates, reason: data.reason, submittedAt: now,
      } });
      await recordAuditEvent({ actorUserId: actor.userId, action: "appointment.reschedule_requested", resourceType: "PatientAppointmentRescheduleRequest", resourceId: request.id,
        metadata: { appointmentId: appointment.id, hospitalId: access.target.hospitalId, source } }, tx);
      if ((access.scopes.exactOsmAssignment || access.scopes.visitOsm) && !access.scopes.patientSelf && appointment.createdByUserId !== actor.userId) {
        await createOsmRescheduleRequestLineNotificationIntent(tx, {
          appointmentId: appointment.id,
          rescheduleRequestId: request.id,
          patientHospitalRelationshipId: data.patientHospitalRelationshipId,
          creatorUserId: appointment.createdByUserId,
          sourceUpdatedAt: appointment.updatedAt,
        }, now);
      }
      return { requestId: request.id, appointmentId: appointment.id, patientHospitalRelationshipId: data.patientHospitalRelationshipId };
    }, dependencies.transactionRetries);
  } catch (error: unknown) { throw normalizeDatabaseError(error); }
}

export async function rejectAppointmentRescheduleRequest(
  actor: ActorContext | null | undefined, input: unknown, dependencies: AppointmentServiceDependencies = {},
): Promise<AppointmentRescheduleSubmissionResult> {
  const parsed = appointmentRescheduleRejectionSchema.safeParse(input);
  if (!actor) throw new ForbiddenError();
  if (!parsed.success) throw new ValidationError("Rejection data is invalid");
  const data = parsed.data;
  try {
    return await runSerializable(getDatabase(dependencies), async (tx) => {
      await resolveAppointmentAccessContext(actor, data.patientHospitalRelationshipId, APPOINTMENT_MANAGE_CAPABILITY, tx);
      const appointment = await tx.patientAppointment.findFirst({ where: { id: data.appointmentId, patientHospitalRelationshipId: data.patientHospitalRelationshipId }, select: { updatedAt: true, status: true } });
      const request = await tx.patientAppointmentRescheduleRequest.findFirst({ where: { id: data.requestId, appointmentId: data.appointmentId } });
      if (!appointment || !request) throw new NotFoundError();
      if (request.status !== AppointmentCancellationRequestStatus.PENDING || appointment.status !== AppointmentStatus.SCHEDULED || request.sourceAppointmentUpdatedAt.getTime() !== appointment.updatedAt.getTime()) throw new ConflictError("Reschedule request changed");
      const result = await tx.patientAppointmentRescheduleRequest.updateMany({ where: { id: request.id, status: AppointmentCancellationRequestStatus.PENDING },
        data: { status: AppointmentCancellationRequestStatus.REJECTED, rejectionReason: data.rejectionReason, resolvedByUserId: actor.userId, resolvedAt: getNow(dependencies) } });
      if (result.count !== 1) throw new ConflictError("Reschedule request changed");
      await recordAuditEvent({ actorUserId: actor.userId, action: "appointment.reschedule_request.rejected", resourceType: "PatientAppointmentRescheduleRequest", resourceId: request.id,
        metadata: { appointmentId: data.appointmentId } }, tx);
      return { requestId: request.id, appointmentId: data.appointmentId, patientHospitalRelationshipId: data.patientHospitalRelationshipId };
    }, dependencies.transactionRetries);
  } catch (error: unknown) { throw normalizeDatabaseError(error); }
}
