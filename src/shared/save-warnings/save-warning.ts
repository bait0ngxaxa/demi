import { z } from "zod";

import { serviceDateToUtcDate, toServiceDateOnly } from "../time/service-date";

/**
 * A fact the user may confirm before a save (never a refusal). Warnings travel from a service to a form, so they
 * hold plain values only and never a name or free text.
 */
export type ServiceDateWarning =
  | {
      code: "BEFORE_PREVIOUS_ROUND";
      serviceDate: string;
      previousServiceDate: string;
      previousRoundNumber: number;
    }
  | { code: "OLDER_THAN_30_DAYS"; daysAgo: number };

/** Another appointment of the same assignee or patient at the same time, in the same Hospital. Instants are ISO strings. */
export type AppointmentOverlapWarning =
  | {
      code: "APPOINTMENT_OVERLAP";
      startsAt: string;
      endsAt: string;
      assigneeBusy: boolean;
      patientBusy: boolean;
    }
  | { code: "MORE_APPOINTMENT_OVERLAPS"; count: number };

export type SaveWarning = ServiceDateWarning | AppointmentOverlapWarning;

/** What a server action returns when the save waits for the user's confirmation; it is not an error. */
export type NeedsConfirmationState = {
  status: "NEEDS_CONFIRMATION";
  warnings: readonly SaveWarning[];
};

export const CONFIRM_WARNINGS_FIELD = "confirmWarnings";

/** `true` skips the warnings only; it is never part of the identity of a submission. */
export const confirmWarningsSchema = z.boolean().optional();

/** Reads the optional form field. Anything but one exact "true" stays as posted, so the request schema refuses it. */
export function confirmWarningsInput(formData: FormData): { confirmWarnings?: unknown } {
  const values = formData.getAll(CONFIRM_WARNINGS_FIELD);

  if (values.length === 0) {
    return {};
  }

  return { confirmWarnings: values.length === 1 && values[0] === "true" ? true : values };
}

/** Audit metadata of a save the user confirmed: the warning codes only. */
export function confirmedWarningsMetadata(warnings: readonly SaveWarning[]): { confirmedWarnings?: string } {
  return warnings.length === 0
    ? {}
    : { confirmedWarnings: [...new Set(warnings.map((warning) => warning.code))].join(",") };
}

const thaiDateFormatter = new Intl.DateTimeFormat("th-TH-u-ca-buddhist", {
  day: "numeric",
  month: "long",
  timeZone: "UTC",
});

/** "25 ธันวาคม 2568": the Buddhist year is always written out, because a wrong year is the likely mistake. */
export function formatThaiServiceDate(serviceDate: string): string {
  const date = serviceDateToUtcDate(serviceDate);

  return `${thaiDateFormatter.format(date)} ${date.getUTCFullYear() + 543}`;
}

const thaiTimeFormatter = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  hourCycle: "h23",
  minute: "2-digit",
  timeZone: "Asia/Bangkok",
});

/** "25 ธันวาคม 2569 10:00–10:30 น."; the end names its own date when the appointment runs past midnight. */
function formatThaiTimeSpan(startsAt: string, endsAt: string): string {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const startDate = toServiceDateOnly(start);
  const endDate = toServiceDateOnly(end);
  const separator = startDate === endDate ? "–" : ` – ${formatThaiServiceDate(endDate)} `;

  return `${formatThaiServiceDate(startDate)} ${thaiTimeFormatter.format(start)}${separator}${thaiTimeFormatter.format(end)} น.`;
}

export function saveWarningText(warning: SaveWarning): string {
  switch (warning.code) {
    case "BEFORE_PREVIOUS_ROUND":
      return `วันที่ ${formatThaiServiceDate(warning.serviceDate)} อยู่ก่อนครั้งที่ ${warning.previousRoundNumber} (${formatThaiServiceDate(warning.previousServiceDate)})`;
    case "OLDER_THAN_30_DAYS":
      return `วันที่นี้ย้อนหลัง ${warning.daysAgo} วัน`;
    case "APPOINTMENT_OVERLAP": {
      const busy = warning.assigneeBusy && warning.patientBusy
        ? "ผู้รับผิดชอบและผู้ป่วยคนนี้"
        : warning.assigneeBusy ? "ผู้รับผิดชอบคนนี้" : "ผู้ป่วยคนนี้";
      return `${busy}มีนัดอื่น ${formatThaiTimeSpan(warning.startsAt, warning.endsAt)}`;
    }
    case "MORE_APPOINTMENT_OVERLAPS":
      return `และอีก ${warning.count} นัด`;
  }
}
