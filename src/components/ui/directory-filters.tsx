"use client";

import Link from "next/link";
import { useId, useRef, useState, type ReactNode } from "react";

import { Button, buttonClassName } from "./button";
import { classNames } from "./class-names";
import { CloseGlyph, ChevronGlyph } from "./glyphs";

type AppliedFilter = { label: string; removeHref: string };

export function DirectoryFilters({
  children,
  applied,
  clearFiltersHref,
  clearAllHref,
}: {
  children: ReactNode;
  applied: readonly AppliedFilter[];
  clearFiltersHref?: string;
  clearAllHref?: string;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  const id = useId();
  const toggle = useRef<HTMLButtonElement>(null);

  function focusToggle(): void {
    toggle.current?.focus({ preventScroll: true });
  }

  return (
    <div className="space-y-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center gap-x-2">
        <Button aria-controls={id} aria-expanded={open} onClick={() => setOpen(!open)} ref={toggle} variant="secondary">
          ตัวกรอง{applied.length ? ` (${applied.length})` : ""}
          <ChevronGlyph className={classNames("ms-2 size-4 shrink-0", open && "rotate-180")} direction="down" />
        </Button>
        {clearFiltersHref ? (
          <Link className={buttonClassName({ variant: "ghost" })} href={clearFiltersHref} onNavigate={focusToggle} prefetch={false} scroll={false}>
            ล้างตัวกรอง
          </Link>
        ) : null}
        {clearAllHref ? (
          <Link className={buttonClassName({ variant: "ghost" })} href={clearAllHref} onNavigate={focusToggle} prefetch={false} scroll={false}>
            ล้างทั้งหมด
          </Link>
        ) : null}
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
      <div hidden={!open} id={id}>{children}</div>
    </div>
  );
}
