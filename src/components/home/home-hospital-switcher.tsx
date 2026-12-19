"use client";

import Form from "next/form";
import { useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";

import { classNames } from "@/components/ui/class-names";
import { ChevronGlyph } from "@/components/ui/glyphs";

import type { SwitchableHomeHospital } from "./home-hospital-chip";
import { HomeHospitalName } from "./home-hospital-name";

const MODIFIER_KEYS = new Set(["Alt", "AltGraph", "Control", "Meta", "Shift"]);
/** Browsers treat Space as part of a typed name, not as "open", for one second after the last typed character. */
const TYPE_AHEAD_MS = 1_000;

/** `false` where `:open` is unsupported: a key in the open list then waits for Enter or blur instead of navigating. */
function isListOpen(select: HTMLSelectElement): boolean {
  try {
    return select.matches(":open");
  } catch {
    return false;
  }
}

function opensList({ altKey, key }: KeyboardEvent): boolean {
  if (key === " " || key === "F4") return true;
  // Plain arrows open the list on macOS and change the closed select everywhere else.
  return (key === "ArrowDown" || key === "ArrowUp") && (altKey || /Mac/u.test(navigator.userAgent));
}

type HomeHospitalSwitcherProps = SwitchableHomeHospital & {
  /** Submitted together with the Hospital, e.g. the report's current view. */
  hiddenFields?: Readonly<Record<string, string>>;
  /** `row` sits on a header panel; `field` is a white form field on the page, and all of it opens the picker. */
  presentation?: "row" | "field";
};

const ROW_CLASS = {
  row: "min-h-12 has-[select:focus-visible]:ring-offset-header-surface",
  field: "min-h-15.5 max-w-xl border border-border-strong bg-surface px-4 py-1.5 has-[select:focus-visible]:ring-offset-surface",
} as const;
/** The no-JS button is below the row, so in `field` it sits on the page, not on the white field. */
const BUTTON_RING_OFFSET = {
  row: "focus-visible:ring-offset-header-surface",
  field: "focus-visible:ring-offset-canvas",
} as const;

/**
 * Several Hospitals: the visible row is a label that can wrap a long name, and the native select lies transparent
 * over all of it, so the OS picker, optgroups and screen-reader behaviour stay native. Choosing from the list submits
 * at once; keys that change the closed select wait for Enter or blur, and Escape undoes them (WCAG 3.2.2).
 */
export function HomeHospitalSwitcher({
  action,
  fieldName,
  groups,
  hiddenFields = {},
  presentation = "row",
  selectId,
  selectedLabel,
  selectedValue,
}: HomeHospitalSwitcherProps): React.JSX.Element {
  const [value, setValue] = useState(selectedValue);
  const [renderedValue, setRenderedValue] = useState(selectedValue);
  // What the page shows or is already loading, so Enter followed by blur submits once.
  const [committedValue, setCommittedValue] = useState(selectedValue);
  const closedKeyChange = useRef(false);
  const lastTypedAt = useRef(Number.NEGATIVE_INFINITY);
  // The URL decides the Hospital: a navigation (including back) replaces the optimistic choice. Not a `key`, which
  // would remount the select and drop keyboard focus.
  if (renderedValue !== selectedValue) {
    setRenderedValue(selectedValue);
    setValue(selectedValue);
    setCommittedValue(selectedValue);
  }

  const currentLabel = groups.flatMap(({ options }) => options).find((option) => option.value === value)?.label ?? selectedLabel;

  function submit(select: HTMLSelectElement): void {
    closedKeyChange.current = false;
    if (select.value === committedValue) return;
    setCommittedValue(select.value);
    select.form?.requestSubmit();
  }

  function handleChange(event: ChangeEvent<HTMLSelectElement>): void {
    setValue(event.currentTarget.value);
    if (!closedKeyChange.current) submit(event.currentTarget);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLSelectElement>): void {
    const select = event.currentTarget;
    if (isListOpen(select) || MODIFIER_KEYS.has(event.key)) return;

    if (event.key === "Enter" || event.key === "Escape") {
      if (select.value === committedValue) return;
      event.preventDefault();
      if (event.key === "Enter") {
        submit(select);
      } else {
        closedKeyChange.current = false;
        setValue(committedValue);
      }
      return;
    }

    const typing = event.key !== " " || event.timeStamp - lastTypedAt.current < TYPE_AHEAD_MS;
    if (event.key.length === 1 && typing) lastTypedAt.current = event.timeStamp;
    closedKeyChange.current = !opensList(event) || (event.key === " " && typing);
  }

  return (
    <Form action={action} className="min-w-0">
      {Object.entries(hiddenFields).map(([name, hiddenValue]) => <input key={name} name={name} type="hidden" value={hiddenValue} />)}
      <label className="sr-only" htmlFor={selectId}>เปลี่ยนโรงพยาบาล</label>
      <div className={classNames("relative flex min-w-0 items-center justify-between gap-3 rounded-control has-[select:focus-visible]:ring-4 has-[select:focus-visible]:ring-focus-ring has-[select:focus-visible]:ring-offset-2", ROW_CLASS[presentation])}>
        {/* The select already announces its label and value. */}
        <span aria-hidden="true" className="min-w-0"><HomeHospitalName name={currentLabel} /></span>
        <span aria-hidden="true" className="inline-flex shrink-0 items-center gap-1 text-sm font-semibold text-brand-strong">
          <span className="underline underline-offset-4">เปลี่ยน</span>
          <ChevronGlyph direction="down" className="size-4 shrink-0" />
        </span>
        <select
          // A browser-restored choice would disagree with the Hospital the URL rendered.
          autoComplete="off"
          className="absolute inset-0 size-full cursor-pointer appearance-none text-base opacity-0"
          id={selectId}
          name={fieldName}
          onBlur={(event) => submit(event.currentTarget)}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onPointerDown={() => { closedKeyChange.current = false; }}
          value={value}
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
      </div>
      <noscript>
        <button className={classNames("min-h-11 rounded-control text-sm font-semibold text-brand-strong underline underline-offset-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2", BUTTON_RING_OFFSET[presentation])} type="submit">เปลี่ยน</button>
      </noscript>
    </Form>
  );
}
