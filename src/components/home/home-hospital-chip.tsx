import Form from "next/form";

import { MobileNavigationGlyph } from "@/components/app-shell/mobile-navigation-glyph";
import { ChevronGlyph } from "@/components/ui/glyphs";

import { HomeHospitalName } from "./home-hospital-name";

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
  return isSwitchableHomeHospital(hospital) ? <HomeHospitalSwitcher {...hospital} /> : <HomeHospitalSubtitle {...hospital} />;
}

export function HomeHospitalSwitcher({
  action,
  fieldName,
  groups,
  selectId,
  selectedValue,
}: SwitchableHomeHospital): React.JSX.Element {
  return (
    <Form action={action} className="flex max-w-full flex-wrap items-end gap-2">
      <div className="min-w-0 flex-1">
        <label className="mb-1 block text-xs font-medium text-header-muted" htmlFor={selectId}>
          โรงพยาบาลปัจจุบัน
        </label>
        <div className="relative">
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-brand-strong">
            <MobileNavigationGlyph icon="hospital" />
          </span>
          <select
            className="min-h-11 w-full max-w-full appearance-none rounded-pill border border-border-strong bg-surface pr-9 pl-10 text-sm font-medium text-brand-strong focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-header-surface"
            defaultValue={selectedValue}
            id={selectId}
            name={fieldName}
          >
            {groups.map(({ label, options }, index) => {
              const items = options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ));

              return label === null ? items : (
                <optgroup key={`${label}-${index}`} label={label}>
                  {items}
                </optgroup>
              );
            })}
          </select>
          <ChevronGlyph direction="down" className="pointer-events-none absolute inset-y-0 right-3 my-auto size-4 text-brand-strong" />
        </div>
      </div>
      <button
        className="min-h-11 shrink-0 rounded-pill border border-border-strong bg-surface px-4 text-sm font-semibold text-brand-strong hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-header-surface"
        type="submit"
      >
        เปลี่ยน
      </button>
    </Form>
  );
}
