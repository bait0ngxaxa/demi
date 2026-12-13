"use client";

import Form from "next/form";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { buttonClassName } from "@/components/ui/button";
import { useDirectorySearchReset } from "@/components/ui/directory-draft-reset";
import { DirectoryFilterSelect, DirectoryFilters } from "@/components/ui/directory-filters";
import { DirectorySearchDraftNotice, DirectorySearchRow } from "@/components/ui/directory-search-row";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { SearchInput } from "@/components/ui/search-input";
import { MODULE_HEADER_ARTWORK } from "@/components/artwork/workspace-header-artwork";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { PersonNameText } from "@/components/ui/person-name-text";
import type { ActivationMethodFilter, UserDirectoryStatus, UserKind } from "@/modules/user-management/domain/user-management-values";
import type { UserDirectoryPage } from "@/modules/user-management/services/user-directory-service";
import { CaregiverPasswordResetSearch } from "./caregiver-password-reset-search";

import {
  ACTIVATION_METHOD_LABELS,
  hospitalRelationshipStatusPresentation,
  USER_ACCOUNT_STATUS_PRESENTATION,
  USER_KIND_LABELS,
  USER_STATUS_PRESENTATION,
} from "./user-presentation";

export type UsersDirectoryFilters = {
  kind: UserKind;
  status: UserDirectoryStatus | null;
  method: ActivationMethodFilter | null;
  search: string;
  cursor: string | null;
};

function directoryHref(hospitalId: string, filters: UsersDirectoryFilters, overrides: Partial<UsersDirectoryFilters> = {}): string {
  const next = { ...filters, ...overrides };
  const params = new URLSearchParams({ hospitalId, tab: next.kind });
  if (next.status) params.set("status", next.status);
  if (next.method) params.set("method", next.method);
  if (next.search) params.set("search", next.search);
  if (next.cursor) params.set("cursor", next.cursor);
  return `/app/users?${params.toString()}`;
}

const dateFormat = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeZone: "Asia/Bangkok" });

function UsersSearchForm({ filters, hospitalId, scopeKey }: {
  filters: UsersDirectoryFilters;
  hospitalId: string;
  scopeKey: string;
}): React.JSX.Element {
  const reset = useDirectorySearchReset();
  const appliedKey = JSON.stringify([scopeKey, filters.search, reset]);
  const [draft, setDraft] = useState({ appliedKey, term: filters.search });
  if (draft.appliedKey !== appliedKey) setDraft({ appliedKey, term: filters.search });
  const hasUnappliedSearch = draft.term.trim() !== filters.search;
  const searchLabel = filters.kind === "patient" ? "ค้นหาชื่อหรือ HN" : "ค้นหาชื่อ";

  return (
    <Form
      action="/app/users"
      aria-label="ค้นหาผู้ใช้"
      className="space-y-2"
      onSubmit={() => {
        if (!hasUnappliedSearch) setDraft({ appliedKey, term: filters.search });
      }}
      scroll={false}
    >
      <input name="hospitalId" type="hidden" value={hospitalId} />
      <input name="tab" type="hidden" value={filters.kind} />
      <input name="status" type="hidden" value={filters.status ?? ""} />
      <input name="method" type="hidden" value={filters.method ?? ""} />
      <label className="block text-sm font-semibold" htmlFor="users-search">{searchLabel}</label>
      <DirectorySearchRow>
        <SearchInput
          aria-describedby={hasUnappliedSearch ? "users-search-draft" : undefined}
          autoComplete="off"
          id="users-search"
          maxLength={120}
          name="search"
          onClear={() => setDraft({ appliedKey, term: "" })}
          onInput={(event) => setDraft({ appliedKey, term: event.currentTarget.value })}
          placeholder={filters.kind === "patient" ? "ชื่อหรือ HN" : "ชื่อหรือนามสกุล"}
          submitOnClear={Boolean(filters.search)}
          value={draft.term}
        />
      </DirectorySearchRow>
      {hasUnappliedSearch ? <DirectorySearchDraftNotice hasAppliedSearch={Boolean(filters.search)} id="users-search-draft" /> : null}
    </Form>
  );
}

