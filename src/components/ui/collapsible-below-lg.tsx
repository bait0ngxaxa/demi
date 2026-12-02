"use client";

import { useState, type ReactNode } from "react";

import { Button } from "./button";
import { classNames } from "./class-names";
import { ChevronGlyph } from "./glyphs";

/**
 * Folds a region (for example a list's filter form) behind a toggle below lg; from lg the toggle is gone and the region
 * is always shown, exactly as without this wrapper. Toggling only adds or removes `max-lg:hidden` on the region, so its
 * children stay mounted: typed values and client state such as a picker's selection survive. It deliberately uses no
 * `hidden` attribute, `<details>` or dialog, which would hide the region on desktop too or render a form twice.
 */
export function CollapsibleBelowLg({
  activeCount = 0,
  children,
  defaultOpen = false,
  id,
  label = "ตัวกรอง",
  regionClassName,
}: {
  /** Shown as " (n)" after the label when greater than 0, so a collapsed region still says filters are applied. */
  activeCount?: number;
  children: ReactNode;
  /** Starts open, for example when the region holds an error the person must see. */
  defaultOpen?: boolean;
  /** The region's id, which the toggle names in `aria-controls`. */
  id: string;
  label?: string;
  regionClassName?: string;
}): React.JSX.Element {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <>
      <Button
        aria-controls={id}
        aria-expanded={open}
        className="w-full gap-2 lg:hidden"
        onClick={() => setOpen((current) => !current)}
        variant="secondary"
      >
        <span>{activeCount > 0 ? `${label} (${activeCount})` : label}</span>
        <ChevronGlyph
          className={classNames("size-5 shrink-0 transition-transform motion-reduce:transition-none", open ? "rotate-180" : undefined)}
          direction="down"
        />
      </Button>
      <div className={classNames(regionClassName, open ? undefined : "max-lg:hidden")} id={id}>
        {children}
      </div>
    </>
  );
}
