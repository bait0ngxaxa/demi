import "server-only";

import { randomUUID } from "node:crypto";

import {
  AppointmentLineNotificationOutcome,
  AppointmentLineNotificationEventKind,
  AppointmentLineNotificationRecipientKind,
  AppointmentLineNotificationState,
  HospitalStatus,
  MembershipStatus,
  MembershipType,
  Prisma,
  Role,
  UserStatus,
  type AppointmentLineNotification,
  type PrismaClient,
} from "@prisma/client";

import { getPrisma } from "@/lib/db/prisma";
import { isLineFlexMessagesEnabled } from "@/lib/env/server";
import { LineMessagingClient, type LineFlexMessage, type LinePushResult } from "@/modules/line/adapters/line-messaging-client";
import { buildLineNotificationCard } from "@/modules/line/services/line-notification-card";
import {
  activePatientHospitalRelationshipWhere,
  isPatientHospitalRelationshipEnded,
} from "@/modules/patient-hospital-relationship/domain/patient-hospital-relationship-lifecycle";

import {
  APPOINTMENT_LINE_NOTIFICATION_BATCH_SIZE,
  APPOINTMENT_LINE_NOTIFICATION_LEASE_MS,
  APPOINTMENT_LINE_NOTIFICATION_MAX_ATTEMPTS,
  APPOINTMENT_LINE_NOTIFICATION_TERMINAL_RETENTION_MS,
  appointmentLineNotificationCopy,
  appointmentLineNotificationRetryDelayMs,
  appointmentPatientDisplayName,
  expectedAppointmentStatusForNotification,
  type AppointmentEventRecipientKind,
  type AppointmentLineNotificationContent,
  isFreshLineFriendObservation,
  isInsideLineRetryKeyWindow,
} from "../domain/appointment-line-notifications";
import {
  currentAssignedOsmRecipient,
  hasActiveCaregiverAppointmentGrant,
  isActiveHospitalOsm,
} from "./appointment-line-notification-recipient-service";

type DeliveryDatabase = PrismaClient;
type Claim = AppointmentLineNotification;
type SafeSuppressionOutcome =
  | "STALE_SOURCE"
  | "AUTHORITY_CHANGED"
  | "OPT_IN_REVOKED"
  | "LINE_INELIGIBLE"
  | "DELIVERY_WINDOW_EXPIRED";

// Notifications about one appointment are not delivered once it has started; a request- or assignment-bound
// notification (OSM_SERVICE_REQUESTED, OSM_PATIENT_ASSIGNED) is bounded by its own source instead, and
// OSM_APPOINTMENT_UNASSIGNED by the time its recipient knew.
const APPOINTMENT_BOUND_EVENT_KINDS: ReadonlySet<AppointmentLineNotificationEventKind> = new Set([
  AppointmentLineNotificationEventKind.CREATED,
  AppointmentLineNotificationEventKind.RESCHEDULED,
  AppointmentLineNotificationEventKind.CANCELLED,
  AppointmentLineNotificationEventKind.OSM_APPOINTMENT_ASSIGNED,
  AppointmentLineNotificationEventKind.OSM_RESCHEDULE_REQUESTED,
]);

type CurrentEligibility =
  | { eligible: true; lineUserId: string; content: AppointmentLineNotificationContent }
  | { eligible: false; outcome: SafeSuppressionOutcome };

export type AppointmentLineNotificationDrainResult = {
  claimed: number;
  providerAccepted: number;
  retryScheduled: number;
  suppressed: number;
  permanentFailure: number;
  unknownOutcome: number;
  /** Claims released because LINE rejected the Push for the monthly quota; the drain stops at the first. */
  quotaExhausted: number;
  remainingDue: number;
};

export type AppointmentLineNotificationDeliveryDependencies = {
  database?: DeliveryDatabase;
  now?: () => Date;
  push?: (lineUserId: string, text: string, retryKey: string) => Promise<LinePushResult>;
  /** ADR-0033: Flex Push; used instead of `push` while Flex cards are enabled. */
  pushFlex?: (lineUserId: string, message: LineFlexMessage, retryKey: string) => Promise<LinePushResult>;
  /** Overrides DEMI_LINE_FLEX_MESSAGES_ENABLED for one drain (tests). */
  flexMessages?: boolean;
  random?: () => number;
  batchSize?: number;
  shouldContinue?: () => boolean;
  logSummary?: (result: AppointmentLineNotificationDrainResult) => void;
};

function databaseOf(dependencies: AppointmentLineNotificationDeliveryDependencies): DeliveryDatabase {
  return dependencies.database ?? getPrisma();
}

function nowOf(dependencies: AppointmentLineNotificationDeliveryDependencies): Date {
  const now = new Date((dependencies.now?.() ?? new Date()).getTime());
  if (Number.isNaN(now.getTime())) throw new Error("Notification time could not be resolved");
  return now;
}

function pushWithLine(
  lineUserId: string,
  text: string,
  retryKey: string,
): Promise<LinePushResult> {
  return new LineMessagingClient().pushText(lineUserId, text, retryKey);
}

