import { AppointmentServiceSource, OneOffVisitNote } from "../appointment-service-source";
import Form from "next/form";
import Link from "next/link";
import { Fragment } from "react";
import { APPOINTMENT_OSM_AT_CREATION_LABEL, appointerLabel, appointmentAssigneePresentation, staffProfessionLabel } from "@/modules/appointments/domain/appointment-people";

import { ActionRequiredDot, type PendingAction } from "@/components/ui/action-required-dot";
import { Alert } from "@/components/ui/alert";
import { Button, buttonClassName } from "@/components/ui/button";
import { CollapsibleBelowLg } from "@/components/ui/collapsible-below-lg";
import { ChevronGlyph } from "@/components/ui/glyphs";
import { HorizontalTabNav } from "@/components/ui/horizontal-tab-nav";
import { MODULE_HEADER_ARTWORK } from "@/components/artwork/workspace-header-artwork";
import { PageHeader } from "@/components/ui/page-header";
import { PANEL_COMPACT_BELOW_LG_CLASS_NAME, Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { StatusBadge, type StatusVariant } from "@/components/ui/status-badge";
import { PersonNameText } from "@/components/ui/person-name-text";
import {
  APPOINTMENT_LOCATION_LABELS,
  APPOINTMENT_STATUS_LABELS,
  APPOINTMENT_TYPE_LABELS,
  type AppointmentStatusValue,
} from "@/modules/appointments/domain/appointment-definitions";
import type {
  WorkAppointmentPage,
  WorkAppointmentListItem,
} from "@/modules/appointments/services/work-appointment-query-service";
import type { WorkAppointmentFilters, WorkAppointmentTab } from "@/modules/appointments/schemas/work-appointment-schemas";
import {
  APPOINTMENT_REQUEST_KIND_EMPTY_COPY,
  APPOINTMENT_REQUEST_KIND_LABELS,
  APPOINTMENT_REQUEST_KINDS,
  pendingAppointmentRequestLabel,
} from "@/modules/appointments/domain/appointment-request-kinds";

import { ResponsibleFilterPicker } from "./responsible-filter-picker";

function formatDate(value: Date): string {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(value);
}

function statusVariant(status: AppointmentStatusValue): StatusVariant {
  if (status === "COMPLETED") return "success";
  if (status === "CANCELLED") return "danger";
  if (status === "NO_SHOW") return "neutral";
  return "warning";
}

function buildHref(
  page: WorkAppointmentPage,
  tab: WorkAppointmentTab,
  overrides: { cursor?: string } = {},
): string {
  const params = new URLSearchParams({ hospitalId: page.hospital.hospitalId, tab });
  const { filters } = page;
  if (filters.dateFrom) params.set("dateFrom", filters.dateFrom);
  if (filters.dateTo) params.set("dateTo", filters.dateTo);
  if (filters.status) params.set("status", filters.status);
  if (filters.type) params.set("type", filters.type);
  if (filters.locationType) params.set("locationType", filters.locationType);
  if (filters.responsibleUserId) params.set("responsibleUserId", filters.responsibleUserId);
  if (filters.awaitingOsmAcceptance) params.set("awaitingOsmAcceptance", filters.awaitingOsmAcceptance);
  if (filters.unassignedOsm) params.set("unassignedOsm", filters.unassignedOsm);
  if (filters.unassigned) params.set("unassigned", filters.unassigned);
  if (filters.requestType && tab === "PENDING_REQUESTS") params.set("requestType", filters.requestType);
  if (filters.assignedToMe) params.set("assignedToMe", filters.assignedToMe);
  if (overrides.cursor) params.set("cursor", overrides.cursor);
  return `/app/appointments?${params.toString()}`;
}

/** The same Hospital and tab with no filter and back on the first page. */
function clearFiltersHref(page: WorkAppointmentPage): string {
  return `/app/appointments?${new URLSearchParams({ hospitalId: page.hospital.hospitalId, tab: page.tab })}`;
}

/** The filters a person sets in the filter form; the Hospital and the tab say where they are, not what is filtered. */
const COUNTED_FILTERS = [
  "status",
  "type",
  "locationType",
  "responsibleUserId",
  "awaitingOsmAcceptance",
  "unassignedOsm",
  "unassigned",
  "requestType",
  "assignedToMe",
  "dateFrom",
  "dateTo",
] as const satisfies readonly (keyof WorkAppointmentFilters)[];

/** How many filters differ from their empty default, shown on the collapsed filter toggle below lg. */
export function activeWorkAppointmentFilterCount(filters: WorkAppointmentFilters): number {
  return COUNTED_FILTERS.filter((key) => {
    const value: unknown = filters[key];
    return value !== undefined && value !== null && value !== "";
  }).length;
}

function rowPendingAction(item: WorkAppointmentListItem, page: WorkAppointmentPage): PendingAction | undefined {
  const requestLabel = page.canResolveRequests ? pendingAppointmentRequestLabel(item.pendingRequestBadges) : null;
  if (requestLabel) return { count: 1, label: requestLabel };
  if (page.canAcceptAssignments && item.canAcceptAssignment) return { count: 1, label: "นัดหมายรอคุณตอบรับ" };
  return undefined;
}

function AppointmentRow({ item, page }: { item: WorkAppointmentListItem; page: WorkAppointmentPage }): React.JSX.Element {
  const responsible = appointmentAssigneePresentation(item);
  return (
    <li>
      <Link
        className="group block min-h-11 px-4 py-4 transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-focus-ring lg:px-7 lg:py-5"
        href={`/app/patients/${encodeURIComponent(item.relationshipId)}/appointments/${encodeURIComponent(item.appointmentId)}`}
        prefetch={false}
      >
        <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <p className="text-base font-semibold text-text group-hover:text-brand-strong max-lg:flex max-lg:items-start max-lg:justify-between max-lg:gap-3">
              <span className="min-w-0 break-words"><PersonNameText name={item.patientDisplayName} /></span>
              <ChevronGlyph className="mt-0.5 size-5 shrink-0 text-text-muted lg:hidden" direction="right" />
            </p>
            <p className="mt-1 text-sm leading-6 text-text-muted">{item.hospitalName}</p>
            <p className="mt-2 text-sm font-semibold text-text max-lg:text-brand-deep">{formatDate(item.scheduledAt)}</p>
            <p className="mt-1 text-sm leading-6 text-text-muted">
              <AppointmentServiceSource type={item.type} serviceCode={item.serviceCode} source={item.source} /> · {item.locationType ? APPOINTMENT_LOCATION_LABELS[item.locationType] : "ไม่ระบุสถานที่"}
              {item.durationMinutes ? ` · ${item.durationMinutes} นาที` : ""}
            </p>
            <OneOffVisitNote visible={item.isOneOffVisit} />
            <p className="mt-1 break-words text-sm leading-6 text-text-muted">
              {responsible.heading}: {responsible.displayName}
            </p>
            <p className="mt-1 break-words text-sm leading-6 text-text-muted">
              ผู้นัดหมาย: {appointerLabel(item.appointer)}
            </p>
            <p className="mt-1 break-words text-sm leading-6 text-text-muted">
              {APPOINTMENT_OSM_AT_CREATION_LABEL}: {item.osmAtCreationDisplayName ?? "ไม่มีข้อมูล"}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <ActionRequiredDot action={rowPendingAction(item, page)} />
            <StatusBadge variant={statusVariant(item.status)}>{APPOINTMENT_STATUS_LABELS[item.status]}</StatusBadge>
            {item.pendingRequestBadges.reschedule ? <StatusBadge variant="warning">{item.pendingRequestBadges.staleReschedule ? "คำขอก่อนแก้ไขนัด" : APPOINTMENT_REQUEST_KIND_LABELS.RESCHEDULE}</StatusBadge> : null}
            {item.pendingRequestBadges.cancellation ? <StatusBadge variant="warning">{APPOINTMENT_REQUEST_KIND_LABELS.CANCELLATION}</StatusBadge> : null}
            {item.hasUnassignedOsm ? <StatusBadge variant="warning">ไม่มี อสม. รับผิดชอบ</StatusBadge> : null}
            {item.isMyVisit && item.status === "SCHEDULED" ? <StatusBadge variant="info">คุณต้องไปนัดนี้</StatusBadge> : null}
            {item.osmAcceptanceStatus === "WAITING" ? <StatusBadge variant="warning">รอ อสม. ตอบรับ</StatusBadge> : null}
            {item.osmAcceptanceStatus === "RESCHEDULE_REQUESTED" ? <StatusBadge variant="warning">อสม. ขอเลื่อนนัด</StatusBadge> : null}
            {item.osmAcceptanceStatus === "ACCEPTED" ? <StatusBadge variant="success">อสม. ตอบรับแล้ว</StatusBadge> : null}
          </div>
        </div>
        <p className="mt-4 border-t border-border pt-3 text-sm font-semibold text-brand-strong max-lg:hidden">
          เปิดรายละเอียดนัดหมาย
        </p>
      </Link>
    </li>
  );
}

export type WorkAppointmentPendingScope = {
  tab: WorkAppointmentTab;
  /** Queue name: typed when the page is filtered to one request kind, else the tab's aggregate name. */
  label: string;
  totalCount: number;
  /** Authorized Hospitals with pending work in this queue, already intersected with the page's Hospital scopes. */
  hospitals: readonly { hospitalId: string; hospitalName: string; count: number }[];
};

/**
 * Separates the selected Hospital's list from the navigation's all-Hospital aggregate and offers one-tap switching.
 * Shown only when another authorized Hospital has pending work in this queue.
 */
function PendingScopeSummary({ page, scope }: { page: WorkAppointmentPage; scope: WorkAppointmentPendingScope }): React.JSX.Element | null {
  if (scope.tab !== page.tab || !scope.hospitals.some(({ hospitalId }) => hospitalId !== page.hospital.hospitalId)) return null;
  return (
    <section aria-labelledby="pending-scope-heading" className="rounded-panel border border-border bg-surface px-4 py-3 lg:px-7 lg:py-4">
      <h2 className="text-sm font-semibold text-text" id="pending-scope-heading">
        {scope.label} รวม {scope.totalCount} รายการ จาก {scope.hospitals.length} โรงพยาบาล
      </h2>
      <p className="mt-1 text-sm leading-6 text-text-muted">
        รายการด้านล่างแสดงเฉพาะ {page.hospital.hospitalName} เลือกโรงพยาบาลเพื่อดูงานที่รอดำเนินการของแต่ละแห่ง
      </p>
      <ul className="m-0 mt-3 flex list-none flex-wrap gap-2 p-0">
        {scope.hospitals.map(({ hospitalId, hospitalName, count }) => {
          const current = hospitalId === page.hospital.hospitalId;
          return (
            <li className="min-w-0" key={hospitalId}>
              <Link
                aria-current={current ? "page" : undefined}
                className={`inline-flex min-h-11 max-w-full items-center gap-2 rounded-control border px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring motion-reduce:transition-none ${current ? "border-action-primary bg-brand-soft text-brand-deep" : "border-border text-text hover:bg-surface-muted"}`}
                href={`/app/appointments?${new URLSearchParams({
                  hospitalId, tab: page.tab, ...(page.filters.requestType ? { requestType: page.filters.requestType } : {}),
                })}`}
                prefetch={false}
              >
                <span className="min-w-0 truncate">{hospitalName}</span>
                <span className="shrink-0 tabular-nums text-text-muted">{count} รายการ</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const tabs: readonly { id: WorkAppointmentTab; label: string }[] = [
  { id: "UPCOMING", label: "นัดหมาย" },
  { id: "HISTORY", label: "ประวัติการนัดหมาย" },
  { id: "PENDING_REQUESTS", label: "คำขอที่รอดำเนินการ" },
  { id: "AWAITING_MY_ACCEPTANCE", label: "รอฉันตอบรับ" },
];

export function WorkAppointmentView({
  page,
  pendingScope = null,
  queryError,
}: {
  page: WorkAppointmentPage;
  pendingScope?: WorkAppointmentPendingScope | null;
  queryError: string | null;
}): React.JSX.Element {
  const visibleTabs = tabs.filter(({ id }) =>
    id === "PENDING_REQUESTS" ? page.canResolveRequests
      : id === "AWAITING_MY_ACCEPTANCE" ? page.canAcceptAssignments
        : true,
  );
  const emptyCopy = page.tab === "PENDING_REQUESTS"
    ? page.filters.requestType ? APPOINTMENT_REQUEST_KIND_EMPTY_COPY[page.filters.requestType] : "ไม่มีคำขอเลื่อนหรือยกเลิกนัดหมายที่รอดำเนินการ"
    : page.tab === "AWAITING_MY_ACCEPTANCE"
      ? "ไม่มีนัดหมายที่รอคุณตอบรับ"
      : page.tab === "HISTORY"
      ? "ยังไม่มีประวัติการนัดหมายตามตัวกรองนี้"
      : "ยังไม่มีนัดหมายที่กำลังจะมาถึงตามตัวกรองนี้";

  return (
    <div className="content-workspace space-y-6">
      <PageHeader
        artwork={MODULE_HEADER_ARTWORK.workAppointments}
        actions={page.canCreate ? (
          <Link className={buttonClassName()} href={`/app/appointments/new?hospitalId=${encodeURIComponent(page.hospital.hospitalId)}`} prefetch={false}>
            สร้างนัด
          </Link>
        ) : null}
        breadcrumbs={[{ label: "รายการนัดหมาย" }]}
        description="ดูนัดหมายที่อ่านได้ในโรงพยาบาลที่เลือก และตรวจคำขอที่รอดำเนินการตามสิทธิ์"
        title="รายการนัดหมาย"
      />

      {queryError ? <Alert role="alert" variant="warning">{queryError}</Alert> : null}

      <Panel className={PANEL_COMPACT_BELOW_LG_CLASS_NAME}>
        {page.hospitals.length > 1 ? (
          <p className="mb-2 text-sm text-text-muted lg:hidden">
            โรงพยาบาล: <span className="font-semibold text-text">{page.hospital.hospitalName}</span>
          </p>
        ) : null}
        <CollapsibleBelowLg
          activeCount={activeWorkAppointmentFilterCount(page.filters)}
          // A filter error must never be folded away.
          defaultOpen={queryError !== null}
          id="work-appointment-filters"
          regionClassName="max-lg:mt-4"
        >
          <Form action="/app/appointments" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <input name="tab" type="hidden" value={page.tab} />
            {/* The fields are uncontrolled: a new filter set remounts them, so they show what the list is filtered by. */}
            <Fragment key={JSON.stringify([page.hospital.hospitalId, page.filters])}>
              <label className="block space-y-2 text-sm font-semibold text-text">
                โรงพยาบาล
                <Select defaultValue={page.hospital.hospitalId} name="hospitalId">
                  {page.hospitals.map((hospital) => (
                    <option key={hospital.hospitalId} value={hospital.hospitalId}>{hospital.hospitalName}</option>
                  ))}
                </Select>
              </label>
              <label className="block space-y-2 text-sm font-semibold text-text">
                วันที่นัดตั้งแต่
                <input className="min-h-12 w-full rounded-control border border-border bg-surface px-4 text-base text-text focus:border-action-primary focus:ring-4 focus:ring-focus-ring" defaultValue={page.filters.dateFrom ?? ""} name="dateFrom" type="date" />
              </label>
              <label className="block space-y-2 text-sm font-semibold text-text">
                ถึงวันที่
                <input className="min-h-12 w-full rounded-control border border-border bg-surface px-4 text-base text-text focus:border-action-primary focus:ring-4 focus:ring-focus-ring" defaultValue={page.filters.dateTo ?? ""} name="dateTo" type="date" />
              </label>
              <label className="block space-y-2 text-sm font-semibold text-text">
                สถานะ
                <Select defaultValue={page.filters.status ?? ""} name="status">
                  <option value="">ทุกสถานะ</option>
                  {Object.entries(APPOINTMENT_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </label>
              <label className="block space-y-2 text-sm font-semibold text-text">
                ประเภทนัด
                <Select defaultValue={page.filters.type ?? ""} name="type">
                  <option value="">ทุกประเภท</option>
                  {Object.entries(APPOINTMENT_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </label>
              <label className="block space-y-2 text-sm font-semibold text-text">
                สถานที่
                <Select defaultValue={page.filters.locationType ?? ""} name="locationType">
                  <option value="">ทุกสถานที่</option>
                  {Object.entries(APPOINTMENT_LOCATION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
              </label>
              {page.responsibleFilter.mode === "VISIBLE" ? (
                <label className="block space-y-2 text-sm font-semibold text-text">
                  ผู้รับผิดชอบ
                  <Select defaultValue={page.filters.responsibleUserId ?? ""} name="responsibleUserId">
                    <option value="">ทุกคน</option>
                    {page.responsibleFilter.options.map((person) => <option key={person.userId} value={person.userId}>{person.displayName}</option>)}
                  </Select>
                </label>
              ) : null}
              {page.canAcceptAssignments ? (
                <label className="block space-y-2 text-sm font-semibold text-text">
                  นัดที่ฉันต้องไป
                  <Select defaultValue={page.filters.assignedToMe ?? ""} name="assignedToMe">
                    <option value="">ทุกนัดหมาย</option>
                    <option value="1">เฉพาะนัดที่ฉันต้องไป</option>
                  </Select>
                </label>
              ) : null}
              {page.canResolveRequests && page.tab === "UPCOMING" ? (
                <>
                  <label className="block space-y-2 text-sm font-semibold text-text">
                    การตอบรับของ อสม.
                    <Select defaultValue={page.filters.awaitingOsmAcceptance ?? ""} name="awaitingOsmAcceptance">
                      <option value="">ทุกนัดหมาย</option>
                      <option value="true">รอ อสม. ตอบรับ</option>
                    </Select>
                  </label>
                  <label className="block space-y-2 text-sm font-semibold text-text">
                    การมอบหมาย อสม.
                    <Select defaultValue={page.filters.unassignedOsm ?? ""} name="unassignedOsm">
                      <option value="">ทุกนัดหมาย</option>
                      <option value="true">ไม่มี อสม. รับผิดชอบ</option>
                    </Select>
                  </label>
                  <label className="block space-y-2 text-sm font-semibold text-text">
                    การมอบหมายผู้รับผิดชอบ
                    <Select defaultValue={page.filters.unassigned ?? ""} name="unassigned">
                      <option value="">ทุกนัดหมาย</option>
                      <option value="true">ไม่มีผู้รับผิดชอบ</option>
                    </Select>
                  </label>
                </>
              ) : null}
              {page.canResolveRequests && page.tab === "PENDING_REQUESTS" ? (
                <label className="block space-y-2 text-sm font-semibold text-text">
                  ประเภทคำขอ
                  <Select defaultValue={page.filters.requestType ?? ""} name="requestType">
                    <option value="">ทุกประเภท</option>
                    {APPOINTMENT_REQUEST_KINDS.map((kind) => <option key={kind} value={kind}>{APPOINTMENT_REQUEST_KIND_LABELS[kind]}</option>)}
                  </Select>
                </label>
              ) : null}
              {page.responsibleFilter.mode === "SEARCH" ? (
                <ResponsibleFilterPicker
                  hospitalId={page.hospital.hospitalId}
                  key={`${page.hospital.hospitalId}\n${page.filters.responsibleUserId ?? ""}`}
                  selected={page.responsibleFilter.selected ? {
                    id: page.responsibleFilter.selected.userId,
                    displayName: page.responsibleFilter.selected.displayName,
                    detail: staffProfessionLabel(page.responsibleFilter.selected.profession),
                  } : null}
                />
              ) : null}
            </Fragment>
            <div className="flex flex-wrap items-end gap-3">
              <Button className="max-lg:w-full" type="submit">ค้นหา</Button>
              <Link className="inline-flex min-h-11 items-center px-2 text-sm font-semibold text-brand-strong underline" href={clearFiltersHref(page)}>ล้างตัวกรอง</Link>
            </div>
          </Form>
        </CollapsibleBelowLg>
      </Panel>

      <HorizontalTabNav className="overflow-x-auto border-b border-border" label="ส่วนของรายการนัดหมาย">
        <ul className="flex min-w-max gap-2">
          {visibleTabs.map(({ id, label }) => (
            <li key={id}>
              <Link
                aria-current={page.tab === id ? "page" : undefined}
                className={`inline-flex min-h-12 items-center border-b-2 px-3 text-sm font-semibold lg:px-4 ${page.tab === id ? "border-action-primary text-brand-strong" : "border-transparent text-text-muted hover:text-text"}`}
                href={buildHref(page, id)}
                prefetch={false}
              >
                {label}
              </Link>
            </li>
          ))}
        </ul>
      </HorizontalTabNav>

      {pendingScope ? <PendingScopeSummary page={page} scope={pendingScope} /> : null}

      <section aria-label={visibleTabs.find(({ id }) => id === page.tab)?.label ?? "รายการนัดหมาย"}>
        {page.items.length > 0 ? (
          <ul className="divide-y divide-border overflow-hidden rounded-panel border border-border bg-surface">
            {page.items.map((item) => <AppointmentRow page={page} item={item} key={item.appointmentId} />)}
          </ul>
        ) : (
          <div className="rounded-panel border border-dashed border-border bg-surface px-4 py-6 text-center lg:px-7 lg:py-9">
            <p className="font-semibold text-text">{emptyCopy}</p>
            <p className="mt-2 text-sm leading-6 text-text-muted">ลองปรับตัวกรอง หรือเลือกโรงพยาบาลที่ต้องการดู</p>
          </div>
        )}
      </section>

      {page.hasNextPage && page.nextCursor ? (
        <div className="flex justify-center">
          <Link className={buttonClassName({ variant: "secondary", className: "max-lg:w-full" })} href={buildHref(page, page.tab, { cursor: page.nextCursor })} prefetch={false}>
            ดูรายการถัดไป
          </Link>
        </div>
      ) : null}
    </div>
  );
}
