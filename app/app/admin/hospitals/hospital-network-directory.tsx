import Form from "next/form";
import Link from "next/link";

import { NetworkMutationForm } from "@/components/hospital-network/network-mutation-form";
import { Input } from "@/components/ui/input";
import { SearchInput } from "@/components/ui/search-input";
import { PageNumberPagination } from "@/components/ui/page-number-pagination";
import { Panel } from "@/components/ui/panel";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { StatusBadge, type StatusVariant } from "@/components/ui/status-badge";
import {
  HOSPITAL_DIRECTORY_SEARCH_MAX_LENGTH,
  type HOSPITAL_DIRECTORY_FILTER_VALUES,
  type HOSPITAL_DIRECTORY_PLACEMENT_VALUES,
} from "@/modules/hospital-service-areas/schemas/hospital-service-area-schemas";
import type {
  HospitalNetworkCounts,
  HospitalNetworkDirectoryEntry,
  HospitalNetworkDirectoryPage,
} from "@/modules/hospital-service-areas/services/hospital-network-governance-service";
import { createNetworkHospitalAction } from "@/modules/hospital-service-areas/transport/server-actions";
import { hospitalDisplayNames } from "@/modules/hospital-hierarchy/presentation/hospital-display-names";

import { HospitalBulkRegistration } from "./hospital-bulk-registration";
import { PendingHospitalRetirement } from "./pending-hospital-retirement";

/** Directory views: the network (without RETIRED), the public onboarding list, and withdrawn Hospitals. */
export const HOSPITAL_DIRECTORY_FILTERS = [
  { value: "network", label: "เครือข่าย" },
  { value: "pending", label: "รอขึ้นทะเบียน" },
  { value: "retired", label: "ถอนแล้ว" },
] as const satisfies readonly { value: (typeof HOSPITAL_DIRECTORY_FILTER_VALUES)[number]; label: string }[];

export type HospitalDirectoryFilter = (typeof HOSPITAL_DIRECTORY_FILTERS)[number]["value"];

/** Network-structure views inside the network filter. */
export const HOSPITAL_DIRECTORY_PLACEMENTS = [
  { value: "all", label: "ทั้งหมด" },
  { value: "parent", label: "แม่ข่าย" },
  { value: "child_unplaced", label: "ลูกข่ายที่ยังไม่มีแม่ข่าย" },
  { value: "unclassified", label: "ยังไม่กำหนดประเภท" },
] as const satisfies readonly { value: (typeof HOSPITAL_DIRECTORY_PLACEMENT_VALUES)[number]; label: string }[];

export type HospitalDirectoryPlacement = (typeof HOSPITAL_DIRECTORY_PLACEMENTS)[number]["value"];

export function hospitalStatusLabel(status: HospitalNetworkDirectoryEntry["status"]): string {
  switch (status) {
    case "ACTIVE":
      return "ใช้งานอยู่";
    case "SUSPENDED":
      return "ระงับการใช้งาน";
    case "PENDING_VERIFICATION":
      return "รอขึ้นทะเบียน";
    case "RETIRED":
      return "ถอนออกจากรายชื่อ";
  }
}

export function hospitalStatusVariant(status: HospitalNetworkDirectoryEntry["status"]): StatusVariant {
  switch (status) {
    case "ACTIVE":
      return "success";
    case "SUSPENDED":
      return "danger";
    case "PENDING_VERIFICATION":
      return "warning";
    case "RETIRED":
      return "neutral";
  }
}

export function networkRoleLabel(role: HospitalNetworkDirectoryEntry["role"]): string {
  return role === "PARENT" ? "แม่ข่าย" : role === "CHILD" ? "ลูกข่าย" : "ยังไม่กำหนดประเภท";
}

/** ADR-0024: which first-OWNER path is open for a Parent (a public application or a platform ADMIN invitation). */
export type ParentOnboardingPathLabels = Readonly<Record<string, "PENDING_APPLICATION" | "OPEN_INVITATION">>;

export function onboardingPathLabel(path: ParentOnboardingPathLabels[string] | undefined): string | null {
  return path === "PENDING_APPLICATION" ? "มีคำขอรออนุมัติ" : path === "OPEN_INVITATION" ? "มีคำเชิญเปิดอยู่" : null;
}