function pushFlexWithLine(
  lineUserId: string,
  message: LineFlexMessage,
  retryKey: string,
): Promise<LinePushResult> {
  return new LineMessagingClient().pushMessages(lineUserId, [message], retryKey);
}

/**
 * ADR-0033: renders the claimed row's current content at send time. Content
 * that would change the card makes the row stale first, so every attempt of
 * one row sends the same payload with its one retry key. A card that cannot be
 * built (no Workspace LIFF, invalid copy) is never sent and never degraded to
 * an ordinary web link: it is a permanent failure without a provider call.
 */
async function dispatchNotification(
  eligibility: Extract<CurrentEligibility, { eligible: true }>,
  retryKey: string,
  flexMessages: boolean,
  dependencies: AppointmentLineNotificationDeliveryDependencies,
): Promise<LinePushResult> {
  const copy = appointmentLineNotificationCopy(eligibility.content);
  if (!flexMessages) return (dependencies.push ?? pushWithLine)(eligibility.lineUserId, copy.text, retryKey);
  let message: LineFlexMessage;
  try {
    message = buildLineNotificationCard(copy.card);
  } catch (error: unknown) {
    console.error("appointment_line_notification_card_unavailable", { cause: error instanceof Error ? error.name : "unknown" });
    return { kind: "PERMANENT_FAILURE" };
  }
  return (dependencies.pushFlex ?? pushFlexWithLine)(eligibility.lineUserId, message, retryKey);
}

async function resolveLineEligibility(
  transaction: Prisma.TransactionClient,
  notification: Claim,
  recipientUserId: string,
  now: Date,
  content: AppointmentLineNotificationContent,
): Promise<CurrentEligibility> {
  const [bindings, preference] = await Promise.all([
    transaction.lineAccountBinding.findMany({
      where: { userId: recipientUserId, unlinkedAt: null },
      orderBy: { id: "asc" },
      take: 2,
      select: {
        id: true,
        lifecycleVersion: true,
        lineUserId: true,
        reachability: true,
        reachabilityObservedAt: true,
      },
    }),
    transaction.lineAppointmentNotificationPreference.findUnique({
      where: { userId: recipientUserId },
      select: {
        enabled: true,
        bindingId: true,
        bindingLifecycleVersion: true,
        preferenceVersion: true,
      },
    }),
  ]);

  if (
    bindings.length !== 1 ||
    bindings[0]?.id !== notification.bindingId ||
    bindings[0]?.lifecycleVersion !== notification.bindingLifecycleVersion ||
    !bindings[0]?.lineUserId
  ) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.LINE_INELIGIBLE };
  }
  if (
    !preference?.enabled ||
    preference.bindingId !== notification.bindingId ||
    preference.bindingLifecycleVersion !== notification.bindingLifecycleVersion ||
    preference.preferenceVersion !== notification.preferenceVersion
  ) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.OPT_IN_REVOKED };
  }
  if (!isFreshLineFriendObservation({
    reachability: bindings[0].reachability,
    observedAt: bindings[0].reachabilityObservedAt,
    now,
  })) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.LINE_INELIGIBLE };
  }
  return { eligible: true, lineUserId: bindings[0].lineUserId, content };
}

async function closeExhaustedLeases(database: DeliveryDatabase, now: Date): Promise<number> {
  const result = await database.appointmentLineNotification.updateMany({
    where: {
      state: AppointmentLineNotificationState.CLAIMED,
      attemptCount: { gte: APPOINTMENT_LINE_NOTIFICATION_MAX_ATTEMPTS },
      leaseExpiresAt: { lte: now },
    },
    data: {
      state: AppointmentLineNotificationState.OUTCOME_UNKNOWN,
      leaseToken: null,
      leaseExpiresAt: null,
      safeOutcome: AppointmentLineNotificationOutcome.PROCESS_OUTCOME_UNKNOWN,
      terminalAt: now,
      updatedAt: now,
    },
  });
  return result.count;
}

async function claimDueNotification(database: DeliveryDatabase, now: Date): Promise<Claim | null> {
  const leaseToken = randomUUID();
  const leaseExpiresAt = new Date(now.getTime() + APPOINTMENT_LINE_NOTIFICATION_LEASE_MS);
  const claimed = await database.$transaction(async (transaction) => transaction.$queryRaw<Claim[]>`
    WITH candidate AS (
      SELECT "id"
      FROM "AppointmentLineNotification"
      WHERE "attemptCount" < ${APPOINTMENT_LINE_NOTIFICATION_MAX_ATTEMPTS}
        AND (
          ("state" IN ('PENDING'::"AppointmentLineNotificationState", 'RETRY_SCHEDULED'::"AppointmentLineNotificationState")
            AND "dueAt" <= ${now})
          OR ("state" = 'CLAIMED'::"AppointmentLineNotificationState" AND "leaseExpiresAt" <= ${now})
        )
      ORDER BY "dueAt" ASC, "createdAt" ASC, "id" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT 1
    )
    UPDATE "AppointmentLineNotification" AS notification
    SET "state" = 'CLAIMED'::"AppointmentLineNotificationState",
        "leaseToken" = ${leaseToken}::uuid,
        "leaseExpiresAt" = ${leaseExpiresAt},
        "terminalAt" = NULL,
        "updatedAt" = ${now}
    FROM candidate
    WHERE notification."id" = candidate."id"
    RETURNING notification.*
  `, { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted });
  return claimed[0] ?? null;
}

