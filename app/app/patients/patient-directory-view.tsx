import Form from "next/form";
import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { DirectoryFilterSelect, DirectoryFilters } from "@/components/ui/directory-filters";
import { ChevronGlyph } from "@/components/ui/glyphs";
import { MODULE_HEADER_ARTWORK } from "@/components/artwork/workspace-header-artwork";
import { PageHeader } from "@/components/ui/page-header";
import { PageNumberPagination } from "@/components/ui/page-number-pagination";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { StatusBadge } from "@/components/ui/status-badge";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { PersonNameText } from "@/components/ui/person-name-text";
import {
  type PatientDirectoryClassificationFilter,
  type PatientDirectorySelfRegistrationFilter,
  type PatientDirectoryLookupType,
} from "@/modules/patient-directory/schemas/patient-directory-schemas";
import { PatientLookupForm } from "@/modules/patient-directory/presentation/patient-lookup-form";
import { patientDirectoryEmptyCopy } from "@/modules/patient-directory/presentation/patient-directory-empty-copy";
import { getPatientClassificationLabel } from "@/modules/patient-classification/presentation/patient-classification-labels";
import type {
  PatientDirectoryItem,
  PatientDirectoryPage,
  PatientDirectoryScope,
} from "@/modules/patient-directory/services/patient-directory-query-service";
import type { PatientClassificationCounts } from "@/modules/patient-classification/services/patient-classification-query-service";

type PatientDirectoryViewProps = {
  scopes: readonly PatientDirectoryScope[];
  selectedScope: PatientDirectoryScope;
  lookupType: PatientDirectoryLookupType;
  value: string;
  result: PatientDirectoryPage | null;
  errorMessage: string | null;
  classificationFilter: PatientDirectoryClassificationFilter;
  selfRegistrationFilter: PatientDirectorySelfRegistrationFilter;
  classificationCounts: PatientClassificationCounts | null;
  /** Active OWNER of the selected Hospital: may open the bulk OSM assignment page. */
  canAssignOsm?: boolean;
};

function directoryUrl(input: {
  hospitalId: string;
  lookupType: PatientDirectoryLookupType;
  value: string;
  page: number;
  classification: PatientDirectoryClassificationFilter;
  selfRegistration: PatientDirectorySelfRegistrationFilter;
}): string {
  const params = new URLSearchParams({
    hospitalId: input.hospitalId,
    lookupType: input.lookupType,
  });

  if (input.value) {
    params.set("value", input.value);
  }

  if (input.page > 1) {
    params.set("page", String(input.page));
  }

  if (input.classification !== "ALL") {
    params.set("classification", input.classification);
  }
  if (input.selfRegistration !== "ALL") params.set("selfRegistration", input.selfRegistration);

  return `/app/patients?${params.toString()}`;
}

function displayHospitalNumber(hospitalNumber: string | null): string {
  return hospitalNumber ?? "ไม่ระบุ";
}

/** One fixed-track meta column of a directory row: same label and value structure for HN and status. */
function PatientDirectoryMeta({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <dl className="min-w-0">
      <dt className="text-xs text-text-muted">{label}</dt>
      <dd className="mt-1 min-w-0">{children}</dd>
    </dl>
  );
}