function CreateHospitalPanel({ submissionNonce }: { submissionNonce: string }): React.JSX.Element {
  return (
    <Panel aria-labelledby="create-hospital-heading">
      <h2 className="text-xl font-semibold tracking-[-0.02em]" id="create-hospital-heading">เพิ่มโรงพยาบาลแม่ข่าย</h2>
      <p className="mt-2 text-sm leading-6 text-text-muted">
        ผู้รับผิดชอบสมัครผ่านหน้าขึ้นทะเบียน หรือเชิญแอดมินคนแรกจากหน้ารายละเอียด
      </p>
      <NetworkMutationForm
        action={createNetworkHospitalAction}
        className="mt-5"
        // N1-D5: rendered per request, so the refresh after a successful registration brings a new nonce.
        hidden={{ submissionNonce }}
        resetOnSuccess
        submitLabel="เพิ่มโรงพยาบาลแม่ข่าย"
        submitVariant="primary"
      >
        <div className="max-w-xl">
          <div className="min-w-0">
            <label className="text-sm font-semibold text-text" htmlFor="create-hospital-name">ชื่อโรงพยาบาล</label>
            <Input className="mt-2" id="create-hospital-name" maxLength={200} name="name" required />
          </div>
        </div>
      </NetworkMutationForm>
    </Panel>
  );
}

function DirectoryFilterNavigation({ filter }: { filter: HospitalDirectoryFilter }): React.JSX.Element {
  return (
    <nav aria-label="มุมมองรายชื่อโรงพยาบาล" className="flex w-fit max-w-full flex-wrap gap-1 rounded-panel bg-surface-muted p-1">
      {HOSPITAL_DIRECTORY_FILTERS.map((item) => {
        const selected = item.value === filter;
        return (
          <Link
            aria-current={selected ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-control px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring ${
              selected ? "bg-surface text-brand-strong shadow-surface" : "text-text-muted hover:bg-surface/70 hover:text-text"
            }`}
            href={item.value === "network" ? "/app/admin/hospitals" : `/app/admin/hospitals?status=${item.value}`}
            key={item.value}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** The directory URL for a filter, search, page and (network view only) placement; the network view is the default. */
export function hospitalDirectoryHref(
  filter: HospitalDirectoryFilter, value: string, page = 1, placement: HospitalDirectoryPlacement = "all",
): string {
  const params = new URLSearchParams();
  if (filter !== "network") params.set("status", filter);
  if (filter === "network" && placement !== "all") params.set("placement", placement);
  if (value) params.set("value", value);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `/app/admin/hospitals?${query}` : "/app/admin/hospitals";
}

function DirectorySearch({
  filter,
  placement = "all",
  value,
}: {
  filter: HospitalDirectoryFilter;
  placement?: HospitalDirectoryPlacement;
  value: string;
}): React.JSX.Element {
  return (
    // A new search starts again on page 1: the form sends no page.
    <Form action="/app/admin/hospitals" className="flex max-w-xl flex-col gap-2 sm:flex-row sm:items-end" role="search">
      {filter !== "network" ? <input name="status" type="hidden" value={filter} /> : null}
      {filter === "network" && placement !== "all" ? <input name="placement" type="hidden" value={placement} /> : null}
      <label className="min-w-0 flex-1 text-sm font-semibold text-text" htmlFor="hospital-directory-search">
        ค้นหาชื่อโรงพยาบาล
        <SearchInput
          containerClassName="mt-2"
          defaultValue={value}
          id="hospital-directory-search"
          key={`${filter}\n${value}`}
          maxLength={HOSPITAL_DIRECTORY_SEARCH_MAX_LENGTH}
          name="value"
        />
      </label>
      <PendingSubmitButton className="shrink-0" pendingLabel="กำลังค้นหา..." variant="secondary">
        ค้นหา
      </PendingSubmitButton>
    </Form>
  );
}

function DirectoryPagination({
  directory,
  filter,
  placement = "all",
  value,
}: {
  directory: HospitalNetworkDirectoryPage;
  filter: HospitalDirectoryFilter;
  placement?: HospitalDirectoryPlacement;
  value: string;
}): React.JSX.Element | null {
  return (
    <PageNumberPagination
      getPageTarget={(page) => ({ href: hospitalDirectoryHref(filter, value, page, placement) })}
      className="mt-4 border-t border-border pt-4"
      label="หน้ารายชื่อโรงพยาบาล"
      next={directory.hasNextPage ? { href: hospitalDirectoryHref(filter, value, directory.page + 1, placement) } : null}
      page={directory.page}
      previous={directory.hasPreviousPage ? { href: hospitalDirectoryHref(filter, value, directory.page - 1, placement) } : null}
      totalPages={directory.totalPages}
    />
  );
}

function resultSummary(directory: HospitalNetworkDirectoryPage, value: string): string {
  const total = directory.total.toLocaleString("th-TH");
  return value ? `พบ ${total} แห่งที่ตรงกับ “${value}”` : `ทั้งหมด ${total} แห่ง`;
}

function RetiredHospitalList({
  directory,
  value,
}: {
  directory: HospitalNetworkDirectoryPage;
  value: string;
}): React.JSX.Element {
  const hospitals = directory.items;
  const names = directoryDisplayNames(hospitals);
  return (
    <Panel aria-labelledby="retired-hospitals-heading">
      <h2 className="text-lg font-semibold" id="retired-hospitals-heading">
        ถอนออกจากรายชื่อแล้ว ({directory.total.toLocaleString("th-TH")})
      </h2>
      <p className="mt-2 text-sm leading-6 text-text-muted">
        ไม่แสดงในหน้าขึ้นทะเบียนสาธารณะและไม่อยู่ในเครือข่าย ข้อมูลยังอยู่ครบ และคืนสู่รายชื่อรอสมัครได้จากหน้ารายละเอียด
      </p>
      {hospitals.length === 0 ? (
        <p className="mt-4 text-sm text-text-muted">{value ? "ไม่พบโรงพยาบาลที่ตรงกับคำค้นหา" : "ไม่มี"}</p>
      ) : (
        <ul className="mt-3 divide-y divide-border border-t border-border">
          {hospitals.map((hospital) => (
            <li className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2" key={hospital.id}>
              <span className="min-w-0 break-words">
                <span className="font-medium text-text">{names.get(hospital.id) ?? hospital.name}</span>{" "}
                <span className="text-sm text-text-muted">· {networkRoleLabel(hospital.role)}</span>
              </span>
              <Link
                className="text-sm font-semibold text-brand-strong underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
                href={`/app/admin/hospitals/${hospital.id}#hospital-retirement-heading`}
              >
                คืนสู่รายชื่อรอสมัคร
              </Link>
            </li>
          ))}
        </ul>
      )}
      <DirectoryPagination directory={directory} filter="retired" value={value} />
    </Panel>
  );
}