async function currentEligibility(
  database: DeliveryDatabase,
  notification: Claim,
  now: Date,
): Promise<CurrentEligibility> {
  if (
    !notification.recipientUserId || !notification.bindingId ||
    notification.bindingLifecycleVersion === null || notification.preferenceVersion === null
  ) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
  }
  const recipientUserId = notification.recipientUserId;

  return database.$transaction(async (transaction) => {
    if (notification.eventKind === AppointmentLineNotificationEventKind.OSM_PATIENT_ASSIGNED) {
      return patientOsmAssignmentEligibility(transaction, notification, recipientUserId, now);
    }

    if (notification.eventKind === AppointmentLineNotificationEventKind.OSM_SERVICE_REQUESTED) {
      return patientServiceRequestEligibility(transaction, notification, recipientUserId, now);
    }

    if (notification.eventKind === AppointmentLineNotificationEventKind.OSM_APPOINTMENT_UNASSIGNED) {
      return osmAppointmentUnassignedEligibility(transaction, notification, recipientUserId, now);
    }

    if (!notification.appointmentId) {
      return { eligible: false, outcome: AppointmentLineNotificationOutcome.STALE_SOURCE };
    }
    const appointment = await transaction.patientAppointment.findUnique({
      where: { id: notification.appointmentId },
      select: {
        id: true,
        createdByUserId: true,
        assignedOsmUserId: true,
        sourceServiceRequestId: true,
        patientHospitalRelationshipId: true,
        updatedAt: true,
        status: true,
        type: true,
        scheduledAt: true,
        locationType: true,
        patientHospitalRelationship: {
          select: {
            id: true,
            endedAt: true,
            hospital: { select: { id: true, status: true, name: true } },
            patientProfile: {
              select: {
                person: {
                  select: {
                    givenName: true,
                    familyName: true,
                    user: {
                      select: {
                        id: true,
                        status: true,
                        roles: { select: { role: true } },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    });

    if (
      !appointment ||
      appointment.patientHospitalRelationshipId !== notification.patientHospitalRelationshipId ||
      appointment.patientHospitalRelationship.id !== notification.patientHospitalRelationshipId ||
      appointment.updatedAt.getTime() !== notification.sourceUpdatedAt.getTime() ||
      appointment.status !== expectedAppointmentStatusForNotification(notification.eventKind)
    ) {
      return { eligible: false, outcome: AppointmentLineNotificationOutcome.STALE_SOURCE };
    }
    // A row held back (exhausted LINE quota, scheduler outage) must not announce an appointment that has already
    // started; for RESCHEDULED this is the new time. Runs at both eligibility checks with the drain's clock.
    if (APPOINTMENT_BOUND_EVENT_KINDS.has(notification.eventKind) && appointment.scheduledAt.getTime() <= now.getTime()) {
      return { eligible: false, outcome: AppointmentLineNotificationOutcome.DELIVERY_WINDOW_EXPIRED };
    }

    const relationship = appointment.patientHospitalRelationship;
    const patientUser = relationship.patientProfile.person.user;
    // ADR-0033 D1: every recipient below already reads this appointment, including the Patient's name. The one
    // exception, a one-off visiting อสม. after a cancellation, gets a card without the name (VISIT_OSM copy).
    const facts = {
      appointmentType: appointment.type,
      scheduledAt: appointment.scheduledAt,
      locationType: appointment.locationType,
      hospitalName: relationship.hospital.name,
      patientDisplayName: appointmentPatientDisplayName(relationship.patientProfile.person),
    };
    if (relationship.hospital.status !== HospitalStatus.ACTIVE) {
      return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
    }
    // Phase F: nothing is sent for a relationship whose care has ended, except that the visit's own อสม. hears that it
    // is cancelled (ADR-0023). They no longer read the Patient, so the card has no name.
    if (isPatientHospitalRelationshipEnded(relationship)) {
      if (
        notification.eventKind !== AppointmentLineNotificationEventKind.CANCELLED ||
        notification.recipientKind !== AppointmentLineNotificationRecipientKind.OSM ||
        appointment.assignedOsmUserId !== recipientUserId ||
        !(await isActiveHospitalOsm(transaction, recipientUserId, relationship.hospital.id))
      ) {
        return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
      }
      return resolveLineEligibility(transaction, notification, recipientUserId, now, {
        eventKind: "CANCELLED", matchedRecipient: "VISIT_OSM", ...facts,
      });
    }

    if (notification.eventKind === AppointmentLineNotificationEventKind.OSM_APPOINTMENT_ASSIGNED) {
      // ADR-0023 (SR-D2) / ADR-0027: the appointment's อสม. is the patient's assigned อสม. or a one-off visiting
      // อสม.; either way they must still be the assignee and an ACTIVE อสม. of the Hospital.
      if (
        notification.recipientKind !== AppointmentLineNotificationRecipientKind.OSM ||
        appointment.assignedOsmUserId !== recipientUserId ||
        !(await isActiveHospitalOsm(transaction, recipientUserId, relationship.hospital.id))
      ) {
        return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
      }
      return resolveLineEligibility(transaction, notification, recipientUserId, now, { eventKind: "OSM_APPOINTMENT_ASSIGNED", ...facts });
    }

    if (notification.eventKind === AppointmentLineNotificationEventKind.OSM_RESCHEDULE_REQUESTED) {
      if (
        notification.recipientKind !== AppointmentLineNotificationRecipientKind.STAFF_CREATOR ||
        !notification.rescheduleRequestId ||
        appointment.createdByUserId !== recipientUserId
      ) {
        return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
      }
      const [request, creator] = await Promise.all([
        transaction.patientAppointmentRescheduleRequest.findFirst({
          where: {
            id: notification.rescheduleRequestId,
            appointmentId: appointment.id,
            sourceAppointmentUpdatedAt: appointment.updatedAt,
            status: "PENDING",
          },
          select: { id: true },
        }),
        transaction.user.findFirst({
          where: {
            id: recipientUserId,
            status: UserStatus.ACTIVE,
            roles: { some: { role: Role.HOSPITAL } },
            memberships: {
              some: {
                hospitalId: relationship.hospital.id,
                membershipType: { in: [MembershipType.OWNER, MembershipType.MEMBER] },
                status: MembershipStatus.ACTIVE,
                hospital: { status: HospitalStatus.ACTIVE },
              },
            },
          },
          select: { id: true },
        }),
      ]);
      if (!request || !creator) return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
      return resolveLineEligibility(transaction, notification, recipientUserId, now, { eventKind: "OSM_RESCHEDULE_REQUESTED", ...facts });
    }

    // E6: a row is deduplicated by User, so OSM and caregiver eligibility must be re-resolved with OR semantics.
    // F3: the check that passed (not the row's recipientKind) picks the card's destination and fields, in this
    // order: the patient's current อสม., the appointment's own อสม. (VISIT_OSM), then a caregiver grant.
    let matchedRecipient: AppointmentEventRecipientKind | null = null;
    if (notification.recipientKind === AppointmentLineNotificationRecipientKind.PATIENT) {
      if (
        patientUser && patientUser.id === recipientUserId &&
        patientUser.status === UserStatus.ACTIVE &&
        patientUser.roles.some(({ role }) => role === Role.PATIENT)
      ) {
        matchedRecipient = "PATIENT";
      }
    } else if (
      notification.recipientKind === AppointmentLineNotificationRecipientKind.OSM ||
      notification.recipientKind === AppointmentLineNotificationRecipientKind.CAREGIVER
    ) {
      if (await currentAssignedOsmRecipient(transaction, relationship.id) === recipientUserId) {
        matchedRecipient = "OSM";
      } else if (
        appointment.assignedOsmUserId === recipientUserId &&
        await isActiveHospitalOsm(transaction, recipientUserId, relationship.hospital.id)
      ) {
        matchedRecipient = "VISIT_OSM";
      } else if (await hasActiveCaregiverAppointmentGrant(transaction, {
        caregiverUserId: recipientUserId,
        patientHospitalRelationshipId: relationship.id,
      })) {
        matchedRecipient = "CAREGIVER";
      }
    }
    if (matchedRecipient === null) {
      return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
    }

    const eventKind = notification.eventKind;
    if (
      eventKind !== AppointmentLineNotificationEventKind.CREATED &&
      eventKind !== AppointmentLineNotificationEventKind.RESCHEDULED &&
      eventKind !== AppointmentLineNotificationEventKind.CANCELLED
    ) {
      return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
    }
    return resolveLineEligibility(transaction, notification, recipientUserId, now, {
      eventKind,
      matchedRecipient,
      ...facts,
    });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

/**
 * ADR-0033: the row names one assignment (the anchor) of a batch written by one action: the same อสม., assigner,
 * `createdAt` and Hospital. Sent while any assignment of the batch is still active, so removing the anchor's patient
 * does not silence the others. The count includes ended assignments, so every retry sends the same payload.
 */
async function patientOsmAssignmentEligibility(
  transaction: Prisma.TransactionClient,
  notification: Claim,
  recipientUserId: string,
  now: Date,
): Promise<CurrentEligibility> {
  if (!notification.patientOsmAssignmentId) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.STALE_SOURCE };
  }
  const anchor = await transaction.patientOsmAssignment.findUnique({
    where: { id: notification.patientOsmAssignmentId },
    select: {
      osmUserId: true,
      assignedByUserId: true,
      patientHospitalRelationshipId: true,
      createdAt: true,
      patientHospitalRelationship: {
        select: {
          hospitalId: true,
          hospital: { select: { name: true } },
          patientProfile: { select: { person: { select: { givenName: true, familyName: true } } } },
        },
      },
    },
  });
  if (
    !anchor ||
    anchor.patientHospitalRelationshipId !== notification.patientHospitalRelationshipId ||
    anchor.createdAt.getTime() !== notification.sourceUpdatedAt.getTime()
  ) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.STALE_SOURCE };
  }
  const { hospitalId, hospital, patientProfile } = anchor.patientHospitalRelationship;
  const batch = { osmUserId: anchor.osmUserId, assignedByUserId: anchor.assignedByUserId, createdAt: anchor.createdAt };
  if (
    notification.recipientKind !== AppointmentLineNotificationRecipientKind.OSM ||
    anchor.osmUserId !== recipientUserId ||
    // Also requires the Hospital to be ACTIVE.
    !(await isActiveHospitalOsm(transaction, recipientUserId, hospitalId)) ||
    !(await transaction.patientOsmAssignment.findFirst({
      where: { ...batch, endedAt: null, patientHospitalRelationship: { hospitalId, ...activePatientHospitalRelationshipWhere } },
      select: { id: true },
    }))
  ) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
  }
  const patientCount = await transaction.patientOsmAssignment.count({
    where: { ...batch, patientHospitalRelationship: { hospitalId } },
  });
  return resolveLineEligibility(transaction, notification, recipientUserId, now, {
    eventKind: "OSM_PATIENT_ASSIGNED",
    hospitalName: hospital.name,
    patientCount,
    // A batch of one: its only assignment is active, so the recipient reads this Patient's record.
    patientDisplayName: patientCount === 1 ? appointmentPatientDisplayName(patientProfile.person) : null,
  });
}

/**
 * ADR-0023 (H-06): the visit is no longer this อสม.'s, whatever happens to it later, so neither the appointment version
 * nor its status is compared, and the end of care does not stop it. It bounds itself by the time the อสม. knew.
 */
async function osmAppointmentUnassignedEligibility(
  transaction: Prisma.TransactionClient,
  notification: Claim,
  recipientUserId: string,
  now: Date,
): Promise<CurrentEligibility> {
  const { previousScheduledAt } = notification;
  if (!notification.appointmentId || !previousScheduledAt) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.STALE_SOURCE };
  }
  const appointment = await transaction.patientAppointment.findUnique({
    where: { id: notification.appointmentId },
    select: {
      patientHospitalRelationshipId: true,
      assignedOsmUserId: true,
      patientHospitalRelationship: { select: { hospitalId: true, hospital: { select: { name: true } } } },
    },
  });
  if (
    !appointment ||
    appointment.patientHospitalRelationshipId !== notification.patientHospitalRelationshipId ||
    appointment.assignedOsmUserId === recipientUserId
  ) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.STALE_SOURCE };
  }
  if (previousScheduledAt.getTime() <= now.getTime()) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.DELIVERY_WINDOW_EXPIRED };
  }
  const { hospitalId, hospital } = appointment.patientHospitalRelationship;
  if (
    notification.recipientKind !== AppointmentLineNotificationRecipientKind.OSM ||
    // Also requires the Hospital to be ACTIVE.
    !(await isActiveHospitalOsm(transaction, recipientUserId, hospitalId))
  ) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
  }
  return resolveLineEligibility(transaction, notification, recipientUserId, now, {
    eventKind: "OSM_APPOINTMENT_UNASSIGNED",
    previousScheduledAt,
    hospitalName: hospital.name,
  });
}

