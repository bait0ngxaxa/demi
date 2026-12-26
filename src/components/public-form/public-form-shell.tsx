import type { ComponentPropsWithRef, ReactNode, Ref } from "react";

import { CanonicalArtwork } from "@/components/artwork/canonical-artwork";
import { LegalFooterLinks } from "@/components/legal/legal-acceptance-fields";
import { classNames } from "@/components/ui/class-names";
import { AttentionGlyph, CheckGlyph } from "@/components/ui/glyphs";
import type { ArtworkKey } from "@/lib/artwork/registry";

import { PUBLIC_FORM_ARTWORK, PublicFormFrame, type PublicFormMobileHeader, type PublicFormWidth } from "./public-form-frame";

export type PublicFormStep = Readonly<{ label: string; note?: string }>;

export type PublicFormShellProps = {
  /** Names the task in the panel and in the mobile header. It is not a heading: the `h1` is in the form area. */
  title: string;
  subtitle?: string;
  artwork: ArtworkKey;
  /** Only for a flow whose current step is known; leave it out for an invalid link or an unknown result. */
  steps?: readonly PublicFormStep[];
  /** 1-based position in `steps`. */
  currentStep?: number;
  width?: PublicFormWidth;
  mobileHeader?: PublicFormMobileHeader;
  showMobileProgress?: boolean;
  children: ReactNode;
};

const legalLinksClassName = "[&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center";

