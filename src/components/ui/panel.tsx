import type { ComponentPropsWithoutRef } from "react";

import { classNames } from "./class-names";

/**
 * Pads a Panel 16px below lg (mobile redesign); lg and up keep 28px. Panel itself pads 20px, then 28px from sm,
 * and Tailwind emits max-lg utilities before sm ones, so the sm:max-lg variant is what wins on tablets.
 */
export const PANEL_COMPACT_BELOW_LG_CLASS_NAME = "max-lg:p-4 sm:max-lg:p-4";

export function Panel({ className, ...props }: ComponentPropsWithoutRef<"section">): React.JSX.Element {
  return (
    <section
      className={classNames("min-w-0 rounded-panel border border-border bg-surface p-5 sm:p-7", className)}
      {...props}
    />
  );
}
