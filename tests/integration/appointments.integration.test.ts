import {
  AppointmentLineNotificationEventKind,
  AppointmentLineNotificationState,
  AppointmentCancellationRequestStatus,
  AppointmentInteractionSource,
  AppointmentStatus,
  HospitalStatus,
  LineReachability,
  MembershipStatus,
  MembershipType,
  Profession,
  Role,
  UserStatus,
} from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getPrisma } from "@/lib/db/prisma";
import { APPOINTMENT_TYPE_VALUES } from "@/modules/appointments/domain/appointment-definitions";
import type { ActorContext } from "@/modules/auth/types/actor-context";
import { ConfirmationRequiredError } from "@/shared/errors/application-error";
import { saveWarningText } from "@/shared/save-warnings/save-warning";
import type { LineFlexMessage } from "@/modules/line/adapters/line-messaging-client";
import { assignOsmToPatient } from "@/modules/patient-assignment/services/patient-osm-assignment-service";
import { provisionPatientFixture as provisionPatient } from "./support/patient-provisioning";
import {
  getAppointmentDetail,
  getAppointmentHistory,
} from "@/modules/appointments/services/appointment-query-service";
import {
  countWorkAppointmentsAwaitingMyAcceptance,
  listMyUpcomingOsmVisits,
  listWorkAppointments,
  searchWorkAppointmentResponsibleFilter,
} from "@/modules/appointments/services/work-appointment-query-service";
import {
  acceptAppointmentAssignment,
  acknowledgeAppointmentOnBehalfOfPatient,
  acknowledgeOwnPatientAppointment,
  cancelAppointment,
  completeAppointment,
  createAppointment,
  markAppointmentNoShow,
  recordAppointmentCoordination,
  requestAppointmentCancellationOnBehalfOfPatient,
  requestOwnPatientAppointmentCancellation,
  rejectAppointmentRescheduleRequest,
  reviewAppointmentCancellationRequest,
  rescheduleAppointment,
  submitAppointmentRescheduleRequest,
  type AppointmentMutationResult,
} from "@/modules/appointments/services/appointment-service";
import { setOwnAppointmentLineNotificationPreference } from "@/modules/appointments/services/appointment-line-notification-preference-service";
import { getOwnAppointmentLineNotificationPreference } from "@/modules/appointments/services/appointment-line-notification-preference-service";
import {
  drainAppointmentLineNotificationOutbox,
  purgeTerminalAppointmentLineNotifications,
} from "@/modules/appointments/services/appointment-line-notification-delivery-service";
import {
  signAppointmentLineNotificationInvocation,
  verifyAndConsumeAppointmentLineNotificationInvocation,
} from "@/modules/appointments/services/appointment-line-notification-invocation-service";
import { getOwnPatientAppointmentDetail } from "@/modules/patient-self/services/patient-self-care-query-service";
import { executeLineReactiveAppointment } from "@/modules/line/services/line-reactive-appointment-service";
import { unassignOsmFromPatient } from "@/modules/patient-assignment/services/patient-osm-assignment-service";
import { endPatientHospitalRelationship } from "@/modules/patient-hospital-relationship/services/patient-hospital-relationship-end-service";
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from "@/shared/errors/application-error";
import { signedInActor } from "../support/signed-in-actor";

const prisma = getPrisma();
let sequence = 0;

async function clearDatabase(): Promise<void> {
  await prisma.appointmentLineNotificationWorkerState.updateMany({
    where: { id: 1 },
    data: { lastInvocationAt: new Date(0) },
  });
  await prisma.appointmentLineNotification.deleteMany();
  await prisma.lineAppointmentNotificationPreference.deleteMany();
  await prisma.lineAuthorizationLifecycle.deleteMany();
  await prisma.lineAccountActionIntent.deleteMany();
  await prisma.lineAccountBinding.deleteMany();
  await prisma.patientAppointmentCoordinationEvent.deleteMany();
  await prisma.patientAppointmentRescheduleRequest.deleteMany();
  await prisma.patientAppointmentCancellationRequest.deleteMany();
  await prisma.patientAppointmentAssigneeAcceptance.deleteMany();
  await prisma.patientAppointmentAcknowledgement.deleteMany();
  await prisma.patientAppointment.deleteMany();
  await prisma.patientServiceRequest.deleteMany();
  await prisma.patientGoalItem.deleteMany();
  await prisma.patientGoalPlan.deleteMany();
  await prisma.screeningAssessment.deleteMany();
  await prisma.auditEvent.deleteMany();
  await prisma.patientOsmAssignment.deleteMany();
  await prisma.patientActivation.deleteMany();
  await prisma.patientHospitalHealthHistory.deleteMany();
  await prisma.patientHospitalRelationship.deleteMany();
  await prisma.patientProfile.deleteMany();
  await prisma.workforceActivation.deleteMany();
  await prisma.osmHospitalRelationship.deleteMany();
  await prisma.hospitalOnboardingApplication.deleteMany();
  await prisma.hospitalMembership.deleteMany();
  await prisma.userRole.deleteMany();
  await prisma.$transaction([
    prisma.$executeRaw`SELECT set_config('demi.service_area_purge', 'demo-reset', true)`,
    prisma.hospitalServiceArea.deleteMany(),
  ]);
  await prisma.hospitalServiceAreaEligibility.deleteMany();
  await prisma.accountSession.deleteMany();
  await prisma.user.deleteMany();
  await prisma.hospital.deleteMany();
  await prisma.person.deleteMany();
}

async function createHospital(code: string): Promise<{ id: string }> {
  sequence += 1;
  return prisma.hospital.create({
    data: {
      hospitalCode: `APPT-${code}-${sequence}`,
      name: `โรงพยาบาล Appointment ${code}`,
      status: HospitalStatus.ACTIVE,
    },
    select: { id: true },
  });
}

async function createHospitalActor(input: {
  hospitalId: string;
  membershipType?: MembershipType;
  membershipStatus?: MembershipStatus;
  profession?: Profession | null;
}): Promise<{ actor: ActorContext; userId: string; displayName: string }> {
  sequence += 1;
  const person = await prisma.person.create({
    data: {
      identityKeyHash: `appointment-hospital-${sequence}`,
      givenName: "Staff",
      familyName: String(sequence),
    },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE },
    select: { id: true },
  });
  const membershipType = input.membershipType ?? MembershipType.OWNER;
  const membershipStatus = input.membershipStatus ?? MembershipStatus.ACTIVE;
  await prisma.userRole.create({ data: { userId: user.id, role: Role.HOSPITAL } });
  await prisma.hospitalMembership.create({
    data: {
      userId: user.id,
      hospitalId: input.hospitalId,
      membershipType,
      profession: input.profession ?? null,
      status: membershipStatus,
    },
  });

  return {
    userId: user.id,
    displayName: `Staff ${sequence}`,
    actor: await signedInActor({
      userId: user.id,
      personId: person.id,
      roles: [Role.HOSPITAL],
      hospitalMemberships: [
        {
          hospitalId: input.hospitalId,
          membershipType,
          profession: input.profession ?? null,
          status: membershipStatus,
          hospitalStatus: HospitalStatus.ACTIVE,
        },
      ],
      osmHospitalRelationships: [],
    }),
  };
}

async function createOsmActor(hospitalId: string): Promise<{ actor: ActorContext; userId: string; displayName: string }> {
  sequence += 1;
  const person = await prisma.person.create({
    data: {
      identityKeyHash: `appointment-osm-${sequence}`,
      givenName: "OSM",
      familyName: String(sequence),
    },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE },
    select: { id: true },
  });
  await prisma.userRole.create({ data: { userId: user.id, role: Role.OSM } });
  await prisma.osmHospitalRelationship.create({
    data: { userId: user.id, hospitalId, status: MembershipStatus.ACTIVE },
  });

  return {
    userId: user.id,
    displayName: `OSM ${sequence}`,
    actor: {
      userId: user.id,
      personId: person.id,
      roles: [Role.OSM],
      hospitalMemberships: [],
      osmHospitalRelationships: [
        {
          hospitalId,
          status: MembershipStatus.ACTIVE,
          hospitalStatus: HospitalStatus.ACTIVE,
        },
      ],
    },
  };
}

async function createAdminActor(): Promise<ActorContext> {
  sequence += 1;
  const person = await prisma.person.create({
    data: { identityKeyHash: `appointment-admin-${sequence}` },
    select: { id: true },
  });
  const user = await prisma.user.create({
    data: { personId: person.id, status: UserStatus.ACTIVE },
    select: { id: true },
  });
  await prisma.userRole.create({ data: { userId: user.id, role: Role.ADMIN } });

  return {
    userId: user.id,
    personId: person.id,
    roles: [Role.ADMIN],
    hospitalMemberships: [],
    osmHospitalRelationships: [],
  };
}

function bangkokIso(date: Date): string {
  const shifted = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return `${shifted.toISOString().slice(0, -1)}+07:00`;
}

function appointmentInput(relationshipId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    patientHospitalRelationshipId: relationshipId,
    submissionNonce: randomUUID(),
    scheduledAt: bangkokIso(new Date(Date.now() + 24 * 60 * 60 * 1000)),
    type: "EDUCATION",
    responsibleUserId: null,
    durationMinutes: 30,
    locationType: "CLINIC",
    locationDetail: "ห้องตรวจต้นแบบ",
    note: "หมายเหตุสำหรับการตรวจ workflow",
    // Tests of other concerns book equal times on purpose.
    confirmWarnings: true,
    ...overrides,
  };
}

function rescheduleInput(
  relationshipId: string,
  appointmentId: string,
  expectedUpdatedAt: Date,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    patientHospitalRelationshipId: relationshipId,
    appointmentId,
    expectedUpdatedAt: expectedUpdatedAt.toISOString(),
    scheduledAt: bangkokIso(new Date(Date.now() + 48 * 60 * 60 * 1000)),
    type: "FOLLOW_UP",
    responsibleUserId: null,
    durationMinutes: 45,
    locationType: "ONLINE",
    locationDetail: "ห้องประชุมออนไลน์",
    note: "หมายเหตุหลังเลื่อนนัด",
    confirmWarnings: true,
    ...overrides,
  };
}

function transitionInput(
  relationshipId: string,
  appointmentId: string,
  expectedUpdatedAt: Date,
): Record<string, unknown> {
  return {
    patientHospitalRelationshipId: relationshipId,
    appointmentId,
    expectedUpdatedAt: expectedUpdatedAt.toISOString(),
  };
}

async function activateProvisionedPatient(userId: string): Promise<void> {
  await prisma.user.update({
    where: { id: userId },
    data: { status: UserStatus.ACTIVE, authSubject: randomUUID() },
  });
}

async function createAppointmentNotificationSubject(label: string): Promise<{
  hospitalId: string;
  owner: ActorContext;
  patient: Awaited<ReturnType<typeof provisionPatient>>;
  patientActor: ActorContext;
  lineUserId: string;
  bindingId: string;
}> {
  const hospital = await createHospital(`NOTIF-${label.slice(0, 12)}`);
  const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
  const patient = await provisionPatient(owner.actor, {
    identity: { namespace: "appointment-line-notification-integration", value: randomUUID() },
    targetHospitalId: hospital.id,
    givenName: "ผู้ป่วยทดสอบสังเคราะห์",
    familyName: `Notification ${label}`,
  });
  await activateProvisionedPatient(patient.userId);
  const patientActor: ActorContext = {
    userId: patient.userId,
    personId: patient.personId,
    roles: [Role.PATIENT],
    hospitalMemberships: [],
    osmHospitalRelationships: [],
  };
  const lineUserId = `U${randomUUID().replace(/-/gu, "")}`;
  const binding = await prisma.lineAccountBinding.create({
    data: {
      userId: patient.userId,
      lineUserId,
      lineSubjectFingerprint: createHash("sha256").update(lineUserId).digest("hex"),
      lineSubjectFingerprintKeyId: "synthetic-integration-v1",
      reachability: LineReachability.FRIEND,
      reachabilityObservedAt: new Date(),
    },
    select: { id: true },
  });
  await setOwnAppointmentLineNotificationPreference(patientActor, true, { database: prisma });
  return { hospitalId: hospital.id, owner: owner.actor, patient, patientActor, lineUserId, bindingId: binding.id };
}

type AppointmentBoundEventKind = "CREATED" | "RESCHEDULED" | "CANCELLED" | "OSM_APPOINTMENT_ASSIGNED" | "OSM_RESCHEDULE_REQUESTED";

/**
 * Queues one PENDING row of `eventKind` for a LINE-ready recipient and returns it with the appointment's current
 * scheduledAt (for RESCHEDULED, the new time). Other rows of the same fixture may also be due.
 */
async function queueAppointmentBoundNotification(eventKind: AppointmentBoundEventKind): Promise<{
  notificationId: string;
  retryKey: string;
  scheduledAt: Date;
}> {
  const hospital = await createHospital(`DW-${eventKind.slice(0, 9)}`);
  const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
  const osm = await createOsmActor(hospital.id);
  const patient = await provisionPatient(owner.actor, {
    identity: { namespace: "appointment-line-notification-integration", value: randomUUID() },
    targetHospitalId: hospital.id,
    givenName: "ผู้ป่วยทดสอบสังเคราะห์",
    familyName: `Delivery window ${eventKind}`,
  });
  await activateProvisionedPatient(patient.userId);
  const patientActor: ActorContext = { userId: patient.userId, personId: patient.personId, roles: [Role.PATIENT], hospitalMemberships: [], osmHospitalRelationships: [] };
  for (const actor of [patientActor, osm.actor, owner.actor]) {
    const lineUserId = `U${randomUUID().replace(/-/gu, "")}`;
    await prisma.lineAccountBinding.create({ data: {
      userId: actor.userId, lineUserId, lineSubjectFingerprint: createHash("sha256").update(lineUserId).digest("hex"),
      lineSubjectFingerprintKeyId: "delivery-window-v1", reachability: LineReachability.FRIEND, reachabilityObservedAt: new Date(),
    } });
    await setOwnAppointmentLineNotificationPreference(actor, true, { database: prisma });
  }
  await assignOsmToPatient(owner.actor, { patientHospitalRelationshipId: patient.relationshipId, osmUserId: osm.userId }, { database: prisma });

  const withAssignedOsm = eventKind === "OSM_APPOINTMENT_ASSIGNED" || eventKind === "OSM_RESCHEDULE_REQUESTED";
  const created = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, withAssignedOsm
    ? { assignedOsmUserId: osm.userId, locationType: "HOME_VISIT" }
    : {}), { database: prisma });
  if (eventKind === "RESCHEDULED") {
    await rescheduleAppointment(owner.actor, rescheduleInput(patient.relationshipId, created.appointmentId, created.updatedAt), { database: prisma });
  } else if (eventKind === "CANCELLED") {
    await cancelAppointment(owner.actor, transitionInput(patient.relationshipId, created.appointmentId, created.updatedAt), { database: prisma });
  } else if (eventKind === "OSM_RESCHEDULE_REQUESTED") {
    await submitAppointmentRescheduleRequest(osm.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: created.appointmentId,
      expectedUpdatedAt: created.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
      preferredDatetimes: [bangkokIso(new Date(Date.now() + 72 * 60 * 60 * 1000))],
      reason: "ขอเลื่อนนัดเพื่อทดสอบ",
    }, { database: prisma });
  }
  const notification = await prisma.appointmentLineNotification.findFirstOrThrow({
    where: { appointmentId: created.appointmentId, eventKind, state: AppointmentLineNotificationState.PENDING },
    select: { id: true, retryKey: true },
  });
  const { scheduledAt } = await prisma.patientAppointment.findUniqueOrThrow({ where: { id: created.appointmentId }, select: { scheduledAt: true } });
  return { notificationId: notification.id, retryKey: notification.retryKey, scheduledAt };
}

// Pin plain-text LINE Push so a developer .env cannot switch delivery to Flex cards; Flex delivery is covered by the
// tests that pass flexMessages: true explicitly.
beforeEach(() => {
  vi.stubEnv("DEMI_LINE_FLEX_MESSAGES_ENABLED", "false");
});
afterEach(() => vi.unstubAllEnvs());

