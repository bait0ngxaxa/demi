import { HomeHospitalName } from "./home-hospital-name";
import { HomeHospitalSwitcher } from "./home-hospital-switcher";

export type HomeHospitalOption = {
  relationshipId: string;
  hospitalName: string;
};

export type HomeHospitalChipGroup = {
  /** Optional `<optgroup>` label, e.g. the parent network; `null` renders the options ungrouped. */
  label: string | null;
  options: readonly { value: string; label: string }[];
};

export type HomeHospitalProps = {
  action: string;
  /** Shown instead of a name when no Hospital is selected. */
  emptyLabel?: string;
  fieldName: string;
  groups: readonly HomeHospitalChipGroup[];
  selectId: string;
  selectedLabel: string | null;
  selectedValue: string | null;
};

export type SwitchableHomeHospital = HomeHospitalProps & { selectedLabel: string; selectedValue: string };

/** The only rule for "can switch": a selected Hospital and at least two options across all groups. */
export function isSwitchableHomeHospital(hospital: HomeHospitalProps): hospital is SwitchableHomeHospital {
  return hospital.selectedValue !== null && hospital.selectedLabel !== null &&
    hospital.groups.reduce((count, { options }) => count + options.length, 0) >= 2;
}

/** One Hospital, or the plain empty/system label: text under the heading, never styled like a control. */
export function HomeHospitalSubtitle({
  emptyLabel = "ยังไม่มีโรงพยาบาลที่พร้อมใช้งาน",
  selectedLabel,
  selectedValue,
}: Pick<HomeHospitalProps, "emptyLabel" | "selectedLabel" | "selectedValue">): React.JSX.Element {
  if (selectedValue === null || selectedLabel === null) {
    return <p className="break-words text-sm leading-6 text-header-muted">{emptyLabel}</p>;
  }

  return <p className="min-w-0"><HomeHospitalName name={selectedLabel} /></p>;
}

/** The current Hospital for a `PageHeader` `context`; `HomeHero` places the same two parts itself. */
export function HomeHospitalChip(hospital: HomeHospitalProps): React.JSX.Element {
  return isSwitchableHomeHospital(hospital)
    ? <div className="border-t border-header-border pt-2.5"><HomeHospitalSwitcher {...hospital} /></div>
    : <HomeHospitalSubtitle {...hospital} />;
}
