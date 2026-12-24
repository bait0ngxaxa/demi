import { passwordChangeLineNotificationMessages } from "@/modules/account-security/services/password-change-notification";
import {
  appointmentLineNotificationCopy,
  type AppointmentLineNotificationContent,
} from "@/modules/appointments/domain/appointment-line-notifications";
import type { LineMessage } from "@/modules/line/adapters/line-messaging-client";
import { formatLineAppointmentReply } from "@/modules/line/presentation/line-appointment-reply";
import { linePasswordRecoveryCard } from "@/modules/line/presentation/line-password-recovery-message";
import { buildAccountLiffUrl } from "@/modules/line/services/line-deep-link-builder";
import { buildLineNotificationCard } from "@/modules/line/services/line-notification-card";
import { medicationLineReminderCopy } from "@/modules/medications/domain/medication-line-reminders";

/**
 * ADR-0033: one synthetic sample of every Flex notification type, for
 * `npm run line:flex:validate`. No database, no real person: every value is
 * invented. Builders read the configured Workspace LIFF so LINE validates the
 * exact button URLs production would send.
 */
export type LineFlexSample = { readonly name: string; readonly build: () => LineMessage };

const SAMPLE_FACTS = {
  appointmentType: "FOLLOW_UP",
  scheduledAt: new Date("2026-11-12T02:30:00.000Z"),
  locationType: "HOME_VISIT",
  hospitalName: "รพ.สต. ตัวอย่าง",
  patientDisplayName: "ผู้ป่วย ตัวอย่าง",
} as const;

const APPOINTMENT_SAMPLES: readonly AppointmentLineNotificationContent[] = [
  ...(["CREATED", "RESCHEDULED", "CANCELLED"] as const).flatMap((eventKind) =>
    (["PATIENT", "OSM", "VISIT_OSM", "CAREGIVER"] as const).map((matchedRecipient) => ({ eventKind, matchedRecipient, ...SAMPLE_FACTS }))),
  { eventKind: "OSM_APPOINTMENT_ASSIGNED", ...SAMPLE_FACTS },
  { eventKind: "OSM_APPOINTMENT_UNASSIGNED", previousScheduledAt: SAMPLE_FACTS.scheduledAt, hospitalName: SAMPLE_FACTS.hospitalName },
  { eventKind: "OSM_RESCHEDULE_REQUESTED", ...SAMPLE_FACTS },
  { eventKind: "OSM_PATIENT_ASSIGNED", hospitalName: SAMPLE_FACTS.hospitalName, patientCount: 1, patientDisplayName: SAMPLE_FACTS.patientDisplayName },
  { eventKind: "OSM_PATIENT_ASSIGNED", hospitalName: SAMPLE_FACTS.hospitalName, patientCount: 12, patientDisplayName: null },
  {
    eventKind: "OSM_SERVICE_REQUESTED",
    serviceCode: "SCREENING",
    preferredDate: new Date("2026-11-20T00:00:00.000Z"),
    preferredSlot: "MORNING",
    hospitalName: SAMPLE_FACTS.hospitalName,
    patientDisplayName: SAMPLE_FACTS.patientDisplayName,
    recipientIsAssignedOsm: true,
  },
  {
    eventKind: "OSM_SERVICE_REQUESTED",
    serviceCode: "SCREENING",
    preferredDate: new Date("2026-11-20T00:00:00.000Z"),
    preferredSlot: "MORNING",
    hospitalName: SAMPLE_FACTS.hospitalName,
    patientDisplayName: null,
    recipientIsAssignedOsm: false,
  },
];

export const LINE_FLEX_SAMPLES: readonly LineFlexSample[] = [
  ...APPOINTMENT_SAMPLES.map((content): LineFlexSample => ({
    name: `appointment:${content.eventKind}${"matchedRecipient" in content
      ? `:${content.matchedRecipient}`
      : content.eventKind === "OSM_SERVICE_REQUESTED" ? `:${content.recipientIsAssignedOsm ? "ASSIGNED_OSM" : "PREFERRED_OSM"}`
        : content.eventKind === "OSM_PATIENT_ASSIGNED" && content.patientCount > 1 ? ":BATCH" : ""}`,
    build: () => buildLineNotificationCard(appointmentLineNotificationCopy(content).card),
  })),
  {
    name: "reply:next-appointment",
    build: () => {
      const reply = formatLineAppointmentReply({
        scheduledAt: SAMPLE_FACTS.scheduledAt,
        hospitalName: SAMPLE_FACTS.hospitalName,
        type: SAMPLE_FACTS.appointmentType,
        locationType: SAMPLE_FACTS.locationType,
      });
      if (reply.kind !== "APPOINTMENT") throw new Error("Sample reply is not an appointment");
      return buildLineNotificationCard(reply.card);
    },
  },
  {
    name: "reply:no-upcoming-appointment",
    build: () => {
      const reply = formatLineAppointmentReply("EMPTY");
      if (reply.kind !== "EMPTY") throw new Error("Sample reply is not the empty reply");
      return buildLineNotificationCard(reply.card);
    },
  },
  ...[1, 5, 7].map((count): LineFlexSample => ({
    name: `medication:reminder:${count}`,
    build: () => buildLineNotificationCard(medicationLineReminderCopy({
      localTime: "08:00",
      medicationNames: Array.from({ length: count }, (_, index) => `ยาตัวอย่าง ${index + 1} 5 mg`),
    }).card),
  })),
  { name: "password:changed", build: () => passwordChangeLineNotificationMessages(new Date("2026-11-12T02:30:00.000Z")).card },
  {
    name: "password:recovery",
    // Synthetic capability: never issued, so the URL opens nothing.
    build: () => linePasswordRecoveryCard(`${buildAccountLiffUrl()}/recover?capability=00000000-0000-4000-8000-000000000000`),
  },
];