describe("Phase 9B.0 Appointment PostgreSQL workflow", () => {
  beforeAll(async () => {
    await prisma.$connect();
    await clearDatabase();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("persists relationship-scoped history, retries by nonce, reschedules, and cancels atomically", async () => {
    const hospital = await createHospital("WORKFLOW");
    const owner = await createHospitalActor({
      hospitalId: hospital.id,
      membershipType: MembershipType.OWNER,
      profession: Profession.DOCTOR,
    });
    const member = await createHospitalActor({
      hospitalId: hospital.id,
      membershipType: MembershipType.MEMBER,
      profession: Profession.NURSE,
    });
    const patient = await provisionPatient(owner.actor, {
      identity: { namespace: "appointment-integration", value: "workflow-patient" },
      targetHospitalId: hospital.id,
      givenName: "สมชาย",
      familyName: "Appointment",
      hospitalNumber: "HN-APPT-001",
    });
    const input = appointmentInput(patient.relationshipId, { responsibleUserId: member.userId });

    const first = await createAppointment(owner.actor, input);
    const retry = await createAppointment(owner.actor, input);

    expect(retry.appointmentId).toBe(first.appointmentId);
    expect(await prisma.patientAppointment.count({ where: { patientHospitalRelationshipId: patient.relationshipId } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "appointment.created" } })).toBe(1);

    const history = await getAppointmentHistory(owner.actor, patient.relationshipId);
    expect(history.items).toHaveLength(1);
    expect(history.items[0]).toMatchObject({ appointmentId: first.appointmentId, status: AppointmentStatus.SCHEDULED });
    expect(JSON.stringify(history)).not.toContain("ห้องตรวจต้นแบบ");

    const detail = await getAppointmentDetail(owner.actor, patient.relationshipId, first.appointmentId);
    expect(detail).toMatchObject({
      type: "EDUCATION",
      status: AppointmentStatus.SCHEDULED,
      responsibleUserId: member.userId,
      responsibleProfession: Profession.NURSE,
      note: "หมายเหตุสำหรับการตรวจ workflow",
    });
    expect(detail.patient.patientHospitalRelationshipId).toBe(patient.relationshipId);

    const rescheduled = await rescheduleAppointment(
      owner.actor,
      rescheduleInput(patient.relationshipId, first.appointmentId, first.updatedAt),
    );
    expect(rescheduled.status).toBe(AppointmentStatus.SCHEDULED);
    const afterReschedule = await getAppointmentDetail(owner.actor, patient.relationshipId, first.appointmentId);
    expect(afterReschedule).toMatchObject({ type: "FOLLOW_UP", locationType: "ONLINE", durationMinutes: 45 });

    const replayAfterReschedule = await createAppointment(owner.actor, input);
    expect(replayAfterReschedule).toMatchObject({
      appointmentId: first.appointmentId,
      status: AppointmentStatus.SCHEDULED,
    });
    const detailAfterReplay = await getAppointmentDetail(owner.actor, patient.relationshipId, first.appointmentId);
    expect(detailAfterReplay).toMatchObject({
      type: "FOLLOW_UP",
      locationType: "ONLINE",
      durationMinutes: 45,
      note: "หมายเหตุหลังเลื่อนนัด",
    });
    await expect(createAppointment(member.actor, input)).rejects.toBeInstanceOf(ConflictError);
    await expect(
      createAppointment(owner.actor, { ...input, note: "เปลี่ยน payload เดิม" }),
    ).rejects.toBeInstanceOf(ConflictError);

    const cancelled = await cancelAppointment(
      owner.actor,
      transitionInput(patient.relationshipId, first.appointmentId, rescheduled.updatedAt),
    );
    expect(cancelled.status).toBe(AppointmentStatus.CANCELLED);
    await expect(
      cancelAppointment(
        owner.actor,
        transitionInput(patient.relationshipId, first.appointmentId, rescheduled.updatedAt),
      ),
    ).resolves.toMatchObject({ status: AppointmentStatus.CANCELLED });
    await expect(
      completeAppointment(owner.actor, transitionInput(patient.relationshipId, first.appointmentId, cancelled.updatedAt)),
    ).rejects.toBeInstanceOf(ConflictError);

    expect(await prisma.auditEvent.count({ where: { action: "appointment.created" } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "appointment.rescheduled" } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "appointment.cancelled" } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "appointment.completed" } })).toBe(0);
    expect(await prisma.patientGoalPlan.count()).toBe(0);
    expect(await prisma.screeningAssessment.count()).toBe(0);
  });

  it("resolves current LINE authority and reads one own next appointment from PostgreSQL", async () => {
    const hospital = await createHospital("LINE-REACTIVE");
    const owner = await createHospitalActor({
      hospitalId: hospital.id,
      membershipType: MembershipType.OWNER,
      profession: Profession.DOCTOR,
    });
    const hospitalNumber = `HN-${randomUUID().slice(0, 8)}`;
    const patient = await provisionPatient(owner.actor, {
      identity: { namespace: "line-reactive-integration", value: randomUUID() },
      targetHospitalId: hospital.id,
      givenName: "ผู้ป่วยทดสอบ",
      familyName: "LINE",
      hospitalNumber,
    });
    await activateProvisionedPatient(patient.userId);
    const scheduledAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const created = await createAppointment(
      owner.actor,
      appointmentInput(patient.relationshipId, { scheduledAt: bangkokIso(scheduledAt) }),
    );
    const currentHospitalName = "โรงพยาบาลเปลี่ยนชื่อก่อน LINE อ่าน";
    await prisma.hospital.update({
      where: { id: hospital.id },
      data: { name: currentHospitalName, status: HospitalStatus.SUSPENDED },
    });

    const lineUserId = `U${randomUUID().replace(/-/gu, "")}`;
    const binding = await prisma.lineAccountBinding.create({
      data: {
        userId: patient.userId,
        lineUserId,
        lineSubjectFingerprint: createHash("sha256").update(lineUserId).digest("hex"),
        lineSubjectFingerprintKeyId: "integration-key-v1",
      },
      select: { id: true },
    });
    const asOf = new Date(Date.now());
    let captureAsOfCount = 0;
    const captureAsOf = (): Date => {
      captureAsOfCount += 1;
      return asOf;
    };
    let reply = "";

    try {
      const outcome = await executeLineReactiveAppointment({
        intent: "PATIENT_NEXT_APPOINTMENT",
        webhookEventId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
        eventOccurredAt: new Date("2000-01-01T00:00:00.000Z"),
        localExecutionDeadline: 45_000,
        lineUserId,
        replyToken: "integration-only-reply-token",
        isRedelivery: true,
      }, {
        database: prisma,
        monotonicNow: () => 1_000,
        captureAsOf,
        flexMessages: false,
        replyMessages: async (_replyToken, messages) => {
          expect(messages).toHaveLength(1);
          reply = messages[0]?.type === "text" ? messages[0].text : "";
        },
      });

      expect(outcome).toBe("COMPLETED_WITH_APPOINTMENT");
      expect(captureAsOfCount).toBe(1);
      expect(reply).toContain("นัดหมายถัดไปของคุณ");
      expect(reply).toContain(currentHospitalName);
      expect(reply).not.toContain("ผู้ป่วยทดสอบ");
      expect(reply).not.toContain(hospitalNumber);
      expect(reply).not.toContain(created.appointmentId);

      // ADR-0033: with Flex on, the same read answers with one card from the extended projection.
      const previousEnvironment = new Map(["DEMI_LINE_LOGIN_CHANNEL_ID", "DEMI_LINE_PUBLIC_ORIGIN", "IDENTITY_HASH_SECRET", "DEMI_APP_SIGNING_SECRET", "NEXT_PUBLIC_DEMI_LINE_LIFF_ID", "NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID"]
        .map((name) => [name, process.env[name]] as const));
      process.env.DEMI_LINE_LOGIN_CHANNEL_ID = "1234567890";
      process.env.DEMI_LINE_PUBLIC_ORIGIN = "https://demi.example.org";
      process.env.IDENTITY_HASH_SECRET ??= "line-test-identity-hash-secret-at-least-32";
      process.env.DEMI_APP_SIGNING_SECRET ??= "line-test-app-signing-secret-distinct-at-least-32";
      process.env.NEXT_PUBLIC_DEMI_LINE_LIFF_ID = "1234567890-AbCdEfGh";
      process.env.NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID = "1234567890-WorkSpace";
      try {
        let card = "";
        const flexOutcome = await executeLineReactiveAppointment({
          intent: "PATIENT_NEXT_APPOINTMENT",
          webhookEventId: "01ARZ3NDEKTSV4RRFFQ69G5FAW",
          eventOccurredAt: new Date("2000-01-01T00:00:00.000Z"),
          localExecutionDeadline: 45_000,
          lineUserId,
          replyToken: "integration-only-reply-token-flex",
          isRedelivery: false,
        }, {
          database: prisma,
          monotonicNow: () => 1_000,
          captureAsOf,
          flexMessages: true,
          replyMessages: async (_replyToken, messages) => {
            expect(messages).toHaveLength(1);
            expect(messages[0]?.type).toBe("flex");
            card = JSON.stringify(messages[0]);
          },
        });
        expect(flexOutcome).toBe("COMPLETED_WITH_APPOINTMENT");
        expect(card).toContain(currentHospitalName);
        expect(card).toContain("https://liff.line.me/1234567890-WorkSpace/app/personal/appointments");
        for (const forbidden of ["ผู้ป่วยทดสอบ", hospitalNumber, created.appointmentId, "demi.example.org"]) {
          expect(card).not.toContain(forbidden);
        }
      } finally {
        for (const [name, value] of previousEnvironment) {
          if (value === undefined) delete process.env[name];
          else process.env[name] = value;
        }
      }
    } finally {
      await prisma.lineAccountBinding.deleteMany({ where: { id: binding.id } });
    }
  });

  it("creates and edits every whiteboard appointment type for direct Hospital staff", async () => {
    const hospital = await createHospital("TYPE-STAFF");
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    const member = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER });
    const patient = await provisionPatient(owner.actor, {
      identity: { namespace: "appointment-integration", value: "whiteboard-types" },
      targetHospitalId: hospital.id,
      givenName: "ประเภทนัด",
      familyName: "ทดสอบ",
    });
    const cases = [
      ["FOLLOW_UP", "ASSESSMENT"],
      ["ASSESSMENT", "EDUCATION"],
      ["EDUCATION", "FOLLOW_UP"],
    ] as const;

    for (const [createType, editType] of cases) {
      const created = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, { type: createType }));
      const createdDetail = await getAppointmentDetail(owner.actor, patient.relationshipId, created.appointmentId);
      expect(createdDetail.type).toBe(createType);

      const matchingWorkList = await listWorkAppointments(owner.actor, {
        hospitalId: hospital.id,
        tab: "UPCOMING",
        type: createType,
      });
      expect(matchingWorkList.items.some(({ appointmentId }) => appointmentId === created.appointmentId)).toBe(true);

      await rescheduleAppointment(
        member.actor,
        rescheduleInput(patient.relationshipId, created.appointmentId, created.updatedAt, { type: editType }),
      );
      const editedDetail = await getAppointmentDetail(member.actor, patient.relationshipId, created.appointmentId);
      expect(editedDetail.type).toBe(editType);
    }
  });

  it("enforces direct Hospital scope, exact OSM assignment, and responsible-member validation", async () => {
    const hospital = await createHospital("SCOPE");
    const otherHospital = await createHospital("OTHER");
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    const otherOwner = await createHospitalActor({
      hospitalId: otherHospital.id,
      membershipType: MembershipType.OWNER,
    });
    const otherHospitalOsm = await createOsmActor(otherHospital.id);
    const osm = await createOsmActor(hospital.id);
    const unassignedOsm = await createOsmActor(hospital.id);
    const admin = await createAdminActor();
    const patient = await provisionPatient(owner.actor, {
      identity: { namespace: "appointment-integration", value: "scope-patient" },
      targetHospitalId: hospital.id,
      givenName: "สมหญิง",
      familyName: "ขอบเขต",
    });
    const secondPatient = await provisionPatient(owner.actor, {
      identity: { namespace: "appointment-integration", value: "scope-patient-2" },
      targetHospitalId: hospital.id,
      givenName: "สมชาย",
      familyName: "อีกความสัมพันธ์",
    });
    const patientActor: ActorContext = {
      userId: patient.userId,
      personId: patient.personId,
      roles: [Role.PATIENT],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    };
    await activateProvisionedPatient(patient.userId);
    const nonceInput = appointmentInput(patient.relationshipId);
    const appointment = await createAppointment(owner.actor, nonceInput);
    await expect(getAppointmentDetail(owner.actor, patient.relationshipId, randomUUID())).rejects.toBeInstanceOf(NotFoundError);
    await expect(getAppointmentDetail(owner.actor, patient.relationshipId, "invalid")).rejects.toBeInstanceOf(NotFoundError);
    const foreignAppointment = await createAppointment(
      owner.actor,
      appointmentInput(secondPatient.relationshipId),
    );

    await expect(getAppointmentHistory(otherOwner.actor, patient.relationshipId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      getAppointmentDetail(owner.actor, secondPatient.relationshipId, appointment.appointmentId),
    ).rejects.toBeInstanceOf(NotFoundError);
    await expect(
      createAppointment(owner.actor, { ...nonceInput, patientHospitalRelationshipId: secondPatient.relationshipId }),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(createAppointment(otherOwner.actor, appointmentInput(patient.relationshipId))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(createAppointment(patientActor, appointmentInput(patient.relationshipId))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(acknowledgeOwnPatientAppointment(patientActor, {
      patientHospitalRelationshipId: secondPatient.relationshipId,
      appointmentId: foreignAppointment.appointmentId,
      expectedUpdatedAt: foreignAppointment.updatedAt.toISOString(),
    })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(requestOwnPatientAppointmentCancellation(patientActor, {
      patientHospitalRelationshipId: secondPatient.relationshipId,
      appointmentId: foreignAppointment.appointmentId,
      expectedUpdatedAt: foreignAppointment.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createAppointment(admin, appointmentInput(patient.relationshipId))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      createAppointment(owner.actor, appointmentInput(patient.relationshipId, { responsibleUserId: otherOwner.userId })),
    ).rejects.toBeInstanceOf(ValidationError);

    const assignment = await assignOsmToPatient(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      osmUserId: osm.userId,
    });
    const osmHistory = await getAppointmentHistory(osm.actor, patient.relationshipId);
    expect(osmHistory.canManage).toBe(false);
    expect(osmHistory.canCreate).toBe(true);
    const osmCreatedAppointments: AppointmentMutationResult[] = [];
    for (const type of APPOINTMENT_TYPE_VALUES) {
      osmCreatedAppointments.push(await createAppointment(osm.actor, appointmentInput(patient.relationshipId, {
        type,
        locationType: "HOME_VISIT",
        responsibleUserId: null,
      })));
    }
    const [osmCreatedAppointment] = osmCreatedAppointments;
    if (!osmCreatedAppointment) throw new Error("OSM home-visit appointment was not created");
    const osmAppointmentRows = await prisma.patientAppointment.findMany({
      where: { id: { in: osmCreatedAppointments.map(({ appointmentId }) => appointmentId) } },
      select: { type: true, osmAssignmentIdAtCreation: true },
    });
    expect(osmAppointmentRows.map(({ type }) => type).sort()).toEqual([...APPOINTMENT_TYPE_VALUES].sort());
    expect(osmAppointmentRows.every(({ osmAssignmentIdAtCreation }) => osmAssignmentIdAtCreation === assignment.assignmentId)).toBe(true);
    expect(await prisma.patientAppointment.findUniqueOrThrow({
      where: { id: osmCreatedAppointment.appointmentId },
      select: { osmAssignmentIdAtCreation: true },
    })).toEqual({ osmAssignmentIdAtCreation: assignment.assignmentId });
    const proxyInput = {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: osmCreatedAppointment.appointmentId,
      expectedUpdatedAt: osmCreatedAppointment.updatedAt.toISOString(),
    };
    await expect(rescheduleAppointment(osm.actor, rescheduleInput(
      patient.relationshipId,
      osmCreatedAppointment.appointmentId,
      osmCreatedAppointment.updatedAt,
    ))).rejects.toBeInstanceOf(ForbiddenError);
    for (const deniedOsm of [unassignedOsm, otherHospitalOsm]) {
      await expect(acknowledgeAppointmentOnBehalfOfPatient(deniedOsm.actor, proxyInput))
        .rejects.toBeInstanceOf(ForbiddenError);
      await expect(requestAppointmentCancellationOnBehalfOfPatient(deniedOsm.actor, {
        ...proxyInput,
        submissionNonce: randomUUID(),
      })).rejects.toBeInstanceOf(ForbiddenError);
      await expect(recordAppointmentCoordination(deniedOsm.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
        appointmentId: osmCreatedAppointment.appointmentId,
        submissionNonce: randomUUID(),
      })).rejects.toBeInstanceOf(ForbiddenError);
    }
    await expect(getAppointmentHistory(unassignedOsm.actor, patient.relationshipId)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(createAppointment(unassignedOsm.actor, appointmentInput(patient.relationshipId))).rejects.toBeInstanceOf(
      ForbiddenError,
    );
  });

  it("keeps acknowledgement separate, records exact OSM actions, and atomically reviews cancellation", async () => {
    const hospital = await createHospital("INTERACTIONS");
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    const firstOsm = await createOsmActor(hospital.id);
    const secondOsm = await createOsmActor(hospital.id);
    const admin = await createAdminActor();
    const patient = await provisionPatient(owner.actor, {
      identity: { namespace: "appointment-integration", value: "interaction-patient" },
      targetHospitalId: hospital.id,
      givenName: "ผู้ป่วย",
      familyName: "Interaction",
    });
    await activateProvisionedPatient(patient.userId);
    const patientActor: ActorContext = {
      userId: patient.userId,
      personId: patient.personId,
      roles: [Role.PATIENT],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    };

    const legacyAppointment = await createAppointment(owner.actor, appointmentInput(patient.relationshipId));
    const legacyRow = await prisma.patientAppointment.findUnique({
      where: { id: legacyAppointment.appointmentId },
      select: { osmAssignmentIdAtCreation: true },
    });
    expect(legacyRow?.osmAssignmentIdAtCreation).toBeNull();

    await assignOsmToPatient(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      osmUserId: firstOsm.userId,
    });
    const assignmentAtCreation = await prisma.patientOsmAssignment.findFirstOrThrow({
      where: { patientHospitalRelationshipId: patient.relationshipId, endedAt: null },
      select: { id: true },
    });
    const osmAppointment = await createAppointment(
      firstOsm.actor,
      appointmentInput(patient.relationshipId, {
        responsibleUserId: null,
        locationType: "HOME_VISIT",
        note: "Work-only appointment note",
      }),
    );
    const createdRow = await prisma.patientAppointment.findUniqueOrThrow({
      where: { id: osmAppointment.appointmentId },
      select: { osmAssignmentIdAtCreation: true, status: true },
    });
    expect(createdRow).toMatchObject({
      osmAssignmentIdAtCreation: assignmentAtCreation.id,
      status: AppointmentStatus.SCHEDULED,
    });

    const acknowledgementInput = {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: osmAppointment.appointmentId,
      expectedUpdatedAt: osmAppointment.updatedAt.toISOString(),
    };
    const proxyAcknowledgement = await acknowledgeAppointmentOnBehalfOfPatient(
      firstOsm.actor,
      acknowledgementInput,
    );
    const patientRetry = await acknowledgeOwnPatientAppointment(patientActor, acknowledgementInput);
    expect(patientRetry).toMatchObject({
      source: AppointmentInteractionSource.OSM_PROXY,
      acknowledgedAt: proxyAcknowledgement.acknowledgedAt,
    });
    expect(await prisma.patientAppointmentAcknowledgement.count({
      where: { appointmentId: osmAppointment.appointmentId },
    })).toBe(1);
    expect(await prisma.patientAppointment.findUniqueOrThrow({
      where: { id: osmAppointment.appointmentId },
      select: { status: true },
    })).toEqual({ status: AppointmentStatus.SCHEDULED });

    const legacyAcknowledgementInput = {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: legacyAppointment.appointmentId,
      expectedUpdatedAt: legacyAppointment.updatedAt.toISOString(),
    };
    const concurrentAcknowledgements = await Promise.all([
      acknowledgeOwnPatientAppointment(patientActor, legacyAcknowledgementInput),
      acknowledgeAppointmentOnBehalfOfPatient(firstOsm.actor, legacyAcknowledgementInput),
    ]);
    expect(concurrentAcknowledgements[0]).toMatchObject({
      source: concurrentAcknowledgements[1].source,
      acknowledgedAt: concurrentAcknowledgements[1].acknowledgedAt,
    });
    expect(await prisma.patientAppointmentAcknowledgement.count({
      where: { appointmentId: legacyAppointment.appointmentId },
    })).toBe(1);

    const patientProjection = await getOwnPatientAppointmentDetail(
      patientActor,
      patient.relationshipId,
      osmAppointment.appointmentId,
    );
    expect(patientProjection).toMatchObject({
      responsibleDisplayName: null,
      responsibleProfession: null,
      osmAtCreationDisplayName: firstOsm.displayName,
    });
    const serializedPatientProjection = JSON.stringify(patientProjection);
    for (const withheld of [
      "Work-only appointment note",
      "responsibleUserId",
      "createdByUserId",
      "createdBy",
      "membershipType",
      "assignmentId",
      "phone",
      "email",
      "recordedByUserId",
      "submittedByUserId",
      "resolvedByUserId",
    ]) {
      expect(serializedPatientProjection).not.toContain(withheld);
    }

    const coordinationInput = {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: osmAppointment.appointmentId,
      submissionNonce: randomUUID(),
    };
    const coordination = await recordAppointmentCoordination(firstOsm.actor, coordinationInput);
    const coordinationRetry = await recordAppointmentCoordination(firstOsm.actor, coordinationInput);
    expect(coordinationRetry.eventId).toBe(coordination.eventId);
    expect(await prisma.patientAppointmentCoordinationEvent.count({
      where: { appointmentId: osmAppointment.appointmentId },
    })).toBe(1);
    await expect(recordAppointmentCoordination(firstOsm.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: legacyAppointment.appointmentId,
      submissionNonce: coordinationInput.submissionNonce,
    })).rejects.toBeInstanceOf(ConflictError);

    const requestInput = {
      ...acknowledgementInput,
      submissionNonce: randomUUID(),
    };
    const proxyRequest = await requestAppointmentCancellationOnBehalfOfPatient(firstOsm.actor, requestInput);
    const patientRequestRetry = await requestOwnPatientAppointmentCancellation(patientActor, {
      ...requestInput,
      submissionNonce: randomUUID(),
    });
    expect(patientRequestRetry.requestId).toBe(proxyRequest.requestId);
    expect(patientRequestRetry.status).toBe(AppointmentCancellationRequestStatus.PENDING);
    expect(await prisma.patientAppointmentCancellationRequest.count({
      where: { appointmentId: osmAppointment.appointmentId, status: AppointmentCancellationRequestStatus.PENDING },
    })).toBe(1);
    for (const unauthorizedReviewer of [firstOsm.actor, patientActor, admin]) {
      await expect(reviewAppointmentCancellationRequest(unauthorizedReviewer, {
        patientHospitalRelationshipId: patient.relationshipId,
        appointmentId: osmAppointment.appointmentId,
        requestId: proxyRequest.requestId,
        decision: "REJECT",
      })).rejects.toBeInstanceOf(ForbiddenError);
    }
    await expect(
      cancelAppointment(patientActor, transitionInput(patient.relationshipId, osmAppointment.appointmentId, osmAppointment.updatedAt)),
    ).rejects.toBeInstanceOf(ForbiddenError);

    await unassignOsmFromPatient(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
    });
    await assignOsmToPatient(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      osmUserId: secondOsm.userId,
    });
    await expect(recordAppointmentCoordination(firstOsm.actor, {
      ...coordinationInput,
      submissionNonce: randomUUID(),
    })).rejects.toBeInstanceOf(ForbiddenError);
    const secondAssignment = await prisma.patientOsmAssignment.findFirstOrThrow({
      where: { patientHospitalRelationshipId: patient.relationshipId, endedAt: null },
      select: { id: true },
    });
    const secondOsmAppointment = await createAppointment(secondOsm.actor, appointmentInput(patient.relationshipId, { locationType: "HOME_VISIT", responsibleUserId: null }));
    expect(await prisma.patientAppointment.findUniqueOrThrow({
      where: { id: secondOsmAppointment.appointmentId },
      select: { osmAssignmentIdAtCreation: true },
    })).toEqual({ osmAssignmentIdAtCreation: secondAssignment.id });
    expect(await prisma.patientAppointment.findUniqueOrThrow({
      where: { id: legacyAppointment.appointmentId },
      select: { osmAssignmentIdAtCreation: true },
    })).toEqual({ osmAssignmentIdAtCreation: null });

    const refreshedOsmAppointment = await prisma.patientAppointment.findUniqueOrThrow({
      where: { id: osmAppointment.appointmentId },
      select: { updatedAt: true },
    });
    const reviewableRequest = await requestOwnPatientAppointmentCancellation(patientActor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: osmAppointment.appointmentId,
      expectedUpdatedAt: refreshedOsmAppointment.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    });

    const workDetail = await getAppointmentDetail(owner.actor, patient.relationshipId, osmAppointment.appointmentId);
    expect(workDetail.osmAtCreationDisplayName).toBe(firstOsm.displayName);

    const review = await reviewAppointmentCancellationRequest(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: osmAppointment.appointmentId,
      requestId: reviewableRequest.requestId,
      decision: "APPROVE",
    });
    expect(review).toMatchObject({
      requestStatus: AppointmentCancellationRequestStatus.APPROVED,
      appointmentStatus: AppointmentStatus.CANCELLED,
    });
    await expect(acknowledgeOwnPatientAppointment(patientActor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: osmAppointment.appointmentId,
      expectedUpdatedAt: review.updatedAt.toISOString(),
    })).rejects.toBeInstanceOf(ConflictError);
    await expect(requestOwnPatientAppointmentCancellation(patientActor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: osmAppointment.appointmentId,
      expectedUpdatedAt: review.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    })).rejects.toBeInstanceOf(ConflictError);
    const persistedRequest = await prisma.patientAppointmentCancellationRequest.findUniqueOrThrow({
      where: { id: reviewableRequest.requestId },
      select: { status: true, resolvedByUserId: true, resolvedAt: true },
    });
    expect(persistedRequest).toMatchObject({
      status: AppointmentCancellationRequestStatus.APPROVED,
      resolvedByUserId: owner.userId,
    });
    expect(persistedRequest.resolvedAt).toBeInstanceOf(Date);
    expect(await prisma.auditEvent.count({ where: { action: "appointment.acknowledged" } })).toBe(2);
    expect(await prisma.auditEvent.count({ where: { action: "appointment.coordination_recorded" } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "appointment.cancellation_requested" } })).toBe(2);
    expect(await prisma.auditEvent.count({ where: { action: "appointment.cancellation_request.approved" } })).toBe(1);
    const appointmentAuditMetadata = await prisma.auditEvent.findMany({
      select: { metadata: true },
      orderBy: { createdAt: "asc" },
    });
    expect(JSON.stringify(appointmentAuditMetadata)).not.toContain("Work-only appointment note");
  });

  it("rejects cancellation without changing status, supersedes stale requests, and preserves unchanged legacy responsibility", async () => {
    const hospital = await createHospital("REQUEST-LIFECYCLE");
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    // ADR-0027: any operator is assignable whatever the profession, so the legacy (now ineligible) responsible
    // person is a staff member whose membership was suspended.
    const coordinator = await createHospitalActor({ hospitalId: hospital.id, profession: Profession.COORDINATOR, membershipStatus: MembershipStatus.SUSPENDED });
    const otherCoordinator = await createHospitalActor({ hospitalId: hospital.id, profession: Profession.COORDINATOR, membershipStatus: MembershipStatus.SUSPENDED });
    const doctor = await createHospitalActor({ hospitalId: hospital.id, profession: Profession.DOCTOR });
    const nurse = await createHospitalActor({ hospitalId: hospital.id, profession: Profession.NURSE });
    const patient = await provisionPatient(owner.actor, {
      identity: { namespace: "appointment-integration", value: "request-lifecycle-patient" },
      targetHospitalId: hospital.id,
      givenName: "ผู้ป่วย",
      familyName: "Lifecycle",
    });
    await activateProvisionedPatient(patient.userId);
    const patientActor: ActorContext = {
      userId: patient.userId,
      personId: patient.personId,
      roles: [Role.PATIENT],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    };

    await prisma.userRole.create({ data: { userId: patient.userId, role: Role.HOSPITAL } });
    await prisma.hospitalMembership.create({
      data: {
        userId: patient.userId,
        hospitalId: hospital.id,
        membershipType: MembershipType.MEMBER,
        profession: Profession.DOCTOR,
        status: MembershipStatus.ACTIVE,
      },
    });

    await expect(
      createAppointment(owner.actor, appointmentInput(patient.relationshipId, { responsibleUserId: coordinator.userId })),
    ).rejects.toBeInstanceOf(ValidationError);

    const appointment = await createAppointment(owner.actor, appointmentInput(patient.relationshipId));
    const legacyResponsible = await prisma.patientAppointment.update({
      where: { id: appointment.appointmentId },
      data: { responsibleUserId: coordinator.userId },
      select: { updatedAt: true },
    });
    const currentAppointment = await prisma.patientAppointment.findUniqueOrThrow({
      where: { id: appointment.appointmentId },
      select: { updatedAt: true },
    });
    expect(legacyResponsible.updatedAt).toEqual(currentAppointment.updatedAt);

    const acknowledged = await acknowledgeOwnPatientAppointment(patientActor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointment.appointmentId,
      expectedUpdatedAt: currentAppointment.updatedAt.toISOString(),
    });
    expect(acknowledged.source).toBe(AppointmentInteractionSource.PATIENT_SELF);

    const concurrentRequests = await Promise.all(
      [randomUUID(), randomUUID()].map((submissionNonce) =>
        requestOwnPatientAppointmentCancellation(patientActor, {
          patientHospitalRelationshipId: patient.relationshipId,
          appointmentId: appointment.appointmentId,
          expectedUpdatedAt: currentAppointment.updatedAt.toISOString(),
          submissionNonce,
        }),
      ),
    );
    const firstRequest = concurrentRequests[0];
    expect(concurrentRequests[1].requestId).toBe(firstRequest.requestId);
    const rejected = await reviewAppointmentCancellationRequest(patientActor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointment.appointmentId,
      requestId: firstRequest.requestId,
      decision: "REJECT",
    });
    expect(rejected).toMatchObject({
      requestStatus: AppointmentCancellationRequestStatus.REJECTED,
      appointmentStatus: AppointmentStatus.SCHEDULED,
      updatedAt: currentAppointment.updatedAt,
    });

    const secondRequest = await requestOwnPatientAppointmentCancellation(patientActor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointment.appointmentId,
      expectedUpdatedAt: currentAppointment.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    });
    expect(secondRequest.status).toBe(AppointmentCancellationRequestStatus.PENDING);

    const rescheduled = await rescheduleAppointment(patientActor, rescheduleInput(
      patient.relationshipId,
      appointment.appointmentId,
      currentAppointment.updatedAt,
      { responsibleUserId: coordinator.userId },
    ));
    expect(rescheduled.status).toBe(AppointmentStatus.SCHEDULED);
    expect(await prisma.patientAppointmentCancellationRequest.findUniqueOrThrow({
      where: { id: secondRequest.requestId },
      select: { status: true },
    })).toEqual({ status: AppointmentCancellationRequestStatus.SUPERSEDED });
    const staleReview = await reviewAppointmentCancellationRequest(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointment.appointmentId,
      requestId: secondRequest.requestId,
      decision: "APPROVE",
    });
    expect(staleReview).toMatchObject({
      requestStatus: AppointmentCancellationRequestStatus.SUPERSEDED,
      appointmentStatus: AppointmentStatus.SCHEDULED,
      wasSuperseded: true,
    });
    await expect(acknowledgeOwnPatientAppointment(patientActor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointment.appointmentId,
      expectedUpdatedAt: currentAppointment.updatedAt.toISOString(),
    })).rejects.toBeInstanceOf(ConflictError);

    const newAcknowledgement = await acknowledgeOwnPatientAppointment(patientActor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointment.appointmentId,
      expectedUpdatedAt: rescheduled.updatedAt.toISOString(),
    });
    expect(newAcknowledgement.sourceAppointmentUpdatedAt).toEqual(rescheduled.updatedAt);
    expect(await prisma.patientAppointment.count({
      where: { id: appointment.appointmentId, responsibleUserId: coordinator.userId },
    })).toBe(1);

    await expect(rescheduleAppointment(patientActor, rescheduleInput(
      patient.relationshipId,
      appointment.appointmentId,
      rescheduled.updatedAt,
      { responsibleUserId: otherCoordinator.userId },
    ))).rejects.toBeInstanceOf(ValidationError);

    const doctorRescheduled = await rescheduleAppointment(patientActor, rescheduleInput(
      patient.relationshipId,
      appointment.appointmentId,
      rescheduled.updatedAt,
      { responsibleUserId: doctor.userId },
    ));
    expect(doctorRescheduled.status).toBe(AppointmentStatus.SCHEDULED);

    await expect(rescheduleAppointment(patientActor, rescheduleInput(
      patient.relationshipId,
      appointment.appointmentId,
      doctorRescheduled.updatedAt,
      { responsibleUserId: nurse.userId },
    ))).resolves.toMatchObject({ status: AppointmentStatus.SCHEDULED });

    const terminalTransitions = [
      { status: AppointmentStatus.CANCELLED, transition: cancelAppointment },
      { status: AppointmentStatus.COMPLETED, transition: completeAppointment },
      { status: AppointmentStatus.NO_SHOW, transition: markAppointmentNoShow },
    ];
    for (const scenario of terminalTransitions) {
      const scheduledAt = scenario.status === AppointmentStatus.NO_SHOW
        ? bangkokIso(new Date(Date.now() - 60 * 1000))
        : undefined;
      // Booked an hour ago, when the time was still ahead (H-05).
      const terminalAppointment = await createAppointment(
        owner.actor,
        appointmentInput(patient.relationshipId, scheduledAt ? { scheduledAt } : {}),
        scheduledAt ? { now: () => new Date(Date.now() - 60 * 60 * 1000) } : {},
      );
      const pendingRequest = await requestOwnPatientAppointmentCancellation(patientActor, {
        patientHospitalRelationshipId: patient.relationshipId,
        appointmentId: terminalAppointment.appointmentId,
        expectedUpdatedAt: terminalAppointment.updatedAt.toISOString(),
        submissionNonce: randomUUID(),
      });
      const transitioned = await scenario.transition(
        owner.actor,
        transitionInput(patient.relationshipId, terminalAppointment.appointmentId, terminalAppointment.updatedAt),
      );
      expect(transitioned.status).toBe(scenario.status);
      expect(await prisma.patientAppointmentCancellationRequest.findUniqueOrThrow({
        where: { id: pendingRequest.requestId },
        select: { status: true },
      })).toEqual({ status: AppointmentCancellationRequestStatus.SUPERSEDED });
    }
  });

  it("uses server time for no-show and prevents stale or competing terminal updates", async () => {
    const hospital = await createHospital("LIFECYCLE");
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    const patient = await provisionPatient(owner.actor, {
      identity: { namespace: "appointment-integration", value: "lifecycle-patient" },
      targetHospitalId: hospital.id,
      givenName: "สมชาย",
      familyName: "วงจรสถานะ",
    });

    const futureInput = appointmentInput(patient.relationshipId);
    const future = await createAppointment(owner.actor, futureInput);
    await expect(
      markAppointmentNoShow(owner.actor, transitionInput(patient.relationshipId, future.appointmentId, future.updatedAt)),
    ).rejects.toBeInstanceOf(ConflictError);

    const completed = await completeAppointment(
      owner.actor,
      transitionInput(patient.relationshipId, future.appointmentId, future.updatedAt),
    );
    expect(completed.status).toBe(AppointmentStatus.COMPLETED);
    const completedReplay = await createAppointment(owner.actor, futureInput);
    expect(completedReplay).toMatchObject({
      appointmentId: future.appointmentId,
      status: AppointmentStatus.COMPLETED,
    });
    expect(await prisma.auditEvent.count({ where: { action: "appointment.created" } })).toBe(1);
    await expect(
      cancelAppointment(owner.actor, transitionInput(patient.relationshipId, future.appointmentId, completed.updatedAt)),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      completeAppointment(owner.actor, transitionInput(patient.relationshipId, future.appointmentId, future.updatedAt)),
    ).resolves.toMatchObject({ status: AppointmentStatus.COMPLETED });

    const past = await createAppointment(
      owner.actor,
      appointmentInput(patient.relationshipId, {
        scheduledAt: bangkokIso(new Date(Date.now() - 60 * 1000)),
      }),
      // Booked an hour ago, when the time was still ahead (H-05).
      { now: () => new Date(Date.now() - 60 * 60 * 1000) },
    );
    const noShow = await markAppointmentNoShow(
      owner.actor,
      transitionInput(patient.relationshipId, past.appointmentId, past.updatedAt),
    );
    expect(noShow.status).toBe(AppointmentStatus.NO_SHOW);

    const competing = await createAppointment(owner.actor, appointmentInput(patient.relationshipId));
    const outcomes = await Promise.allSettled([
      completeAppointment(owner.actor, transitionInput(patient.relationshipId, competing.appointmentId, competing.updatedAt)),
      cancelAppointment(owner.actor, transitionInput(patient.relationshipId, competing.appointmentId, competing.updatedAt)),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome.status === "rejected")).toHaveLength(1);
    const competingRow = await prisma.patientAppointment.findUnique({
      where: { id: competing.appointmentId },
      select: { status: true },
    });
    expect([AppointmentStatus.COMPLETED, AppointmentStatus.CANCELLED]).toContain(competingRow?.status);

    const rescheduleTarget = await createAppointment(owner.actor, appointmentInput(patient.relationshipId));
    const rescheduled = await rescheduleAppointment(
      owner.actor,
      rescheduleInput(patient.relationshipId, rescheduleTarget.appointmentId, rescheduleTarget.updatedAt),
    );
    await expect(
      rescheduleAppointment(
        owner.actor,
        rescheduleInput(patient.relationshipId, rescheduleTarget.appointmentId, rescheduleTarget.updatedAt),
      ),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(rescheduled.status).toBe(AppointmentStatus.SCHEDULED);

    expect(await prisma.auditEvent.count({ where: { action: "appointment.completed" } })).toBe(
      competingRow?.status === AppointmentStatus.COMPLETED ? 2 : 1,
    );
    expect(await prisma.auditEvent.count({ where: { action: "appointment.cancelled" } })).toBe(
      competingRow?.status === AppointmentStatus.CANCELLED ? 1 : 0,
    );
    expect(await prisma.auditEvent.count({ where: { action: "appointment.no_show" } })).toBe(1);
    expect(await prisma.patientGoalPlan.count()).toBe(0);
    expect(await prisma.screeningAssessment.count()).toBe(0);
  });

  it("persists only canonical appointment events and makes Hospital cancellation approval emit one cancellation intent", async () => {
    const subject = await createAppointmentNotificationSubject("CANONICAL");
    const now = new Date();
    const dependencies = {
      database: prisma,
      now: () => now,
    };
    const firstInput = appointmentInput(subject.patient.relationshipId);
    const created = await createAppointment(subject.owner, firstInput, dependencies);
    const replay = await createAppointment(subject.owner, firstInput, dependencies);
    expect(replay.appointmentId).toBe(created.appointmentId);
    expect(await prisma.appointmentLineNotification.count()).toBe(1);

    await acknowledgeOwnPatientAppointment(subject.patientActor, {
      patientHospitalRelationshipId: subject.patient.relationshipId,
      appointmentId: created.appointmentId,
      expectedUpdatedAt: created.updatedAt.toISOString(),
    }, dependencies);
    const rejectedRequest = await requestOwnPatientAppointmentCancellation(subject.patientActor, {
      patientHospitalRelationshipId: subject.patient.relationshipId,
      appointmentId: created.appointmentId,
      expectedUpdatedAt: created.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    }, dependencies);
    await reviewAppointmentCancellationRequest(subject.owner, {
      patientHospitalRelationshipId: subject.patient.relationshipId,
      appointmentId: created.appointmentId,
      requestId: rejectedRequest.requestId,
      decision: "REJECT",
    }, dependencies);
    expect(await prisma.appointmentLineNotification.count()).toBe(1);

    const rescheduled = await rescheduleAppointment(subject.owner, rescheduleInput(
      subject.patient.relationshipId,
      created.appointmentId,
      created.updatedAt,
    ), dependencies);
    expect(await prisma.appointmentLineNotification.count()).toBe(2);

    const approvalAppointment = await createAppointment(
      subject.owner,
      appointmentInput(subject.patient.relationshipId),
      dependencies,
    );
    const cancellationRequest = await requestOwnPatientAppointmentCancellation(subject.patientActor, {
      patientHospitalRelationshipId: subject.patient.relationshipId,
      appointmentId: approvalAppointment.appointmentId,
      expectedUpdatedAt: approvalAppointment.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    }, dependencies);
    const approved = await reviewAppointmentCancellationRequest(subject.owner, {
      patientHospitalRelationshipId: subject.patient.relationshipId,
      appointmentId: approvalAppointment.appointmentId,
      requestId: cancellationRequest.requestId,
      decision: "APPROVE",
    }, dependencies);
    await reviewAppointmentCancellationRequest(subject.owner, {
      patientHospitalRelationshipId: subject.patient.relationshipId,
      appointmentId: approvalAppointment.appointmentId,
      requestId: cancellationRequest.requestId,
      decision: "APPROVE",
    }, dependencies);

    const events = await prisma.appointmentLineNotification.findMany({
      orderBy: [{ appointmentId: "asc" }, { sourceUpdatedAt: "asc" }],
      select: { appointmentId: true, eventKind: true, sourceUpdatedAt: true, state: true, recipientUserId: true },
    });
    expect(events).toHaveLength(4);
    expect(events.map(({ eventKind }) => eventKind).sort()).toEqual([
      AppointmentLineNotificationEventKind.CANCELLED,
      AppointmentLineNotificationEventKind.CREATED,
      AppointmentLineNotificationEventKind.CREATED,
      AppointmentLineNotificationEventKind.RESCHEDULED,
    ]);
    expect(events.every(({ state, recipientUserId }) =>
      state === AppointmentLineNotificationState.PENDING && recipientUserId === subject.patient.userId,
    )).toBe(true);
    expect(approved).toMatchObject({ requestStatus: AppointmentCancellationRequestStatus.APPROVED, appointmentStatus: AppointmentStatus.CANCELLED });
    expect(rescheduled.status).toBe(AppointmentStatus.SCHEDULED);
  });

  it("creates notification intents independently of legacy activation configuration", async () => {
    const previousEnabled = process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_ENABLED;
    const previousGeneration = process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_GENERATION;
    process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_ENABLED = "false";
    process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_GENERATION = "not-a-generation";
    try {
      const subject = await createAppointmentNotificationSubject("CONFIG-INDEPENDENT");
      const base = new Date();
      const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), { database: prisma, now: () => base });
      const rescheduled = await rescheduleAppointment(subject.owner, rescheduleInput(subject.patient.relationshipId, created.appointmentId, created.updatedAt), { database: prisma, now: () => base });
      await cancelAppointment(subject.owner, transitionInput(subject.patient.relationshipId, created.appointmentId, rescheduled.updatedAt), { database: prisma, now: () => base });

      const events = await prisma.appointmentLineNotification.findMany({
        where: { appointmentId: created.appointmentId },
        select: { eventKind: true, state: true, safeOutcome: true },
        orderBy: { sourceUpdatedAt: "asc" },
      });
      expect(events.map(({ eventKind }) => eventKind)).toEqual([
        AppointmentLineNotificationEventKind.CREATED,
        AppointmentLineNotificationEventKind.RESCHEDULED,
        AppointmentLineNotificationEventKind.CANCELLED,
      ]);
      expect(events.every(({ state, safeOutcome }) => state === AppointmentLineNotificationState.PENDING && safeOutcome === null)).toBe(true);
    } finally {
      if (previousEnabled === undefined) delete process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_ENABLED;
      else process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_ENABLED = previousEnabled;
      if (previousGeneration === undefined) delete process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_GENERATION;
      else process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_GENERATION = previousGeneration;
    }
  });

  it("records the appointment event outbox in the same operation without a rollout generation", async () => {
    const subject = await createAppointmentNotificationSubject("OUTBOX-REQUIRED");
    const input = appointmentInput(subject.patient.relationshipId);
    const created = await createAppointment(subject.owner, input, { database: prisma });
    expect(await prisma.patientAppointment.count({ where: { submissionNonce: String(input.submissionNonce) } })).toBe(1);
    expect(await prisma.appointmentLineNotification.count({ where: { appointmentId: created.appointmentId } })).toBe(1);
    expect(await prisma.auditEvent.count({ where: { action: "appointment.created" } })).toBe(1);
  });

  it("enforces the database source-event uniqueness constraint", async () => {
    const subject = await createAppointmentNotificationSubject("UNIQUE");
    const appointment = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
    });
    const source = await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: appointment.appointmentId },
    });
    await expect(prisma.appointmentLineNotification.create({
      data: {
        appointmentId: source.appointmentId,
        patientHospitalRelationshipId: source.patientHospitalRelationshipId,
        eventKey: source.eventKey,
        sourceUpdatedAt: source.sourceUpdatedAt,
        eventKind: source.eventKind,
        recipientUserId: source.recipientUserId,
        bindingId: source.bindingId,
        bindingLifecycleVersion: source.bindingLifecycleVersion,
        preferenceVersion: source.preferenceVersion,
        state: AppointmentLineNotificationState.PENDING,
        dueAt: source.dueAt,
        retryKey: randomUUID(),
        updatedAt: new Date(),
      },
    })).rejects.toMatchObject({ code: "P2002" });
    expect(await prisma.appointmentLineNotification.count({ where: { appointmentId: appointment.appointmentId } })).toBe(1);
  });

  it("delivers AF-3 OSM and creator events despite inactive legacy settings, then drops a stale assignment recipient", async () => {
    const previousEnabled = process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_ENABLED;
    const previousGeneration = process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_GENERATION;
    process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_ENABLED = "false";
    process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_GENERATION = "invalid-generation";
    try {
      const hospital = await createHospital("AF3-LINE");
      const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
      const osm = await createOsmActor(hospital.id);
      const patient = await provisionPatient(owner.actor, {
        identity: { namespace: "appointment-line-notification-integration", value: "af3-line" },
        targetHospitalId: hospital.id,
        givenName: "ผู้ป่วยห้ามส่งใน LINE",
        familyName: "ข้อมูลทดสอบ",
        hospitalNumber: "HN-AF3-PRIVATE",
      });
      await activateProvisionedPatient(patient.userId);

      const bindAndEnable = async (actor: ActorContext): Promise<string> => {
        const lineUserId = `U${randomUUID().replace(/-/gu, "")}`;
        await prisma.lineAccountBinding.create({
          data: {
            userId: actor.userId,
            lineUserId,
            lineSubjectFingerprint: createHash("sha256").update(lineUserId).digest("hex"),
            lineSubjectFingerprintKeyId: "af3-integration-v1",
            reachability: LineReachability.FRIEND,
            reachabilityObservedAt: new Date(),
          },
        });
        await setOwnAppointmentLineNotificationPreference(actor, true, { database: prisma });
        return lineUserId;
      };
      const osmLineUserId = await bindAndEnable(osm.actor);
      const staffLineUserId = await bindAndEnable(owner.actor);
      // ADR-0023: a service request no longer assigns the อสม.; the assignment is made directly.
      await assignOsmToPatient(owner.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
        osmUserId: osm.userId,
      }, { database: prisma });
      const appointment = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, {
        assignedOsmUserId: osm.userId,
        locationType: "HOME_VISIT",
        responsibleUserId: null,
      }), { database: prisma });
      await submitAppointmentRescheduleRequest(osm.actor, {
        patientHospitalRelationshipId: patient.relationshipId,
        appointmentId: appointment.appointmentId,
        expectedUpdatedAt: appointment.updatedAt.toISOString(),
        submissionNonce: randomUUID(),
        preferredDatetimes: [bangkokIso(new Date(Date.now() + 72 * 60 * 60 * 1000))],
        reason: "เหตุผลที่ไม่ควรส่งทาง LINE",
      }, { database: prisma });

      const expectedEvents = [
        AppointmentLineNotificationEventKind.OSM_APPOINTMENT_ASSIGNED,
        AppointmentLineNotificationEventKind.OSM_RESCHEDULE_REQUESTED,
      ];
      const queued = await prisma.appointmentLineNotification.findMany({
        where: { eventKind: { in: expectedEvents }, patientHospitalRelationshipId: patient.relationshipId },
        select: { eventKind: true, recipientUserId: true, state: true },
        orderBy: { eventKind: "asc" },
      });
      expect(queued).toHaveLength(2);
      expect(queued.every(({ state }) => state === AppointmentLineNotificationState.PENDING)).toBe(true);
      expect(queued.filter(({ recipientUserId }) => recipientUserId === osm.userId)).toHaveLength(1);
      expect(queued.filter(({ recipientUserId }) => recipientUserId === owner.userId)).toHaveLength(1);

      const calls: Array<{ lineUserId: string; text: string; retryKey: string }> = [];
      const drainDependencies = {
        database: prisma,
        push: async (lineUserId: string, text: string, retryKey: string) => {
          calls.push({ lineUserId, text, retryKey });
          return { kind: "ACCEPTED" as const };
        },
        batchSize: 10,
        logSummary: () => undefined,
      };
      const [first, second] = await Promise.all([
        drainAppointmentLineNotificationOutbox(drainDependencies),
        drainAppointmentLineNotificationOutbox(drainDependencies),
      ]);
      // The อสม. hears about the patient (H-11) and about the visit; the staff creator about the request.
      expect(first.providerAccepted + second.providerAccepted).toBe(3);
      expect(calls).toHaveLength(3);
      expect(calls.filter(({ lineUserId }) => lineUserId === osmLineUserId)).toHaveLength(2);
      expect(calls.filter(({ lineUserId }) => lineUserId === staffLineUserId)).toHaveLength(1);
      expect(calls.map(({ text }) => text)).toEqual(expect.arrayContaining([
        "มีผู้ป่วยที่ได้รับมอบหมายให้คุณดูแล กรุณาเข้าสู่ระบบ DEMI เพื่อตรวจสอบ",
        "มีนัดเยี่ยมบ้านที่ได้รับมอบหมายให้คุณ กรุณาเข้าสู่ระบบ DEMI เพื่อตรวจสอบ",
        "มีคำขอเลื่อนนัดรอทบทวน กรุณาเข้าสู่ระบบ DEMI เพื่อตรวจสอบ",
      ]));
      expect(JSON.stringify(calls)).not.toContain("ผู้ป่วยห้ามส่งใน LINE");
      expect(JSON.stringify(calls)).not.toContain("HN-AF3-PRIVATE");
      expect(JSON.stringify(calls)).not.toContain("เหตุผลที่ไม่ควรส่งทาง LINE");

      const nextOsm = await createOsmActor(hospital.id);
      const nextPatient = await provisionPatient(owner.actor, {
        identity: { namespace: "appointment-line-notification-integration", value: "af3-line-reassigned" },
        targetHospitalId: hospital.id,
        givenName: "ผู้ป่วยมอบหมายใหม่",
        familyName: "ข้อมูลทดสอบ",
      });
      await activateProvisionedPatient(nextPatient.userId);
      await assignOsmToPatient(owner.actor, {
        patientHospitalRelationshipId: nextPatient.relationshipId,
        osmUserId: osm.userId,
      }, { database: prisma });
      const nextOsmLineUserId = await bindAndEnable(nextOsm.actor);
      const handedOverAppointment = await createAppointment(owner.actor, appointmentInput(nextPatient.relationshipId, {
        assignedOsmUserId: osm.userId,
        locationType: "HOME_VISIT",
        responsibleUserId: null,
      }), { database: prisma, now: () => new Date() });
      const callsBeforeHandoff = calls.length;
      const formerAssignment = await prisma.patientOsmAssignment.findFirstOrThrow({
        where: { patientHospitalRelationshipId: nextPatient.relationshipId, endedAt: null },
        select: { id: true },
      });
      await assignOsmToPatient(owner.actor, {
        patientHospitalRelationshipId: nextPatient.relationshipId,
        osmUserId: nextOsm.userId,
      }, { database: prisma });
      await drainAppointmentLineNotificationOutbox(drainDependencies);
      expect(await prisma.patientAppointment.findUniqueOrThrow({
        where: { id: handedOverAppointment.appointmentId },
        select: { assignedOsmUserId: true },
      })).toEqual({ assignedOsmUserId: nextOsm.userId });
      expect(await prisma.appointmentLineNotification.count({
        where: {
          appointmentId: handedOverAppointment.appointmentId,
          eventKind: AppointmentLineNotificationEventKind.OSM_APPOINTMENT_ASSIGNED,
          recipientUserId: nextOsm.userId,
          state: AppointmentLineNotificationState.PROVIDER_ACCEPTED,
        },
      })).toBe(1);
      // The new อสม. hears about the patient and about the visit that moved with them.
      expect(calls.slice(callsBeforeHandoff).filter(({ lineUserId }) => lineUserId === nextOsmLineUserId).map(({ text }) => text).sort()).toEqual([
        "มีนัดเยี่ยมบ้านที่ได้รับมอบหมายให้คุณ กรุณาเข้าสู่ระบบ DEMI เพื่อตรวจสอบ",
        "มีผู้ป่วยที่ได้รับมอบหมายให้คุณดูแล กรุณาเข้าสู่ระบบ DEMI เพื่อตรวจสอบ",
      ]);
      // The former อสม.'s own message, not sent before the assignment ended, is dropped.
      await expect(prisma.appointmentLineNotification.findFirstOrThrow({
        where: { eventKind: AppointmentLineNotificationEventKind.OSM_PATIENT_ASSIGNED, patientOsmAssignmentId: formerAssignment.id },
        select: { state: true, safeOutcome: true },
      })).resolves.toEqual({ state: AppointmentLineNotificationState.SUPPRESSED, safeOutcome: "AUTHORITY_CHANGED" });
      expect(calls.slice(callsBeforeHandoff)).toHaveLength(2);
    } finally {
      if (previousEnabled === undefined) delete process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_ENABLED;
      else process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_ENABLED = previousEnabled;
      if (previousGeneration === undefined) delete process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_GENERATION;
      else process.env.DEMI_LINE_APPOINTMENT_NOTIFICATIONS_GENERATION = previousGeneration;
    }
  });

  it("retries ambiguous Push outcomes with one retry key and exact payload, then records acceptance only", async () => {
    const subject = await createAppointmentNotificationSubject("RETRY");
    let now = new Date();
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
      now: () => now,
    });
    const calls: Array<{ lineUserId: string; text: string; retryKey: string }> = [];
    let pushCount = 0;
    const push = async (lineUserId: string, text: string, retryKey: string) => {
      calls.push({ lineUserId, text, retryKey });
      pushCount += 1;
      return pushCount === 1 ? { kind: "AMBIGUOUS_TRANSPORT_FAILURE" as const } : { kind: "DUPLICATE_ACCEPTED" as const };
    };
    const dependencies = {
      database: prisma,
      now: () => now,
      push,
      random: () => 0.5,
      batchSize: 1,
      logSummary: () => undefined,
    };
    const firstDrain = await drainAppointmentLineNotificationOutbox(dependencies);
    const retry = await prisma.appointmentLineNotification.findFirstOrThrow({ where: { appointmentId: created.appointmentId } });
    expect(firstDrain.retryScheduled).toBe(1);
    expect(retry.state).toBe(AppointmentLineNotificationState.RETRY_SCHEDULED);
    expect(retry.attemptCount).toBe(1);

    now = retry.dueAt;
    const secondDrain = await drainAppointmentLineNotificationOutbox(dependencies);
    const completed = await prisma.appointmentLineNotification.findUniqueOrThrow({ where: { id: retry.id } });
    expect(secondDrain.providerAccepted).toBe(1);
    expect(completed.state).toBe(AppointmentLineNotificationState.PROVIDER_ACCEPTED);
    expect(completed.attemptCount).toBe(2);
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[0]).toMatchObject({ lineUserId: subject.lineUserId, retryKey: retry.retryKey });
    expect(calls[0]?.text).toBe("มีนัดหมายประเภท ให้ความรู้ อัปเดตแล้ว กรุณาเข้าสู่ระบบ DEMI เพื่อตรวจสอบ");
    expect(completed.safeOutcome).toBe("DUPLICATE_ACCEPTED");

    await prisma.appointmentLineNotification.update({
      where: { id: completed.id },
      data: { terminalAt: new Date(now.getTime() - 31 * 24 * 60 * 60 * 1000) },
    });
    expect(await purgeTerminalAppointmentLineNotifications({ database: prisma, now: new Date(now.getTime() + 1), batchSize: 1 })).toBe(1);
    expect(await prisma.appointmentLineNotification.findUnique({ where: { id: completed.id } })).toBeNull();
  });

  it("ADR-0033: with Flex enabled, sends one identical card per row across retries and opens the Workspace LIFF", async () => {
    const previous = {
      liff: process.env.NEXT_PUBLIC_DEMI_LINE_LIFF_ID,
      workspace: process.env.NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID,
      channel: process.env.DEMI_LINE_LOGIN_CHANNEL_ID,
      origin: process.env.DEMI_LINE_PUBLIC_ORIGIN,
      identity: process.env.IDENTITY_HASH_SECRET,
      signing: process.env.DEMI_APP_SIGNING_SECRET,
    };
    process.env.IDENTITY_HASH_SECRET ??= "line-test-identity-hash-secret-at-least-32";
    process.env.DEMI_APP_SIGNING_SECRET ??= "line-test-app-signing-secret-distinct-at-least-32";
    process.env.DEMI_LINE_LOGIN_CHANNEL_ID = "1234567890";
    process.env.DEMI_LINE_PUBLIC_ORIGIN = "https://demi.example.org";
    process.env.NEXT_PUBLIC_DEMI_LINE_LIFF_ID = "1234567890-AbCdEfGh";
    process.env.NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID = "1234567890-WorkSpace";
    try {
      const subject = await createAppointmentNotificationSubject("FLEX");
      let now = new Date();
      const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
        database: prisma,
        now: () => now,
      });
      const flexCalls: Array<{ lineUserId: string; json: string; retryKey: string }> = [];
      const textCalls: string[] = [];
      const dependencies = {
        database: prisma,
        now: () => now,
        flexMessages: true,
        push: async (_lineUserId: string, text: string) => {
          textCalls.push(text);
          return { kind: "ACCEPTED" as const };
        },
        pushFlex: async (lineUserId: string, message: LineFlexMessage, retryKey: string) => {
          flexCalls.push({ lineUserId, json: JSON.stringify(message), retryKey });
          return flexCalls.length === 1 ? { kind: "AMBIGUOUS_TRANSPORT_FAILURE" as const } : { kind: "ACCEPTED" as const };
        },
        random: () => 0.5,
        batchSize: 1,
        logSummary: () => undefined,
      };

      expect((await drainAppointmentLineNotificationOutbox(dependencies)).retryScheduled).toBe(1);
      const retry = await prisma.appointmentLineNotification.findFirstOrThrow({ where: { appointmentId: created.appointmentId } });
      now = retry.dueAt;
      expect((await drainAppointmentLineNotificationOutbox(dependencies)).providerAccepted).toBe(1);

      expect(textCalls).toEqual([]);
      expect(flexCalls).toHaveLength(2);
      expect(flexCalls[0]).toEqual(flexCalls[1]);
      expect(flexCalls[0]).toMatchObject({ lineUserId: subject.lineUserId, retryKey: retry.retryKey });
      const message = JSON.parse(flexCalls[0]?.json ?? "{}") as LineFlexMessage;
      expect(message.type).toBe("flex");
      expect(message.altText).toMatch(/^นัดหมายใหม่: ให้ความรู้ /u);
      expect(message.contents.footer?.contents[0]).toMatchObject({
        type: "button",
        action: { type: "uri", uri: "https://liff.line.me/1234567890-WorkSpace/app/personal/appointments" },
      });
      // The Patient's own card: no name, no free text, no location detail, no ordinary web link.
      for (const forbidden of ["ผู้ป่วยทดสอบสังเคราะห์", "ห้องตรวจต้นแบบ", "หมายเหตุสำหรับการตรวจ", "demi.example.org"]) {
        expect(flexCalls[0]?.json).not.toContain(forbidden);
      }
    } finally {
      for (const [name, value] of [
        ["NEXT_PUBLIC_DEMI_LINE_LIFF_ID", previous.liff],
        ["NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID", previous.workspace],
        ["DEMI_LINE_LOGIN_CHANNEL_ID", previous.channel],
        ["DEMI_LINE_PUBLIC_ORIGIN", previous.origin],
        ["IDENTITY_HASH_SECRET", previous.identity],
        ["DEMI_APP_SIGNING_SECRET", previous.signing],
      ] as const) {
        if (value === undefined) delete process.env[name];
        else process.env[name] = value;
      }
    }
  });

  it("ADR-0033: with Flex enabled but no Workspace LIFF, records a permanent failure without calling LINE", async () => {
    const previousWorkspace = process.env.NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID;
    delete process.env.NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID;
    try {
      const subject = await createAppointmentNotificationSubject("FLEX-NO-LIFF");
      const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), { database: prisma });
      let providerCalls = 0;
      const result = await drainAppointmentLineNotificationOutbox({
        database: prisma,
        flexMessages: true,
        push: async () => { providerCalls += 1; return { kind: "ACCEPTED" as const }; },
        pushFlex: async () => { providerCalls += 1; return { kind: "ACCEPTED" as const }; },
        batchSize: 1,
        logSummary: () => undefined,
      });
      expect(result.permanentFailure).toBe(1);
      expect(providerCalls).toBe(0);
      await expect(prisma.appointmentLineNotification.findFirstOrThrow({
        where: { appointmentId: created.appointmentId },
        select: { state: true, safeOutcome: true },
      })).resolves.toEqual({ state: AppointmentLineNotificationState.PERMANENT_FAILURE, safeOutcome: "PERMANENT_HTTP_FAILURE" });
    } finally {
      if (previousWorkspace === undefined) delete process.env.NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID;
      else process.env.NEXT_PUBLIC_DEMI_LINE_WORKSPACE_LIFF_ID = previousWorkspace;
    }
  });

  it("purges only terminal notification rows older than 30 days, oldest first, in batches of at most 100", async () => {
    const subject = await createAppointmentNotificationSubject("PURGE");
    const now = new Date();
    const day = 24 * 60 * 60 * 1000;
    const ids: string[] = [];
    for (let index = 0; index < 5; index += 1) {
      const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
        database: prisma,
      });
      const row = await prisma.appointmentLineNotification.findFirstOrThrow({ where: { appointmentId: created.appointmentId }, select: { id: true } });
      ids.push(row.id);
    }
    const fixtures: Array<[AppointmentLineNotificationState, Date | null]> = [
      [AppointmentLineNotificationState.PROVIDER_ACCEPTED, new Date(now.getTime() - 40 * day)],
      [AppointmentLineNotificationState.SUPPRESSED, new Date(now.getTime() - 35 * day)],
      [AppointmentLineNotificationState.OUTCOME_UNKNOWN, new Date(now.getTime() - 31 * day)],
      [AppointmentLineNotificationState.PERMANENT_FAILURE, new Date(now.getTime() - 30 * day)],
      [AppointmentLineNotificationState.RETRY_SCHEDULED, null],
    ];
    for (const [index, [state, terminalAt]] of fixtures.entries()) {
      await prisma.appointmentLineNotification.update({ where: { id: ids[index] }, data: { state, terminalAt } });
    }

    await expect(purgeTerminalAppointmentLineNotifications({ database: prisma, now, batchSize: 101 })).rejects.toBeInstanceOf(RangeError);
    expect(await purgeTerminalAppointmentLineNotifications({ database: prisma, now, batchSize: 2 })).toBe(2);
    expect((await prisma.appointmentLineNotification.findMany({ where: { id: { in: ids } }, select: { id: true } })).map(({ id }) => id).sort())
      .toEqual(ids.slice(2).sort());
    expect(await purgeTerminalAppointmentLineNotifications({ database: prisma, now })).toBe(1);
    expect(await purgeTerminalAppointmentLineNotifications({ database: prisma, now })).toBe(0);
    expect((await prisma.appointmentLineNotification.findMany({ where: { id: { in: ids } }, select: { id: true } })).map(({ id }) => id).sort())
      .toEqual([ids[3], ids[4]].sort());
  });

  it("bounds repeated temporary Push rate limits to three attempts with the same key and payload", async () => {
    const subject = await createAppointmentNotificationSubject("RATE_LIMIT");
    let now = new Date();
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
      now: () => now,
    });
    const calls: Array<{ lineUserId: string; text: string; retryKey: string }> = [];
    const dependencies = {
      database: prisma,
      now: () => now,
      push: async (lineUserId: string, text: string, retryKey: string) => {
        calls.push({ lineUserId, text, retryKey });
        return { kind: "RETRYABLE_HTTP_FAILURE" as const };
      },
      random: () => 0.5,
      batchSize: 1,
      logSummary: () => undefined,
    };

    const firstDrain = await drainAppointmentLineNotificationOutbox(dependencies);
    let notification = await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: created.appointmentId },
    });
    expect(firstDrain.retryScheduled).toBe(1);
    expect(notification.attemptCount).toBe(1);

    now = notification.dueAt;
    const secondDrain = await drainAppointmentLineNotificationOutbox(dependencies);
    notification = await prisma.appointmentLineNotification.findUniqueOrThrow({ where: { id: notification.id } });
    expect(secondDrain.retryScheduled).toBe(1);
    expect(notification.attemptCount).toBe(2);

    now = notification.dueAt;
    const thirdDrain = await drainAppointmentLineNotificationOutbox(dependencies);
    notification = await prisma.appointmentLineNotification.findUniqueOrThrow({ where: { id: notification.id } });
    expect(thirdDrain.permanentFailure).toBe(1);
    expect(notification.state).toBe(AppointmentLineNotificationState.PERMANENT_FAILURE);
    expect(notification.safeOutcome).toBe("TRANSIENT_HTTP_FAILURE");
    expect(notification.attemptCount).toBe(3);

    const afterExhaustion = await drainAppointmentLineNotificationOutbox(dependencies);
    expect(afterExhaustion.claimed).toBe(0);
    expect(calls).toHaveLength(3);
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[1]).toEqual(calls[2]);
    expect(calls[0]).toMatchObject({ lineUserId: subject.lineUserId, retryKey: notification.retryKey });
    expect(calls[0]?.text).toBe("มีนัดหมายประเภท ให้ความรู้ อัปเดตแล้ว กรุณาเข้าสู่ระบบ DEMI เพื่อตรวจสอบ");
  });

  it("releases a monthly-quota Push 429 without spending an attempt and stops the drain", async () => {
    const first = await createAppointmentNotificationSubject("QUOTA-FIRST");
    const second = await createAppointmentNotificationSubject("QUOTA-SECOND");
    const now = new Date();
    const firstCreated = await createAppointment(first.owner, appointmentInput(first.patient.relationshipId), { database: prisma, now: () => now });
    const secondCreated = await createAppointment(second.owner, appointmentInput(second.patient.relationshipId), {
      database: prisma, now: () => new Date(now.getTime() + 1),
    });
    let quotaExhausted = true;
    const calls: string[] = [];
    const dependencies = {
      database: prisma,
      now: () => new Date(now.getTime() + 1_000),
      push: async (lineUserId: string, _text: string, retryKey: string) => {
        calls.push(`${lineUserId}:${retryKey}`);
        return quotaExhausted ? { kind: "QUOTA_EXHAUSTED" as const } : { kind: "ACCEPTED" as const };
      },
      logSummary: () => undefined,
    };
    const rows = async () => prisma.appointmentLineNotification.findMany({
      where: { appointmentId: { in: [firstCreated.appointmentId, secondCreated.appointmentId] } },
      orderBy: { dueAt: "asc" },
    });
    const [firstBefore, secondBefore] = await rows();

    const exhausted = await drainAppointmentLineNotificationOutbox(dependencies);

    expect(exhausted).toMatchObject({ claimed: 1, quotaExhausted: 1, providerAccepted: 0, retryScheduled: 0, permanentFailure: 0, remainingDue: 2 });
    expect(calls).toEqual([`${first.lineUserId}:${firstBefore?.retryKey}`]);
    const [firstAfter, secondAfter] = await rows();
    expect(firstAfter).toMatchObject({
      state: AppointmentLineNotificationState.PENDING,
      attemptCount: 0,
      firstAttemptAt: null,
      lastAttemptAt: null,
      safeOutcome: firstBefore?.safeOutcome ?? null,
      leaseToken: null,
      leaseExpiresAt: null,
      terminalAt: null,
      dueAt: firstBefore?.dueAt,
    });
    // The drain stopped: the second due row was never claimed.
    expect(secondAfter).toMatchObject({ state: AppointmentLineNotificationState.PENDING, attemptCount: 0, updatedAt: secondBefore?.updatedAt });

    quotaExhausted = false;
    expect(await drainAppointmentLineNotificationOutbox(dependencies)).toMatchObject({ providerAccepted: 2, quotaExhausted: 0, remainingDue: 0 });
    expect(calls[1]).toBe(calls[0]);
    expect(await rows()).toMatchObject([
      { state: AppointmentLineNotificationState.PROVIDER_ACCEPTED, attemptCount: 1 },
      { state: AppointmentLineNotificationState.PROVIDER_ACCEPTED, attemptCount: 1 },
    ]);
  });

  it("restores a prior retry's attempt fields when a later Push meets the monthly quota", async () => {
    const subject = await createAppointmentNotificationSubject("QUOTA-RETRY");
    let now = new Date();
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), { database: prisma, now: () => now });
    let response: "RETRYABLE_HTTP_FAILURE" | "QUOTA_EXHAUSTED" = "RETRYABLE_HTTP_FAILURE";
    const dependencies = {
      database: prisma, now: () => now, random: () => 0.5, batchSize: 1, logSummary: () => undefined,
      push: async () => ({ kind: response }),
    };
    expect((await drainAppointmentLineNotificationOutbox(dependencies)).retryScheduled).toBe(1);
    const retrying = await prisma.appointmentLineNotification.findFirstOrThrow({ where: { appointmentId: created.appointmentId } });
    expect(retrying).toMatchObject({ state: AppointmentLineNotificationState.RETRY_SCHEDULED, attemptCount: 1, safeOutcome: "TRANSIENT_HTTP_FAILURE" });

    now = retrying.dueAt;
    response = "QUOTA_EXHAUSTED";
    expect(await drainAppointmentLineNotificationOutbox(dependencies)).toMatchObject({ claimed: 1, quotaExhausted: 1, retryScheduled: 0 });
    expect(await prisma.appointmentLineNotification.findUniqueOrThrow({ where: { id: retrying.id } })).toMatchObject({
      state: AppointmentLineNotificationState.RETRY_SCHEDULED,
      attemptCount: 1,
      firstAttemptAt: retrying.firstAttemptAt,
      lastAttemptAt: retrying.lastAttemptAt,
      safeOutcome: "TRANSIENT_HTTP_FAILURE",
      dueAt: retrying.dueAt,
      leaseToken: null,
      terminalAt: null,
    });
  });

  it.each((["CREATED", "RESCHEDULED", "CANCELLED", "OSM_APPOINTMENT_ASSIGNED", "OSM_RESCHEDULE_REQUESTED"] as const)
    .flatMap((eventKind) => ([
      [eventKind, "at", 0, false],
      [eventKind, "1 ms after", 1, false],
      [eventKind, "1 ms before", -1, true],
    ] as const)))("%s with the drain clock %s scheduledAt (offset %i ms) delivers=%s", async (eventKind, _when, offsetMs, delivers) => {
    const queued = await queueAppointmentBoundNotification(eventKind);
    const now = new Date(queued.scheduledAt.getTime() + offsetMs);
    const retryKeys: string[] = [];
    const dependencies = {
      database: prisma, now: () => now, batchSize: 10, logSummary: () => undefined,
      push: async (_lineUserId: string, _text: string, retryKey: string) => { retryKeys.push(retryKey); return { kind: "ACCEPTED" as const }; },
    };
    while ((await drainAppointmentLineNotificationOutbox(dependencies)).claimed > 0) { /* drain every due row of the fixture */ }

    const row = await prisma.appointmentLineNotification.findUniqueOrThrow({ where: { id: queued.notificationId } });
    if (delivers) {
      expect(row).toMatchObject({ state: AppointmentLineNotificationState.PROVIDER_ACCEPTED, attemptCount: 1 });
      expect(retryKeys).toContain(queued.retryKey);
    } else {
      expect(row).toMatchObject({ state: AppointmentLineNotificationState.SUPPRESSED, safeOutcome: "DELIVERY_WINDOW_EXPIRED", attemptCount: 0, terminalAt: now });
      expect(retryKeys).not.toContain(queued.retryKey);
    }
  });

  it("suppresses at the final eligibility check when the appointment starts after the first check", async () => {
    // One LINE-ready recipient, so the single claim is this row.
    const subject = await createAppointmentNotificationSubject("DW-FINAL");
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), { database: prisma });
    const row = await prisma.appointmentLineNotification.findFirstOrThrow({ where: { appointmentId: created.appointmentId }, select: { id: true } });
    const { scheduledAt } = await prisma.patientAppointment.findUniqueOrThrow({ where: { id: created.appointmentId }, select: { scheduledAt: true } });
    const queued = { notificationId: row.id, scheduledAt };
    let now = new Date(queued.scheduledAt.getTime() - 1_000);
    let budgetChecks = 0;
    const retryKeys: string[] = [];
    const result = await drainAppointmentLineNotificationOutbox({
      database: prisma,
      now: () => now,
      batchSize: 1,
      logSummary: () => undefined,
      // The second budget check runs after the first eligibility check and just before the reservation.
      shouldContinue: () => {
        budgetChecks += 1;
        if (budgetChecks === 2) now = queued.scheduledAt;
        return true;
      },
      push: async (_lineUserId: string, _text: string, retryKey: string) => { retryKeys.push(retryKey); return { kind: "ACCEPTED" as const }; },
    });
    expect(result).toMatchObject({ claimed: 1, suppressed: 1, providerAccepted: 0 });
    expect(retryKeys).toEqual([]);
    // As for any final-check suppression, the reserved attempt stays recorded on the terminal row.
    expect(await prisma.appointmentLineNotification.findUniqueOrThrow({ where: { id: queued.notificationId } })).toMatchObject({
      state: AppointmentLineNotificationState.SUPPRESSED, safeOutcome: "DELIVERY_WINDOW_EXPIRED", attemptCount: 1,
      firstAttemptAt: queued.scheduledAt, terminalAt: queued.scheduledAt,
    });
  });

  it("does not limit OSM_PATIENT_ASSIGNED by any appointment time", async () => {
    const subject = await createAppointmentNotificationSubject("DW-ASSIGNED");
    const osm = await createOsmActor(subject.hospitalId);
    const lineUserId = `U${randomUUID().replace(/-/gu, "")}`;
    await prisma.lineAccountBinding.create({ data: {
      userId: osm.userId, lineUserId, lineSubjectFingerprint: createHash("sha256").update(lineUserId).digest("hex"),
      lineSubjectFingerprintKeyId: "delivery-window-v1", reachability: LineReachability.FRIEND, reachabilityObservedAt: new Date(),
    } });
    await setOwnAppointmentLineNotificationPreference(osm.actor, true, { database: prisma });
    await assignOsmToPatient(subject.owner, { patientHospitalRelationshipId: subject.patient.relationshipId, osmUserId: osm.userId }, { database: prisma });
    const assignment = await prisma.patientOsmAssignment.findFirstOrThrow({
      where: { patientHospitalRelationshipId: subject.patient.relationshipId, endedAt: null }, select: { id: true },
    });
    const calls: string[] = [];
    await drainAppointmentLineNotificationOutbox({
      database: prisma, now: () => new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), batchSize: 10, logSummary: () => undefined,
      push: async (to: string) => { calls.push(to); return { kind: "ACCEPTED" as const }; },
    });
    expect(calls).toEqual([lineUserId]);
    expect(await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { eventKind: AppointmentLineNotificationEventKind.OSM_PATIENT_ASSIGNED, patientOsmAssignmentId: assignment.id },
      select: { state: true },
    })).toEqual({ state: AppointmentLineNotificationState.PROVIDER_ACCEPTED });
  });

  it("suppresses a quota-held CREATED row once its appointment has started, without a second Push", async () => {
    const subject = await createAppointmentNotificationSubject("DW-QUOTA");
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), { database: prisma });
    const { scheduledAt } = await prisma.patientAppointment.findUniqueOrThrow({ where: { id: created.appointmentId }, select: { scheduledAt: true } });
    let now = new Date();
    let calls = 0;
    const dependencies = {
      database: prisma, now: () => now, logSummary: () => undefined,
      push: async () => { calls += 1; return { kind: "QUOTA_EXHAUSTED" as const }; },
    };
    expect(await drainAppointmentLineNotificationOutbox(dependencies)).toMatchObject({ quotaExhausted: 1, suppressed: 0 });
    expect(calls).toBe(1);

    now = new Date(scheduledAt.getTime() + 60_000);
    expect(await drainAppointmentLineNotificationOutbox(dependencies)).toMatchObject({ claimed: 1, suppressed: 1, quotaExhausted: 0, remainingDue: 0 });
    expect(calls).toBe(1);
    expect(await prisma.appointmentLineNotification.findFirstOrThrow({ where: { appointmentId: created.appointmentId } })).toMatchObject({
      state: AppointmentLineNotificationState.SUPPRESSED, safeOutcome: "DELIVERY_WINDOW_EXPIRED", terminalAt: now, attemptCount: 0,
    });
  });

  it("records a permanent provider rejection separately from exhausted transient retries", async () => {
    const subject = await createAppointmentNotificationSubject("PERMANENT-REJECTION");
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
    });

    const result = await drainAppointmentLineNotificationOutbox({
      database: prisma,
      push: async () => ({ kind: "PERMANENT_FAILURE" }),
      logSummary: () => undefined,
    });
    const notification = await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: created.appointmentId },
      select: { state: true, safeOutcome: true, attemptCount: true },
    });

    expect(result.permanentFailure).toBe(1);
    expect(notification).toEqual({
      state: AppointmentLineNotificationState.PERMANENT_FAILURE,
      safeOutcome: "PERMANENT_HTTP_FAILURE",
      attemptCount: 1,
    });
  });

  it("preserves an ambiguous Push outcome while later rate-limit responses exhaust retries", async () => {
    const subject = await createAppointmentNotificationSubject("AMBIGUOUS-RATE-LIMIT");
    let now = new Date();
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
      now: () => now,
    });
    let pushCount = 0;
    const dependencies = {
      database: prisma,
      now: () => now,
      push: async () => {
        pushCount += 1;
        return pushCount === 1
          ? { kind: "AMBIGUOUS_TRANSPORT_FAILURE" as const }
          : { kind: "RETRYABLE_HTTP_FAILURE" as const };
      },
      random: () => 0.5,
      batchSize: 1,
      logSummary: () => undefined,
    };

    await drainAppointmentLineNotificationOutbox(dependencies);
    let notification = await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: created.appointmentId },
    });
    expect(notification.safeOutcome).toBe("AMBIGUOUS_TRANSPORT_FAILURE");

    now = notification.dueAt;
    await drainAppointmentLineNotificationOutbox(dependencies);
    notification = await prisma.appointmentLineNotification.findUniqueOrThrow({ where: { id: notification.id } });
    expect(notification.state).toBe(AppointmentLineNotificationState.RETRY_SCHEDULED);
    expect(notification.safeOutcome).toBe("AMBIGUOUS_TRANSPORT_FAILURE");

    now = notification.dueAt;
    const finalDrain = await drainAppointmentLineNotificationOutbox(dependencies);
    notification = await prisma.appointmentLineNotification.findUniqueOrThrow({ where: { id: notification.id } });
    expect(finalDrain.unknownOutcome).toBe(1);
    expect(notification.state).toBe(AppointmentLineNotificationState.OUTCOME_UNKNOWN);
    expect(notification.safeOutcome).toBe("AMBIGUOUS_TRANSPORT_FAILURE");
    expect(notification.attemptCount).toBe(3);
  });

  it("preserves an unobserved reserved attempt across lease recovery and later rate limits", async () => {
    const subject = await createAppointmentNotificationSubject("LEASE-UNKNOWN-OUTCOME");
    let now = new Date();
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
      now: () => now,
    });
    let signalProvider: (() => void) | null = null;
    let releaseFirst: ((value: { kind: "ACCEPTED" }) => void) | null = null;
    const providerEntered = new Promise<void>((resolve) => { signalProvider = resolve; });
    let providerCalls = 0;
    const dependencies = {
      database: prisma,
      now: () => now,
      push: async () => {
        providerCalls += 1;
        if (providerCalls === 1) {
          signalProvider?.();
          return new Promise<{ kind: "ACCEPTED" }>((resolve) => { releaseFirst = resolve; });
        }
        return { kind: "RETRYABLE_HTTP_FAILURE" as const };
      },
      random: () => 0.5,
      batchSize: 1,
      logSummary: () => undefined,
    };

    const firstWorker = drainAppointmentLineNotificationOutbox(dependencies);
    await providerEntered;
    let notification = await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: created.appointmentId },
    });
    expect(notification.safeOutcome).toBe("PROCESS_OUTCOME_UNKNOWN");

    now = notification.leaseExpiresAt ?? now;
    const recoveredWorker = await drainAppointmentLineNotificationOutbox(dependencies);
    notification = await prisma.appointmentLineNotification.findUniqueOrThrow({ where: { id: notification.id } });
    expect(recoveredWorker.retryScheduled).toBe(1);
    expect(notification.safeOutcome).toBe("AMBIGUOUS_TRANSPORT_FAILURE");

    now = notification.dueAt;
    const finalWorker = await drainAppointmentLineNotificationOutbox(dependencies);
    notification = await prisma.appointmentLineNotification.findUniqueOrThrow({ where: { id: notification.id } });
    expect(finalWorker.unknownOutcome).toBe(1);
    expect(notification.state).toBe(AppointmentLineNotificationState.OUTCOME_UNKNOWN);
    expect(notification.safeOutcome).toBe("AMBIGUOUS_TRANSPORT_FAILURE");
    expect(notification.attemptCount).toBe(3);

    const completeFirst = releaseFirst as ((value: { kind: "ACCEPTED" }) => void) | null;
    if (!completeFirst) throw new Error("Expected the first provider attempt to be waiting");
    completeFirst({ kind: "ACCEPTED" });
    await firstWorker;
    notification = await prisma.appointmentLineNotification.findUniqueOrThrow({ where: { id: notification.id } });
    expect(notification.state).toBe(AppointmentLineNotificationState.OUTCOME_UNKNOWN);
    expect(providerCalls).toBe(3);
  });

  it("suppresses stale, opted-out, unlinked, and relinked intents before Push", async () => {
    const subject = await createAppointmentNotificationSubject("REVOKE");
    const base = new Date();
    const first = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
      now: () => base,
    });
    await setOwnAppointmentLineNotificationPreference(subject.patientActor, false, { database: prisma, now: () => base });
    let providerCalls = 0;
    const drain = (now: Date) => drainAppointmentLineNotificationOutbox({
      database: prisma,
      now: () => now,
      push: async () => { providerCalls += 1; return { kind: "ACCEPTED" }; },
      logSummary: () => undefined,
    });
    await drain(base);
    expect(await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: first.appointmentId }, select: { state: true, safeOutcome: true },
    })).toEqual({ state: AppointmentLineNotificationState.SUPPRESSED, safeOutcome: "OPT_IN_REVOKED" });

    await setOwnAppointmentLineNotificationPreference(subject.patientActor, true, { database: prisma, now: () => base });
    const relinkedIntent = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
      now: () => base,
    });
    await prisma.lineAccountBinding.update({
      where: { id: subject.bindingId },
      data: { unlinkedAt: base, lineUserId: null, lifecycleVersion: { increment: 1 }, reachability: LineReachability.UNKNOWN, reachabilityObservedAt: null },
    });
    const noBindingPreference = await getOwnAppointmentLineNotificationPreference(subject.patientActor, prisma);
    expect(noBindingPreference).toEqual({ enabled: false, canEnable: false });
    await prisma.lineAccountBinding.update({
      where: { id: subject.bindingId },
      data: { unlinkedAt: null, lineUserId: subject.lineUserId, reachability: LineReachability.FRIEND, reachabilityObservedAt: base },
    });
    await setOwnAppointmentLineNotificationPreference(subject.patientActor, true, { database: prisma, now: () => base });
    await drain(base);
    const relinkedOutcome = await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: relinkedIntent.appointmentId }, select: { state: true, safeOutcome: true },
    });
    expect(relinkedOutcome).toEqual({ state: AppointmentLineNotificationState.SUPPRESSED, safeOutcome: "LINE_INELIGIBLE" });
    expect(providerCalls).toBe(0);
  });

  it("suppresses an appointment intent when the exact relationship resolves to a different Patient User", async () => {
    const subject = await createAppointmentNotificationSubject("IDENTITY-SCOPE");
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
    });
    sequence += 1;
    const replacementPerson = await prisma.person.create({
      data: {
        identityKeyHash: `appointment-replacement-patient-${sequence}`,
        givenName: "Synthetic replacement",
        familyName: String(sequence),
      },
      select: { id: true },
    });
    const replacementUser = await prisma.user.create({
      data: { personId: replacementPerson.id, status: UserStatus.ACTIVE, authSubject: randomUUID() },
      select: { id: true },
    });
    await prisma.userRole.create({ data: { userId: replacementUser.id, role: Role.PATIENT } });
    const relationship = await prisma.patientHospitalRelationship.findUniqueOrThrow({
      where: { id: subject.patient.relationshipId },
      select: { patientProfileId: true },
    });
    await prisma.patientProfile.update({
      where: { id: relationship.patientProfileId },
      data: { personId: replacementPerson.id },
    });

    let providerCalls = 0;
    await drainAppointmentLineNotificationOutbox({
      database: prisma,
      push: async () => { providerCalls += 1; return { kind: "ACCEPTED" }; },
      logSummary: () => undefined,
    });
    expect(await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: created.appointmentId },
      select: { state: true, safeOutcome: true, recipientUserId: true },
    })).toEqual({
      state: AppointmentLineNotificationState.SUPPRESSED,
      safeOutcome: "AUTHORITY_CHANGED",
      recipientUserId: subject.patient.userId,
    });
    expect(providerCalls).toBe(0);
  });

  it("denies both reactive and proactive Patient access after the Patient role is revoked", async () => {
    const subject = await createAppointmentNotificationSubject("ROLE-REVOKED");
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
    });
    await prisma.userRole.deleteMany({
      where: { userId: subject.patient.userId, role: Role.PATIENT },
    });

    const reactiveReplies: string[] = [];
    const reactiveResult = await executeLineReactiveAppointment({
      intent: "PATIENT_NEXT_APPOINTMENT",
      webhookEventId: "01ARZ3NDEKTSV4RRFFQ69G5F10",
      eventOccurredAt: new Date(),
      localExecutionDeadline: 45_000,
      lineUserId: subject.lineUserId,
      replyToken: "synthetic-reactive-reply-token",
      isRedelivery: false,
    }, {
      database: prisma,
      monotonicNow: () => 0,
      replyMessages: async (_replyToken, messages) => {
        for (const message of messages) reactiveReplies.push(message.type === "text" ? message.text : JSON.stringify(message));
      },
    });

    let providerCalls = 0;
    await drainAppointmentLineNotificationOutbox({
      database: prisma,
      push: async () => { providerCalls += 1; return { kind: "ACCEPTED" }; },
      logSummary: () => undefined,
    });

    expect(reactiveResult).toBe("REFUSED_INELIGIBLE");
    expect(reactiveReplies).toHaveLength(1);
    expect(reactiveReplies[0]).not.toContain("โรงพยาบาล Appointment");
    expect(await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: created.appointmentId },
      select: { state: true, safeOutcome: true },
    })).toEqual({ state: AppointmentLineNotificationState.SUPPRESSED, safeOutcome: "AUTHORITY_CHANGED" });
    expect(providerCalls).toBe(0);
  });

  it("suppresses an appointment intent when its Hospital is no longer active", async () => {
    const subject = await createAppointmentNotificationSubject("HOSPITAL-SCOPE");
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
    });
    await prisma.hospital.update({
      where: { id: subject.hospitalId },
      data: { status: HospitalStatus.SUSPENDED },
    });

    let providerCalls = 0;
    await drainAppointmentLineNotificationOutbox({
      database: prisma,
      push: async () => { providerCalls += 1; return { kind: "ACCEPTED" }; },
      logSummary: () => undefined,
    });
    expect(await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: created.appointmentId },
      select: { state: true, safeOutcome: true },
    })).toEqual({ state: AppointmentLineNotificationState.SUPPRESSED, safeOutcome: "AUTHORITY_CHANGED" });
    expect(providerCalls).toBe(0);
  });

  it("suppresses a superseded source version while the current reschedule remains eligible", async () => {
    const subject = await createAppointmentNotificationSubject("STALE-SOURCE");
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
    });
    await rescheduleAppointment(subject.owner, rescheduleInput(
      subject.patient.relationshipId,
      created.appointmentId,
      created.updatedAt,
    ), {
      database: prisma,
    });
    let providerCalls = 0;
    await drainAppointmentLineNotificationOutbox({
      database: prisma,
      push: async () => { providerCalls += 1; return { kind: "ACCEPTED" }; },
      logSummary: () => undefined,
    });
    expect(await prisma.appointmentLineNotification.findMany({
      where: { appointmentId: created.appointmentId },
      orderBy: { sourceUpdatedAt: "asc" },
      select: { eventKind: true, state: true, safeOutcome: true },
    })).toEqual([
      { eventKind: AppointmentLineNotificationEventKind.CREATED, state: AppointmentLineNotificationState.SUPPRESSED, safeOutcome: "STALE_SOURCE" },
      { eventKind: AppointmentLineNotificationEventKind.RESCHEDULED, state: AppointmentLineNotificationState.PROVIDER_ACCEPTED, safeOutcome: "ACCEPTED" },
    ]);
    expect(providerCalls).toBe(1);
  });

  it("drains pending notification work during concurrent delivery without release cutover suppression", async () => {
    const subject = await createAppointmentNotificationSubject("CONCURRENT-CUTOVER");
    let now = new Date();
    const first = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
      now: () => now,
    });
    now = new Date(now.getTime() + 1_000);
    const second = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
      now: () => now,
    });
    let releaseFirst: ((value: { kind: "ACCEPTED" }) => void) | null = null;
    let signalProvider: () => void = () => undefined;
    const providerEntered = new Promise<void>((resolve) => { signalProvider = resolve; });
    let calls = 0;
    const dependencies = {
      database: prisma,
      now: () => now,
      batchSize: 1,
      push: async () => {
        calls += 1;
        if (calls === 1) {
          signalProvider();
          return new Promise<{ kind: "ACCEPTED" }>((resolve) => { releaseFirst = resolve; });
        }
        return { kind: "ACCEPTED" as const };
      },
      logSummary: () => undefined,
    };
    const inFlight = drainAppointmentLineNotificationOutbox(dependencies);
    await providerEntered;
    const secondDrain = await drainAppointmentLineNotificationOutbox(dependencies);
    expect(secondDrain.providerAccepted).toBe(1);
    const completePush = releaseFirst as ((value: { kind: "ACCEPTED" }) => void) | null;
    if (!completePush) throw new Error("Expected the first provider attempt to be in flight");
    completePush({ kind: "ACCEPTED" });
    await inFlight;

    const outcomes = await prisma.appointmentLineNotification.findMany({
      where: { appointmentId: { in: [first.appointmentId, second.appointmentId] } },
      orderBy: { createdAt: "asc" },
      select: { state: true, safeOutcome: true },
    });
    expect(outcomes).toEqual([
      { state: AppointmentLineNotificationState.PROVIDER_ACCEPTED, safeOutcome: "ACCEPTED" },
      { state: AppointmentLineNotificationState.PROVIDER_ACCEPTED, safeOutcome: "ACCEPTED" },
    ]);
    expect(calls).toBe(2);
  });

  it("keeps opt-out and unlink/relink races from authorizing a later retry", async () => {
    const subject = await createAppointmentNotificationSubject("PREFERENCE-RACE");
    let now = new Date();
    const firstAppointment = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
      now: () => now,
    });
    let releaseFirst: ((value: { kind: "AMBIGUOUS_TRANSPORT_FAILURE" }) => void) | null = null;
    let signalProvider: () => void = () => undefined;
    let providerEntered = new Promise<void>((resolve) => { signalProvider = resolve; });
    let providerCalls = 0;
    const dependencies = {
      database: prisma,
      now: () => now,
      batchSize: 1,
      push: async () => {
        providerCalls += 1;
        signalProvider();
        return new Promise<{ kind: "AMBIGUOUS_TRANSPORT_FAILURE" }>((resolve) => { releaseFirst = resolve; });
      },
      logSummary: () => undefined,
    };
    const optOutRace = drainAppointmentLineNotificationOutbox(dependencies);
    await providerEntered;
    await setOwnAppointmentLineNotificationPreference(subject.patientActor, false, { database: prisma, now: () => now });
    const finishFirst = releaseFirst as ((value: { kind: "AMBIGUOUS_TRANSPORT_FAILURE" }) => void) | null;
    if (!finishFirst) throw new Error("Expected the first provider attempt to be in flight");
    finishFirst({ kind: "AMBIGUOUS_TRANSPORT_FAILURE" });
    await optOutRace;
    const optedOutRow = await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: firstAppointment.appointmentId },
      select: { dueAt: true },
    });
    now = optedOutRow.dueAt;
    const afterOptOut = await drainAppointmentLineNotificationOutbox(dependencies);
    expect(afterOptOut.suppressed).toBe(1);
    expect(providerCalls).toBe(1);

    await setOwnAppointmentLineNotificationPreference(subject.patientActor, true, { database: prisma, now: () => now });
    const secondAppointment = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
      now: () => now,
    });
    releaseFirst = null;
    providerEntered = new Promise<void>((resolve) => { signalProvider = resolve; });
    const relinkRace = drainAppointmentLineNotificationOutbox(dependencies);
    await providerEntered;
    await prisma.lineAccountBinding.update({
      where: { id: subject.bindingId },
      data: {
        unlinkedAt: now,
        lineUserId: null,
        lifecycleVersion: { increment: 1 },
        reachability: LineReachability.UNKNOWN,
        reachabilityObservedAt: null,
      },
    });
    await prisma.lineAccountBinding.update({
      where: { id: subject.bindingId },
      data: {
        unlinkedAt: null,
        lineUserId: subject.lineUserId,
        reachability: LineReachability.FRIEND,
        reachabilityObservedAt: now,
      },
    });
    await setOwnAppointmentLineNotificationPreference(subject.patientActor, true, { database: prisma, now: () => now });
    const finishRelink = releaseFirst as ((value: { kind: "AMBIGUOUS_TRANSPORT_FAILURE" }) => void) | null;
    if (!finishRelink) throw new Error("Expected the relink-race provider attempt to be in flight");
    finishRelink({ kind: "AMBIGUOUS_TRANSPORT_FAILURE" });
    await relinkRace;
    const relinkedRow = await prisma.appointmentLineNotification.findFirstOrThrow({
      where: { appointmentId: secondAppointment.appointmentId },
      select: { dueAt: true },
    });
    now = relinkedRow.dueAt;
    const afterRelink = await drainAppointmentLineNotificationOutbox(dependencies);
    expect(afterRelink.suppressed).toBe(1);
    expect(providerCalls).toBe(2);
    expect(await prisma.appointmentLineNotification.findMany({
      where: { appointmentId: { in: [firstAppointment.appointmentId, secondAppointment.appointmentId] } },
      orderBy: { createdAt: "asc" },
      select: { state: true, safeOutcome: true },
    })).toEqual([
      { state: AppointmentLineNotificationState.SUPPRESSED, safeOutcome: "OPT_IN_REVOKED" },
      { state: AppointmentLineNotificationState.SUPPRESSED, safeOutcome: "LINE_INELIGIBLE" },
    ]);
  });

  it.each([2, 3])("returns an undispatched appointment lease on budget check %i and recovers it", async (stopAt) => {
    const subject = await createAppointmentNotificationSubject("BUDGET");
    const now = new Date();
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma, now: () => now,
    });
    let checks = 0;
    let calls = 0;
    const dependencies = { database: prisma, now: () => now,
      push: async () => { calls++; return { kind: "ACCEPTED" as const }; }, logSummary: () => undefined };
    const stopped = await drainAppointmentLineNotificationOutbox({ ...dependencies, shouldContinue: () => ++checks < stopAt });
    expect(stopped).toMatchObject({ claimed: 1, providerAccepted: 0, remainingDue: 1 });
    expect(calls).toBe(0);
    expect(await prisma.appointmentLineNotification.findFirstOrThrow({ where: { appointmentId: created.appointmentId } }))
      .toMatchObject({ state: "PENDING", attemptCount: 0, firstAttemptAt: null, leaseToken: null });
    expect(await drainAppointmentLineNotificationOutbox(dependencies)).toMatchObject({ providerAccepted: 1, remainingDue: 0 });
    expect(calls).toBe(1);
  });

  it("allows only one active worker claim and fences a stale worker after lease expiry", async () => {
    const subject = await createAppointmentNotificationSubject("FENCING");
    let now = new Date();
    const created = await createAppointment(subject.owner, appointmentInput(subject.patient.relationshipId), {
      database: prisma,
      now: () => now,
    });
    let resolveFirst: ((value: { kind: "AMBIGUOUS_TRANSPORT_FAILURE" }) => void) | null = null;
    let callCount = 0;
    const calls: Array<{ lineUserId: string; text: string; retryKey: string }> = [];
    const push = (lineUserId: string, text: string, retryKey: string) => {
      calls.push({ lineUserId, text, retryKey });
      callCount += 1;
      if (callCount === 1) {
        enteredProvider();
        return new Promise<{ kind: "AMBIGUOUS_TRANSPORT_FAILURE" }>((resolve) => { resolveFirst = resolve; });
      }
      return Promise.resolve({ kind: "ACCEPTED" as const });
    };
    const deps = {
      database: prisma,
      now: () => now,
      push,
      batchSize: 1,
      logSummary: () => undefined,
    };
    let enteredProvider = (): void => undefined;
    const providerEntered = new Promise<void>((resolve) => { enteredProvider = resolve; });
    const firstWorker = drainAppointmentLineNotificationOutbox(deps);
    await providerEntered;
    const overlapping = await drainAppointmentLineNotificationOutbox(deps);
    expect(overlapping.claimed).toBe(0);
    now = new Date(now.getTime() + 31_000);
    const replacementWorker = await drainAppointmentLineNotificationOutbox(deps);
    expect(replacementWorker.providerAccepted).toBe(1);
    const finishFirst = resolveFirst as ((value: { kind: "AMBIGUOUS_TRANSPORT_FAILURE" }) => void) | null;
    if (!finishFirst) throw new Error("Expected the first provider attempt to be waiting");
    finishFirst({ kind: "AMBIGUOUS_TRANSPORT_FAILURE" });
    await firstWorker;

    const settled = await prisma.appointmentLineNotification.findFirstOrThrow({ where: { appointmentId: created.appointmentId } });
    expect(settled.state).toBe(AppointmentLineNotificationState.PROVIDER_ACCEPTED);
    expect(settled.attemptCount).toBe(2);
    expect(callCount).toBe(2);
    expect(calls[0]).toEqual(calls[1]);
  });

  it("authenticates internal worker invocations and rejects a replayed timestamp", async () => {
    const now = new Date();
    const secret = "synthetic-internal-worker-secret-with-over-32-characters";
    const timestamp = String(now.getTime());
    const nonce = randomUUID();
    const signature = signAppointmentLineNotificationInvocation({ timestamp, nonce, secret });
    const headers = { timestamp, nonce, signature };

    await expect(verifyAndConsumeAppointmentLineNotificationInvocation(headers, { database: prisma, now, secret }))
      .resolves.toBeUndefined();
    await expect(verifyAndConsumeAppointmentLineNotificationInvocation(headers, { database: prisma, now, secret }))
      .rejects.toBeInstanceOf(ConflictError);
    await expect(verifyAndConsumeAppointmentLineNotificationInvocation(
      { ...headers, signature: "0".repeat(64) },
      { database: prisma, now: new Date(now.getTime() + 1), secret },
    )).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("AF-1 scopes the work appointment list to active direct and current OSM access", async () => {
    const hospitalA = await createHospital("AF1-A");
    const hospitalB = await createHospital("AF1-B");
    const ownerA = await createHospitalActor({ hospitalId: hospitalA.id, membershipType: MembershipType.OWNER });
    const ownerB = await createHospitalActor({ hospitalId: hospitalB.id, membershipType: MembershipType.OWNER });
    const doctorA = await createHospitalActor({ hospitalId: hospitalA.id, profession: Profession.DOCTOR });
    const patientA = await provisionPatient(ownerA.actor, {
      identity: { namespace: "appointment-integration", value: "af1-scope-a" },
      targetHospitalId: hospitalA.id,
      givenName: "ผู้ป่วย",
      familyName: "โรงพยาบาลเอ",
      hospitalNumber: "HN-AF1-PRIVATE",
    });
    const patientB = await provisionPatient(ownerB.actor, {
      identity: { namespace: "appointment-integration", value: "af1-scope-b" },
      targetHospitalId: hospitalB.id,
      givenName: "ผู้ป่วย",
      familyName: "โรงพยาบาลบี",
    });
    await Promise.all([patientA, patientB].map(({ userId }) => activateProvisionedPatient(userId)));
    const appointmentA = await createAppointment(ownerA.actor, appointmentInput(patientA.relationshipId));
    const appointmentB = await createAppointment(ownerB.actor, appointmentInput(patientB.relationshipId));

    const endedPatient = await provisionPatient(ownerA.actor, {
      identity: { namespace: "appointment-integration", value: "af1-ended-relationship" },
      targetHospitalId: hospitalA.id,
      givenName: "ผู้ป่วย",
      familyName: "ความสัมพันธ์สิ้นสุด",
    });
    await activateProvisionedPatient(endedPatient.userId);
    const endedAppointment = await createAppointment(ownerA.actor, appointmentInput(endedPatient.relationshipId));
    await endPatientHospitalRelationship(ownerA.actor, {
      relationshipId: endedPatient.relationshipId,
      endReason: "ย้ายไปรับการดูแลที่อื่น",
      confirmRetention: true,
    });

    const directPage = await listWorkAppointments(ownerA.actor, {
      hospitalId: hospitalA.id,
      tab: "UPCOMING",
    });
    expect(directPage.items.map(({ appointmentId }) => appointmentId)).toContain(appointmentA.appointmentId);
    expect(directPage.items.map(({ appointmentId }) => appointmentId)).not.toContain(appointmentB.appointmentId);
    expect(directPage.items.map(({ appointmentId }) => appointmentId)).not.toContain(endedAppointment.appointmentId);
    // The responsible filter is a server search for a direct operator; no roster ships with the page.
    expect(directPage.responsibleFilter).toEqual({ mode: "SEARCH", selected: null });
    const filteredPage = await listWorkAppointments(ownerA.actor, { hospitalId: hospitalA.id, tab: "UPCOMING", responsibleUserId: doctorA.userId });
    expect(filteredPage.responsibleFilter).toEqual({
      mode: "SEARCH", selected: { userId: doctorA.userId, displayName: doctorA.displayName, profession: Profession.DOCTOR },
    });
    // Someone who was never a member of the Hospital is not named.
    const foreignFilterPage = await listWorkAppointments(ownerA.actor, { hospitalId: hospitalA.id, tab: "UPCOMING", responsibleUserId: ownerB.userId });
    expect(foreignFilterPage.responsibleFilter).toEqual({ mode: "SEARCH", selected: null });
    const foundDoctor = await searchWorkAppointmentResponsibleFilter(ownerA.actor, { hospitalId: hospitalA.id, value: doctorA.displayName, page: 1 });
    expect(foundDoctor).toMatchObject({ page: 1, totalPages: 1, items: [{ userId: doctorA.userId, displayName: doctorA.displayName, profession: Profession.DOCTOR }] });
    const everyoneA = await searchWorkAppointmentResponsibleFilter(ownerA.actor, { hospitalId: hospitalA.id, page: 1 });
    expect(everyoneA.items.map(({ userId }) => userId)).toEqual(expect.arrayContaining([ownerA.userId, doctorA.userId]));
    expect(everyoneA.items.map(({ userId }) => userId)).not.toContain(ownerB.userId);
    // Only a selected work Hospital of the actor, as on the list.
    await expect(searchWorkAppointmentResponsibleFilter(ownerA.actor, { hospitalId: hospitalB.id, page: 1 })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(searchWorkAppointmentResponsibleFilter(ownerA.actor, { hospitalId: "not-a-hospital-id", page: 1 })).rejects.toBeInstanceOf(ValidationError);
    expect(JSON.stringify(directPage.items)).not.toContain("HN-AF1-PRIVATE");

    const forgedHospitalPage = await listWorkAppointments(ownerA.actor, {
      hospitalId: hospitalB.id,
      tab: "UPCOMING",
    });
    expect(forgedHospitalPage.hospital.hospitalId).toBe(hospitalA.id);
    expect(forgedHospitalPage.items.map(({ appointmentId }) => appointmentId)).not.toContain(appointmentB.appointmentId);
    const invalidHospitalPage = await listWorkAppointments(ownerA.actor, {
      hospitalId: "not-a-hospital-id",
      tab: "UPCOMING",
    });
    expect(invalidHospitalPage.hospital.hospitalId).toBe(hospitalA.id);
    expect(invalidHospitalPage.items.map(({ appointmentId }) => appointmentId)).not.toContain(appointmentB.appointmentId);

    const suspendedMember = await createHospitalActor({
      hospitalId: hospitalA.id,
      membershipType: MembershipType.MEMBER,
    });
    await expect(listWorkAppointments(suspendedMember.actor, { hospitalId: hospitalA.id, tab: "UPCOMING" }))
      .resolves.toMatchObject({ items: expect.arrayContaining([expect.objectContaining({ appointmentId: appointmentA.appointmentId })]) });
    await prisma.hospitalMembership.updateMany({
      where: { userId: suspendedMember.userId, hospitalId: hospitalA.id },
      data: { status: MembershipStatus.SUSPENDED },
    });
    await expect(listWorkAppointments(suspendedMember.actor, { hospitalId: hospitalA.id, tab: "UPCOMING" }))
      .rejects.toBeInstanceOf(ForbiddenError);

    const endedMember = await createHospitalActor({
      hospitalId: hospitalA.id,
      membershipType: MembershipType.MEMBER,
    });
    await prisma.hospitalMembership.updateMany({
      where: { userId: endedMember.userId, hospitalId: hospitalA.id },
      data: { status: MembershipStatus.ENDED },
    });
    await expect(listWorkAppointments(endedMember.actor, { hospitalId: hospitalA.id, tab: "UPCOMING" }))
      .rejects.toBeInstanceOf(ForbiddenError);

    const osm = await createOsmActor(hospitalA.id);
    await assignOsmToPatient(ownerA.actor, {
      patientHospitalRelationshipId: patientA.relationshipId,
      osmUserId: osm.userId,
    });
    const secondPatientA = await provisionPatient(ownerA.actor, {
      identity: { namespace: "appointment-integration", value: "af1-unassigned-osm" },
      targetHospitalId: hospitalA.id,
      givenName: "ผู้ป่วย",
      familyName: "ยังไม่มอบหมาย",
    });
    await activateProvisionedPatient(secondPatientA.userId);
    const unassignedAppointment = await createAppointment(ownerA.actor, appointmentInput(secondPatientA.relationshipId));
    const osmPage = await listWorkAppointments(osm.actor, { hospitalId: hospitalA.id, tab: "UPCOMING" });
    expect(osmPage.items.map(({ appointmentId }) => appointmentId)).toEqual([appointmentA.appointmentId]);
    expect(osmPage.responsibleFilter).toEqual({ mode: "VISIBLE", options: [] });
    await expect(searchWorkAppointmentResponsibleFilter(osm.actor, { hospitalId: hospitalA.id, page: 1 })).rejects.toBeInstanceOf(ForbiddenError);
    expect(osmPage.canCreate).toBe(true);
    await unassignOsmFromPatient(ownerA.actor, { patientHospitalRelationshipId: patientA.relationshipId });
    const endedAssignmentPage = await listWorkAppointments(osm.actor, { hospitalId: hospitalA.id, tab: "UPCOMING" });
    expect(endedAssignmentPage.items).toEqual([]);
    expect(endedAssignmentPage.canCreate).toBe(false);
    expect(endedAssignmentPage.items.map(({ appointmentId }) => appointmentId)).not.toContain(unassignedAppointment.appointmentId);

    await prisma.hospital.update({ where: { id: hospitalB.id }, data: { status: HospitalStatus.SUSPENDED } });
    await expect(listWorkAppointments(ownerB.actor, { hospitalId: hospitalB.id, tab: "UPCOMING" }))
      .rejects.toBeInstanceOf(ForbiddenError);
  });

  it("AF-3 assigns staff home visits to the current OSM and requeues them when the version changes", async () => {
    const hospital = await createHospital("AF3-ACCEPTANCE");
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    const osm = await createOsmActor(hospital.id);
    const patient = await provisionPatient(owner.actor, {
      identity: { namespace: "appointment-integration", value: "af3-acceptance" },
      targetHospitalId: hospital.id,
      givenName: "ผู้ป่วย",
      familyName: "คิวตอบรับ",
    });
    await activateProvisionedPatient(patient.userId);
    const patientActor: ActorContext = {
      userId: patient.userId,
      personId: patient.personId,
      roles: [Role.PATIENT],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    };
    await assignOsmToPatient(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      osmUserId: osm.userId,
    });

    const appointment = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, {
      assignedOsmUserId: osm.userId,
      locationType: "HOME_VISIT",
      responsibleUserId: null,
    }));
    expect(await getAppointmentDetail(osm.actor, patient.relationshipId, appointment.appointmentId))
      .toMatchObject({ canAcceptAssignment: true, assignedOsmUserId: osm.userId });
    const waiting = await listWorkAppointments(osm.actor, { hospitalId: hospital.id, tab: "AWAITING_MY_ACCEPTANCE" });
    expect(waiting.items.map(({ appointmentId }) => appointmentId)).toEqual([appointment.appointmentId]);
    expect(waiting.items[0]?.canAcceptAssignment).toBe(true);
    expect(await countWorkAppointmentsAwaitingMyAcceptance(osm.actor)).toBe(1);
    const staffWaiting = await listWorkAppointments(owner.actor, {
      hospitalId: hospital.id,
      tab: "UPCOMING",
      awaitingOsmAcceptance: "true",
    });
    expect(staffWaiting.items.map(({ appointmentId }) => appointmentId)).toEqual([appointment.appointmentId]);
    expect(staffWaiting.items[0]?.osmAcceptanceStatus).toBe("WAITING");
    expect(staffWaiting.items[0]?.canAcceptAssignment).toBe(false);
    await expect(listWorkAppointments(osm.actor, {
      hospitalId: hospital.id,
      tab: "UPCOMING",
      awaitingOsmAcceptance: "true",
    })).rejects.toBeInstanceOf(ForbiddenError);

    const acceptanceInput = {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointment.appointmentId,
      sourceAppointmentUpdatedAt: appointment.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    };
    const anotherOsm = await createOsmActor(hospital.id);
    await expect(acceptAppointmentAssignment(owner.actor, acceptanceInput)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(acceptAppointmentAssignment(patientActor, acceptanceInput)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(acceptAppointmentAssignment(anotherOsm.actor, acceptanceInput)).rejects.toBeInstanceOf(ForbiddenError);
    const accepted = await acceptAppointmentAssignment(osm.actor, acceptanceInput);
    const replay = await acceptAppointmentAssignment(osm.actor, acceptanceInput);
    expect(replay).toEqual(accepted);
    expect(await prisma.patientAppointmentAssigneeAcceptance.count({ where: { appointmentId: appointment.appointmentId } })).toBe(1);
    expect(await prisma.patientAppointmentAcknowledgement.count({ where: { appointmentId: appointment.appointmentId } })).toBe(0);
    expect((await listWorkAppointments(osm.actor, { hospitalId: hospital.id, tab: "AWAITING_MY_ACCEPTANCE" })).items).toEqual([]);
    expect((await listWorkAppointments(owner.actor, {
      hospitalId: hospital.id,
      tab: "UPCOMING",
      awaitingOsmAcceptance: "true",
    })).items).toEqual([]);
    expect((await listWorkAppointments(owner.actor, { hospitalId: hospital.id, tab: "UPCOMING" })).items)
      .toEqual(expect.arrayContaining([expect.objectContaining({ appointmentId: appointment.appointmentId, osmAcceptanceStatus: "ACCEPTED" })]));

    const rescheduled = await rescheduleAppointment(owner.actor, rescheduleInput(
      patient.relationshipId,
      appointment.appointmentId,
      appointment.updatedAt,
      { assignedOsmUserId: osm.userId, locationType: "HOME_VISIT", responsibleUserId: null },
    ));
    expect(await prisma.patientAppointmentAssigneeAcceptance.count({ where: { appointmentId: appointment.appointmentId } })).toBe(1);
    expect(await getAppointmentDetail(osm.actor, patient.relationshipId, appointment.appointmentId))
      .toMatchObject({ canAcceptAssignment: true, currentAssigneeAcceptance: null });
    expect((await listWorkAppointments(osm.actor, { hospitalId: hospital.id, tab: "AWAITING_MY_ACCEPTANCE" })).items)
      .toEqual(expect.arrayContaining([expect.objectContaining({ appointmentId: appointment.appointmentId, osmAcceptanceStatus: "WAITING" })]));

    const osmCreated = await createAppointment(osm.actor, appointmentInput(patient.relationshipId, {
      locationType: "HOME_VISIT",
      responsibleUserId: null,
    }));
    expect(await prisma.patientAppointmentAssigneeAcceptance.count({ where: { appointmentId: osmCreated.appointmentId } })).toBe(1);
    const osmSelfEdited = await rescheduleAppointment(osm.actor, rescheduleInput(
      patient.relationshipId,
      osmCreated.appointmentId,
      osmCreated.updatedAt,
      { locationType: "HOME_VISIT", responsibleUserId: null },
    ));
    expect(await prisma.patientAppointmentAssigneeAcceptance.findUnique({
      where: { appointmentId_sourceAppointmentUpdatedAt: {
        appointmentId: osmCreated.appointmentId,
        sourceAppointmentUpdatedAt: osmSelfEdited.updatedAt,
      } },
      select: { acceptedByUserId: true },
    })).toEqual({ acceptedByUserId: osm.userId });
    expect(await prisma.auditEvent.findFirst({
      where: { resourceType: "PatientAppointment", resourceId: osmCreated.appointmentId, action: "appointment.assignment_accepted" },
      orderBy: { createdAt: "desc" },
      select: { metadata: true },
    })).toMatchObject({ metadata: { source: "OSM_SELF_EDIT" } });
    expect((await listWorkAppointments(osm.actor, { hospitalId: hospital.id, tab: "AWAITING_MY_ACCEPTANCE" })).items.map(({ appointmentId }) => appointmentId))
      .toEqual([appointment.appointmentId]);

    await submitAppointmentRescheduleRequest(osm.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: rescheduled.appointmentId,
      expectedUpdatedAt: rescheduled.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
      preferredDatetimes: [bangkokIso(new Date(Date.now() + 72 * 60 * 60 * 1000))],
      reason: "ขอปรับเวลานัด",
    });
    await expect(acceptAppointmentAssignment(osm.actor, {
      ...acceptanceInput,
      sourceAppointmentUpdatedAt: rescheduled.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    })).rejects.toBeInstanceOf(ConflictError);
    expect((await listWorkAppointments(osm.actor, { hospitalId: hospital.id, tab: "AWAITING_MY_ACCEPTANCE" })).items).toEqual([]);
    expect((await listWorkAppointments(owner.actor, { hospitalId: hospital.id, tab: "UPCOMING" })).items)
      .toEqual(expect.arrayContaining([expect.objectContaining({ appointmentId: appointment.appointmentId, osmAcceptanceStatus: "RESCHEDULE_REQUESTED" })]));
    const reassigned = await assignOsmToPatient(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      osmUserId: anotherOsm.userId,
    });
    expect(reassigned.operation).toBe("REASSIGNED");
    expect(await prisma.patientAppointment.findUniqueOrThrow({
      where: { id: appointment.appointmentId },
      select: { assignedOsmUserId: true, updatedAt: true },
    })).toMatchObject({ assignedOsmUserId: anotherOsm.userId });
    await expect(acceptAppointmentAssignment(osm.actor, {
      ...acceptanceInput,
      sourceAppointmentUpdatedAt: rescheduled.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(getAppointmentDetail(osm.actor, patient.relationshipId, appointment.appointmentId))
      .rejects.toBeInstanceOf(ForbiddenError);
    await expect(rescheduleAppointment(osm.actor, rescheduleInput(
      patient.relationshipId,
      appointment.appointmentId,
      rescheduled.updatedAt,
      { assignedOsmUserId: anotherOsm.userId, locationType: "HOME_VISIT", responsibleUserId: null },
    ))).rejects.toBeInstanceOf(ForbiddenError);
    expect((await listWorkAppointments(anotherOsm.actor, { hospitalId: hospital.id, tab: "AWAITING_MY_ACCEPTANCE" })).items)
      .toEqual(expect.arrayContaining([expect.objectContaining({ appointmentId: appointment.appointmentId, osmAcceptanceStatus: "WAITING" })]));
    expect((await listWorkAppointments(owner.actor, { hospitalId: hospital.id, tab: "UPCOMING", awaitingOsmAcceptance: "true" })).items)
      .toEqual(expect.arrayContaining([expect.objectContaining({ appointmentId: appointment.appointmentId, osmAcceptanceStatus: "WAITING" })]));

    const staleAssignmentAppointment = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, {
      assignedOsmUserId: anotherOsm.userId,
      locationType: "HOME_VISIT",
      responsibleUserId: null,
    }));
    await prisma.patientAppointment.update({
      where: { id: staleAssignmentAppointment.appointmentId },
      data: { assignedOsmUserId: osm.userId },
    });
    // ADR-0027: an appointment whose อสม. is no longer the patient's current one is a one-off visit; it still
    // awaits that อสม.'s acceptance.
    expect((await listWorkAppointments(owner.actor, { hospitalId: hospital.id, tab: "UPCOMING" })).items)
      .toEqual(expect.arrayContaining([expect.objectContaining({ appointmentId: staleAssignmentAppointment.appointmentId, osmAcceptanceStatus: "WAITING", isOneOffVisit: true })]));
    expect((await listWorkAppointments(owner.actor, {
      hospitalId: hospital.id,
      tab: "UPCOMING",
      awaitingOsmAcceptance: "true",
    })).items.map(({ appointmentId }) => appointmentId)).toContain(staleAssignmentAppointment.appointmentId);

    await unassignOsmFromPatient(owner.actor, { patientHospitalRelationshipId: patient.relationshipId });
    expect(await prisma.patientAppointment.findUniqueOrThrow({
      where: { id: appointment.appointmentId },
      select: { assignedOsmUserId: true },
    })).toEqual({ assignedOsmUserId: null });
    expect((await listWorkAppointments(owner.actor, { hospitalId: hospital.id, tab: "UPCOMING", unassignedOsm: "true" })).items)
      .toEqual(expect.arrayContaining([expect.objectContaining({
        appointmentId: appointment.appointmentId,
        hasUnassignedOsm: true,
        osmAcceptanceStatus: "NONE",
      })]));
    await expect(acceptAppointmentAssignment(osm.actor, {
      ...acceptanceInput,
      sourceAppointmentUpdatedAt: rescheduled.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(acceptAppointmentAssignment(anotherOsm.actor, {
      ...acceptanceInput,
      sourceAppointmentUpdatedAt: rescheduled.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    })).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("AF-1 paginates equal appointment times stably and returns exactly the open request queue", async () => {
    const hospital = await createHospital("AF1-QUEUE");
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    const patient = await provisionPatient(owner.actor, {
      identity: { namespace: "appointment-integration", value: "af1-request-queue" },
      targetHospitalId: hospital.id,
      givenName: "ผู้ป่วย",
      familyName: "คิวคำขอ",
      hospitalNumber: "HN-AF1-DO-NOT-LIST",
    });
    await activateProvisionedPatient(patient.userId);
    const patientActor: ActorContext = {
      userId: patient.userId,
      personId: patient.personId,
      roles: [Role.PATIENT],
      hospitalMemberships: [],
      osmHospitalRelationships: [],
    };
    const now = new Date();
    const older = new Date(now.getTime() - 2_000);
    const middle = new Date(now.getTime() - 1_000);
    const latest = new Date(now.getTime());
    const scheduledAt = bangkokIso(new Date(now.getTime() + 24 * 60 * 60 * 1000));
    const appointmentA = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, { scheduledAt }));
    const appointmentB = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, { scheduledAt }));
    const cancellationA = await requestOwnPatientAppointmentCancellation(patientActor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointmentA.appointmentId,
      expectedUpdatedAt: appointmentA.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    }, { now: () => middle });
    const rescheduleA = await submitAppointmentRescheduleRequest(patientActor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointmentA.appointmentId,
      expectedUpdatedAt: appointmentA.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
      preferredDatetimes: [bangkokIso(new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000))],
      reason: "ติดธุระ",
    }, { now: () => latest });
    await prisma.patientAppointment.update({
      where: { id: appointmentA.appointmentId },
      data: { updatedAt: new Date(appointmentA.updatedAt.getTime() + 1) },
    });
    const cancellationB = await requestOwnPatientAppointmentCancellation(patientActor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointmentB.appointmentId,
      expectedUpdatedAt: appointmentB.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    }, { now: () => older });

    const pending = await listWorkAppointments(owner.actor, {
      hospitalId: hospital.id,
      tab: "PENDING_REQUESTS",
    });
    expect(pending.items.map(({ appointmentId }) => appointmentId)).toEqual([
      appointmentB.appointmentId,
      appointmentA.appointmentId,
    ]);
    expect(pending.items[1]?.pendingRequestBadges).toEqual({ reschedule: true, staleReschedule: true, cancellation: true });
    expect(pending.items[1]?.canAcceptAssignment).toBe(false);
    expect(Object.keys(pending.items[1] ?? {}).sort()).toEqual([
      "isMyVisit", "canAcceptAssignment",
      "serviceCode",
      "source",
      "isOneOffVisit",
      "appointmentId",
      "durationMinutes",
      "hasUnassignedOsm",
      "hospitalName",
      "locationType",
      "osmAcceptanceStatus",
      "osmAtCreationDisplayName",
      "assignedOsmDisplayName",
      "appointer",
      "patientDisplayName",
      "pendingRequestBadges",
      "relationshipId",
      "responsibleDisplayName",
      "responsibleProfession",
      "scheduledAt",
      "status",
      "type",
    ].sort());
    expect(JSON.stringify(pending.items)).not.toContain("HN-AF1-DO-NOT-LIST");
    expect(JSON.stringify(pending.items)).not.toContain("หมายเหตุสำหรับการตรวจ workflow");

    // Restore the version only for the later rejection-path assertion; the preceding
    // projection assertion above covers how a stale legacy request is labeled.
    await prisma.patientAppointment.update({
      where: { id: appointmentA.appointmentId },
      data: { updatedAt: appointmentA.updatedAt },
    });
    const rejectedReschedule = await rejectAppointmentRescheduleRequest(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointmentA.appointmentId,
      requestId: rescheduleA.requestId,
      rejectionReason: "ไม่สะดวกตามวันที่เสนอ",
    });
    expect(rejectedReschedule.requestId).toBe(rescheduleA.requestId);
    const afterReject = await listWorkAppointments(owner.actor, {
      hospitalId: hospital.id,
      tab: "PENDING_REQUESTS",
    });
    expect(afterReject.items.map(({ appointmentId }) => appointmentId)).toEqual([
      appointmentB.appointmentId,
      appointmentA.appointmentId,
    ]);
    expect(afterReject.items[1]?.pendingRequestBadges).toEqual({ reschedule: false, staleReschedule: false, cancellation: true });

    await reviewAppointmentCancellationRequest(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointmentB.appointmentId,
      requestId: cancellationB.requestId,
      decision: "APPROVE",
    });
    const afterApprove = await listWorkAppointments(owner.actor, {
      hospitalId: hospital.id,
      tab: "PENDING_REQUESTS",
    });
    expect(afterApprove.items.map(({ appointmentId }) => appointmentId)).toEqual([appointmentA.appointmentId]);
    await reviewAppointmentCancellationRequest(owner.actor, {
      patientHospitalRelationshipId: patient.relationshipId,
      appointmentId: appointmentA.appointmentId,
      requestId: cancellationA.requestId,
      decision: "REJECT",
    });
    await expect(listWorkAppointments(owner.actor, {
      hospitalId: hospital.id,
      tab: "PENDING_REQUESTS",
    })).resolves.toMatchObject({ items: [] });

    const syntheticAppointments = Array.from({ length: 26 }, () => ({
      id: randomUUID(),
      patientHospitalRelationshipId: patient.relationshipId,
      createdByUserId: owner.userId,
      type: "EDUCATION" as const,
      scheduledAt: new Date(scheduledAt),
      submissionNonce: randomUUID(),
    }));
    await prisma.patientAppointment.createMany({ data: syntheticAppointments });
    const firstPage = await listWorkAppointments(owner.actor, {
      hospitalId: hospital.id,
      tab: "UPCOMING",
    }, { now: () => now });
    expect(firstPage.items).toHaveLength(25);
    expect(firstPage.hasNextPage).toBe(true);
    if (!firstPage.nextCursor) throw new Error("Expected another appointment page");
    const tamperedCursor = `${firstPage.nextCursor.slice(0, -1)}${firstPage.nextCursor.endsWith("a") ? "b" : "a"}`;
    await expect(listWorkAppointments(owner.actor, {
      hospitalId: hospital.id,
      tab: "UPCOMING",
      cursor: tamperedCursor,
    }, { now: () => now })).rejects.toBeInstanceOf(NotFoundError);
    const secondPage = await listWorkAppointments(owner.actor, {
      hospitalId: hospital.id,
      tab: "UPCOMING",
      cursor: firstPage.nextCursor,
    }, { now: () => now });
    const actualIds = [...firstPage.items, ...secondPage.items].map(({ appointmentId }) => appointmentId);
    const expectedIds = await prisma.patientAppointment.findMany({
      where: { patientHospitalRelationshipId: patient.relationshipId, status: AppointmentStatus.SCHEDULED },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    expect(actualIds).toEqual(expectedIds.map(({ id }) => id));
  });
});

