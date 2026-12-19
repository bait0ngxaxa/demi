"use client";

import type { HospitalReportTargetSelection } from "@/modules/reporting/schemas/hospital-report-schemas";
import type { HospitalReportingHospital } from "@/modules/reporting/services/hospital-report-access-service";
import type { ParentChildHospitalReportTargetGroup } from "@/modules/reporting/services/parent-child-hospital-report-access-service";
import { HomeHospitalSwitcher } from "@/components/home/home-hospital-switcher";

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
  const ownHospital = !network && hospitals.length > 1 ? hospitals.find(({ id }) => id === ownId) : undefined;
  if (!hasNetwork && !ownHospital) return null;

  return <div className="mt-5 min-w-0 space-y-3">
    {/* A single, already selected segment would do nothing. */}
    {hasNetwork ? <HospitalReportScopeSwitch childCount={count} current={network ? "network" : "own"} ownHref={`${routeBase}?hospitalId=${encodeURIComponent(ownId)}`} routeBase={routeBase} /> : null}
    {ownHospital ? (
      <HomeHospitalSwitcher
        action={routeBase}
        fieldName="hospitalId"
        groups={[{ label: null, options: hospitals.map(({ id, name }) => ({ value: id, label: name })) }]}
        hiddenFields={view ? { view } : undefined}
        presentation="field"
        selectId="hospital-report-target"
        selectedLabel={ownHospital.name}
        selectedValue={ownHospital.id}
      />
    ) : null}
  </div>;
}
