import type { ReactNode } from "react";

import { HeaderTile } from "@/components/ui/header-depth";
import { classNames } from "@/components/ui/class-names";

export type PublicFormWidth = "default" | "wide";
export type PublicFormMobileHeader = "brand" | "task";

const COLUMNS: Readonly<Record<PublicFormWidth, string>> = {
  default: "lg:grid-cols-[minmax(0,0.95fr)_minmax(30rem,1.05fr)]",
  wide: "lg:grid-cols-[minmax(0,0.7fr)_minmax(40rem,1fr)]",
};
const FORM_WIDTH: Readonly<Record<PublicFormWidth, string>> = {
  default: "max-w-[25rem]",
  wide: "max-w-[35rem]",
};
/** Tile and artwork squares; `artwork` sizes are the CSS size and the intrinsic size of the image. */
export const PUBLIC_FORM_ARTWORK = {
  panel: { tileClassName: "size-28 shrink-0", className: "size-20", size: 80 },
  brand: { tileClassName: "size-16 shrink-0", className: "size-11", size: 44 },
  task: { tileClassName: "size-11 shrink-0", className: "size-8", size: 32 },
} as const;

function Circles({ size }: { size: "panel" | "mobile" }): React.JSX.Element {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
      <span className={classNames("absolute rounded-full bg-brand-pale", size === "panel" ? "-right-32 -top-40 size-105" : "-right-12 -top-16 size-40")} />
      <span className={classNames("absolute rounded-full bg-surface/45", size === "panel" ? "-top-16 right-44 size-47.5" : "-top-10 right-16 size-20")} />
    </div>
  );
}

/**
 * Geometry shared by `PublicFormShell` and `PublicFormSkeleton`, so the page that replaces the skeleton keeps its place.
 * From lg the light green panel stays in view beside a long form; below lg only the low header comes before the form.
 */
export function PublicFormFrame({
  width,
  mobileHeader,
  panelArtwork,
  panelContent,
  panelFooter,
  mobileArtwork,
  mobileTitle,
  mobileProgress,
  mobileFooter,
  children,
}: {
  width: PublicFormWidth;
  mobileHeader: PublicFormMobileHeader;
  panelArtwork?: ReactNode;
  panelContent: ReactNode;
  panelFooter: ReactNode;
  mobileArtwork?: ReactNode;
  mobileTitle: ReactNode;
  mobileProgress?: ReactNode;
  mobileFooter?: ReactNode;
  children: ReactNode;
}): React.JSX.Element {
  const formWidth = classNames("mx-auto w-full min-w-0", FORM_WIDTH[width]);
  return (
    <main className={classNames("min-h-svh bg-surface text-text lg:grid", COLUMNS[width])}>
      <div className="hidden bg-header-surface lg:block">
        <div className="sticky top-0 flex min-h-svh flex-col px-14 py-10">
          <Circles size="panel" />
          <p className="relative text-2xl font-bold tracking-[-0.03em] text-brand-deep">DEMI</p>
          <div className="relative my-auto max-w-lg py-6">
            <HeaderTile className={PUBLIC_FORM_ARTWORK.panel.tileClassName}>{panelArtwork}</HeaderTile>
            {panelContent}
          </div>
          <div className="relative">{panelFooter}</div>
        </div>
      </div>

      <div className="relative border-b border-header-border bg-header-surface px-6 pt-[env(safe-area-inset-top,0px)] lg:hidden">
        <Circles size="mobile" />
        <div className={classNames("relative", formWidth, mobileHeader === "brand" ? "py-5.5" : "py-4")}>
          <div className="flex min-w-0 items-center gap-3">
            <HeaderTile className={PUBLIC_FORM_ARTWORK[mobileHeader].tileClassName}>{mobileArtwork}</HeaderTile>
            <div className="min-w-0 flex-1">{mobileTitle}</div>
          </div>
          {mobileProgress}
        </div>
      </div>

      <div className="flex min-w-0 flex-col px-6 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))] pt-6 lg:min-h-svh lg:justify-center lg:px-14 lg:py-12">
        <div className={formWidth}>
          {children}
          {mobileFooter ? <div className="mt-8 border-t border-border pt-4 lg:hidden">{mobileFooter}</div> : null}
        </div>
      </div>
    </main>
  );
}
