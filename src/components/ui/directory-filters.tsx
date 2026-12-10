"use client";

import Link from "next/link";
import { createContext, useContext, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { Button, buttonClassName } from "./button";
import { classNames } from "./class-names";
import { DirectorySearchResetContext, useDirectoryHistoryVersion } from "./directory-draft-reset";
import { CloseGlyph, ChevronGlyph } from "./glyphs";
import { Select } from "./select";

type AppliedFilter = { label: string; removeHref: string };
type FilterValues = Readonly<Record<string, string>>;

const FilterDraftContext = createContext<{
  values: FilterValues;
  change: (name: string, value: string) => void;
} | null>(null);

export function DirectoryFilterSelect({ name, ...props }: Omit<ComponentProps<"select">, "defaultValue" | "onChange" | "value"> & {
  name: string;
}): React.JSX.Element {
  const draft = useContext(FilterDraftContext);
  const value = draft?.values[name];
  if (!draft || value === undefined) throw new Error("Directory filter has no applied value");
  return <Select {...props} name={name} onChange={(event) => draft.change(name, event.currentTarget.value)} value={value} />;
}

export function DirectoryFilters({
  children,
  search,
  scopeKey,
  applied,
  appliedValues,
  clearFiltersHref,
  clearAllHref,
}: {
  children: ReactNode;
  search: ReactNode;
  scopeKey: string;
  applied: readonly AppliedFilter[];
  appliedValues: FilterValues;
  clearFiltersHref: string;
  clearAllHref: string;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const [searchReset, setSearchReset] = useState(0);
  const historyVersion = useDirectoryHistoryVersion();
  const appliedKey = JSON.stringify([scopeKey, historyVersion, appliedValues]);
  const [draft, setDraft] = useState({ appliedKey, values: appliedValues });
  if (draft.appliedKey !== appliedKey) setDraft({ appliedKey, values: appliedValues });
  const hasUnappliedFilters = Object.entries(appliedValues).some(([name, value]) => draft.values[name] !== value);
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);

  function focusToggle(): void {
    toggle.current?.focus({ preventScroll: true });
  }

  function clearFilters(): void {
    setDraft({ appliedKey, values: appliedValues });
    focusToggle();
  }

  return (
    <>
      <DirectorySearchResetContext.Provider value={searchReset}>{search}</DirectorySearchResetContext.Provider>
      <div className="space-y-2 border-t border-border pt-3">
        <div className="flex flex-wrap items-center gap-x-2">
          <Button aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)} ref={toggle} variant="secondary">
            ตัวกรอง{applied.length ? ` (${applied.length})` : ""}
            <ChevronGlyph className={classNames("ms-2 size-4 shrink-0", open && "rotate-180")} direction="down" />
          </Button>
          {hasUnappliedFilters ? <p className="text-sm text-text-muted">ยังไม่ได้ใช้ตัวกรอง</p> : null}
          {applied.length || hasUnappliedFilters ? (
            <Link className={buttonClassName({ variant: "ghost" })} href={clearFiltersHref} onNavigate={clearFilters} prefetch={false} scroll={false}>
              ล้างตัวกรอง
            </Link>
          ) : null}
          <Link
            className={buttonClassName({ variant: "ghost" })}
            href={clearAllHref}
            onNavigate={() => {
              clearFilters();
              setSearchReset((previous) => previous + 1);
            }}
            prefetch={false}
            scroll={false}
          >
            ล้างทั้งหมด
          </Link>
        </div>
        {applied.length ? (
          <ul aria-label="ตัวกรองที่ใช้" className="flex flex-wrap items-center gap-x-2">
            {applied.map(({ label, removeHref }) => (
              <li className="min-w-0" key={label}>
                <Link
                  aria-label={`เอาตัวกรอง ${label} ออก`}
                  className={buttonClassName({ variant: "ghost", className: "gap-1 px-2" })}
                  href={removeHref}
                  onNavigate={focusToggle}
                  prefetch={false}
                  scroll={false}
                >
                  {label}<CloseGlyph className="size-4 shrink-0" />
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        <div hidden={!open} id={id}>
          <FilterDraftContext.Provider value={{
            values: draft.values,
            change: (name, value) => setDraft((previous) => ({
              ...previous,
              values: { ...previous.values, [name]: value },
            })),
          }}>
            {children}
          </FilterDraftContext.Provider>
        </div>
      </div>
    </>
  );
}