describe("Appointment assignees (ADR-0027, AP-1)", () => {
  beforeAll(async () => {
    await prisma.$connect();
    await clearDatabase();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function setupHospitalPatient(code: string) {
    const hospital = await createHospital(code);
    const otherHospital = await createHospital(`${code}-OTHER`);
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    const currentOsm = await createOsmActor(hospital.id);
    const patient = await provisionPatient(owner.actor, {
      identity: { namespace: "appointment-assignee-integration", value: randomUUID() },
      targetHospitalId: hospital.id,
      givenName: "ผู้ป่วย",
      familyName: `ผู้รับผิดชอบ ${code}`,
    });
    await activateProvisionedPatient(patient.userId);
    await assignOsmToPatient(owner.actor, { patientHospitalRelationshipId: patient.relationshipId, osmUserId: currentOsm.userId });
    return { hospital, otherHospital, owner, currentOsm, patient };
  }

  it("assigns any operator of the Hospital whatever the profession and refuses inactive or foreign staff", async () => {
    const { hospital, otherHospital, owner, patient } = await setupHospitalPatient("AP1-STAFF");
    const assignable = [
      await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER, profession: Profession.COORDINATOR }),
      await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER, profession: Profession.OTHER }),
      await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER, profession: null }),
      await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER, profession: null }),
    ];
    for (const staff of assignable) {
      const created = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, { responsibleUserId: staff.userId }));
      expect(await prisma.patientAppointment.findUniqueOrThrow({ where: { id: created.appointmentId }, select: { responsibleUserId: true } }))
        .toEqual({ responsibleUserId: staff.userId });
    }

    const suspendedMembership = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER, membershipStatus: MembershipStatus.SUSPENDED });
    const endedMembership = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER, membershipStatus: MembershipStatus.ENDED });
    const suspendedUser = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER, profession: Profession.DOCTOR });
    await prisma.user.update({ where: { id: suspendedUser.userId }, data: { status: UserStatus.SUSPENDED } });
    const foreignStaff = await createHospitalActor({ hospitalId: otherHospital.id, membershipType: MembershipType.OWNER, profession: Profession.DOCTOR });
    for (const refused of [suspendedMembership, endedMembership, suspendedUser, foreignStaff]) {
      await expect(createAppointment(owner.actor, appointmentInput(patient.relationshipId, { responsibleUserId: refused.userId })))
        .rejects.toBeInstanceOf(ValidationError);
    }

    // The same rule on edit, which keeps an unchanged assignee without re-checking it.
    const [coordinator] = assignable;
    if (!coordinator) throw new Error("coordinator missing");
    const appointment = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, { responsibleUserId: coordinator.userId }));
    await expect(rescheduleAppointment(owner.actor, rescheduleInput(patient.relationshipId, appointment.appointmentId, appointment.updatedAt, { responsibleUserId: foreignStaff.userId })))
      .rejects.toBeInstanceOf(ValidationError);
    await prisma.hospitalMembership.updateMany({ where: { userId: coordinator.userId }, data: { status: MembershipStatus.SUSPENDED } });
    await expect(rescheduleAppointment(owner.actor, rescheduleInput(patient.relationshipId, appointment.appointmentId, appointment.updatedAt, { responsibleUserId: coordinator.userId })))
      .resolves.toMatchObject({ status: AppointmentStatus.SCHEDULED });
  });

  it("assigns any ACTIVE อสม. of the Hospital at any location, never with a staff assignee", async () => {
    const { hospital, otherHospital, owner, currentOsm, patient } = await setupHospitalPatient("AP1-OSM");
    const anyOsm = await createOsmActor(hospital.id);
    for (const locationType of ["CLINIC", "OTHER", "ONLINE", "HOME_VISIT"] as const) {
      const created = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, { assignedOsmUserId: anyOsm.userId, locationType }));
      expect(await prisma.patientAppointment.findUniqueOrThrow({ where: { id: created.appointmentId }, select: { assignedOsmUserId: true, locationType: true, sourceServiceRequestId: true } }))
        .toEqual({ assignedOsmUserId: anyOsm.userId, locationType, sourceServiceRequestId: null });
      await expect(getAppointmentDetail(anyOsm.actor, patient.relationshipId, created.appointmentId))
        .resolves.toMatchObject({ isAppointmentOnlyViewer: true, canAcceptAssignment: true, locationType });
    }
    const atClinicForCurrent = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, { assignedOsmUserId: currentOsm.userId, locationType: "CLINIC" }));
    await expect(getAppointmentDetail(currentOsm.actor, patient.relationshipId, atClinicForCurrent.appointmentId))
      .resolves.toMatchObject({ isOneOffVisit: false, isAppointmentOnlyViewer: false, canRequestCancellationOnBehalf: true, canAcceptAssignment: true });

    const foreignOsm = await createOsmActor(otherHospital.id);
    const suspendedRelationship = await createOsmActor(hospital.id);
    await prisma.osmHospitalRelationship.updateMany({ where: { userId: suspendedRelationship.userId }, data: { status: MembershipStatus.SUSPENDED } });
    const suspendedUser = await createOsmActor(hospital.id);
    await prisma.user.update({ where: { id: suspendedUser.userId }, data: { status: UserStatus.SUSPENDED } });
    for (const refused of [foreignOsm, suspendedRelationship, suspendedUser]) {
      await expect(createAppointment(owner.actor, appointmentInput(patient.relationshipId, { assignedOsmUserId: refused.userId })))
        .rejects.toBeInstanceOf(ValidationError);
    }

    // AP-4: one assignee, refused by the service and by the database.
    const staff = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER, profession: Profession.NURSE });
    await expect(createAppointment(owner.actor, appointmentInput(patient.relationshipId, { assignedOsmUserId: anyOsm.userId, responsibleUserId: staff.userId })))
      .rejects.toBeInstanceOf(ValidationError);
    const staffOnly = await createAppointment(owner.actor, appointmentInput(patient.relationshipId, { responsibleUserId: staff.userId }));
    await expect(rescheduleAppointment(owner.actor, rescheduleInput(patient.relationshipId, staffOnly.appointmentId, staffOnly.updatedAt, { responsibleUserId: staff.userId, assignedOsmUserId: anyOsm.userId })))
      .rejects.toBeInstanceOf(ValidationError);
    await expect(prisma.patientAppointment.update({ where: { id: staffOnly.appointmentId }, data: { assignedOsmUserId: anyOsm.userId } }))
      .rejects.toThrow(/PatientAppointment_single_assignee_check/u);
  });

  it("ends a visiting OSM read on no-show even within the 24-hour window", async () => {
    const { hospital, owner, patient } = await setupHospitalPatient("AP1-NOSHOW");
    const visitor = await createOsmActor(hospital.id);
    const { relationshipId } = patient;
    const { appointmentId } = await createAppointment(owner.actor, appointmentInput(relationshipId, { assignedOsmUserId: visitor.userId }));
    const past = await prisma.patientAppointment.update({
      where: { id: appointmentId }, data: { scheduledAt: new Date(Date.now() - 60_000) },
    });
    await expect(getAppointmentDetail(visitor.actor, relationshipId, appointmentId))
      .resolves.toMatchObject({ isAppointmentOnlyViewer: true, canAcceptAssignment: false });
    await markAppointmentNoShow(owner.actor, transitionInput(relationshipId, appointmentId, past.updatedAt));
    await expect(getAppointmentDetail(visitor.actor, relationshipId, appointmentId)).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("gives a non-caring อสม. only the five one-off actions on that appointment, ending at the window or on reassignment", async () => {
    const { hospital, owner, currentOsm, patient } = await setupHospitalPatient("AP1-ONEOFF");
    const visitOsm = await createOsmActor(hospital.id);
    const anotherOsm = await createOsmActor(hospital.id);
    const relationshipId = patient.relationshipId;
    const created = await createAppointment(owner.actor, appointmentInput(relationshipId, { assignedOsmUserId: visitOsm.userId, locationType: "CLINIC" }));
    const appointmentId = created.appointmentId;

    const member = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER });
    for (const viewer of [owner, member]) {
      await expect(getAppointmentDetail(viewer.actor, relationshipId, appointmentId)).resolves.toMatchObject({
        isOneOffVisit: true, isAppointmentOnlyViewer: false, canHospitalManage: true, canAcceptAssignment: false,
      });
    }

    // The patient's caring assignment is unchanged and recorded on the appointment; the visit is one-off.
    expect(await prisma.patientOsmAssignment.count({ where: { patientHospitalRelationshipId: relationshipId, endedAt: null, osmUserId: currentOsm.userId } })).toBe(1);
    expect(await prisma.patientAppointment.findUniqueOrThrow({ where: { id: appointmentId }, select: { osmAssignmentAtCreation: { select: { osmUserId: true } } } }))
      .toEqual({ osmAssignmentAtCreation: { osmUserId: currentOsm.userId } });
    expect(await prisma.appointmentLineNotification.findMany({ where: { appointmentId, eventKind: AppointmentLineNotificationEventKind.OSM_APPOINTMENT_ASSIGNED }, select: { recipientUserId: true } }))
      .toEqual([{ recipientUserId: visitOsm.userId }]);

    await expect(getAppointmentDetail(visitOsm.actor, relationshipId, appointmentId)).resolves.toMatchObject({
      appointmentId, isOneOffVisit: true, isAppointmentOnlyViewer: true, canRequestCancellationOnBehalf: false, canAcceptAssignment: true, canProxyPatientActions: true, canManage: false, canHospitalManage: false,
      // AP-5: ผู้นัดหมาย is the creating OWNER (no profession), shown as เจ้าหน้าที่.
      appointer: { displayName: owner.displayName, role: "STAFF" },
    });
    expect((await listWorkAppointments(visitOsm.actor, { hospitalId: hospital.id, tab: "AWAITING_MY_ACCEPTANCE" })).items.map((item) => item.appointmentId)).toEqual([appointmentId]);
    await expect(countWorkAppointmentsAwaitingMyAcceptance(visitOsm.actor)).resolves.toBe(1);

    // Nothing beyond the appointment, and no managing it.
    await expect(getAppointmentHistory(visitOsm.actor, relationshipId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createAppointment(visitOsm.actor, appointmentInput(relationshipId, { locationType: "HOME_VISIT" }))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(rescheduleAppointment(visitOsm.actor, rescheduleInput(relationshipId, appointmentId, created.updatedAt, { assignedOsmUserId: visitOsm.userId, locationType: "HOME_VISIT" })))
      .rejects.toBeInstanceOf(ForbiddenError);
    await expect(cancelAppointment(visitOsm.actor, transitionInput(relationshipId, appointmentId, created.updatedAt))).rejects.toBeInstanceOf(ForbiddenError);
    const notificationCount = await prisma.appointmentLineNotification.count({ where: { appointmentId } });
    await expect(requestAppointmentCancellationOnBehalfOfPatient(visitOsm.actor, {
      ...transitionInput(relationshipId, appointmentId, created.updatedAt),
      submissionNonce: randomUUID(),
    })).rejects.toBeInstanceOf(ForbiddenError);

    expect(await prisma.patientAppointmentCancellationRequest.count({ where: { appointmentId } })).toBe(0);
    expect(await prisma.auditEvent.count({
      where: { actorUserId: visitOsm.userId, action: "appointment.cancellation_requested" },
    })).toBe(0);
    expect(await prisma.appointmentLineNotification.count({ where: { appointmentId } })).toBe(notificationCount);

    // The five appointment actions.
    await expect(acknowledgeAppointmentOnBehalfOfPatient(visitOsm.actor, transitionInput(relationshipId, appointmentId, created.updatedAt)))
      .resolves.toMatchObject({ appointmentId, source: AppointmentInteractionSource.OSM_PROXY });
    await expect(acceptAppointmentAssignment(visitOsm.actor, {
      patientHospitalRelationshipId: relationshipId,
      appointmentId,
      sourceAppointmentUpdatedAt: created.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    })).resolves.toMatchObject({ appointmentId });
    await expect(recordAppointmentCoordination(visitOsm.actor, { patientHospitalRelationshipId: relationshipId, appointmentId, submissionNonce: randomUUID() }))
      .resolves.toMatchObject({ appointmentId });
    await expect(submitAppointmentRescheduleRequest(visitOsm.actor, {
      ...transitionInput(relationshipId, appointmentId, created.updatedAt),
      submissionNonce: randomUUID(),
      preferredDatetimes: [bangkokIso(new Date(Date.now() + 72 * 60 * 60 * 1000))],
      reason: "ติดธุระวันนั้น",
    })).resolves.toMatchObject({ appointmentId });

    // Another อสม. of the Hospital sees nothing.
    await expect(getAppointmentDetail(anotherOsm.actor, relationshipId, appointmentId)).rejects.toBeInstanceOf(ForbiddenError);

    // The window: up to 24 hours after the scheduled time.
    await prisma.patientAppointment.update({ where: { id: appointmentId }, data: { scheduledAt: new Date(Date.now() - 23 * 60 * 60 * 1000) } });
    await expect(getAppointmentDetail(visitOsm.actor, relationshipId, appointmentId)).resolves.toMatchObject({ appointmentId });
    await prisma.patientAppointment.update({ where: { id: appointmentId }, data: { scheduledAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } });
    await expect(getAppointmentDetail(visitOsm.actor, relationshipId, appointmentId)).rejects.toBeInstanceOf(ForbiddenError);
    expect((await listWorkAppointments(visitOsm.actor, { hospitalId: hospital.id, tab: "HISTORY" })).items).toEqual([]);

    // Reassigning the appointment away revokes the scope at once; the new one-off อสม. gains it.
    const later = await createAppointment(owner.actor, appointmentInput(relationshipId, { assignedOsmUserId: visitOsm.userId, locationType: "OTHER" }));
    await expect(getAppointmentDetail(visitOsm.actor, relationshipId, later.appointmentId)).resolves.toMatchObject({ isOneOffVisit: true });
    const reassigned = await rescheduleAppointment(owner.actor, rescheduleInput(relationshipId, later.appointmentId, later.updatedAt, { assignedOsmUserId: anotherOsm.userId, locationType: "OTHER" }));
    await expect(getAppointmentDetail(visitOsm.actor, relationshipId, later.appointmentId)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(acceptAppointmentAssignment(visitOsm.actor, {
      patientHospitalRelationshipId: relationshipId,
      appointmentId: later.appointmentId,
      sourceAppointmentUpdatedAt: reassigned.updatedAt.toISOString(),
      submissionNonce: randomUUID(),
    })).rejects.toBeInstanceOf(ForbiddenError);
    await expect(countWorkAppointmentsAwaitingMyAcceptance(visitOsm.actor)).resolves.toBe(0);
    await expect(getAppointmentDetail(anotherOsm.actor, relationshipId, later.appointmentId)).resolves.toMatchObject({ isOneOffVisit: true });
    await prisma.osmHospitalRelationship.updateMany({
      where: { userId: anotherOsm.userId, hospitalId: hospital.id }, data: { status: MembershipStatus.SUSPENDED },
    });
    await expect(getAppointmentDetail(anotherOsm.actor, relationshipId, later.appointmentId)).rejects.toBeInstanceOf(ForbiddenError);
    expect(await prisma.appointmentLineNotification.count({
      where: { appointmentId: later.appointmentId, eventKind: AppointmentLineNotificationEventKind.OSM_APPOINTMENT_ASSIGNED, recipientUserId: anotherOsm.userId },
    })).toBe(1);
  });

  it("keeps the current อสม.'s own appointment rules: home visit, self and own patient only", async () => {
    const { hospital, currentOsm, patient } = await setupHospitalPatient("AP1-SELF");
    const anyOsm = await createOsmActor(hospital.id);
    const staff = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.MEMBER, profession: Profession.NURSE });
    await expect(createAppointment(currentOsm.actor, appointmentInput(patient.relationshipId, { locationType: "CLINIC" }))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createAppointment(currentOsm.actor, appointmentInput(patient.relationshipId, { locationType: "HOME_VISIT", responsibleUserId: staff.userId }))).rejects.toBeInstanceOf(ForbiddenError);
    await expect(createAppointment(currentOsm.actor, appointmentInput(patient.relationshipId, { locationType: "HOME_VISIT", assignedOsmUserId: anyOsm.userId }))).rejects.toBeInstanceOf(ForbiddenError);
    const own = await createAppointment(currentOsm.actor, appointmentInput(patient.relationshipId, { locationType: "HOME_VISIT" }));
    expect(await prisma.patientAppointment.findUniqueOrThrow({ where: { id: own.appointmentId }, select: { assignedOsmUserId: true } }))
      .toEqual({ assignedOsmUserId: currentOsm.userId });
    await expect(getAppointmentDetail(currentOsm.actor, patient.relationshipId, own.appointmentId))
      .resolves.toMatchObject({ appointer: { displayName: currentOsm.displayName, role: "OSM" } });

    // Editing their home visit, they cannot hand it to another อสม. or move it out of the home.
    await expect(rescheduleAppointment(currentOsm.actor, rescheduleInput(patient.relationshipId, own.appointmentId, own.updatedAt, { locationType: "HOME_VISIT", assignedOsmUserId: anyOsm.userId })))
      .rejects.toBeInstanceOf(ForbiddenError);
    await expect(rescheduleAppointment(currentOsm.actor, rescheduleInput(patient.relationshipId, own.appointmentId, own.updatedAt, { locationType: "CLINIC", assignedOsmUserId: currentOsm.userId })))
      .rejects.toBeInstanceOf(ForbiddenError);
    await expect(rescheduleAppointment(currentOsm.actor, rescheduleInput(patient.relationshipId, own.appointmentId, own.updatedAt, { locationType: "HOME_VISIT", assignedOsmUserId: currentOsm.userId })))
      .resolves.toMatchObject({ status: AppointmentStatus.SCHEDULED });
  });
});

