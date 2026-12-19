import Form from "next/form";
import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { ChevronGlyph } from "@/components/ui/glyphs";
import { DirectoryFilterSelect, DirectoryFilters } from "@/components/ui/directory-filters";
import { MODULE_HEADER_ARTWORK } from "@/components/artwork/workspace-header-artwork";
import { PageHeader } from "@/components/ui/page-header";
import { PageNumberPagination } from "@/components/ui/page-number-pagination";
import { Panel, PANEL_COMPACT_BELOW_LG_CLASS_NAME } from "@/components/ui/panel";
import { StatusBadge } from "@/components/ui/status-badge";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { PersonNameText } from "@/components/ui/person-name-text";
import {
  type PatientDirectoryClassificationFilter,
  type PatientDirectoryLookupType,
} from "@/modules/patient-directory/schemas/patient-directory-schemas";
import { PatientLookupForm } from "@/modules/patient-directory/presentation/patient-lookup-form";
import { patientDirectoryEmptyCopy } from "@/modules/patient-directory/presentation/patient-directory-empty-copy";
import { getPatientClassificationLabel } from "@/modules/patient-classification/presentation/patient-classification-labels";
import type {
  PatientAssignedDirectoryItem,
  PatientAssignedDirectoryPage,
} from "@/modules/patient-directory/services/patient-directory-query-service";

type AssignedPatientDirectoryViewProps = {
  lookupType: PatientDirectoryLookupType;
  value: string;
  result: PatientAssignedDirectoryPage | null;
  errorMessage: string | null;
  requestedHospitalId?: string;
  classificationFilter: PatientDirectoryClassificationFilter;
};

// CT-3 / OSM-SCREENING-IN-ROUND1: the former "followup" and "screening" modes are the จัดบริการ workspace
// (/app/services); screening is recorded in Program round 1 there. This list only opens the Patient.

function directoryUrl(input: {
  lookupType: PatientDirectoryLookupType;
  value: string;
  page: number;
  classification: PatientDirectoryClassificationFilter;
  hospitalId: string | null;
}): string {
  const params = new URLSearchParams({ lookupType: input.lookupType });

  if (input.hospitalId) {
    params.set("hospitalId", input.hospitalId);
  }

  if (input.value) {
    params.set("value", input.value);
  }

  if (input.page > 1) {
    params.set("page", String(input.page));
  }

  if (input.classification !== "ALL") {
    params.set("classification", input.classification);
  }

  return `/app/patients/assigned?${params.toString()}`;
}

/**
 * One link per row. Below lg it reads like a DESIGN.md ListRow (64px, name, one muted meta line, chevron); the
 * meta line is read-only text shown only below lg, and the desktop details and badge column only from lg, so
 * each width exposes one copy (MOB-D2).
 */