/** ADR-0023 (SR-B): sent only while the request is PENDING and its recipient is still the one it names. */
async function patientServiceRequestEligibility(
  transaction: Prisma.TransactionClient,
  notification: Claim,
  recipientUserId: string,
  now: Date,
): Promise<CurrentEligibility> {
  if (!notification.patientServiceRequestId) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.STALE_SOURCE };
  }
  const request = await transaction.patientServiceRequest.findUnique({
    where: { id: notification.patientServiceRequestId },
    select: {
      patientHospitalRelationshipId: true,
      hospitalId: true,
      status: true,
      createdAt: true,
      preferredOsmUserId: true,
      preferredDate: true,
      preferredSlot: true,
      serviceCode: true,
      relationship: {
        select: {
          endedAt: true,
          hospital: { select: { status: true, name: true } },
          patientProfile: { select: { person: { select: { givenName: true, familyName: true } } } },
        },
      },
    },
  });
  if (
    !request ||
    request.patientHospitalRelationshipId !== notification.patientHospitalRelationshipId ||
    request.createdAt.getTime() !== notification.sourceUpdatedAt.getTime() ||
    request.status !== "PENDING"
  ) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.STALE_SOURCE };
  }
  if (
    notification.recipientKind !== AppointmentLineNotificationRecipientKind.OSM ||
    isPatientHospitalRelationshipEnded(request.relationship) ||
    request.relationship.hospital.status !== HospitalStatus.ACTIVE
  ) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
  }
  const recipientIsAssignedOsm =
    await currentAssignedOsmRecipient(transaction, request.patientHospitalRelationshipId) === recipientUserId;
  if (
    !(request.preferredOsmUserId
      ? request.preferredOsmUserId === recipientUserId &&
        await isActiveHospitalOsm(transaction, recipientUserId, request.hospitalId)
      : recipientIsAssignedOsm)
  ) {
    return { eligible: false, outcome: AppointmentLineNotificationOutcome.AUTHORITY_CHANGED };
  }
  return resolveLineEligibility(transaction, notification, recipientUserId, now, {
    eventKind: "OSM_SERVICE_REQUESTED",
    serviceCode: request.serviceCode,
    preferredDate: request.preferredDate,
    preferredSlot: request.preferredSlot,
    hospitalName: request.relationship.hospital.name,
    // ADR-0033 D1: a pending request gives a preferred อสม. no access to the Patient; only the
    // Patient's current assigned อสม. sees the name.
    patientDisplayName: recipientIsAssignedOsm ? appointmentPatientDisplayName(request.relationship.patientProfile.person) : null,
    recipientIsAssignedOsm,
  });
}

