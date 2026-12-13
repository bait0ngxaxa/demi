import Form from "next/form";
import Link from "next/link";

import { Alert } from "@/components/ui/alert";
import { buttonClassName } from "@/components/ui/button";
import { PageHeader } from "@/components/ui/page-header";
import { PageNumberPagination } from "@/components/ui/page-number-pagination";
import { Panel } from "@/components/ui/panel";
import { Select } from "@/components/ui/select";
import { PendingSubmitButton } from "@/components/ui/pending-submit-button";
import { PersonNameText } from "@/components/ui/person-name-text";
import { PatientLookupForm } from "@/modules/patient-directory/presentation/patient-lookup-form";
import type { PatientDirectoryLookupType } from "@/modules/patient-directory/schemas/patient-directory-schemas";
import type { PatientDirectoryItem } from "@/modules/patient-directory/services/patient-directory-query-service";
import type { WorkAppointmentHospitalScope } from "@/modules/appointments/services/work-appointment-query-service";

function pickerHref(input: {
  hospitalId: string;
  lookupType: PatientDirectoryLookupType;
  value: string;
  page: number;
}): string {
  const params = new URLSearchParams({
    hospitalId: input.hospitalId,
    lookupType: input.lookupType,
    page: String(input.page),
  });
  if (input.value) params.set("value", input.value);
  return `/app/appointments/new?${params.toString()}`;
}

export function AppointmentPatientPicker({
  currentPage,
  errorMessage,
  items,
  lookupType,
  scopes,
  selectedScope,
  total,
  totalPages,
  value,
}: {
  currentPage: number;
  errorMessage: string | null;
  items: readonly PatientDirectoryItem[];
  lookupType: PatientDirectoryLookupType;
  scopes: readonly WorkAppointmentHospitalScope[];
  selectedScope: WorkAppointmentHospitalScope | null;
  total: number;
  totalPages: number;
  value: string;
}): React.JSX.Element {
  return (
    <div className="content-workspace space-y-6">
      <PageHeader
        breadcrumbs={[
          { href: "/app/appointments", label: "รายการนัดหมาย" },
          { label: "เลือกผู้ป่วย" },
        ]}
        title="เลือกผู้ป่วย"
      />

      {!selectedScope ? (
        <Alert role="status" variant="info">ยังไม่มีผู้ป่วยที่สร้างนัดหมายได้</Alert>
      ) : (
        <>
          <section aria-label="โรงพยาบาลที่สร้างนัดหมาย" className="space-y-2">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <p className="text-sm leading-6 text-text-muted">โรงพยาบาลที่สร้างนัดหมาย</p>
              <p className="min-w-0 text-sm font-semibold leading-6 text-text [overflow-wrap:anywhere]">{selectedScope.hospitalName}</p>
            </div>
            {scopes.length > 1 ? (
              <Form action="/app/appointments/new" aria-label="เปลี่ยนโรงพยาบาล" className="flex max-w-2xl flex-wrap items-center gap-2">
                <Select aria-label="เลือกโรงพยาบาล" className="min-w-36 flex-1" defaultValue={selectedScope.hospitalId} key={selectedScope.hospitalId} name="hospitalId">
                  {scopes.map((scope) => <option key={scope.hospitalId} value={scope.hospitalId}>{scope.hospitalName}</option>)}
                </Select>
                <PendingSubmitButton pendingLabel="กำลังเปลี่ยนโรงพยาบาล…" variant="secondary">เปลี่ยนโรงพยาบาล</PendingSubmitButton>
              </Form>
            ) : null}
          </section>
          <Panel aria-label="ค้นหาผู้ป่วยเพื่อสร้างนัดหมาย">
            <PatientLookupForm
              action="/app/appointments/new"
              invalid={Boolean(errorMessage)}
              scopeKey={selectedScope.hospitalId}
              lookupType={lookupType}
              value={value}
            >
              <input name="hospitalId" type="hidden" value={selectedScope.hospitalId} />
            </PatientLookupForm>
            {errorMessage ? (
              <Link className={buttonClassName({ variant: "ghost", className: "mt-2" })} href={pickerHref({ hospitalId: selectedScope.hospitalId, lookupType: "NAME", value: "", page: 1 })} prefetch={false} scroll={false}>
                ล้างการค้นหา
              </Link>
            ) : null}
          </Panel>

          {errorMessage ? <Alert role="alert" variant="warning">{errorMessage}</Alert> : null}

          {!errorMessage && (items.length > 0 ? (
            <section aria-label="ผลการค้นหาผู้ป่วย" className="space-y-3">
              <p className="text-sm text-text-muted" role="status">พบ {total.toLocaleString("th-TH")} รายการ</p>
              <ul className="divide-y divide-border overflow-hidden rounded-panel border border-border bg-surface">
                {items.map((item) => (
                  <li key={item.patientHospitalRelationshipId}>
                    <Link
                      className="group flex min-h-12 flex-col gap-2 px-5 py-4 transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-focus-ring sm:flex-row sm:items-center sm:justify-between sm:px-7"
                      href={`/app/patients/${encodeURIComponent(item.patientHospitalRelationshipId)}/appointments/new?returnTo=%2Fapp%2Fappointments`}
                      prefetch={false}
                    >
                      <span className="min-w-0">
                        <span className="block break-words font-semibold text-text group-hover:text-brand-strong"><PersonNameText name={item.displayName} /></span>
                        <span className="mt-1 block break-words text-sm text-text-muted [overflow-wrap:anywhere]">{item.hospital.name}{item.hospitalNumber ? ` · HN ${item.hospitalNumber}` : ""}</span>
                      </span>
                      <span className={buttonClassName({ variant: "secondary", size: "compact" })}>เลือกผู้ป่วย</span>
                    </Link>
                  </li>
                ))}
              </ul>
              <PageNumberPagination
                className="pt-2"
                label="เปลี่ยนหน้าผลการค้นหา"
                page={currentPage}
                totalPages={totalPages}
                getPageTarget={(page) => ({ href: pickerHref({ hospitalId: selectedScope.hospitalId, lookupType, value, page }) })}
              />
            </section>
          ) : (
            <div className="rounded-panel border border-dashed border-border bg-surface px-5 py-9 text-center sm:px-7">
              <p className="font-semibold text-text">{value ? "ไม่พบผู้ป่วยตามคำค้นหา" : "ยังไม่มีผู้ป่วยที่สร้างนัดหมายได้ในโรงพยาบาลนี้"}</p>
              <p className="mt-2 text-sm leading-6 text-text-muted">ลองเปลี่ยนคำค้นหาหรือเลือกโรงพยาบาลอื่น</p>
            </div>
          ))}
        </>
      )}
      <p className="text-center"><Link className="text-sm font-semibold text-brand-strong underline" href="/app/appointments">กลับไปรายการนัดหมาย</Link></p>
    </div>
  );
}