describe("An Appointment is never booked in, or moved to, the past (H-05)", () => {
  const HOUR = 60 * 60 * 1000;
  const refused = { code: "VALIDATION", message: "The appointment time must be in the future" };

  beforeAll(async () => {
    await prisma.$connect();
    await clearDatabase();
  });
  afterEach(clearDatabase);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function setup() {
    const hospital = await createHospital("H05");
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    const osm = await createOsmActor(hospital.id);
    const patient = await provisionPatient(owner.actor, {
      identity: { namespace: "appointment-past-integration", value: randomUUID() },
      targetHospitalId: hospital.id,
      givenName: "ผู้ป่วย",
      familyName: "นัดย้อนหลัง",
    });
    await activateProvisionedPatient(patient.userId);
    await assignOsmToPatient(owner.actor, { patientHospitalRelationshipId: patient.relationshipId, osmUserId: osm.userId });
    return { owner, osm, relationshipId: patient.relationshipId };
  }

  it("refuses a time before or at now for staff and อสม., writes nothing, and accepts the next millisecond", async () => {
    const { owner, osm, relationshipId } = await setup();
    const now = new Date();
    const at = (offsetMs: number) => ({ scheduledAt: bangkokIso(new Date(now.getTime() + offsetMs)) });
    const audits = await prisma.auditEvent.count();
    const notifications = await prisma.appointmentLineNotification.count();

    for (const offsetMs of [-1, 0]) {
      await expect(createAppointment(owner.actor, appointmentInput(relationshipId, at(offsetMs)), { now: () => now })).rejects.toMatchObject(refused);
      await expect(createAppointment(osm.actor, appointmentInput(relationshipId, { ...at(offsetMs), locationType: "HOME_VISIT" }), { now: () => now }))
        .rejects.toMatchObject(refused);
    }
    expect(await prisma.patientAppointment.count()).toBe(0);
    expect(await prisma.auditEvent.count()).toBe(audits);
    expect(await prisma.appointmentLineNotification.count()).toBe(notifications);

    await expect(createAppointment(owner.actor, appointmentInput(relationshipId, at(1)), { now: () => now })).resolves.toMatchObject({ status: AppointmentStatus.SCHEDULED });
  });

  it("replays an identical booking after its time has passed", async () => {
    const { owner, relationshipId } = await setup();
    const input = appointmentInput(relationshipId);
    const created = await createAppointment(owner.actor, input);
    const later = { now: () => new Date(Date.now() + 48 * HOUR) };
    await expect(createAppointment(owner.actor, input, later)).resolves.toMatchObject({ appointmentId: created.appointmentId });
    await expect(createAppointment(owner.actor, { ...input, submissionNonce: randomUUID() }, later)).rejects.toMatchObject(refused);
    expect(await prisma.patientAppointment.count()).toBe(1);
  });

  it("does not move an Appointment to the past, but edits an overdue one in place and moves it ahead", async () => {
    const { owner, relationshipId } = await setup();
    const input = appointmentInput(relationshipId);
    const created = await createAppointment(owner.actor, input);
    const past = { scheduledAt: bangkokIso(new Date(Date.now() - 1)) };
    await expect(rescheduleAppointment(owner.actor, rescheduleInput(relationshipId, created.appointmentId, created.updatedAt, past))).rejects.toMatchObject(refused);

    const overdueNow = new Date(Date.now() + 48 * HOUR);
    const deps = { now: () => overdueNow };
    const edited = await rescheduleAppointment(owner.actor, rescheduleInput(relationshipId, created.appointmentId, created.updatedAt, {
      scheduledAt: input.scheduledAt, note: "แก้ไขหมายเหตุของนัดที่เลยเวลา", responsibleUserId: owner.userId,
    }), deps);
    expect(await prisma.patientAppointment.findUniqueOrThrow({ where: { id: created.appointmentId }, select: { note: true, responsibleUserId: true, scheduledAt: true } }))
      .toEqual({ note: "แก้ไขหมายเหตุของนัดที่เลยเวลา", responsibleUserId: owner.userId, scheduledAt: new Date(String(input.scheduledAt)) });

    const ahead = new Date(overdueNow.getTime() + HOUR);
    await rescheduleAppointment(owner.actor, rescheduleInput(relationshipId, created.appointmentId, edited.updatedAt, { scheduledAt: bangkokIso(ahead) }), deps);
    expect((await prisma.patientAppointment.findUniqueOrThrow({ where: { id: created.appointmentId } })).scheduledAt).toEqual(ahead);
  });
});