function StepList({ steps, currentStep }: { steps: readonly PublicFormStep[]; currentStep: number }): React.JSX.Element {
  return (
    <ol aria-label="ขั้นตอน" className="mt-7">
      {steps.map(({ label, note }, index) => {
        const position = index + 1;
        const done = position < currentStep;
        const current = position === currentStep;
        return (
          <li aria-current={current ? "step" : undefined} className="relative flex gap-3.5 pb-5 last:pb-0" key={label}>
            {position < steps.length ? <span aria-hidden="true" className={classNames("absolute bottom-0 left-4 top-8 w-px", done ? "bg-brand" : "bg-brand-muted")} /> : null}
            <span
              aria-hidden="true"
              className={classNames(
                "flex size-8 shrink-0 items-center justify-center rounded-full text-sm font-bold",
                done ? "bg-brand text-white" : current ? "border-2 border-brand bg-surface text-brand-strong" : "border border-brand-muted text-header-muted",
              )}
            >
              {done ? <CheckGlyph className="size-4.5" /> : position}
            </span>
            <span className="min-w-0 pt-0.5">
              <span className={classNames("block break-words text-base leading-7", current ? "font-bold text-brand-deep" : "text-header-muted")}>
                {label}
                {done ? <span className="sr-only"> เสร็จแล้ว</span> : null}
              </span>
              {note ? <span className="block break-words text-sm leading-6 text-header-muted">{note}</span> : null}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function StepCounter({ total, currentStep }: { total: number; currentStep: number }): React.JSX.Element {
  return (
    <div className="mt-3">
      <p className="text-sm leading-6 text-header-muted">ขั้นตอนที่ {currentStep} จาก {total}</p>
      <div aria-hidden="true" className="mt-1.5 flex gap-1.5">
        {Array.from({ length: total }, (_, index) => (
          <span className={classNames("h-1.5 flex-1 rounded-full", index < currentStep ? "bg-brand" : "bg-brand-pale")} key={index} />
        ))}
      </div>
    </div>
  );
}

/** One layout for sign-in, registration, activation, the Hospital request and recovery (DESIGN.md PublicFormShell). */
export function PublicFormShell({
  title,
  subtitle,
  artwork,
  steps,
  currentStep,
  width = "default",
  mobileHeader = "task",
  showMobileProgress = true,
  children,
}: PublicFormShellProps): React.JSX.Element {
  const progress = steps && steps.length > 0 && currentStep !== undefined ? { steps, currentStep } : null;
  const mobileArtwork = PUBLIC_FORM_ARTWORK[mobileHeader];
  return (
    <PublicFormFrame
      mobileArtwork={<CanonicalArtwork artwork={artwork} className={mobileArtwork.className} size={mobileArtwork.size} />}
      mobileFooter={<LegalFooterLinks className={legalLinksClassName} />}
      mobileHeader={mobileHeader}
      mobileProgress={progress && showMobileProgress ? <StepCounter currentStep={progress.currentStep} total={progress.steps.length} /> : null}
      mobileTitle={mobileHeader === "brand" ? (
        <>
          <p className="text-2xl font-bold leading-8 tracking-[-0.03em] text-brand-deep">DEMI</p>
          <p className="break-words text-sm leading-6 text-header-muted">{title}</p>
        </>
      ) : <p className="break-words text-lg font-bold leading-7 text-brand-deep">{title}</p>}
      panelArtwork={<CanonicalArtwork artwork={artwork} className={PUBLIC_FORM_ARTWORK.panel.className} size={PUBLIC_FORM_ARTWORK.panel.size} />}
      panelContent={(
        <>
          <p className={classNames("mt-6 text-balance break-words font-bold leading-tight tracking-[-0.03em] text-brand-deep", mobileHeader === "brand" ? "text-[2.5rem]" : "text-[2rem]")}>{title}</p>
          {progress ? <StepList currentStep={progress.currentStep} steps={progress.steps} />
            : subtitle ? <p className="mt-3 break-words text-lg leading-8 text-header-muted">{subtitle}</p> : null}
        </>
      )}
      panelFooter={<LegalFooterLinks className={legalLinksClassName} />}
      width={width}
    >
      {children}
    </PublicFormFrame>
  );
}

/** The only `h1` of a public form page. */
export function PublicFormTitle({ className, ...props }: ComponentPropsWithRef<"h1">): React.JSX.Element {
  return (
    <h1
      className={classNames("text-balance break-words text-2xl font-bold tracking-[-0.03em] text-text focus-visible:rounded-control focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-2 sm:text-3xl", className)}
      {...props}
    />
  );
}

const STATUS_TONE = {
  success: "bg-success-soft text-success",
  warning: "bg-warning-soft text-warning",
  danger: "bg-danger-soft text-danger",
  info: "bg-info-soft text-info",
} as const;

/**
 * A result that replaces the form: a tinted mark, the result as the `h1`, and what to do next. Pass `statusRef` when the
 * caller moves focus here; the region is then focusable and does not also announce itself through a live region.
 */
export function PublicFormStatus({
  tone,
  title,
  idPrefix,
  role,
  statusRef,
  children,
}: {
  tone: keyof typeof STATUS_TONE;
  title: ReactNode;
  idPrefix: string;
  role?: "status" | "alert";
  statusRef?: Ref<HTMLDivElement>;
  /** What to do next; leave it out when the title and the button say everything. */
  children?: ReactNode;
}): React.JSX.Element {
  return (
    <div
      aria-describedby={children ? `${idPrefix}-description` : undefined}
      aria-labelledby={`${idPrefix}-title`}
      aria-live={statusRef ? "off" : undefined}
      className="rounded-panel focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring focus-visible:ring-offset-4"
      ref={statusRef}
      role={role}
      tabIndex={statusRef ? -1 : undefined}
    >
      <span aria-hidden="true" className={classNames("flex size-12 items-center justify-center rounded-full", STATUS_TONE[tone])}>
        {tone === "success" ? <CheckGlyph className="size-6" /> : <AttentionGlyph className="size-6" />}
      </span>
      <PublicFormTitle className="mt-4" id={`${idPrefix}-title`}>{title}</PublicFormTitle>
      {children ? (
        <div className="mt-2 space-y-2 break-words text-base leading-7 text-text-muted" id={`${idPrefix}-description`}>{children}</div>
      ) : null}
    </div>
  );
}

/** A centred text link, optionally after a short phrase, with a 44px target. */
export const publicFormLinkClassName =
  "inline-flex min-h-11 items-center font-semibold text-brand-strong underline decoration-brand-muted underline-offset-4 hover:text-brand focus-visible:rounded-control focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-focus-ring";

export const publicFormLabelClassName = "block text-sm font-semibold text-text";
