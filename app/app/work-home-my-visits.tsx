import Link from "next/link";

import type { HomeSectionResult } from "@/components/home/load-home-section";
import { Alert } from "@/components/ui/alert";
import { ListRow, ListSection } from "@/components/ui/list-row";
import { PersonNameText } from "@/components/ui/person-name-text";
import { StatusBadge, type StatusVariant } from "@/components/ui/status-badge";
import { APPOINTMENT_LOCATION_LABELS } from "@/modules/appointments/domain/appointment-definitions";
import type { MyUpcomingOsmVisits, WorkAppointmentListItem } from "@/modules/appointments/services/work-appointment-query-service";

import { appointmentServiceText } from "./appointment-service-source";

const HEADING_ID = "work-home-my-visits-heading";
const linkClassName = "inline-flex min-h-11 items-center rounded-control text-sm font-semibold text-brand-strong underline underline-offset-4 hover:text-brand focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring";

type AcceptanceBadge = { label: string; variant: StatusVariant };

/** NONE is a visit whose time has passed without an answer; there is nothing left to accept. */
const ACCEPTANCE_BADGES: Readonly<Record<WorkAppointmentListItem["osmAcceptanceStatus"], { own: string; other: string; variant: StatusVariant } | null>> = {
  WAITING: { own: "รอคุณตอบรับ", other: "รอ อสม. ตอบรับ", variant: "warning" },
  RESCHEDULE_REQUESTED: { own: "คุณขอเลื่อนนัด", other: "อสม. ขอเลื่อนนัด", variant: "warning" },
  ACCEPTED: { own: "คุณตอบรับแล้ว", other: "อสม. ตอบรับแล้ว", variant: "success" },
  NONE: null,
};

/** Work Home and the appointments work list: the viewer's own visit speaks to them, anyone else's names the อสม. */
export function osmAcceptanceBadge(item: Pick<WorkAppointmentListItem, "osmAcceptanceStatus" | "isMyVisit">): AcceptanceBadge | null {
  const badge = ACCEPTANCE_BADGES[item.osmAcceptanceStatus];
  return badge && { label: item.isMyVisit ? badge.own : badge.other, variant: badge.variant };
}

function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Bangkok" }).format(value);
}

function VisitRow({ visit }: { visit: WorkAppointmentListItem }): React.JSX.Element {
  const badge = osmAcceptanceBadge(visit);
  return (
    <ListRow
      href={`/app/patients/${encodeURIComponent(visit.relationshipId)}/appointments/${encodeURIComponent(visit.appointmentId)}`}
      meta={<>
        <span className="block font-semibold text-text">{formatDate(visit.scheduledAt)}</span>{" "}
        <span className="mt-0.5 block">
          {appointmentServiceText(visit.type, visit.serviceCode)} · {visit.locationType ? APPOINTMENT_LOCATION_LABELS[visit.locationType] : "ไม่ระบุสถานที่"}
        </span>
        {badge ? <>{" "}<StatusBadge className="mt-2" variant={badge.variant}>{badge.label}</StatusBadge></> : null}
      </>}
      title={<PersonNameText name={visit.patientDisplayName} />}
    />
  );
}

/**
 * Work Home for an อสม. of the selected Hospital: the nearest appointments they must go to. Their own appointments as
 * a patient stay in the Personal workspace, because a patient may see this screen during a visit; only a link is shown.
 */
export function WorkHomeMyVisits({ hospitalId, result, showPersonalLink }: {
  hospitalId: string;
  result: HomeSectionResult<MyUpcomingOsmVisits>;
  showPersonalLink: boolean;
}): React.JSX.Element {
  const listHref = `/app/appointments?hospitalId=${encodeURIComponent(hospitalId)}`;

  return (
    <div className="mt-8 min-w-0" data-work-home-my-visits="">
      <section aria-labelledby={HEADING_ID}>
        <h2 className="text-xl font-semibold tracking-[-0.02em] text-text" id={HEADING_ID}>นัดเยี่ยมของฉัน</h2>
        {result.status === "FAILED" ? (
          <Alert className="mt-3" variant="warning">
            <p className="font-semibold">โหลดนัดเยี่ยมไม่สำเร็จ</p>
            <Link className={linkClassName} href={`/app?hospitalId=${encodeURIComponent(hospitalId)}`} prefetch={false}>ลองอีกครั้ง</Link>
          </Alert>
        ) : result.value.items.length > 0 ? (
          <>
            <ListSection className="mt-3">
              {result.value.items.map((visit) => <VisitRow key={visit.appointmentId} visit={visit} />)}
            </ListSection>
            <Link className={`mt-1 ${linkClassName}`} href={`${listHref}&assignedToMe=1`} prefetch={false}>
              ดูทั้งหมด ({result.value.totalCount})
            </Link>
          </>
        ) : (
          <div className="mt-3 border-y border-border py-3">
            <p className="text-sm leading-6 text-text-muted">ยังไม่มีนัดที่คุณต้องไป</p>
            <Link className={linkClassName} href={listHref} prefetch={false}>ดูรายการนัดหมายทั้งหมด</Link>
          </div>
        )}
      </section>
      {showPersonalLink ? (
        <ListSection className="mt-4">
          <ListRow href="/app/personal/appointments" meta="ดูในพื้นที่ส่วนตัว" title="นัดของฉันในฐานะผู้ป่วย" />
        </ListSection>
      ) : null}
    </div>
  );
}