function PatientRow({ item }: { item: PatientAssignedDirectoryItem }): React.JSX.Element {
  const href = `/app/patients/${encodeURIComponent(item.patientHospitalRelationshipId)}`;
  const hospitalNumber = item.hospitalNumber ?? "ไม่ระบุ";
  const classificationLabel = getPatientClassificationLabel(item.classification);

  return (
    <li>
      <Link
        className="group flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-focus-ring lg:block lg:min-h-0 lg:px-7 lg:py-5"
        href={href}
      >
        <div className="min-w-0 flex-1 lg:grid lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center lg:gap-4">
          <div className="min-w-0">
            <h3 className="break-words text-lg font-semibold text-text group-hover:text-brand-strong max-lg:text-[15px] max-lg:leading-6">
              <PersonNameText name={item.displayName} />
            </h3>
            {/* The space keeps the name and the meta line apart in the link's text alternative. */}
            {" "}
            <p className="break-words text-sm leading-5 [overflow-wrap:anywhere] text-text-muted lg:hidden" data-assigned-patient-meta="">
              {item.hospital.name} · HN {hospitalNumber} · {classificationLabel}
            </p>
            <p className="mt-1 break-words text-sm leading-6 text-text-muted max-lg:hidden">โรงพยาบาล: {item.hospital.name}</p>
            <dl className="mt-2 text-sm leading-6 max-lg:hidden">
              <dt className="inline text-text-muted">HN ของโรงพยาบาลนี้: </dt>
              <dd className="inline break-words font-semibold text-text [overflow-wrap:anywhere]">{hospitalNumber}</dd>
            </dl>
          </div>
          <div className="min-w-0 max-lg:hidden lg:text-right">
            <p className="text-sm leading-5 text-text-muted">สถานะผู้ป่วย</p>
            <StatusBadge variant={item.classification ? "info" : "neutral"}>
              {classificationLabel}
            </StatusBadge>
            <p className="mt-3 text-sm font-semibold text-brand-strong">
              เปิดผู้ป่วยเพื่อดูแลต่อ
            </p>
          </div>
        </div>
        <span aria-hidden="true" className="shrink-0 text-text-muted lg:hidden">
          <ChevronGlyph direction="right" />
        </span>
      </Link>
    </li>
  );
}

function Pagination({ result }: { result: PatientAssignedDirectoryPage }): React.JSX.Element | null {
  return (
    <PageNumberPagination
      label="หน้าผู้ป่วยที่รับผิดชอบ"
      page={result.page}
      totalPages={result.totalPages}
      getPageTarget={(page) => ({ href: directoryUrl({
        lookupType: result.lookupType,
        value: result.value,
        page,
        classification: result.classificationFilter,
        hospitalId: result.hospitalFilter?.hospitalId ?? null,
      }) })}
    />
  );
}