const count = (value: number): string => value.toLocaleString("th-TH");

/** The structure of the whole network (non-RETIRED), whatever the search and placement. */
function networkCountsSummary(counts: HospitalNetworkCounts): string {
  return [
    `แม่ข่าย ${count(counts.parents)} แห่ง`,
    `ลูกข่ายที่ยังไม่มีแม่ข่าย ${count(counts.childrenWithoutParent)} แห่ง`,
    `ยังไม่กำหนดประเภท ${count(counts.unclassified)} แห่ง`,
    `ทั้งหมด ${count(counts.total)} แห่ง`,
  ].join(" · ");
}

/** Placement links keep the search and start again on page 1. */
function PlacementNavigation({ placement, value }: { placement: HospitalDirectoryPlacement; value: string }): React.JSX.Element {
  return (
    <nav aria-label="โครงสร้างเครือข่าย" className="flex flex-wrap gap-2">
      {HOSPITAL_DIRECTORY_PLACEMENTS.map((item) => {
        const selected = item.value === placement;
        return (
          <Link
            aria-current={selected ? "page" : undefined}
            className={`inline-flex min-h-11 items-center rounded-control border px-3 py-2 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring ${
              selected ? "border-brand-strong bg-surface text-brand-strong" : "border-border text-text-muted hover:bg-surface-muted hover:text-text"
            }`}
            href={hospitalDirectoryHref("network", value, 1, item.value)}
            key={item.value}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** ADR-0018: which Parent registered this Child, shown from the names the page loaded. */
function provenanceLabel(hospital: HospitalNetworkDirectoryEntry): string {
  return hospital.registeredForParentHospitalName ? ` · สร้างโดยแม่ข่าย ${hospital.registeredForParentHospitalName}` : "";
}

/** ADR-0015: the operational network (not canonical Master placement) is the authoritative structure. */
function networkPlacementLabel(hospital: HospitalNetworkDirectoryEntry): string {
  if (hospital.role === "CHILD") {
    return hospital.networkParentName ? `ลูกข่ายของ ${hospital.networkParentName}` : "ลูกข่ายที่ยังไม่มีแม่ข่าย";
  }
  return networkRoleLabel(hospital.role);
}

/** Same-named rows on one page are told apart by Parent (active or registered-for) or registration date. */
function directoryDisplayNames(hospitals: readonly HospitalNetworkDirectoryEntry[]): ReadonlyMap<string, string> {
  return hospitalDisplayNames(hospitals.map((hospital) => ({
    id: hospital.id,
    name: hospital.name,
    parentName: hospital.networkParentName ?? hospital.registeredForParentHospitalName,
    registeredAt: hospital.createdAt,
  })));
}

function NetworkHospitalRow({
  hospital,
  displayName,
  onboardingPath,
}: {
  hospital: HospitalNetworkDirectoryEntry;
  displayName: string;
  onboardingPath: string | null;
}): React.JSX.Element {
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0">
        <Link
          className="break-words font-medium text-brand-strong underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
          href={`/app/admin/hospitals/${hospital.id}`}
        >
          {displayName}
        </Link>
        <p className="mt-0.5 break-words text-sm text-text-muted">
          {networkPlacementLabel(hospital)}{provenanceLabel(hospital)}
          {hospital.role === "PARENT" ? (
            <>
              {" · "}
              <Link
                className="font-semibold text-brand-strong underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring"
                href={`/app/admin/hospitals/${hospital.id}`}
              >
                ลูกข่าย {count(hospital.activeChildCount)} แห่ง
              </Link>
            </>
          ) : null}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {onboardingPath ? <StatusBadge variant="info">{onboardingPath}</StatusBadge> : null}
        <StatusBadge variant={hospitalStatusVariant(hospital.status)}>{hospitalStatusLabel(hospital.status)}</StatusBadge>
      </div>
    </li>
  );
}

export function HospitalNetworkDirectory({
  filter,
  placement = "all",
  value,
  directory,
  onboardingPaths = {},
  submissionNonce,
  bulkSubmissionNonce,
}: {
  filter: HospitalDirectoryFilter;
  /** Network view only. */
  placement?: HospitalDirectoryPlacement;
  /** The trimmed name or code search; empty for none. */
  value: string;
  /** One page (at most 25) of the filtered directory. */
  directory: HospitalNetworkDirectoryPage;
  onboardingPaths?: ParentOnboardingPathLabels;
  submissionNonce: string;
  /** O1-A: a separate per-request nonce for the file import. */
  bulkSubmissionNonce: string;
}): React.JSX.Element {
  const names = directoryDisplayNames(directory.items);
  if (filter !== "network") {
    return (
      <div className="space-y-6 pt-8">
        <DirectoryFilterNavigation filter={filter} />
        <DirectorySearch filter={filter} value={value} />
        {filter === "pending" ? (
          <div className="space-y-4">
            <p className="text-sm text-text-muted">{resultSummary(directory, value)}</p>
            <PendingHospitalRetirement
              hospitals={directory.items.map((hospital) => ({
                id: hospital.id,
                name: names.get(hospital.id) ?? hospital.name,
                roleLabel: [
                  `${networkRoleLabel(hospital.role)}${provenanceLabel(hospital)}`,
                  onboardingPathLabel(onboardingPaths[hospital.id]),
                ].filter(Boolean).join(" · "),
              }))}
            />
            <DirectoryPagination directory={directory} filter="pending" value={value} />
          </div>
        ) : (
          <RetiredHospitalList directory={directory} value={value} />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6 pt-8">
      <CreateHospitalPanel submissionNonce={submissionNonce} />

      <HospitalBulkRegistration submissionNonce={bulkSubmissionNonce} />

      <DirectoryFilterNavigation filter={filter} />

      {/* N1-D3: a RETIRED Hospital is outside the network; it is listed only under "ถอนแล้ว". */}
      <section aria-labelledby="network-directory-heading" className="space-y-4">
        <h2 className="text-xl font-semibold tracking-[-0.02em]" id="network-directory-heading">
          เครือข่ายโรงพยาบาล
        </h2>
        {directory.networkCounts ? <p className="text-sm text-text-muted">{networkCountsSummary(directory.networkCounts)}</p> : null}
        <PlacementNavigation placement={placement} value={value} />
        <DirectorySearch filter={filter} placement={placement} value={value} />
        <Panel>
          <p className="text-sm text-text-muted">{resultSummary(directory, value)}</p>
          {directory.items.length === 0 ? (
            <p className="mt-3 text-sm text-text-muted">{value ? "ไม่พบโรงพยาบาลที่ตรงกับคำค้นหา" : "ยังไม่มีโรงพยาบาลในเครือข่าย"}</p>
          ) : (
            <ul className="mt-3 divide-y divide-border border-t border-border">
              {directory.items.map((hospital) => (
                <NetworkHospitalRow
                  displayName={names.get(hospital.id) ?? hospital.name}
                  hospital={hospital}
                  key={hospital.id}
                  onboardingPath={onboardingPathLabel(onboardingPaths[hospital.id])}
                />
              ))}
            </ul>
          )}
          <DirectoryPagination directory={directory} filter={filter} placement={placement} value={value} />
        </Panel>
      </section>
    </div>
  );
}