export function UsersDirectory({ hospitals, page, filters }: {
  hospitals: { id: string; name: string }[];
  page: UserDirectoryPage;
  filters: UsersDirectoryFilters;
}): React.JSX.Element {
  const router = useRouter();
  const [switching, startSwitch] = useTransition();
  const hospitalId = page.hospital.id;
  const activeScopeKey = JSON.stringify([hospitalId, filters.kind]);
  const kindLabel = USER_KIND_LABELS[filters.kind];

  const appliedFilters = [];
  if (filters.status) {
    appliedFilters.push({
      label: USER_STATUS_PRESENTATION[filters.status].label,
      removeHref: directoryHref(hospitalId, filters, { status: null, cursor: null }),
    });
  }
  if (filters.method) {
    appliedFilters.push({
      label: ACTIVATION_METHOD_LABELS[filters.method],
      removeHref: directoryHref(hospitalId, filters, { method: null, cursor: null }),
    });
  }
  const clearFiltersHref = directoryHref(hospitalId, filters, { status: null, method: null, cursor: null });
  const clearAllHref = directoryHref(hospitalId, filters, { status: null, method: null, search: "", cursor: null });
  const hasCriteria = Boolean(filters.search) || appliedFilters.length > 0;

  return (
    <div className="content-workspace break-words">
      <PageHeader
        artwork={MODULE_HEADER_ARTWORK.hospitalUsers}
        breadcrumbs={[
          { label: "งานโรงพยาบาล", href: `/app?hospitalId=${encodeURIComponent(hospitalId)}` },
          { label: "ผู้ใช้และสิทธิ์" },
        ]}
        description="บัญชีเจ้าหน้าที่ อสม. และผู้ป่วย"
        title="ผู้ใช้และสิทธิ์"
      />

      <div className="pt-5">
        <Panel>
          <label className="block text-sm font-semibold text-ink" htmlFor="users-hospital">โรงพยาบาลที่จัดการ</label>
          <Select
            className="mt-2 max-w-xl"
            disabled={switching}
            id="users-hospital"
            onChange={(event) => startSwitch(() => router.push(directoryHref(event.target.value, filters, {
              cursor: null,
              search: filters.kind === "patient" ? "" : filters.search,
            })))}
            value={hospitalId}
          >
            {hospitals.map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}
          </Select>
          {hospitals.length > 1 && filters.kind === "patient" && filters.search ? (
            <p className="mt-2 text-sm text-text-muted">คำค้นชื่อหรือ HN จะถูกล้างเมื่อเปลี่ยนโรงพยาบาล</p>
          ) : null}
          {switching ? <p className="mt-2 text-sm text-text-muted" role="status">กำลังเปลี่ยนโรงพยาบาล...</p> : null}
          <div className="mt-4 flex flex-wrap gap-2">
            <Link className={buttonClassName({ variant: "secondary", size: "compact" })} href={`/app/workforce/new?hospitalId=${encodeURIComponent(hospitalId)}&step=1`}>เพิ่มเจ้าหน้าที่ / อสม.</Link>
            <Link className={buttonClassName({ variant: "secondary", size: "compact" })} href={`/app/patients/provision?hospitalId=${encodeURIComponent(hospitalId)}`}>นำเข้าผู้ป่วย</Link>
            <Link className={buttonClassName({ variant: "secondary", size: "compact" })} href={`/app/workforce?hospitalId=${encodeURIComponent(hospitalId)}`}>จัดการเจ้าหน้าที่และนำเข้ารายชื่อ</Link>
          </div>
        </Panel>

        <nav aria-label="ประเภทผู้ใช้งาน" className="mt-6 flex flex-wrap gap-2 border-b border-line">
          {(["staff", "osm", "patient"] as const).map((kind) => (
            <Link
              aria-current={filters.kind === kind ? "page" : undefined}
              className={`inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-semibold ${filters.kind === kind ? "border-action-primary text-brand-strong" : "border-transparent text-text-muted hover:text-text"}`}
              href={directoryHref(hospitalId, filters, { kind, cursor: null })}
              key={kind}
            >
              {USER_KIND_LABELS[kind]}
            </Link>
          ))}
        </nav>

        <Panel aria-label="ค้นหาและกรองผู้ใช้" className="mt-4 space-y-3">
          <DirectoryFilters
            applied={appliedFilters}
            appliedValues={{ status: filters.status ?? "", method: filters.method ?? "" }}
            clearAllHref={clearAllHref}
            clearFiltersHref={clearFiltersHref}
            scopeKey={activeScopeKey}
            search={<UsersSearchForm filters={filters} hospitalId={hospitalId} scopeKey={activeScopeKey} />}
          >
            <Form action="/app/users" aria-label="ตัวกรองผู้ใช้" className="grid gap-3 @2xl/workspace:grid-cols-[repeat(2,minmax(0,1fr))_auto] @2xl/workspace:items-end" scroll={false}>
              <input name="hospitalId" type="hidden" value={hospitalId} />
              <input name="tab" type="hidden" value={filters.kind} />
              <input name="search" type="hidden" value={filters.search} />
              <label className="block space-y-2 text-sm font-semibold" htmlFor="users-status">
                <span>สถานะ</span>
                <DirectoryFilterSelect id="users-status" name="status">
                  <option value="">ทุกสถานะ</option>
                  {(["PENDING", "ACTIVE", "SUSPENDED", "REMOVED"] as const).map((status) => (
                    <option key={status} value={status}>{USER_STATUS_PRESENTATION[status].label}</option>
                  ))}
                </DirectoryFilterSelect>
              </label>
              <label className="block space-y-2 text-sm font-semibold" htmlFor="users-method">
                <span>วิธีเปิดใช้งาน</span>
                <DirectoryFilterSelect id="users-method" name="method">
                  <option value="">ทุกวิธี</option>
                  {(["SELF_REGISTERED", "INVITE", "ASSISTED", "NOT_ACTIVATED"] as const).map((method) => (
                    <option key={method} value={method}>{ACTIVATION_METHOD_LABELS[method]}</option>
                  ))}
                </DirectoryFilterSelect>
              </label>
              <PendingSubmitButton pendingLabel="กำลังใช้ตัวกรอง…" variant="secondary">ใช้ตัวกรอง</PendingSubmitButton>
            </Form>
          </DirectoryFilters>
        </Panel>

        <section aria-labelledby="users-heading" className="mt-6 min-w-0 overflow-hidden rounded-panel border border-border bg-surface">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 border-b border-line px-4 py-4 sm:px-6">
            <h2 className="text-xl font-semibold tracking-[-0.02em]" id="users-heading">{kindLabel}</h2>
            <p className="text-sm text-text-muted" role="status">{page.rows.length} รายการในหน้านี้</p>
          </div>
          {page.rows.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm leading-6 text-muted sm:px-6">{hasCriteria ? "ไม่พบผู้ใช้ตามเงื่อนไขที่เลือก" : "ยังไม่มีผู้ใช้ในรายการนี้"}</p>
          ) : (
            <ul>
              {page.rows.map((row) => {
                const accountStatus = row.accountStatus ? USER_ACCOUNT_STATUS_PRESENTATION[row.accountStatus] : null;
                const relationshipStatus = hospitalRelationshipStatusPresentation(row.kind, row.relationshipStatus);
                const needsIdentityProof = row.identityAssurance === "CAREGIVER_INVITATION";
                return (
                  <li className="border-t border-line px-4 py-4 first:border-t-0 sm:px-6" key={row.relationshipId}>
                    <div className="grid gap-3 @2xl/workspace:grid-cols-[minmax(0,1fr)_auto] @2xl/workspace:items-start @2xl/workspace:gap-x-6">
                      <div className="min-w-0">
                        <p className="font-semibold text-ink"><PersonNameText name={row.displayName} /></p>
                        <p className="mt-1 text-sm text-muted">
                          {row.hospitalNumber ? `HN ${row.hospitalNumber} · ` : null}
                          {ACTIVATION_METHOD_LABELS[row.method]} · เพิ่มเมื่อ {dateFormat.format(row.addedAt)}
                        </p>
                        <div className="mt-2 flex flex-wrap gap-2">
                          {needsIdentityProof ? (
                            <StatusBadge variant="danger">ต้องยืนยันตัวตนก่อนใช้งาน</StatusBadge>
                          ) : null}
                          {accountStatus ? <StatusBadge variant={accountStatus.variant}>{accountStatus.label}</StatusBadge> : null}
                          <StatusBadge variant={relationshipStatus.variant}>{relationshipStatus.label}</StatusBadge>
                        </div>
                        {row.selfRegisteredAt ? (
                          <p className="mt-1 text-xs font-medium text-brand-strong">ลงทะเบียนเองเมื่อ {dateFormat.format(row.selfRegisteredAt)}</p>
                        ) : null}
                        {needsIdentityProof ? <p className="mt-1 text-xs text-text-muted">บัญชีนี้สร้างผ่านคำเชิญจากญาติหรือผู้ดูแล</p> : null}
                        {row.latestPasswordReset ? (
                          <p className="mt-1 text-xs leading-5 text-text-muted">
                            รีเซ็ตรหัสผ่านล่าสุด {dateFormat.format(row.latestPasswordReset.completedAt)} · {row.latestPasswordReset.path}
                          </p>
                        ) : null}
                      </div>
                      <Link className={buttonClassName({ variant: "secondary", size: "compact", className: "justify-self-start @2xl/workspace:justify-self-end" })} href={`/app/users/${row.kind}/${encodeURIComponent(row.relationshipId)}`}>
                        ดูรายละเอียด
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <nav aria-label={`หน้ารายชื่อ${kindLabel}`} className="flex flex-wrap items-center gap-4 border-t border-line px-4 py-4 sm:px-6">
            {page.nextCursor ? (
              <Link className={buttonClassName({ variant: "secondary", size: "compact" })} href={directoryHref(hospitalId, filters, { cursor: page.nextCursor })}>หน้าถัดไป</Link>
            ) : <span className="text-sm text-muted">สิ้นสุดรายการ</span>}
            {filters.cursor ? (
              <Link className="text-sm font-semibold underline" href={directoryHref(hospitalId, filters, { cursor: null })}>กลับหน้าแรก</Link>
            ) : null}
          </nav>
        </section>
        <CaregiverPasswordResetSearch key={hospitalId} hospitalId={hospitalId} hospitalName={page.hospital.name} />
      </div>
    </div>
  );
}