export function AssignedPatientDirectoryView({
  lookupType,
  value,
  result,
  errorMessage,
  classificationFilter,
  requestedHospitalId,
}: AssignedPatientDirectoryViewProps): React.JSX.Element {
  const hospitalFilter = result?.hospitalFilter ?? null;
  const hospitalId = hospitalFilter?.hospitalId ?? requestedHospitalId ?? null;
  const criteria = { lookupType, value, classification: classificationFilter, page: 1, hospitalId };
  const href = (overrides: Partial<typeof criteria> = {}): string => directoryUrl({ ...criteria, ...overrides });
  const clearFiltersHref = href({ classification: "ALL" });
  const appliedFilters = result && classificationFilter !== "ALL"
    ? [{ label: getPatientClassificationLabel(classificationFilter), removeHref: clearFiltersHref }]
    : [];
  const clearAllHref = hospitalId ? `/app/patients/assigned?${new URLSearchParams({ hospitalId })}` : "/app/patients/assigned";
  const hasCriteria = Boolean(result?.value) || appliedFilters.length > 0;

  return (
    <div className="content-workspace break-words">
      <PageHeader
        artwork={MODULE_HEADER_ARTWORK.osmAssignedPatients}
        actions={<StatusBadge variant="info">ผู้ป่วยที่คุณดูแล</StatusBadge>}
        breadcrumbs={[{ href: "/app", label: "พื้นที่ทำงาน" }, { label: "ผู้ป่วยที่รับผิดชอบ" }]}
        // Below lg the ผู้ป่วย tab already says whose patients these are.
        hideActionsBelowLg
        title="ผู้ป่วยที่รับผิดชอบ"
      />

      <div className="space-y-5 pt-5">
        {hospitalId ? (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-panel border border-border bg-surface-muted px-4 py-2">
            <p className="min-w-0 text-sm leading-6 text-text [overflow-wrap:anywhere]">
              {hospitalFilter?.hospitalName
                ? <>แสดงเฉพาะผู้ป่วยของ<span className="font-semibold">{hospitalFilter.hospitalName}</span></>
                : result ? "ไม่พบโรงพยาบาลที่เลือก" : "จำกัดผลตามโรงพยาบาลที่เลือก"}
            </p>
            <Link
              className={buttonClassName({ variant: "ghost" })}
              href={href({ hospitalId: null, value: lookupType === "HOSPITAL_NUMBER" ? "" : value })}
              prefetch={false}
            >
              ดูผู้ป่วยจากทุกโรงพยาบาล{lookupType === "HOSPITAL_NUMBER" && value ? " และล้างคำค้น HN" : ""}
            </Link>
          </div>
        ) : null}
        <Panel aria-label="ค้นหาและกรองผู้ป่วยที่รับผิดชอบ" className={`space-y-3 ${PANEL_COMPACT_BELOW_LG_CLASS_NAME}`}>
          <DirectoryFilters
            applied={appliedFilters}
            appliedValues={{ classification: classificationFilter }}
            clearAllHref={clearAllHref}
            clearFiltersHref={clearFiltersHref}
            scopeKey={hospitalId ?? ""}
            search={
              <PatientLookupForm action="/app/patients/assigned" invalid={Boolean(errorMessage)} scopeKey={hospitalId ?? ""} lookupType={lookupType} value={value}>
                {hospitalId ? <input name="hospitalId" type="hidden" value={hospitalId} /> : null}
                <input name="classification" type="hidden" value={classificationFilter} />
              </PatientLookupForm>
            }
          >
            <Form action="/app/patients/assigned" aria-label="ตัวกรองผู้ป่วยที่รับผิดชอบ" className="flex flex-wrap items-end gap-3" scroll={false}>
              {hospitalId ? <input name="hospitalId" type="hidden" value={hospitalId} /> : null}
              <input name="lookupType" type="hidden" value={lookupType} />
              <input name="value" type="hidden" value={value} />
              <label className="block min-w-40 max-w-xs flex-1 space-y-2 text-sm font-semibold">
                <span>สถานะผู้ป่วย</span>
                <DirectoryFilterSelect name="classification">
                  <option value="ALL">ทั้งหมด</option>
                  <option value="RISK">กลุ่มเสี่ยง</option>
                  <option value="DIABETES">เบาหวาน</option>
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

        {result ? (
          <section aria-labelledby="assigned-patient-results-heading">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <div>
                <h2 className="text-xl font-semibold tracking-[-0.02em]" id="assigned-patient-results-heading">
                  รายชื่อผู้ป่วยที่รับผิดชอบ
                </h2>
              </div>
              <p className="text-sm text-text-muted" role="status">พบ {result.total} รายการผู้ป่วย{hasCriteria ? "ตามการค้นหาและตัวกรอง" : "ที่รับผิดชอบ"}</p>
            </div>

            {result.items.length > 0 ? (
              <div className="mt-4 space-y-5">
                <div className="overflow-hidden rounded-panel border border-border bg-surface">
                  <ul className="divide-y divide-border" aria-label="รายชื่อผู้ป่วยที่รับผิดชอบ">
                    {result.items.map((item) => (
                      <PatientRow item={item} key={item.patientHospitalRelationshipId} />
                    ))}
                  </ul>
                </div>
                <Pagination result={result} />
              </div>
            ) : (
              <div className="mt-4 rounded-panel border border-dashed border-border bg-surface px-4 py-6 text-center lg:px-7 lg:py-8">
                <p className="font-semibold text-text">
                  {patientDirectoryEmptyCopy(result.value, appliedFilters.length, "ยังไม่มีผู้ป่วยที่ได้รับมอบหมายในขอบเขตที่ใช้งานได้")}
                </p>
                <p className="mt-2 text-sm leading-6 text-text-muted">
                  {hasCriteria
                    ? "ลองเปลี่ยนคำค้นหาหรือล้างตัวกรอง"
                    : "หากรายชื่อไม่ครบ ติดต่อแอดมินโรงพยาบาล"}
                </p>
              </div>
            )}
          </section>
        ) : null}
      </div>
    </div>
  );
}
