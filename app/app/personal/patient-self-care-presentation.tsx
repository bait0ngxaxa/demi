import { HospitalStatus } from "@prisma/client";
import Link from "next/link";

import { Panel } from "@/components/ui/panel";
import { toProgramRoundNumber } from "@/modules/patient-program-rounds/domain/round-catalog";
import { StatusBadge } from "@/components/ui/status-badge";
import {
  PATIENT_PROGRAM_CARE_ENDED_LABEL,
  type PatientProgramDisplayState,
} from "@/modules/patient-program/domain/patient-program-display-state";
import type { PatientSelfRelationshipContext } from "@/modules/patient-self/services/patient-self-query-service";
import { toServiceDateOnly } from "@/shared/time/service-date";

/** Phase F (ก-18): the Hospital ended this Patient's care; history stays readable, nothing new can be sent. */
export const PATIENT_CARE_ENDED_LABEL = "สิ้นสุดการดูแลแล้ว";

export function PatientCareEndedBadge({ careEndedAt }: { careEndedAt: Date | null }): React.JSX.Element | null {
  return careEndedAt ? <StatusBadge variant="warning">{PATIENT_CARE_ENDED_LABEL}</StatusBadge> : null;
}

export function formatPatientDateTime(value: Date): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(value);
}

export function formatPatientDateOnly(value: Date): string {
  const calendarDate = new Date(
    Date.UTC(value.getUTCFullYear(), value.getUTCMonth(), value.getUTCDate()),
  );

  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "long",
    timeZone: "UTC",
  }).format(calendarDate);
}

/** A stored `YYYY-MM-DD` calendar date in the same Thai format; anything else is returned unchanged. */
export function formatPatientIsoDate(isoDate: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate);
  if (!parts) return isoDate;

  const calendarDate = new Date(Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])));
  // Date.UTC rolls 30 February into March, and reads years 0-99 as 1900-1999.
  return calendarDate.toISOString().slice(0, 10) === isoDate ? formatPatientDateOnly(calendarDate) : isoDate;
}

/** The Bangkok calendar date on which care ended (`endedAt` is an instant, not a stored date). */
export function formatPatientCareEndedDate(careEndedAt: Date): string {
  return formatPatientIsoDate(toServiceDateOnly(careEndedAt));
}

/** Patient wording for one Follow-up: its service round (ครั้งที่), or before the Program when it has none. */
export function patientFollowupRoundLabel(serviceRoundNumber: number | null): string {
  return serviceRoundNumber === null ? "ก่อนเริ่มโปรแกรม" : `ครั้งที่ ${serviceRoundNumber}`;
}

/** A stored Follow-up number counts Follow-ups (round 3 is Follow-up 1); only Program Follow-ups have a round. */
export function patientFollowupServiceRound(followupRoundNumber: number, programLinked: boolean): number | null {
  return programLinked ? toProgramRoundNumber(followupRoundNumber) : null;
}

/** "ติดตาม {date}" from the follow-up date; a record made before that date was captured shows when it was saved. */
export function patientFollowupDateText(serviceDate: Date | null, recordedAt: Date): string {
  return serviceDate ? `ติดตาม ${formatPatientDateOnly(serviceDate)}` : `บันทึก ${formatPatientDateOnly(recordedAt)}`;
}

export function displayPatientMeasurement(value: number | null, unit: string): string {
  return value === null || !Number.isFinite(value) ? "ไม่ระบุ" : `${value} ${unit}`;
}

export function patientSelfHistoryPageHref(
  pathname: string,
  pageParams: Record<string, number>,
  targetPageParam: string,
): string {
  const searchParams = new URLSearchParams();

  for (const [name, currentPage] of Object.entries(pageParams)) {
    const page = name === targetPageParam ? currentPage + 1 : currentPage;

    if (page > 1) {
      searchParams.set(name, String(page));
    }
  }

  const query = searchParams.toString();

  return query ? pathname + "?" + query : pathname;
}

export function PatientSelfHistoryMoreLink({
  href,
  prefetch,
}: {
  href: string;
  prefetch?: false;
}): React.JSX.Element {
  return (
    <p className="mt-3">
      <Link
        className="inline-flex min-h-11 items-center rounded-control font-semibold text-brand-strong underline decoration-brand-soft underline-offset-4 hover:text-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2"
        href={href}
        prefetch={prefetch}
      >
        ดูรายการเก่ากว่า
      </Link>
    </p>
  );
}

export function displayPatientBloodPressure(
  systolic: number | null,
  diastolic: number | null,
): string {
  if (systolic === null && diastolic === null) {
    return "ไม่ระบุ";
  }

  return `${systolic ?? "ไม่ระบุ"} / ${diastolic ?? "ไม่ระบุ"} mmHg`;
}

export function PatientSelfHospitalContext({
  relationship,
  parentHospitalName = null,
}: {
  relationship: PatientSelfRelationshipContext;
  /** AF-4: a child facility (e.g. รพ.สต.) is shown with its current network Parent Hospital. */
  parentHospitalName?: string | null;
}): React.JSX.Element {
  const hospitalStatusLabel: Record<HospitalStatus, string> = {
    [HospitalStatus.ACTIVE]: "ใช้งาน",
    [HospitalStatus.SUSPENDED]: "ถูกระงับการใช้งาน",
    [HospitalStatus.PENDING_VERIFICATION]: "รอยืนยันการขึ้นทะเบียน",
    [HospitalStatus.RETIRED]: "ถอนออกจากรายชื่อ",
  };

  return (
    <Panel>
      <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="break-words text-xl font-semibold text-text">
            {relationship.hospitalName}
            {parentHospitalName ? ` · ${parentHospitalName}` : null}
          </h2>
          <dl className="mt-3 grid min-w-0 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
            <div className="min-w-0">
              <dt className="text-text-muted">HN</dt>
              <dd className="mt-0.5 break-words font-medium text-text">
                {relationship.hospitalNumber ?? "ยังไม่ได้บันทึก"}
              </dd>
            </div>
          </dl>
        </div>
        <div className="flex flex-wrap gap-2">
          <StatusBadge variant="neutral">
            สถานะโรงพยาบาล: {hospitalStatusLabel[relationship.hospitalStatus]}
          </StatusBadge>
          <PatientCareEndedBadge careEndedAt={relationship.careEndedAt} />
        </div>
      </div>
      {relationship.careEndedAt ? (
        <p className="mt-3 text-sm leading-6 text-text-muted">
          โรงพยาบาลนี้สิ้นสุดการดูแลแล้วเมื่อ {formatPatientCareEndedDate(relationship.careEndedAt)}
        </p>
      ) : null}
    </Panel>
  );
}

export const patientProgramStatusLabels = {
  ACTIVE: "กำลังดำเนินการ",
  COMPLETED: "สิ้นสุดแล้ว",
  CARE_ENDED: PATIENT_PROGRAM_CARE_ENDED_LABEL,
} as const satisfies Record<PatientProgramDisplayState, string>;