async function settleClaim(
  database: DeliveryDatabase,
  notification: Claim,
  input: {
    state: AppointmentLineNotificationState;
    safeOutcome: AppointmentLineNotificationOutcome;
    now: Date;
    dueAt?: Date;
    terminal: boolean;
  },
): Promise<boolean> {
  const result = await database.appointmentLineNotification.updateMany({
    where: {
      id: notification.id,
      state: AppointmentLineNotificationState.CLAIMED,
      leaseToken: notification.leaseToken,
    },
    data: {
      state: input.state,
      dueAt: input.dueAt ?? notification.dueAt,
      leaseToken: null,
      leaseExpiresAt: null,
      safeOutcome: input.safeOutcome,
      terminalAt: input.terminal ? input.now : null,
      updatedAt: input.now,
    },
  });
  return result.count === 1;
}

async function reserveProviderAttempt(
  database: DeliveryDatabase,
  notification: Claim,
  now: Date,
): Promise<{ attemptCount: number; firstAttemptAt: Date } | null> {
  const firstAttemptAt = notification.firstAttemptAt ?? now;
  const result = await database.appointmentLineNotification.updateMany({
    where: {
      id: notification.id,
      state: AppointmentLineNotificationState.CLAIMED,
      leaseToken: notification.leaseToken,
      leaseExpiresAt: { gt: now },
      attemptCount: notification.attemptCount,
    },
    data: {
      attemptCount: { increment: 1 },
      firstAttemptAt,
      lastAttemptAt: now,
      leaseExpiresAt: new Date(now.getTime() + APPOINTMENT_LINE_NOTIFICATION_LEASE_MS),
      safeOutcome: AppointmentLineNotificationOutcome.PROCESS_OUTCOME_UNKNOWN,
      updatedAt: now,
    },
  });
  return result.count === 1
    ? { attemptCount: notification.attemptCount + 1, firstAttemptAt }
    : null;
}

