"use client";

import Form from "next/form";
import { useState, type ChangeEvent } from "react";

import { ChevronGlyph } from "@/components/ui/glyphs";

import type { SwitchableHomeHospital } from "./home-hospital-chip";
import { HomeHospitalName } from "./home-hospital-name";

/**
 * Several Hospitals: the visible row is a label that can wrap a long name, and the native select lies transparent
 * over all of it, so the OS picker, optgroups and screen-reader behaviour stay native. Choosing submits at once.
 */
export function HomeHospitalSwitcher({
  action,
  fieldName,
  groups,
  selectId,
  selectedLabel,
  selectedValue,
}: SwitchableHomeHospital): React.JSX.Element {
  const [value, setValue] = useState(selectedValue);
  const [renderedValue, setRenderedValue] = useState(selectedValue);
  // The URL decides the Hospital: a navigation (including back) replaces the optimistic choice. Not a `key`, which
  // would remount the select and drop keyboard focus.
  if (renderedValue !== selectedValue) {
    setRenderedValue(selectedValue);
    setValue(selectedValue);
  }

  const currentLabel = groups.flatMap(({ options }) => options).find((option) => option.value === value)?.label ?? selectedLabel;

  function handleChange(event: ChangeEvent<HTMLSelectElement>): void {
    setValue(event.currentTarget.value);
    event.currentTarget.form?.requestSubmit();
  }

  return (
    <Form action={action} className="min-w-0">
      <label className="sr-only" htmlFor={selectId}>โรงพยาบาลปัจจุบัน</label>
      <div className="relative flex min-h-12 min-w-0 items-center justify-between gap-3 rounded-control has-[select:focus-visible]:ring-4 has-[select:focus-visible]:ring-focus-ring has-[select:focus-visible]:ring-offset-2 has-[select:focus-visible]:ring-offset-header-surface">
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
          onChange={handleChange}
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
        <button className="min-h-11 rounded-control text-sm font-semibold text-brand-strong underline underline-offset-4 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 focus-visible:ring-offset-header-surface" type="submit">เปลี่ยน</button>
      </noscript>
    </Form>
  );
}