describe("นัดเยี่ยมของฉัน: an อสม.'s own upcoming visits", () => {
  beforeAll(async () => {
    await prisma.$connect();
    await clearDatabase();
  });

  afterEach(async () => {
    await clearDatabase();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const HOUR = 60 * 60 * 1000;

  async function setup() {
    const hospital = await createHospital("MY-VISITS");
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    const me = await createOsmActor(hospital.id);
    const other = await createOsmActor(hospital.id);
    async function patientOf(osmUserId: string): Promise<string> {
      const patient = await provisionPatient(owner.actor, {
        identity: { namespace: "my-visits-integration", value: randomUUID() },
        targetHospitalId: hospital.id, givenName: "ผู้ป่วย", familyName: "นัดเยี่ยม",
      });
      await activateProvisionedPatient(patient.userId);
      await assignOsmToPatient(owner.actor, { patientHospitalRelationshipId: patient.relationshipId, osmUserId });
      return patient.relationshipId;
    }
    const mine = await patientOf(me.userId);
    const theirs = await patientOf(other.userId);
    async function book(relationshipId: string, inHours: number, overrides: Record<string, unknown> = {}): Promise<AppointmentMutationResult> {
      return createAppointment(owner.actor, appointmentInput(relationshipId, {
        assignedOsmUserId: me.userId, scheduledAt: bangkokIso(new Date(Date.now() + inHours * HOUR)), ...overrides,
      }));
    }
    async function accept(relationshipId: string, appointment: AppointmentMutationResult): Promise<void> {
      await acceptAppointmentAssignment(me.actor, {
        patientHospitalRelationshipId: relationshipId, appointmentId: appointment.appointmentId,
        sourceAppointmentUpdatedAt: appointment.updatedAt.toISOString(), submissionNonce: randomUUID(),
      });
    }
    const visits = (limit?: number) => listMyUpcomingOsmVisits(me.actor, { hospitalId: hospital.id, limit });
    const filtered = async (tab = "UPCOMING") => (await listWorkAppointments(me.actor, { hospitalId: hospital.id, tab, assignedToMe: "1" })).items;
    return { hospital, owner, me, other, mine, theirs, patientOf, book, accept, visits, filtered };
  }

  const ids = (items: readonly { appointmentId: string }[]): string[] => items.map(({ appointmentId }) => appointmentId);

  it("lists only SCHEDULED appointments assigned to me, one-off visits and any location included, within the 24-hour window", async () => {
    const { owner, me, other, mine, theirs, book, visits, filtered } = await setup();
    const homeVisit = await book(mine, 24, { locationType: "HOME_VISIT" });
    const oneOffClinic = await book(theirs, 48, { locationType: "CLINIC" });
    const earlierToday = await book(mine, 1);
    const tooOld = await book(mine, 2);
    const cancelled = await book(mine, 3);
    const completed = await book(mine, 4);
    // My patient's appointment with somebody else, and another อสม.'s visit.
    const staffClinic = await book(mine, 5, { assignedOsmUserId: null, responsibleUserId: owner.userId });
    const othersVisit = await book(theirs, 6, { assignedOsmUserId: other.userId });
    const past = (id: string, hours: number) => prisma.patientAppointment.update({ where: { id }, data: { scheduledAt: new Date(Date.now() - hours * HOUR) } });
    await past(earlierToday.appointmentId, 23);
    await past(tooOld.appointmentId, 25);
    await prisma.patientAppointment.update({ where: { id: cancelled.appointmentId }, data: { status: AppointmentStatus.CANCELLED } });
    await prisma.patientAppointment.update({ where: { id: completed.appointmentId }, data: { status: AppointmentStatus.COMPLETED } });

    const { items, totalCount } = await visits(10);
    expect(ids(items).sort()).toEqual(ids([homeVisit, oneOffClinic, earlierToday]).sort());
    expect(totalCount).toBe(3);
    expect(items.every(({ isMyVisit }) => isMyVisit)).toBe(true);
    expect(items.find(({ appointmentId }) => appointmentId === oneOffClinic.appointmentId)).toMatchObject({ isOneOffVisit: true, locationType: "CLINIC" });

    // "ดูทั้งหมด (N)" opens exactly the counted appointments.
    expect(ids(await filtered()).sort()).toEqual(ids(items).sort());
    const everything = await listWorkAppointments(me.actor, { hospitalId: (await prisma.hospital.findFirstOrThrow()).id, tab: "UPCOMING" });
    expect(everything.items.find(({ appointmentId }) => appointmentId === staffClinic.appointmentId)?.isMyVisit).toBe(false);
    expect(ids(everything.items)).not.toContain(othersVisit.appointmentId);
    expect(ids(await filtered("HISTORY"))).not.toContain(staffClinic.appointmentId);
  });

  it("puts visits I have not settled first, then the soonest, and respects the limit", async () => {
    const { me, mine, book, accept, visits } = await setup();
    const acceptedSoon = await book(mine, 5);
    const acceptedLater = await book(mine, 10);
    const rescheduleRequested = await book(mine, 20);
    const waitingLate = await book(mine, 72);
    await accept(mine, acceptedSoon);
    await accept(mine, acceptedLater);
    await submitAppointmentRescheduleRequest(me.actor, {
      ...transitionInput(mine, rescheduleRequested.appointmentId, rescheduleRequested.updatedAt),
      submissionNonce: randomUUID(), preferredDatetimes: [bangkokIso(new Date(Date.now() + 96 * HOUR))], reason: "ติดธุระวันนั้น",
    });

    const expected = [rescheduleRequested, waitingLate, acceptedSoon, acceptedLater];
    const all = await visits(10);
    expect(ids(all.items)).toEqual(ids(expected));
    expect(all.items.map(({ osmAcceptanceStatus }) => osmAcceptanceStatus)).toEqual(["RESCHEDULE_REQUESTED", "WAITING", "ACCEPTED", "ACCEPTED"]);
    for (const limit of [1, 2, 3]) {
      const page = await visits(limit);
      expect(ids(page.items)).toEqual(ids(expected.slice(0, limit)));
      expect(page.totalCount).toBe(4);
    }
    expect((await visits()).items).toHaveLength(3);
  });

  it("is empty once the patient relationship, my อสม. relationship or the Hospital stops being active, and for staff", async () => {
    const { hospital, owner, me, other, mine, theirs, book, visits } = await setup();
    await book(mine, 24);
    await book(theirs, 24);
    const empty = { items: [], totalCount: 0 };
    await expect(listMyUpcomingOsmVisits(owner.actor, { hospitalId: hospital.id })).resolves.toEqual(empty);
    await expect(listMyUpcomingOsmVisits(other.actor, { hospitalId: hospital.id })).resolves.toEqual(empty);
    await expect(listMyUpcomingOsmVisits(me.actor, { hospitalId: randomUUID() })).resolves.toEqual(empty);

    await prisma.patientHospitalRelationship.update({ where: { id: theirs }, data: { endedAt: new Date(), endedByUserId: owner.userId, endReason: "ย้ายไปรับการดูแลที่อื่น" } });
    expect((await visits()).totalCount).toBe(1);
    await prisma.osmHospitalRelationship.updateMany({ where: { userId: me.userId }, data: { status: MembershipStatus.SUSPENDED } });
    await expect(visits()).resolves.toEqual(empty);
    await prisma.osmHospitalRelationship.updateMany({ where: { userId: me.userId }, data: { status: MembershipStatus.ACTIVE } });
    await prisma.hospital.update({ where: { id: hospital.id }, data: { status: HospitalStatus.SUSPENDED } });
    await expect(visits()).resolves.toEqual(empty);
  });

  it("ignores assignedToMe for a direct staff scope, and binds it to the page cursor for an อสม.", async () => {
    const { hospital, owner, me, mine, book } = await setup();
    const staffClinic = await book(mine, 5, { assignedOsmUserId: null, responsibleUserId: owner.userId });
    const base = await book(mine, 24);
    const template = await prisma.patientAppointment.findUniqueOrThrow({ where: { id: base.appointmentId } });
    await prisma.patientAppointment.createMany({ data: Array.from({ length: 26 }, (_, index) => ({
      ...template, id: randomUUID(), submissionNonce: randomUUID(), scheduledAt: new Date(template.scheduledAt.getTime() + (index + 1) * HOUR),
    })) });

    const staff = await listWorkAppointments(owner.actor, { hospitalId: hospital.id, tab: "UPCOMING", assignedToMe: "1" });
    expect(staff.filters).toEqual({});
    expect(ids(staff.items)).toContain(staffClinic.appointmentId);
    expect(staff.items.some(({ isMyVisit }) => isMyVisit)).toBe(false);

    const query = { hospitalId: hospital.id, tab: "UPCOMING", assignedToMe: "1" };
    const first = await listWorkAppointments(me.actor, query);
    const second = await listWorkAppointments(me.actor, { ...query, cursor: first.nextCursor ?? undefined });
    expect(first.items).toHaveLength(25);
    expect(second.items).toHaveLength(2);
    expect(ids([...first.items, ...second.items])).not.toContain(staffClinic.appointmentId);
    await expect(listWorkAppointments(me.actor, { hospitalId: hospital.id, tab: "UPCOMING", cursor: first.nextCursor ?? undefined }))
      .rejects.toBeInstanceOf(NotFoundError);
  });
});

describe("Overlapping appointments are warned about and can be confirmed", () => {
  const DAY = 24 * 60 * 60 * 1000;
  // 10:00 in Bangkok, at least two days ahead.
  const base = new Date(Math.floor(Date.now() / DAY) * DAY + 3 * DAY + 3 * 60 * 60 * 1000);
  const at = (minutes: number): string => bangkokIso(new Date(base.getTime() + minutes * 60_000));

  beforeAll(async () => {
    await prisma.$connect();
    await clearDatabase();
  });
  afterEach(clearDatabase);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function createPatientOf(actor: ActorContext, hospitalId: string): Promise<string> {
    const patient = await provisionPatient(actor, {
      identity: { namespace: "appointment-overlap-integration", value: randomUUID() },
      targetHospitalId: hospitalId,
      givenName: "ชื่อลับ",
      familyName: "นามสกุลลับ",
    });
    await activateProvisionedPatient(patient.userId);
    return patient.relationshipId;
  }

  async function setup() {
    const hospital = await createHospital("OVERLAP");
    const owner = await createHospitalActor({ hospitalId: hospital.id, membershipType: MembershipType.OWNER });
    const osm = await createOsmActor(hospital.id);
    const [first, second] = [await createPatientOf(owner.actor, hospital.id), await createPatientOf(owner.actor, hospital.id)];
    await assignOsmToPatient(owner.actor, { patientHospitalRelationshipId: second, osmUserId: osm.userId });
    return { hospital, owner, osm, first, second };
  }

  async function warningsOf(save: Promise<unknown>): Promise<readonly string[]> {
    const error: unknown = await save.then(() => null, (reason: unknown) => reason);
    expect(error).toBeInstanceOf(ConfirmationRequiredError);
    if (!(error instanceof ConfirmationRequiredError)) return [];
    expect(JSON.stringify(error.warnings)).not.toMatch(/ลับ|Appointment|[0-9a-f]{8}-/u);
    return error.warnings.map(saveWarningText);
  }

  const booking = (relationshipId: string, minutes: number, overrides: Record<string, unknown> = {}) =>
    appointmentInput(relationshipId, { scheduledAt: at(minutes), confirmWarnings: undefined, ...overrides });

  it("warns for the same staff member, the same อสม. and the same patient, and writes nothing", async () => {
    const { owner, osm, first, second } = await setup();
    await createAppointment(owner.actor, booking(first, 0, { responsibleUserId: owner.userId }));
    await createAppointment(owner.actor, booking(second, 60, { assignedOsmUserId: osm.userId }));
    const count = async () => [await prisma.patientAppointment.count(), await prisma.auditEvent.count(), await prisma.appointmentLineNotification.count()];
    const before = await count();

    expect(await warningsOf(createAppointment(owner.actor, booking(second, 15, { responsibleUserId: owner.userId }))))
      .toEqual([expect.stringMatching(/^ผู้รับผิดชอบคนนี้มีนัดอื่น .* 10:00–10:30 น\.$/u)]);
    expect(await warningsOf(createAppointment(owner.actor, booking(first, 75, { assignedOsmUserId: osm.userId }))))
      .toEqual([expect.stringMatching(/^ผู้รับผิดชอบคนนี้มีนัดอื่น .* 11:00–11:30 น\.$/u)]);
    expect(await warningsOf(createAppointment(owner.actor, booking(first, 15))))
      .toEqual([expect.stringMatching(/^ผู้ป่วยคนนี้มีนัดอื่น .* 10:00–10:30 น\.$/u)]);
    expect(await warningsOf(createAppointment(owner.actor, booking(first, 15, { responsibleUserId: owner.userId }))))
      .toEqual([expect.stringMatching(/^ผู้รับผิดชอบและผู้ป่วยคนนี้มีนัดอื่น /u)]);
    expect(await count()).toEqual(before);

    // Another person at the same time, and touching times, are fine.
    const other = await createHospitalActor({ hospitalId: (await prisma.hospital.findFirstOrThrow({ select: { id: true } })).id, membershipType: MembershipType.MEMBER });
    await createAppointment(owner.actor, booking(second, 0, { responsibleUserId: other.userId }));
    await createAppointment(owner.actor, booking(first, 30, { responsibleUserId: owner.userId }));
  });

  it("finds a long appointment that began hours before and counts a null duration as 30 minutes", async () => {
    const { owner, first, second } = await setup();
    const mine = { responsibleUserId: owner.userId };
    await createAppointment(owner.actor, booking(first, -479, { ...mine, durationMinutes: 480 }));
    expect(await warningsOf(createAppointment(owner.actor, booking(second, 0, mine)))).toHaveLength(1);
    await createAppointment(owner.actor, booking(second, 1, { ...mine, durationMinutes: null }));
    expect(await warningsOf(createAppointment(owner.actor, booking(first, 30, { ...mine, durationMinutes: 5 })))).toHaveLength(1);
    await createAppointment(owner.actor, booking(first, 31, mine));
  });

  it("ignores cancelled, completed and no-show appointments, and another Hospital without a word", async () => {
    const { owner, osm, first, second } = await setup();
    for (const status of [AppointmentStatus.CANCELLED, AppointmentStatus.COMPLETED, AppointmentStatus.NO_SHOW]) {
      const closed = await createAppointment(owner.actor, booking(first, 0, { assignedOsmUserId: osm.userId }));
      await prisma.patientAppointment.update({ where: { id: closed.appointmentId }, data: { status } });
    }
    // The same อสม. also works for another Hospital and is booked there at the same time.
    const elsewhere = await createHospital("OVERLAP-ELSEWHERE");
    const foreignOwner = await createHospitalActor({ hospitalId: elsewhere.id, membershipType: MembershipType.OWNER });
    await prisma.osmHospitalRelationship.create({ data: { userId: osm.userId, hospitalId: elsewhere.id, status: MembershipStatus.ACTIVE } });
    const foreignPatient = await createPatientOf(foreignOwner.actor, elsewhere.id);
    await createAppointment(foreignOwner.actor, booking(foreignPatient, 0, { assignedOsmUserId: osm.userId }));

    await expect(createAppointment(owner.actor, booking(second, 0, { assignedOsmUserId: osm.userId }))).resolves.toMatchObject({ status: "SCHEDULED" });
  });

  it("confirms with the same nonce: one appointment, one audit code and one LINE notification for each recipient", async () => {
    const { owner, osm, first, second } = await setup();
    await createAppointment(owner.actor, booking(first, 0, { assignedOsmUserId: osm.userId }));
    const input = booking(second, 0, { assignedOsmUserId: osm.userId });
    await warningsOf(createAppointment(owner.actor, input));
    // Refusals still apply to a confirmed save.
    await expect(createAppointment(owner.actor, { ...input, scheduledAt: bangkokIso(new Date(Date.now() - 1)), confirmWarnings: true }))
      .rejects.toMatchObject({ message: "The appointment time must be in the future" });

    const saved = await createAppointment(owner.actor, { ...input, confirmWarnings: true });
    const notifications = await prisma.appointmentLineNotification.count({ where: { appointmentId: saved.appointmentId } });
    expect(notifications).toBe(2); // CREATED for the patient, OSM_APPOINTMENT_ASSIGNED for the อสม.
    for (const replay of [{ ...input, confirmWarnings: true }, input]) {
      expect((await createAppointment(owner.actor, replay)).appointmentId).toBe(saved.appointmentId);
    }
    expect(await prisma.patientAppointment.count({ where: { patientHospitalRelationshipId: second } })).toBe(1);
    expect(await prisma.appointmentLineNotification.count({ where: { appointmentId: saved.appointmentId } })).toBe(notifications);
    expect(await prisma.auditEvent.findFirstOrThrow({ where: { action: "appointment.created", resourceId: saved.appointmentId }, select: { metadata: true } }))
      .toMatchObject({ metadata: { confirmedWarnings: "APPOINTMENT_OVERLAP" } });
  });

  it("warns an อสม. who books their own home visit", async () => {
    const { owner, osm, first, second } = await setup();
    await createAppointment(owner.actor, booking(first, 0, { assignedOsmUserId: osm.userId }));
    const visit = booking(second, 10, { locationType: "HOME_VISIT" });
    expect(await warningsOf(createAppointment(osm.actor, visit))).toEqual([expect.stringMatching(/^ผู้รับผิดชอบคนนี้มีนัดอื่น /u)]);
    await expect(createAppointment(osm.actor, { ...visit, confirmWarnings: true })).resolves.toMatchObject({ status: "SCHEDULED" });
  });

  it("reschedule: checks a changed time, duration or assignee, never itself and never a note", async () => {
    const { owner, first, second } = await setup();
    const mine = { responsibleUserId: owner.userId };
    await createAppointment(owner.actor, booking(first, 0, mine));
    const moved = await createAppointment(owner.actor, booking(second, 60, { ...mine, durationMinutes: null }));
    let updatedAt = moved.updatedAt;
    const reschedule = (overrides: Record<string, unknown>) => rescheduleAppointment(owner.actor, rescheduleInput(second, moved.appointmentId, updatedAt, {
      ...mine, scheduledAt: at(60), type: "EDUCATION", durationMinutes: null, confirmWarnings: undefined, ...overrides,
    }));

    // Its own old time does not count.
    updatedAt = (await reschedule({ scheduledAt: at(50) })).updatedAt;
    expect(await warningsOf(reschedule({ scheduledAt: at(29) }))).toHaveLength(1);
    // Confirmed: now both overlap, so only a change of the booking is checked again.
    updatedAt = (await reschedule({ scheduledAt: at(29), confirmWarnings: true })).updatedAt;
    updatedAt = (await reschedule({ scheduledAt: at(29), note: "แก้หมายเหตุเท่านั้น", locationType: "OTHER" })).updatedAt;
    // The form sends the default for a missing duration: still the same length.
    updatedAt = (await reschedule({ scheduledAt: at(29), durationMinutes: 30 })).updatedAt;
    expect(await warningsOf(reschedule({ scheduledAt: at(29), durationMinutes: 45 }))).toHaveLength(1);
    updatedAt = (await reschedule({ scheduledAt: at(29), responsibleUserId: null })).updatedAt;
    expect(await warningsOf(reschedule({ scheduledAt: at(29) }))).toHaveLength(1);
    expect(await prisma.auditEvent.findMany({ where: { action: "appointment.rescheduled", metadata: { path: ["confirmedWarnings"], equals: "APPOINTMENT_OVERLAP" } } }))
      .toHaveLength(1);
  });

  it("two bookings at the same moment: one is saved, the other gets only the warning", async () => {
    const { owner, first, second } = await setup();
    const results = await Promise.allSettled([first, second].map((relationshipId) =>
      createAppointment(owner.actor, booking(relationshipId, 0, { responsibleUserId: owner.userId }))));
    const refused = results.flatMap((result) => (result.status === "rejected" ? [result.reason] : []));
    expect(refused).toHaveLength(1);
    expect(refused[0]).toBeInstanceOf(ConfirmationRequiredError);
    expect(await prisma.patientAppointment.count()).toBe(1);
  });
});