async function finishProviderOutcome(
  database: DeliveryDatabase,
  notification: Claim,
  attempt: { attemptCount: number; firstAttemptAt: Date },
  outcome: Exclude<LinePushResult, { kind: "QUOTA_EXHAUSTED" }>,
  dependencies: AppointmentLineNotificationDeliveryDependencies,
): Promise<AppointmentLineNotificationState | null> {
  const now = nowOf(dependencies);
  const priorOutcomeWasUnresolved =
    notification.safeOutcome === AppointmentLineNotificationOutcome.AMBIGUOUS_TRANSPORT_FAILURE ||
    notification.safeOutcome === AppointmentLineNotificationOutcome.PROCESS_OUTCOME_UNKNOWN;

  if (outcome.kind === "ACCEPTED" || outcome.kind === "DUPLICATE_ACCEPTED") {
    const settled = await settleClaim(database, notification, {
      state: AppointmentLineNotificationState.PROVIDER_ACCEPTED,
      safeOutcome: outcome.kind === "ACCEPTED"
        ? AppointmentLineNotificationOutcome.ACCEPTED
        : AppointmentLineNotificationOutcome.DUPLICATE_ACCEPTED,
      now,
      terminal: true,
    });
    return settled ? AppointmentLineNotificationState.PROVIDER_ACCEPTED : null;
  }

  if (outcome.kind === "PERMANENT_FAILURE") {
    const state = priorOutcomeWasUnresolved
      ? AppointmentLineNotificationState.OUTCOME_UNKNOWN
      : AppointmentLineNotificationState.PERMANENT_FAILURE;
    const settled = await settleClaim(database, notification, {
      state,
      safeOutcome: priorOutcomeWasUnresolved
        ? AppointmentLineNotificationOutcome.AMBIGUOUS_TRANSPORT_FAILURE
        : AppointmentLineNotificationOutcome.PERMANENT_HTTP_FAILURE,
      now,
      terminal: true,
    });
    return settled ? state : null;
  }

  const outcomeIsAmbiguous =
    priorOutcomeWasUnresolved || outcome.kind === "AMBIGUOUS_TRANSPORT_FAILURE";
  const withinProviderWindow = isInsideLineRetryKeyWindow(attempt.firstAttemptAt, now);
  if (attempt.attemptCount < APPOINTMENT_LINE_NOTIFICATION_MAX_ATTEMPTS && withinProviderWindow) {
    const dueAt = new Date(now.getTime() + appointmentLineNotificationRetryDelayMs(attempt.attemptCount, dependencies.random));
    if (isInsideLineRetryKeyWindow(attempt.firstAttemptAt, dueAt)) {
      const safeOutcome = outcomeIsAmbiguous
        ? AppointmentLineNotificationOutcome.AMBIGUOUS_TRANSPORT_FAILURE
        : AppointmentLineNotificationOutcome.TRANSIENT_HTTP_FAILURE;
      const settled = await settleClaim(database, notification, {
        state: AppointmentLineNotificationState.RETRY_SCHEDULED,
        safeOutcome,
        now,
        dueAt,
        terminal: false,
      });
      return settled ? AppointmentLineNotificationState.RETRY_SCHEDULED : null;
    }
  }

  const windowExpired = !withinProviderWindow;
  const state = outcome.kind === "RETRYABLE_HTTP_FAILURE" && !priorOutcomeWasUnresolved
    ? AppointmentLineNotificationState.PERMANENT_FAILURE
    : AppointmentLineNotificationState.OUTCOME_UNKNOWN;
  const settled = await settleClaim(database, notification, {
    state,
    safeOutcome: state === AppointmentLineNotificationState.PERMANENT_FAILURE
      ? AppointmentLineNotificationOutcome.TRANSIENT_HTTP_FAILURE
      : outcomeIsAmbiguous
        ? AppointmentLineNotificationOutcome.AMBIGUOUS_TRANSPORT_FAILURE
        : windowExpired
          ? AppointmentLineNotificationOutcome.RETRY_WINDOW_EXPIRED
          : AppointmentLineNotificationOutcome.PROCESS_OUTCOME_UNKNOWN,
    now,
    terminal: true,
  });
  return settled ? state : null;
}