function PatientDirectoryList({
  items,
}: {
  items: readonly PatientDirectoryItem[];
}): React.JSX.Element {
  return (
    <div className="overflow-hidden rounded-panel border border-border bg-surface">
      <ul
        className="divide-y divide-border"
        aria-label="รายชื่อผู้ป่วย"
      >
        {items.map((item) => {
          const relationshipPath = `/app/patients/${encodeURIComponent(item.patientHospitalRelationshipId)}`;

          return (
            <li key={item.patientHospitalRelationshipId}>
              <Link
                className="group flex items-center gap-2 px-4 py-4 transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-focus-ring sm:px-7"
                href={relationshipPath}
              >
                <div className="grid min-w-0 flex-1 gap-4 @2xl/workspace:grid-cols-[minmax(0,1fr)_12rem_9rem] @2xl/workspace:items-start @2xl/workspace:gap-x-8">
                  <div className="min-w-0">
                    <h3 className="break-words text-lg font-semibold text-text group-hover:text-brand-strong">
                      <PersonNameText name={item.displayName} />
                    </h3>
                    {item.selfRegisteredAt ? (
                      <StatusBadge className="mt-2" variant="info">
                        ลงทะเบียนเองเมื่อ {new Intl.DateTimeFormat("th-TH", { dateStyle: "medium" }).format(item.selfRegisteredAt)}
                      </StatusBadge>
                    ) : null}
                  </div>
                  <div className="grid grid-cols-2 gap-4 @2xl/workspace:contents">
                    <PatientDirectoryMeta label="HN ของโรงพยาบาลนี้">
                      <span className="block break-words text-sm font-semibold leading-6 text-text [overflow-wrap:anywhere]">
                        {displayHospitalNumber(item.hospitalNumber)}
                      </span>
                    </PatientDirectoryMeta>
                    <PatientDirectoryMeta label="สถานะผู้ป่วย">
                      <StatusBadge variant={item.classification ? "info" : "neutral"}>
                        {getPatientClassificationLabel(item.classification)}
                      </StatusBadge>
                    </PatientDirectoryMeta>
                  </div>
                </div>
                <ChevronGlyph className="size-5 shrink-0 text-text-muted" direction="right" />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function PatientDirectoryPagination({
  result,
}: {
  result: PatientDirectoryPage;
}): React.JSX.Element | null {
  const pageHref = (page: number): string =>
    directoryUrl({
      hospitalId: result.hospital.hospitalId,
      lookupType: result.lookupType,
      value: result.value,
      page,
      classification: result.classificationFilter,
      selfRegistration: result.selfRegistrationFilter,
    });

  return (
    <PageNumberPagination
      getPageTarget={(page) => ({ href: pageHref(page) })}
      label="หน้ารายชื่อผู้ป่วย"
      next={result.hasNextPage ? { href: pageHref(result.page + 1) } : null}
      page={result.page}
      previous={result.hasPreviousPage ? { href: pageHref(result.page - 1) } : null}
      totalPages={result.totalPages}
    />
  );
}

export function PatientDirectoryView({
  scopes,
  selectedScope,
  lookupType,
  value,
  result,
  errorMessage,
  classificationFilter,
  selfRegistrationFilter,
  classificationCounts,
  canAssignOsm = false,
}: PatientDirectoryViewProps): React.JSX.Element {
  const criteria = {
    hospitalId: selectedScope.hospitalId,
    lookupType,
    value,
    classification: classificationFilter,
    selfRegistration: selfRegistrationFilter,
    page: 1,
  };
  const href = (overrides: Partial<typeof criteria> = {}): string => directoryUrl({ ...criteria, ...overrides });
  const appliedFilters = [];
  if (result && classificationFilter !== "ALL") {
    appliedFilters.push({ label: getPatientClassificationLabel(classificationFilter), removeHref: href({ classification: "ALL" }) });
  }
  if (result && selfRegistrationFilter !== "ALL") {
    appliedFilters.push({ label: "ลงทะเบียนเองแล้ว", removeHref: href({ selfRegistration: "ALL" }) });
  }
  const clearFiltersHref = href({ classification: "ALL", selfRegistration: "ALL" });
  const clearAllHref = href({ lookupType: "NAME", value: "", classification: "ALL", selfRegistration: "ALL" });

  return (
    <div className="content-workspace">
      <PageHeader
        artwork={MODULE_HEADER_ARTWORK.hospitalPatientDirectory}
        actions={canAssignOsm ? (
          <Link className={buttonClassName({ variant: "secondary" })} href={`/app/patients/assign-osm?hospitalId=${encodeURIComponent(selectedScope.hospitalId)}`}>
            กำหนด อสม. ให้ผู้ป่วยหลายคน
          </Link>
        ) : undefined}
        breadcrumbs={[{ label: "งานโรงพยาบาล", href: `/app?hospitalId=${encodeURIComponent(selectedScope.hospitalId)}` }, { label: "รายชื่อผู้ป่วย" }]}
        title="รายชื่อผู้ป่วย"
      />

      <div className="space-y-5 pt-5">
        <section aria-label="โรงพยาบาลที่ดำเนินการ" className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <p className="text-sm leading-6 text-text-muted">โรงพยาบาลที่ดำเนินการ</p>
            <p className="min-w-0 text-sm font-semibold leading-6 text-text [overflow-wrap:anywhere]">{selectedScope.hospitalName}</p>
            {selectedScope.access === "NETWORK" ? <StatusBadge variant="neutral">ดูอย่างเดียว</StatusBadge> : null}
          </div>
          {selectedScope.access === "NETWORK" ? (
            <p className="text-sm leading-6 text-text-muted">ลูกข่ายในเครือข่าย · การเปิดดูถูกบันทึก</p>
          ) : null}
          {scopes.length > 1 ? (
            <Form action="" className="flex max-w-2xl flex-wrap items-center gap-2">
              <Select aria-label="เลือกโรงพยาบาล" className="w-auto min-w-36 flex-1" defaultValue={selectedScope.hospitalId} key={selectedScope.hospitalId} name="hospitalId">
                {scopes.map((scope) => (
                  <option key={scope.hospitalId} value={scope.hospitalId}>
                    {scope.access === "NETWORK" ? `${scope.hospitalName} (ลูกข่าย · ดูอย่างเดียว)` : scope.hospitalName}
                  </option>
                ))}
              </Select>
              <PendingSubmitButton variant="secondary" pendingLabel="กำลังเปลี่ยนโรงพยาบาล…">เปลี่ยนโรงพยาบาล</PendingSubmitButton>
            </Form>
          ) : null}
        </section>

        <Panel aria-label="ค้นหาและกรองรายชื่อผู้ป่วย" className="space-y-3">
          <DirectoryFilters
            applied={appliedFilters}
            appliedValues={{ classification: classificationFilter, selfRegistration: selfRegistrationFilter }}
            clearAllHref={clearAllHref}
            clearFiltersHref={clearFiltersHref}
            scopeKey={selectedScope.hospitalId}
            search={
              <PatientLookupForm action="" invalid={Boolean(errorMessage)} scopeKey={selectedScope.hospitalId} lookupType={lookupType} value={value}>
                <input name="hospitalId" type="hidden" value={selectedScope.hospitalId} />
                <input name="classification" type="hidden" value={classificationFilter} />
                <input name="selfRegistration" type="hidden" value={selfRegistrationFilter} />
              </PatientLookupForm>
            }
          >
            <Form action="" aria-label="ตัวกรองรายชื่อผู้ป่วย" className="grid gap-3 @2xl/workspace:grid-cols-[repeat(2,minmax(0,1fr))_auto] @2xl/workspace:items-end" scroll={false}>
              <input name="hospitalId" type="hidden" value={selectedScope.hospitalId} />
              <input name="lookupType" type="hidden" value={lookupType} />
              <input name="value" type="hidden" value={value} />
              <label className="block space-y-2 text-sm font-semibold">
                <span>สถานะผู้ป่วย</span>
                <DirectoryFilterSelect name="classification">
                  <option value="ALL">ทั้งหมด</option>
                  <option value="RISK">กลุ่มเสี่ยง</option>
                  <option value="DIABETES">เบาหวาน</option>
                </DirectoryFilterSelect>
              </label>
              <label className="block space-y-2 text-sm font-semibold">
                <span>ลงทะเบียนด้วยตนเอง</span>
                <DirectoryFilterSelect name="selfRegistration">
                  <option value="ALL">ทั้งหมด</option>
                  <option value="SELF_REGISTERED">ลงทะเบียนเองแล้ว</option>
                </DirectoryFilterSelect>
              </label>
              <PendingSubmitButton pendingLabel="กำลังใช้ตัวกรอง…" variant="secondary">ใช้ตัวกรอง</PendingSubmitButton>
            </Form>
          </DirectoryFilters>
          {errorMessage ? (
            <Alert role="alert" variant="danger">
              <p className="font-semibold">ไม่สามารถค้นหาได้</p>
              <p className="mt-1">{errorMessage}</p>
            </Alert>
          ) : null}
        </Panel>

        {classificationCounts ? (
          <section aria-labelledby="patient-directory-overview-heading">
            <h2 className="text-base font-semibold" id="patient-directory-overview-heading">ภาพรวมผู้ป่วยของโรงพยาบาล</h2>
          <dl className="mt-3 grid grid-cols-2 gap-3 @xl/workspace:grid-cols-4">
            <div className="border-s border-border ps-3">
              <dt className="text-xs text-text-muted">ทั้งหมด</dt>
              <dd className="mt-1 text-lg font-semibold text-text">{classificationCounts.total}</dd>
            </div>
            <div className="border-s border-border ps-3">
              <dt className="text-xs text-text-muted">กลุ่มเสี่ยง</dt>
              <dd className="mt-1 text-lg font-semibold text-text">{classificationCounts.risk}</dd>
            </div>
            <div className="border-s border-border ps-3">
              <dt className="text-xs text-text-muted">เบาหวาน</dt>
              <dd className="mt-1 text-lg font-semibold text-text">{classificationCounts.diabetes}</dd>
            </div>
            <div className="border-s border-border ps-3">
              <dt className="text-xs text-text-muted">ยังไม่มีสถานะ</dt>
              <dd className="mt-1 text-lg font-semibold text-text">{classificationCounts.unclassified}</dd>
            </div>
          </dl>
          </section>
        ) : null}

        {result ? (
          <section aria-labelledby="patient-directory-results-heading">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-xl font-semibold tracking-[-0.02em]" id="patient-directory-results-heading">ผลการค้นหา</h2>
              <p className="text-sm text-text-muted" role="status">พบ {result.total} รายการ</p>
            </div>

            {result.items.length > 0 ? (
              <div className="mt-4 space-y-5">
                <PatientDirectoryList items={result.items} />
                <PatientDirectoryPagination result={result} />
              </div>
            ) : (
              <div className="mt-4 rounded-panel border border-dashed border-border bg-surface px-5 py-8 text-center sm:px-7">
                <p className="font-semibold text-text">
                  {patientDirectoryEmptyCopy(result.value, appliedFilters.length, "ยังไม่มีผู้ป่วยในโรงพยาบาลนี้")}
                </p>
                {value || appliedFilters.length ? (
                  <p className="mt-2 text-sm text-text-muted">ลองเปลี่ยนคำค้นหาหรือล้างเงื่อนไขด้านบน</p>
                ) : scopes.length > 1 ? (
                  <p className="mt-2 text-sm text-text-muted">เลือกโรงพยาบาลอื่นเพื่อดูรายชื่อในขอบเขตนั้น</p>
                ) : null}
              </div>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
}
