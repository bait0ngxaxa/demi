"use client";

import Form from "next/form";
import type { HospitalReportTargetSelection } from "@/modules/reporting/schemas/hospital-report-schemas";
import type { HospitalReportingHospital } from "@/modules/reporting/services/hospital-report-access-service";
import type { ParentChildHospitalReportTargetGroup } from "@/modules/reporting/services/parent-child-hospital-report-access-service";
import { buttonClassName } from "@/components/ui/button";

import { HospitalReportScopeSwitch } from "./hospital-report-scope-switch";

export function HospitalReportTargetSelector({ hospitals, parentGroups, selection, routeBase, view }: {
  hospitals: readonly HospitalReportingHospital[];
  parentGroups: readonly ParentChildHospitalReportTargetGroup[];
  selection: HospitalReportTargetSelection;
  routeBase: string;
  view?: "overview" | "service";
}): React.JSX.Element | null {
  const ownId = selection.kind === "PARENT_CHILD" ? selection.parentHospitalId : selection.hospitalId;
  const network = selection.kind === "PARENT_CHILD";
  const count = parentGroups.reduce((sum, group) => sum + group.children.length, 0);
  const hasNetwork = parentGroups.length > 0;
  const showHospitals = !network && hospitals.length > 1;
  if (!hasNetwork && !showHospitals) return null;

  return <div className="mt-5 min-w-0 space-y-3">
    {/* A single, already selected segment would do nothing. */}
    {hasNetwork ? <HospitalReportScopeSwitch childCount={count} current={network ? "network" : "own"} ownHref={`${routeBase}?hospitalId=${encodeURIComponent(ownId)}`} routeBase={routeBase} /> : null}
    {showHospitals ? <Form action={routeBase} className="max-w-xl">
      <label className="type-label mb-2 block" htmlFor="hospital-report-target">โรงพยาบาลของฉัน</label>
      <select className="type-control min-h-12 w-full rounded-control border border-border-strong bg-surface px-3 text-text focus-visible:ring-4 focus-visible:ring-focus-ring" defaultValue={ownId} key={ownId} id="hospital-report-target" name="hospitalId">
        {hospitals.map((hospital) => <option key={hospital.id} value={hospital.id}>{hospital.name}</option>)}
      </select>
      {view ? <input type="hidden" name="view" value={view} /> : null}
      <button className={buttonClassName({ variant: "secondary", className: "mt-3" })} type="submit">เปิดรายงาน</button>
    </Form> : null}
  </div>;
}