function countState(
  result: AppointmentLineNotificationDrainResult,
  state: AppointmentLineNotificationState | null,
): void {
  if (state === AppointmentLineNotificationState.PROVIDER_ACCEPTED) result.providerAccepted += 1;
  else if (state === AppointmentLineNotificationState.RETRY_SCHEDULED) result.retryScheduled += 1;
  else if (state === AppointmentLineNotificationState.SUPPRESSED) result.suppressed += 1;
  else if (state === AppointmentLineNotificationState.PERMANENT_FAILURE) result.permanentFailure += 1;
  else if (state === AppointmentLineNotificationState.OUTCOME_UNKNOWN) result.unknownOutcome += 1;
}

// A budget stop before dispatch, or a monthly-quota 429 that LINE did not accept, must release only this
// worker's lease and undo the reservation, so no attempt is consumed and dueAt is unchanged.
async function releaseUndispatchedClaim(database: DeliveryDatabase, notification: Claim, reserved: boolean, now: Date): Promise<void> {
  await database.appointmentLineNotification.updateMany({
    where: { id: notification.id, state: AppointmentLineNotificationState.CLAIMED, leaseToken: notification.leaseToken, attemptCount: notification.attemptCount + (reserved ? 1 : 0) },
    data: { state: notification.firstAttemptAt ? AppointmentLineNotificationState.RETRY_SCHEDULED : AppointmentLineNotificationState.PENDING,
      attemptCount: notification.attemptCount, firstAttemptAt: notification.firstAttemptAt, lastAttemptAt: notification.lastAttemptAt,
      safeOutcome: notification.safeOutcome, leaseToken: null, leaseExpiresAt: null, updatedAt: now },
  });
}

export async function drainAppointmentLineNotificationOutbox(
  dependencies: AppointmentLineNotificationDeliveryDependencies = {},
): Promise<AppointmentLineNotificationDrainResult> {
  const database = databaseOf(dependencies);
  const batchSize = dependencies.batchSize ?? APPOINTMENT_LINE_NOTIFICATION_BATCH_SIZE;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > APPOINTMENT_LINE_NOTIFICATION_BATCH_SIZE) {
    throw new RangeError("Notification drain batch is outside its allowed bound");
  }

  const result: AppointmentLineNotificationDrainResult = {
    remainingDue: 0,
    claimed: 0,
    providerAccepted: 0,
    retryScheduled: 0,
    suppressed: 0,
    permanentFailure: 0,
    quotaExhausted: 0,
    unknownOutcome: await closeExhaustedLeases(database, nowOf(dependencies)),
  };

  const flexMessages = dependencies.flexMessages ?? isLineFlexMessagesEnabled();
  for (let index = 0; index < batchSize; index += 1) {
    if (dependencies.shouldContinue && !dependencies.shouldContinue()) break;
    const notification = await claimDueNotification(database, nowOf(dependencies));
    if (!notification) break;
    result.claimed += 1;

    const checkedAt = nowOf(dependencies);
    if (notification.firstAttemptAt && !isInsideLineRetryKeyWindow(notification.firstAttemptAt, checkedAt)) {
      const knownRetryableResponse =
        notification.safeOutcome === AppointmentLineNotificationOutcome.TRANSIENT_HTTP_FAILURE;
      const unresolvedPriorAttempt =
        notification.safeOutcome === AppointmentLineNotificationOutcome.AMBIGUOUS_TRANSPORT_FAILURE ||
        notification.safeOutcome === AppointmentLineNotificationOutcome.PROCESS_OUTCOME_UNKNOWN;
      const state = knownRetryableResponse
        ? AppointmentLineNotificationState.PERMANENT_FAILURE
        : AppointmentLineNotificationState.OUTCOME_UNKNOWN;
      const settled = await settleClaim(database, notification, {
        state,
        safeOutcome: knownRetryableResponse
          ? AppointmentLineNotificationOutcome.TRANSIENT_HTTP_FAILURE
          : unresolvedPriorAttempt
            ? AppointmentLineNotificationOutcome.AMBIGUOUS_TRANSPORT_FAILURE
            : AppointmentLineNotificationOutcome.RETRY_WINDOW_EXPIRED,
        now: checkedAt,
        terminal: true,
      });
      if (settled) countState(result, state);
      continue;
    }

    const eligibility = await currentEligibility(database, notification, checkedAt);
    if (!eligibility.eligible) {
      const settled = await settleClaim(database, notification, {
        state: AppointmentLineNotificationState.SUPPRESSED,
        safeOutcome: eligibility.outcome,
        now: nowOf(dependencies),
        terminal: true,
      });
      if (settled) countState(result, AppointmentLineNotificationState.SUPPRESSED);
      continue;
    }

    if (dependencies.shouldContinue && !dependencies.shouldContinue()) {
      await releaseUndispatchedClaim(database, notification, false, nowOf(dependencies));
      break;
    }
    const attempt = await reserveProviderAttempt(database, notification, nowOf(dependencies));
    if (!attempt) continue;

    const finalEligibility = await currentEligibility(database, notification, nowOf(dependencies));
    if (!finalEligibility.eligible) {
      const settled = await settleClaim(database, notification, {
        state: AppointmentLineNotificationState.SUPPRESSED,
        safeOutcome: finalEligibility.outcome,
        now: nowOf(dependencies),
        terminal: true,
      });
      if (settled) countState(result, AppointmentLineNotificationState.SUPPRESSED);
      continue;
    }

    if (dependencies.shouldContinue && !dependencies.shouldContinue()) {
      await releaseUndispatchedClaim(database, notification, true, nowOf(dependencies));
      break;
    }
    let providerOutcome: LinePushResult;
    try {
      providerOutcome = await dispatchNotification(finalEligibility, notification.retryKey, flexMessages, dependencies);
    } catch {
      providerOutcome = { kind: "AMBIGUOUS_TRANSPORT_FAILURE" };
    }

    if (providerOutcome.kind === "QUOTA_EXHAUSTED") {
      // The channel's monthly quota is shared by every recipient: wait for quota instead of spending attempts.
      await releaseUndispatchedClaim(database, notification, true, nowOf(dependencies));
      result.quotaExhausted += 1;
      break;
    }
    countState(result, await finishProviderOutcome(database, notification, attempt, providerOutcome, dependencies));
  }

  const checkedAt = nowOf(dependencies);
  result.remainingDue = await database.appointmentLineNotification.count({ where: {
    attemptCount: { lt: APPOINTMENT_LINE_NOTIFICATION_MAX_ATTEMPTS },
    OR: [
      { state: { in: [AppointmentLineNotificationState.PENDING, AppointmentLineNotificationState.RETRY_SCHEDULED] }, dueAt: { lte: checkedAt } },
      { state: AppointmentLineNotificationState.CLAIMED, leaseExpiresAt: { lte: checkedAt } },
    ],
  } });
  (dependencies.logSummary ?? ((summary) => console.info("appointment_line_notification_drain", summary)))(result);
  return result;
}

export async function purgeTerminalAppointmentLineNotifications(
  input: { now?: Date; batchSize?: number; database?: DeliveryDatabase } = {},
): Promise<number> {
  const batchSize = input.batchSize ?? 100;
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 100) {
    throw new RangeError("Notification purge batch is outside its allowed bound");
  }
  const database = input.database ?? getPrisma();
  const now = new Date((input.now ?? new Date()).getTime());
  if (Number.isNaN(now.getTime())) throw new Error("Notification purge time could not be resolved");
  const cutoff = new Date(now.getTime() - APPOINTMENT_LINE_NOTIFICATION_TERMINAL_RETENTION_MS);

  return database.$executeRaw`
    WITH expired AS (
      SELECT "id"
      FROM "AppointmentLineNotification"
      WHERE "terminalAt" < ${cutoff}
        AND "state" IN (
          'PROVIDER_ACCEPTED'::"AppointmentLineNotificationState",
          'SUPPRESSED'::"AppointmentLineNotificationState",
          'PERMANENT_FAILURE'::"AppointmentLineNotificationState",
          'OUTCOME_UNKNOWN'::"AppointmentLineNotificationState"
        )
      ORDER BY "terminalAt" ASC, "id" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${batchSize}
    )
    DELETE FROM "AppointmentLineNotification" AS notification
    USING expired
    WHERE notification."id" = expired."id"
  `;
}
